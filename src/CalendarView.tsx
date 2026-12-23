import { useState, useEffect, useMemo, useRef } from 'react';
import { useLang } from './LanguageContext';
import { formatGuests, guestEmoji, type GuestFields } from './guests';
import { T } from './theme';
import { ChevronsLeft, ChevronsRight, RefreshCw, CalendarDays } from 'lucide-react';

// ─── Config ───────────────────────────────────────────────────────────────────
// Same GAS backend that powers Check-in/out — it already carries every stay
// synced in from Little Hotelier / Airbnb / Booking.com / Expedia / Trip.com,
// so the calendar reuses it rather than requiring a separate data source.
const GAS_API = '/api/gas-proxy?app=checkinout';

const MIN_CELL_W = 68;  // px per day column — minimum; stretches wider to fill the page on desktop
const LABEL_W = 92; // px for the sticky room-label column (desktop)
const LABEL_W_MOBILE = 72; // px on phones — narrower so the calendar gets more room
const ROW_H = 56;    // px per room row
const VISIBLE_DAYS = 21; // columns that fit on screen at once (cell width is fitted to this)
const CENTER_OFFSET = Math.floor(VISIBLE_DAYS / 2);
// The grid itself is scrollable: 3 months back through FORWARD_DAYS ahead, so
// past bookings can be browsed by swiping/dragging instead of paging by week.
const MAX_BACK_MONTHS = 3;
const FORWARD_DAYS = 30;

// ─── Physical room list (10 Loft units + MyCondo 363), grouped like the property
// sections shown in Little Hotelier's own calendar ───────────────────────────
const ROOM_GROUPS: { label: string; labelTh: string; rooms: { num: string; type: string }[] }[] = [
  { label: 'The Loft Elegance Living Space', labelTh: 'เดอะลอฟท์ เอเลแกนซ์', rooms: [{ num: '103', type: 'Elegance' }, { num: '204', type: 'Elegance' }] },
  { label: 'The Loft Allure Living Space',   labelTh: 'เดอะลอฟท์ อัลลัวร์',   rooms: [{ num: '203', type: 'Allure' },   { num: '205', type: 'Allure' }] },
  { label: 'The Loft Legacy Living Space',   labelTh: 'เดอะลอฟท์ เลกาซี',    rooms: [{ num: '113', type: 'Legacy' },   { num: '214', type: 'Legacy' }] },
  { label: 'The Loft Radiance Living Space', labelTh: 'เดอะลอฟท์ เรเดียนซ์', rooms: [{ num: '209', type: 'Radiance' }, { num: '210', type: 'Radiance' }] },
  { label: 'The Loft Retro Living Space',    labelTh: 'เดอะลอฟท์ เรโทร',     rooms: [{ num: '108', type: 'Retro' }] },
  { label: 'The Loft Luxury Living Space',   labelTh: 'เดอะลอฟท์ ลักซ์ชัวรี่', rooms: [{ num: '300', type: 'Luxury' }] },
  { label: 'MyCondo',                        labelTh: 'มายคอนโด',            rooms: [{ num: '363', type: 'MyCondo' }] },
];

// ─── OTA label (text only — bar color encodes stay status; the label itself
// is colored per-channel so channels are still easy to tell apart at a glance)
function channelLabel(channel: string): string {
  const ch = (channel || '').toLowerCase();
  if (ch.includes('airbnb'))  return 'Airbnb';
  if (ch.includes('booking')) return 'Booking.com';
  if (ch.includes('expedia')) return 'Expedia';
  if (ch.includes('trip'))    return 'Trip.com';
  return channel || 'Other';
}
function channelColor(channel: string): string {
  const ch = (channel || '').toLowerCase();
  if (ch.includes('airbnb'))  return '#f43f5e';
  if (ch.includes('booking')) return '#1d4ed8';
  if (ch.includes('expedia')) return '#b45309';
  if (ch.includes('trip'))    return '#16a34a';
  return '#6b7280';
}

// ─── Status colors — same darker tints used on the Check-in/out page
// (ROOM_GRID_CONFIG / stay-card cardStyle in CheckInOut.tsx) so a booking's
// color means the same thing on both screens ────────────────────────────────
type CalStatus = 'checked-in' | 'arriving-today' | 'arriving-soon' | 'checking-out-today' | 'cancelled';
const STATUS_STYLE: Record<CalStatus, { bg: string; accent: string; fg: string; label: string }> = {
  'checked-in':         { bg: '#3F7D4A', accent: '#2F6338', fg: '#FFFFFF', label: 'cal_status_checked_in' },
  'arriving-today':     { bg: '#9A6A12', accent: '#7A520C', fg: '#FFFFFF', label: 'cal_status_arriving_today' },
  'arriving-soon':      { bg: '#1F7F7A', accent: '#16635F', fg: '#FFFFFF', label: 'cal_status_arriving_soon' },
  'checking-out-today': { bg: '#5B6575', accent: '#434C5A', fg: '#FFFFFF', label: 'cal_status_checking_out' },
  // เทาจาง — บุ๊คกิ้งที่ยกเลิกแล้ว ยังโชว์ตำแหน่งเดิมบนปฏิทินไว้ดูประวัติได้
  // (ไม่ได้อยู่ใน 4 สถานะปกติด้านบนที่ legend เดิมโชว์ ต้องเพิ่ม legend เอง)
  'cancelled':          { bg: '#E4E4E7', accent: '#71717A', fg: '#3F3F46', label: 'cal_status_cancelled' },
};
// Same date-based classification as stayFromRawRow() in CheckInOut.tsx, so a
// stay's color always matches what Check-in/out would show for it today.
function computeStatus(checkin: string, checkout: string, refDate: string): CalStatus {
  const tod = refDate;
  const checkedIn        = checkin <= tod && checkout > tod;
  const arrivingToday     = checkin === tod;
  const checkingOutToday  = checkout === tod && checkin < tod;
  const arrivingSoon      = checkin > tod;
  if (arrivingToday) return 'arriving-today';
  if (checkingOutToday) return 'checking-out-today';
  if (arrivingSoon) return 'arriving-soon';
  if (!checkedIn) return 'checking-out-today'; // fully in the past — closest fit
  return 'checked-in';
}

interface RawStay extends GuestFields {
  room: string; guest: string; checkin: string; checkout: string;
  channel: string; resId: string; note?: string;
  checkedInAt?: string; checkedOutAt?: string;
}
interface CalStay extends GuestFields {
  roomNum: string; guest: string; checkin: string; checkout: string;
  channel: string; resId: string; nights: number; note: string;
  isCancelled: boolean;
}

// Persist the last successful fetch so a fresh page load (not just an
// in-session refresh) can render immediately from cache instead of an empty
// spinner — the GAS backend behind this is slow/flaky enough on cold cache
// hits that this matters. `loading && stays.length === 0` below already
// keeps the grid visible during background refreshes; this just makes sure
// stays isn't empty in the first place after a reload.
const CAL_CACHE_KEY = 'cal_room_status_cache_v1';
function readCalCache(): CalStay[] | null {
  try {
    const raw = localStorage.getItem(CAL_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function writeCalCache(list: CalStay[]) {
  try { localStorage.setItem(CAL_CACHE_KEY, JSON.stringify(list)); } catch { /* storage full/unavailable — non-fatal */ }
}

function toLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function today(): string { return toLocalDate(new Date()); }
function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return toLocalDate(d);
}
function diffDays(a: string, b: string): number {
  return Math.round((new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / 86400000);
}
function roomNum(r: string): string {
  const m = (r || '').match(/\d{3}/);
  return m ? m[0] : (r || '');
}
const WD_TH = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const WD_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface CalendarViewProps {
  viewDate: string;
  onViewDateChange: (d: string) => void;
}

export default function CalendarView({ viewDate, onViewDateChange }: CalendarViewProps) {
  const { t, lang } = useLang();
  const [stays, setStays] = useState<CalStay[]>(() => readCalCache() ?? []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastRefresh, setLastRefresh] = useState('');
  const startDate = viewDate;
  const setStartDate = onViewDateChange;
  const [detail, setDetail] = useState<CalStay | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [outerEl, setOuterEl] = useState<HTMLDivElement | null>(null);
  const [cellW, setCellW] = useState(MIN_CELL_W);
  const [isNarrow, setIsNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);
  useEffect(() => {
    const onResize = () => setIsNarrow(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const labelW = isNarrow ? LABEL_W_MOBILE : LABEL_W;

  // Stretch the day columns to fill whatever page width is available
  // (desktop) instead of leaving empty space to the right of a fixed-width
  // grid; on narrow screens it falls back to MIN_CELL_W and the wrapper
  // scrolls horizontally as before.
  //
  // outerEl comes from a STATE-backed ref callback (not a plain useRef) —
  // the grid element only exists once loading finishes (before that a
  // spinner renders in its place), so a plain useRef([]) effect would run
  // at mount while the ref is still null and never re-fire once the real
  // element appears. Depending on outerEl guarantees this reruns exactly
  // when the node mounts.
  useEffect(() => {
    if (!outerEl) return;
    const measure = () => {
      const available = outerEl.clientWidth - labelW;
      const fitted = Math.floor(available / VISIBLE_DAYS);
      setCellW(Math.max(MIN_CELL_W, fitted));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(outerEl);
    return () => ro.disconnect();
  }, [outerEl, labelW]);

  async function load() {
    setLoading(true);
    setError('');
    // Weak/flaky mobile connections can leave this fetch pending forever —
    // plain fetch() has no built-in timeout, so with no AbortController the
    // promise never settles, loading never flips back to false, and the
    // Refresh button (disabled while loading) becomes permanently unusable.
    // A hard timeout guarantees the request always resolves one way or another.
    // 30s (was 15s) — must stay above the proxy's own 20s timeout (was 9s;
    // api/gas-proxy.js), or this fires first and the proxy-side increase
    // never gets a chance to matter.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(`${GAS_API}&action=getRoomStatus&_ts=${Date.now()}`, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) {
        // Surface the proxy's actual failure reason (its own 20s timeout vs.
        // a real GAS-side error) instead of a blanket message.
        let detail = '';
        try { detail = (await res.json())?.error || ''; } catch { /* non-JSON error body */ }
        throw new Error(detail.toLowerCase().includes('timed out') ? t('cal_load_timeout') : (detail || t('cal_load_failed')));
      }
      const json: { stays: RawStay[] } = await res.json();
      if (!Array.isArray(json.stays)) throw new Error(t('cal_load_failed'));

      const list: CalStay[] = [];
      for (const row of json.stays) {
        // Cancelled rows arrive as a raw room string like "203 ยกเลิก" — used
        // to be skipped entirely here (same pattern as CheckInOut.tsx), but
        // the calendar now keeps them and draws a faded grey bar at their
        // real stay dates instead of making them disappear.
        const isCancelled = /ยกเลิก|cancel/i.test(row.room || '');
        const ci = (row.checkin || '').substring(0, 10);
        const co = (row.checkout || '').substring(0, 10);
        if (!ci || !co) continue;
        const nights = diffDays(ci, co);
        // Cancelled-in-advance rows (0 nights) have no real span to draw — skip them.
        // A live same-day stay (check-in = check-out, 0 nights) is real: keep it and
        // draw it as a one-day bar below.
        if (nights < 0 || (nights === 0 && isCancelled)) continue;
        list.push({
          roomNum: roomNum(row.room || ''),
          guest: row.guest || '',
          checkin: ci,
          checkout: co,
          channel: row.channel || '',
          resId: row.resId || '',
          note: row.note || '',
          adults: row.adults ?? null,
          children: row.children ?? null,
          guests: row.guests ?? null,
          nights,
          isCancelled,
        });
      }
      setStays(list);
      writeCalCache(list);
      setLastRefresh(new Date().toLocaleTimeString('en-GB'));
    } catch (e: unknown) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        setError(t('cal_load_timeout'));
      } else {
        setError(e instanceof Error ? e.message : t('cal_load_failed'));
      }
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // กริดครอบคลุมย้อนหลัง MAX_BACK_MONTHS เดือน ถึงล่วงหน้า FORWARD_DAYS วัน
  // (ขยายออกอัตโนมัติถ้า startDate — วันที่ที่แชร์กับแท็บ Check-in/out — อยู่นอกช่วง)
  // ผู้ใช้เลื่อนดูเองได้อิสระ; startDate ยังเป็นตัวกำหนดสีสถานะของแต่ละ booking
  // และเป็นวันที่ที่กริดเลื่อนไปจัดกลางจอตอนเปลี่ยนวัน (ปุ่ม วันนี้ / ◀ ▶ / date picker)
  const rangeStart = useMemo(() => {
    const d = new Date(today() + 'T00:00:00');
    d.setMonth(d.getMonth() - MAX_BACK_MONTHS);
    const base = toLocalDate(d);
    const need = addDays(startDate, -CENTER_OFFSET);
    return need < base ? need : base;
  }, [startDate]);
  const rangeEnd = useMemo(() => {
    const base = addDays(today(), FORWARD_DAYS);
    const need = addDays(startDate, CENTER_OFFSET);
    return need > base ? need : base;
  }, [startDate]);
  const daysCount = diffDays(rangeStart, rangeEnd) + 1;

  const days = useMemo(() => {
    const arr: string[] = [];
    for (let i = 0; i < daysCount; i++) arr.push(addDays(rangeStart, i));
    return arr;
  }, [rangeStart, daysCount]);

  const stayByRoom = useMemo(() => {
    const map: Record<string, CalStay[]> = {};
    for (const s of stays) {
      if (!map[s.roomNum]) map[s.roomNum] = [];
      map[s.roomNum].push(s);
    }
    return map;
  }, [stays]);

  const totalW = labelW + daysCount * cellW;
  const todayIdx = diffDays(rangeStart, today());
  const startIdx = diffDays(rangeStart, startDate);

  // คอลัมน์ซ้ายสุดที่เห็นอยู่ — ใช้แสดงช่วงวันที่ในแถบควบคุม
  const [firstVisible, setFirstVisible] = useState(0);
  const didInitScroll = useRef(false);
  // Bumped by the Today button so the grid re-centers even when startDate is already today
  const [centerTick, setCenterTick] = useState(0);

  // เลื่อนกริดให้คอลัมน์ startDate อยู่กลางจอ ทุกครั้งที่เปลี่ยนวัน หรือโหลดข้อมูลเสร็จ
  // (ตอนโหลดอยู่ กริดยังไม่ mount, scrollRef.current เป็น null)
  //
  // ใช้ requestAnimationFrame หน่วงจนกว่า layout จะนิ่งก่อนค่อยสั่งเลื่อน —
  // ถ้าสั่ง scrollLeft ตรง ๆ กลางเฟรมที่ position:sticky (ทั้งหัวตารางแนวนอน
  // และคอลัมน์เลขห้องแนวตั้ง) ยังไม่จัด layout เสร็จ บาง browser (เจอบน iOS
  // Safari) จะ paint หัวตารางซ้อนกัน 2 ชุด (บั๊ก "วันที่ซ้อน" ที่เจอ)
  // ครั้งแรกเลื่อนทันที (auto) ครั้งต่อไป (เปลี่ยนวัน) เลื่อนนุ่ม ๆ
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Center the column in the area to the right of the sticky room-label column
    const target = Math.max(0, startIdx * cellW + cellW / 2 - (el.clientWidth - labelW) / 2);
    const smooth = didInitScroll.current;
    const raf = requestAnimationFrame(() => {
      el.scrollTo({ left: target, behavior: smooth ? 'smooth' : 'auto' });
      didInitScroll.current = true;
    });
    return () => cancelAnimationFrame(raf);
  }, [startDate, loading, cellW, rangeStart, centerTick]); // eslint-disable-line react-hooks/exhaustive-deps

  function onGridScroll() {
    const el = scrollRef.current;
    if (!el) return;
    setFirstVisible(Math.max(0, Math.min(daysCount - 1, Math.floor(el.scrollLeft / cellW))));
  }

  // ── Drag-to-pan (mouse) ────────────────────────────────────────────────────
  // The grid can be wider than the screen; besides native touch/trackpad
  // scrolling, desktop mouse users can click-drag the grid itself to pan
  // horizontally (the scrollbar is also left visible as a fallback — see
  // the `cal-hscroll` class).
  const dragState = useRef<{ active: boolean; startX: number; startLeft: number }>({ active: false, startX: 0, startLeft: 0 });
  function onDragStart(e: React.MouseEvent<HTMLDivElement>) {
    // Ignore drags starting on an interactive element (a booking bar button).
    if ((e.target as HTMLElement).closest('button')) return;
    const el = scrollRef.current;
    if (!el) return;
    dragState.current = { active: true, startX: e.clientX, startLeft: el.scrollLeft };
  }
  function onDragMove(e: React.MouseEvent<HTMLDivElement>) {
    if (!dragState.current.active) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollLeft = dragState.current.startLeft - (e.clientX - dragState.current.startX);
  }
  function endDrag() { dragState.current.active = false; }

  return (
    <div>
      {/* Preview-mode banner — same as Check-in/out's, so it's never ambiguous
          that the calendar below is a read-only reconstruction of another date. */}
      {startDate !== today() && (
        <div className="mb-4 px-4 py-2.5 rounded-2xl f-thai text-xs font-semibold flex items-center justify-between gap-2"
          style={{ background: T.brassPale, color: T.brassDeep, border: `1.5px solid ${T.brass}` }}>
          <span>🔍 {t('ci_preview_mode')} {startDate} {t('ci_preview_readonly')}</span>
          <button
            onClick={() => { setStartDate(today()); setCenterTick(n => n + 1); }}
            className="press flex-shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold"
            style={{ background: T.brassDeep, color: '#FFFFFF' }}>
            {t('ci_preview_back_today')}
          </button>
        </div>
      )}

      {/* Mobile-only title (desktop shows it in the shell top bar) */}
      <div className="md:hidden flex items-center gap-1.5 mb-3">
        <CalendarDays size={18} color={T.navy} />
        <h2 className="f-thai font-bold text-base" style={{ color: T.ink }}>{t('cal_title')}</h2>
      </div>

      {/* PMS toolbar — From date, « » paging, Today, refresh, legend */}
      <div className="flex items-center flex-wrap gap-x-3 gap-y-2 mb-3">
        <div className="flex items-center gap-2 f-thai text-xs" style={{ color: T.inkSoft }}>
          <span>{lang === 'th' ? 'ตั้งแต่' : 'From'}:</span>
          <span className="f-num flex items-center gap-2 rounded-md px-2.5 py-1.5" style={{ border: `1px solid ${T.hair}`, background: T.card, color: T.ink }}>
            {startDate.split('-').reverse().join('/')} <CalendarDays size={14} color={T.inkSoft} />
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => setStartDate(addDays(startDate, -7))} aria-label="-7"
            className="press focus-ring flex items-center justify-center rounded-md" style={{ width: 30, height: 30, border: `1px solid ${T.hair}`, background: T.card }}>
            <ChevronsLeft size={16} color={T.inkSoft} />
          </button>
          <button onClick={() => { setStartDate(today()); setCenterTick(n => n + 1); }}
            className="press focus-ring f-thai px-3 rounded-md text-xs font-semibold" style={{ height: 30, background: T.teal, color: '#fff' }}>
            {t('cal_today')}
          </button>
          <button onClick={() => setStartDate(addDays(startDate, 7))} aria-label="+7"
            className="press focus-ring flex items-center justify-center rounded-md" style={{ width: 30, height: 30, border: `1px solid ${T.hair}`, background: T.card }}>
            <ChevronsRight size={16} color={T.inkSoft} />
          </button>
          <button onClick={load} disabled={loading} aria-label={t('cal_refresh')} title={t('cal_refresh')}
            className="press focus-ring flex items-center justify-center rounded-md disabled:opacity-50" style={{ width: 30, height: 30, border: `1px solid ${T.hair}`, background: T.card }}>
            <RefreshCw size={14} color={T.inkSoft} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
        <span className="f-num text-[11px]" style={{ color: T.inkSoft }}>
          {addDays(rangeStart, firstVisible)} → {addDays(rangeStart, Math.min(daysCount - 1, firstVisible + VISIBLE_DAYS - 1))}
          {lastRefresh && !loading ? ` · ${t('cal_updated')} ${lastRefresh}` : ''}
        </span>
        <div className="md:ml-auto flex items-center flex-wrap gap-x-3 gap-y-1">
          {(Object.keys(STATUS_STYLE) as CalStatus[]).map(st => {
            const x = STATUS_STYLE[st];
            return (
              <div key={st} className="flex items-center gap-1">
                <span style={{ width: 10, height: 10, borderRadius: 3, background: x.bg, border: `1px solid ${x.accent}`, display: 'inline-block' }} />
                <span className="f-thai text-[11px]" style={{ color: T.inkSoft }}>{t(x.label)}</span>
              </div>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="rounded-xl px-4 py-3 mb-3 f-thai text-sm" style={{ background: T.wineTint, color: T.wine }}>
          ⚠️ {error}
        </div>
      )}

      {loading && stays.length === 0 ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-8 h-8 rounded-full animate-spin" style={{ border: `4px solid ${T.hairGold}`, borderTopColor: T.brass }} />
        </div>
      ) : (
        <div
          ref={el => { scrollRef.current = el; setOuterEl(el); }}
          className="rounded-xl cal-hscroll"
          onScroll={onGridScroll}
          onMouseDown={onDragStart}
          onMouseMove={onDragMove}
          onMouseUp={endDrag}
          onMouseLeave={endDrag}
          style={{ border: `1px solid ${T.hair}`, background: T.card, overflowX: 'auto', overflowY: 'auto', ...(isNarrow ? { maxHeight: 'calc(100dvh - 240px)' } : { height: 'calc(100dvh - 192px)' }), minHeight: 320, cursor: 'grab' }}
        >
          <div style={{ width: totalW, minWidth: totalW }}>
            {/* Header row: sticky top (relative to this grid's own vertical scroll) */}
            <div className="flex" style={{ position: 'sticky', top: 0, zIndex: 20, background: T.card }}>
              <div style={{ width: labelW, minWidth: labelW, position: 'sticky', left: 0, zIndex: 30, background: T.card, borderBottom: `1px solid ${T.hair}`, borderRight: `1px solid ${T.hair}` }} />
              {days.map((d, i) => {
                const dt = new Date(d + 'T00:00:00');
                const isToday = d === today();
                const wd = lang === 'th' ? WD_TH[dt.getDay()] : WD_EN[dt.getDay()];
                return (
                  <div key={d} style={{
                    width: cellW, minWidth: cellW, textAlign: 'center', padding: '6px 0',
                    borderBottom: `1px solid ${T.hair}`, borderRight: i === days.length - 1 ? 'none' : `1px solid ${T.hair}`,
                    background: isToday ? T.teal : T.card,
                  }}>
                    <div className="f-thai text-xs whitespace-nowrap" style={{ color: isToday ? '#FFFFFF' : T.inkSoft, fontWeight: isToday ? 700 : 500 }}>
                      {wd} {dt.getDate()}
                      {(dt.getDate() === 1 || i === 0) && (
                        <span className="f-num text-[10px] ml-1" style={{ color: isToday ? '#FFFFFF' : T.teal, fontWeight: 600 }}>
                          {dt.toLocaleDateString('en-US', { month: 'short' })}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Room groups */}
            {ROOM_GROUPS.map(group => (
              <div key={group.label}>
                <div className="f-thai text-[11px] font-semibold px-3 py-1.5 eyebrow" style={{ background: '#F1F3F7', color: T.inkSoft, borderBottom: `1px solid ${T.hair}` }}>
                  {group.label}
                </div>
                {group.rooms.map(room => {
                  const roomStays = stayByRoom[room.num] || [];
                  return (
                    <div key={room.num} className="flex" style={{ height: ROW_H, borderBottom: `1px solid ${T.hair}` }}>
                      <div style={{
                        width: labelW, minWidth: labelW, position: 'sticky', left: 0, zIndex: 10, background: T.card,
                        borderRight: `1px solid ${T.hair}`, display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: isNarrow ? '0 6px' : '0 8px',
                      }}>
                        <div className="flex flex-col min-w-0 leading-tight">
                          <span className="f-num text-sm" style={{ color: '#8A94A6', fontWeight: 600 }}>{room.num}</span>
                          <span className={isNarrow ? 'f-thai text-[11px] truncate' : 'f-thai text-[12px] truncate'} style={{ color: T.ink }}>{room.type}</span>
                        </div>
                      </div>
                      <div style={{
                        width: daysCount * cellW, minWidth: daysCount * cellW, position: 'relative',
                        backgroundImage: `repeating-linear-gradient(to right, transparent, transparent ${cellW - 1}px, ${T.hair} ${cellW - 1}px, ${T.hair} ${cellW}px)`,
                      }}>
                        {todayIdx > 0 && (
                          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: Math.min(todayIdx, daysCount) * cellW, background: 'rgba(100,116,139,0.08)' }} />
                        )}
                        {todayIdx >= 0 && todayIdx < daysCount && (
                          <div style={{ position: 'absolute', left: todayIdx * cellW, top: 0, bottom: 0, width: cellW, background: 'rgba(217,178,92,0.22)' }} />
                        )}
                        {roomStays.map(s => {
                          const status = s.isCancelled ? 'cancelled' : computeStatus(s.checkin, s.checkout, startDate);
                          const st = STATUS_STYLE[status];
                          const sIdx = diffDays(rangeStart, s.checkin);
                          const eIdx = diffDays(rangeStart, s.checkout);
                          // Bars start/end at the MIDDLE of the check-in / check-out day
                          // (not the day cell's left edge) so a same-room turnover on the
                          // same day — one stay's checkout, the next stay's check-in —
                          // draws as two half-day segments that meet exactly at midday
                          // instead of the checkout leg vanishing and the check-in leg
                          // starting from the far edge.
                          const totalPx = daysCount * cellW;
                          // Same-day (0-night) stays fill the whole day cell instead of collapsing to nothing
                          const sameDay = s.nights === 0;
                          const sPx = sameDay ? sIdx * cellW : sIdx * cellW + cellW / 2;
                          const ePx = sameDay ? sIdx * cellW + cellW : eIdx * cellW + cellW / 2;
                          if (ePx <= 0 || sPx >= totalPx) return null;
                          const clipL = Math.max(0, sPx);
                          const clipR = Math.min(totalPx, ePx);
                          return (
                            <button
                              key={s.resId + s.checkin}
                              onClick={() => setDetail(s)}
                              className="press focus-ring text-left"
                              style={{
                                position: 'absolute', top: 5, bottom: 5,
                                left: clipL + 3, width: (clipR - clipL) - 6,
                                background: st.bg,
                                border: s.isCancelled ? `1px dashed ${st.accent}` : 'none',
                                borderRadius: 4, padding: '3px 7px', overflow: 'hidden', cursor: 'pointer',
                                opacity: s.isCancelled ? 0.7 : 1,
                              }}
                            >
                              <div className="f-thai text-[11px] font-bold whitespace-nowrap overflow-hidden text-ellipsis" style={{ color: st.fg, textDecoration: s.isCancelled ? 'line-through' : 'none' }}>
                                {s.guest || t('cal_no_name')}
                              </div>
                              <div className="f-thai text-[10px] whitespace-nowrap overflow-hidden text-ellipsis">
                                {s.isCancelled && (
                                  <span className="font-semibold" style={{ color: st.accent }}>🚫 {t('cal_status_cancelled')} · </span>
                                )}
                                <span className="font-semibold" style={{ color: s.isCancelled ? channelColor(s.channel) : 'rgba(255,255,255,0.92)' }}>{channelLabel(s.channel)}</span>
                                <span className="f-num" style={{ color: s.isCancelled ? T.inkSoft : 'rgba(255,255,255,0.8)' }}> · 🌙{s.nights}</span>
                                {s.note && (
                                  <span
                                    style={{ color: s.isCancelled ? T.brassDeep : '#FFE9B8' }}
                                    // Native tooltip — only worth showing when the note is long
                                    // enough that the single-line ellipsis is actually cutting
                                    // something off; short notes already fit and need no popup.
                                    title={s.note.length > 20 ? s.note : undefined}
                                  >
                                    {' · 📝 '}{s.note}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Detail modal */}
      {detail && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setDetail(null)}>
          <div className="rounded-2xl w-full max-w-sm p-5" style={{ background: T.card, boxShadow: '0 20px 50px rgba(11,30,66,0.4)' }} onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2 mb-2">
              <span className="f-thai text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: STATUS_STYLE[detail.isCancelled ? 'cancelled' : computeStatus(detail.checkin, detail.checkout, startDate)].bg, color: STATUS_STYLE[detail.isCancelled ? 'cancelled' : computeStatus(detail.checkin, detail.checkout, startDate)].fg }}>
                {t(STATUS_STYLE[detail.isCancelled ? 'cancelled' : computeStatus(detail.checkin, detail.checkout, startDate)].label)}
              </span>
              <p className="f-thai font-bold text-sm" style={{ color: T.ink }}>{t('cal_room_word')} {detail.roomNum}</p>
            </div>
            <p className="f-thai text-sm font-semibold mb-1" style={{ color: T.ink }}>{detail.guest || t('cal_no_name')}</p>
            <p className="f-num text-xs mb-1" style={{ color: T.inkSoft }}>{detail.checkin} → {detail.checkout} · {detail.nights} {t('cal_nights')}</p>
            <p className="f-thai text-xs mb-1" style={{ color: T.inkSoft }}>{t('cal_channel')}: <span className="font-bold" style={{ color: channelColor(detail.channel) }}>{channelLabel(detail.channel)}</span></p>
            <p className="f-thai text-xs mb-1" style={{ color: T.inkSoft }}>{guestEmoji(detail)} {t('guests_label')}: <span className="font-bold">{formatGuests(detail, t)}</span></p>
            {detail.resId && <p className="f-num text-[11px] mb-1" style={{ color: T.inkSoft }}>{t('cal_res_id')}: {detail.resId}</p>}
            {detail.note && (
              <div className="rounded-lg px-3 py-2 mt-2 mb-3 f-thai text-xs" style={{ background: T.brassPale, color: T.brassDeep }}>
                📝 {detail.note}
              </div>
            )}
            <button onClick={() => setDetail(null)}
              className="press f-thai w-full rounded-lg py-2 text-sm font-bold mt-2"
              style={{ background: T.brass, color: T.navyDeep }}>
              {t('cal_close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
