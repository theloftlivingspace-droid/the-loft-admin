import { useEffect, useState } from 'react';
import { Ban, BrushCleaning, ChevronLeft, ChevronRight, Loader2, RefreshCw, Sparkles, Undo2, X } from 'lucide-react';
import { T } from './theme';
import { useLang } from './LanguageContext';
import { getAuthToken } from './auth';

// หน้า "ทำความสะอาดรายสัปดาห์" (ผู้เช่ารายเดือน) — ตารางแผนรายวัน + กดข้ามรอบ / เปลี่ยนผ้า / เพิ่มทำความสะอาดพิเศษ
// คุยกับ hotel-line-bot ผ่าน /api/daily-summary?action=weekly-* (ตัวกลางบน Vercel, เฉพาะ role=admin — รวมไว้ที่เดียวเพราะแผน Hobby จำกัด 12 functions)
// ผลเหมือนคำสั่ง LINE /skip /linen /extra

type Item = { room: string; type?: string; guest: string; guests: string; checkIn: string; checkOut: string; linen: boolean; reason: 'guest_skip' | 'overflow' | null };
type Day = { date: string; dow: number; cleans: Item[]; extras: Item[]; skipped: Item[] };
type Plan = { enabled: boolean; window: string; fromCheckIn: string; minNights: number; maxPerDay: number; rooms: { room: string; type: string }[]; days: Day[] };
type Kind = 'skip' | 'linen' | 'extra';

const DAYS = 7;

async function call(action: 'weekly-plan' | 'weekly-flag', init?: { method?: string; body?: unknown; query?: string }) {
  const res = await fetch(`/api/daily-summary?action=${action}${init?.query ? `&${init.query}` : ''}`, {
    method: init?.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok || data.ok === false || data.error) throw new Error(String(data.error || `HTTP ${res.status}`));
  return data as Record<string, unknown>;
}

const bangkokToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
// กฎ: ผู้เข้าพักต้องแจ้งข้ามรอบก่อนเที่ยงวัน (เวลาไทย) ของวันก่อนหน้า
const skipDeadlinePassed = (date: string) => Date.now() > Date.parse(date + 'T12:00:00+07:00') - 86400000;

const card: React.CSSProperties = { background: T.card, border: `1px solid ${T.hair}`, borderRadius: 14, padding: 16 };
const btn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, padding: '8px 12px', fontSize: 14, borderRadius: 10, border: `1px solid ${T.hair}`, background: '#fff', color: T.ink, cursor: 'pointer' };
const field: React.CSSProperties = { fontSize: 15, padding: '10px 12px', border: `1px solid ${T.hair}`, borderRadius: 10, minHeight: 44, background: '#fff', color: T.ink };

export default function WeeklyCleaning() {
  const { t, lang } = useLang();
  const [from, setFrom] = useState(bangkokToday);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');   // `${kind}:${room}:${date}`
  const [addFor, setAddFor] = useState('');       // วันที่ที่กำลังเพิ่มงานพิเศษ
  const [addRoom, setAddRoom] = useState('');
  const [rowExtra, setRowExtra] = useState('');        // `${room}:${date}` ของการ์ดห้องที่กำลังเลือกวันทำความสะอาดพิเศษ
  const [rowExtraDate, setRowExtraDate] = useState('');

  const [tick, setTick] = useState(0);   // เพิ่มค่าเพื่อสั่งโหลดแผนใหม่ (รีเฟรช/หลังกดปุ่ม)
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const p = await call('weekly-plan', { query: `from=${from}&days=${DAYS}` }) as unknown as Plan;
        if (alive) { setPlan(p); setErr(''); }
      } catch (e) { if (alive) setErr((e as Error).message); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [from, tick]);
  const go = (start: string) => { setLoading(true); setFrom(start); };
  const reload = () => { setLoading(true); setTick(n => n + 1); };

  const flag = async (kind: Kind, room: string, date: string, on: boolean) => {
    setBusy(`${kind}:${room}:${date}`); setErr('');
    try { await call('weekly-flag', { method: 'PUT', body: { kind, room, date, on } }); reload(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  };
  const trySkip = (room: string, date: string) => {
    const msg = skipDeadlinePassed(date) ? t('wc_skip_late') : t('wc_skip_confirm');
    if (window.confirm(msg.replace('{room}', room))) flag('skip', room, date, true);
  };
  // เพิ่มงานพิเศษ: เตือนเมื่อวันเป้าหมายเต็มเพดาน (ยังเพิ่มได้) — เช็กได้เฉพาะวันที่อยู่ในช่วง 7 วันที่โหลดมา
  const addExtra = async (room: string, date: string): Promise<boolean> => {
    const day = plan?.days.find(x => x.date === date);
    const load = day ? day.cleans.length + day.extras.length : 0;
    if (plan && load >= plan.maxPerDay && !window.confirm(t('wc_extra_cap').replace('{n}', String(load)).replace('{max}', String(plan.maxPerDay)).replace('{room}', room))) return false;
    await flag('extra', room, date, true);
    return true;
  };
  const tryAddExtra = async (d: Day) => {            // ปุ่มระดับวัน (ห้องที่ไม่มีการ์ดในวันนั้น)
    if (!addRoom) return;
    if (await addExtra(addRoom, d.date)) { setAddFor(''); setAddRoom(''); }
  };
  const tryRowExtra = async (room: string) => {      // ปุ่มในการ์ดห้อง: รู้ห้องแล้ว เลือกแค่วันที่
    if (!rowExtraDate || rowExtraDate < bangkokToday()) return;
    if (await addExtra(room, rowExtraDate)) setRowExtra('');
  };

  const dayLabel = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const Spin = <Loader2 size={14} className="animate-spin" />;
  const today = bangkokToday();
  const COLS = 7;

  const th: React.CSSProperties = { textAlign: 'left', fontSize: 12, fontWeight: 700, color: T.inkSoft, padding: '8px 10px', borderBottom: `1px solid ${T.hair}`, whiteSpace: 'nowrap' };
  const td: React.CSSProperties = { padding: '10px', borderBottom: `1px solid ${T.hair}`, verticalAlign: 'middle', fontSize: 14, color: T.ink };
  const pill = (bg: string, fg: string): React.CSSProperties => ({ display: 'inline-block', padding: '3px 10px', borderRadius: 999, background: bg, color: fg, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' });
  const roomBadge = (bg: string, fg: string): React.CSSProperties => ({ display: 'inline-block', minWidth: 48, textAlign: 'center', padding: '6px 8px', borderRadius: 8, background: bg, color: fg, fontWeight: 800 });
  const cellActions: React.CSSProperties = { display: 'flex', gap: 6, flexWrap: 'wrap' };

  // ปุ่มสลับ "เปลี่ยนผ้า (จ่ายแล้ว)" — ใช้ทั้งแถวรอบประจำสัปดาห์และงานพิเศษ
  const linenCell = (c: Item, date: string) => (
    <button className="press focus-ring" disabled={!!busy} aria-pressed={c.linen} title={t('wc_linen')}
      onClick={() => flag('linen', c.room, date, !c.linen)}
      style={{ ...btn, minHeight: 40, padding: '6px 10px', background: c.linen ? T.sageTint : '#fff', color: c.linen ? T.sage : T.inkSoft, borderColor: c.linen ? T.sage : T.hair }}>
      {busy === `linen:${c.room}:${date}` ? Spin : (c.linen ? t('wc_yes') : t('wc_no'))}
    </button>
  );
  const guestCell = (c: Item, showMeta: boolean) => (
    <>
      <div style={{ fontWeight: 700 }}>{c.guest === '—' ? t('wc_extra_vacant') : c.guest}</div>
      {/* มือถือ: คอลัมน์ประเภท/ช่วงพักถูกซ่อน → แสดงรวมไว้ใต้ชื่อ */}
      {showMeta && <div className="md:hidden" style={{ fontSize: 12, color: T.inkSoft }}>{[c.type, c.guest === '—' ? '' : c.guests, c.checkIn ? `${c.checkIn} → ${c.checkOut}` : ''].filter(Boolean).join(' · ')}</div>}
    </>
  );

  return (
    <div className="p-4 md:p-8 f-thai" style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 1000 }}>
      <div>
        <div style={{ fontWeight: 800, fontSize: 20, color: T.ink }}>{t('wc_title')}</div>
        <div style={{ fontSize: 13, color: T.inkSoft, marginTop: 4 }}>{t('wc_subtitle')}</div>
      </div>

      {plan && !plan.enabled && (
        <div style={{ ...card, background: T.brassPale, borderColor: T.hairGold, fontSize: 14, color: T.ink }}>{t('wc_server_off')}</div>
      )}
      {plan && (
        <div style={{ fontSize: 12, color: T.inkSoft }}>
          {t('wc_rules').replace('{window}', plan.window).replace('{from}', plan.fromCheckIn).replace('{nights}', String(plan.minNights)).replace('{max}', String(plan.maxPerDay))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button style={btn} className="press focus-ring" onClick={() => go(addDays(from, -DAYS))} aria-label={t('wc_prev')}><ChevronLeft size={16} />{t('wc_prev')}</button>
        <button style={btn} className="press focus-ring" onClick={() => go(today)}>{t('wc_today')}</button>
        <button style={btn} className="press focus-ring" onClick={() => go(addDays(from, DAYS))} aria-label={t('wc_next')}>{t('wc_next')}<ChevronRight size={16} /></button>
        <button style={btn} className="press focus-ring" onClick={reload} disabled={loading}>{loading ? Spin : <RefreshCw size={14} />}{t('wc_refresh')}</button>
      </div>

      {err && <div role="alert" style={{ ...card, background: T.wineTint, color: T.wine, fontSize: 14 }}>{t('wc_error')}: {err}</div>}
      {loading && !plan && <div style={{ fontSize: 14, color: T.inkSoft }}>{t('wc_loading')}</div>}

      {plan && (
        <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 360 }}>
            <caption style={{ position: 'absolute', left: -9999 }}>{t('wc_title')}</caption>
            <thead>
              <tr>
                <th scope="col" style={th}>{t('wc_col_room')}</th>
                <th scope="col" style={th} className="hidden md:table-cell">{t('wc_col_type')}</th>
                <th scope="col" style={th}>{t('wc_col_guest')}</th>
                <th scope="col" style={th} className="hidden md:table-cell">{t('wc_col_stay')}</th>
                <th scope="col" style={th}>{t('wc_col_status')}</th>
                <th scope="col" style={th}>{t('wc_col_linen')}</th>
                <th scope="col" style={th}>{t('wc_col_actions')}</th>
              </tr>
            </thead>
            {plan.days.map(d => {
              const isToday = d.date === today;
              const empty = d.cleans.length === 0 && d.extras.length === 0 && d.skipped.length === 0;
              return (
                <tbody key={d.date}>
                  <tr>
                    <th colSpan={COLS} scope="colgroup" style={{ textAlign: 'left', padding: '10px', background: isToday ? T.brassPale : T.paper, color: T.ink, fontSize: 14, borderTop: `2px solid ${isToday ? T.brass : T.hair}`, borderBottom: `1px solid ${T.hair}` }}>
                      {dayLabel(d.date)}{isToday ? ` · ${t('wc_today')}` : ''}
                      <span style={{ fontWeight: 400, fontSize: 12, color: T.inkSoft, marginLeft: 8 }}>{d.dow === 0 ? t('wc_day_off') : t('wc_count').replace('{n}', String(d.cleans.length))}</span>
                    </th>
                  </tr>

                  {d.dow !== 0 && empty && (
                    <tr><td colSpan={COLS} style={{ ...td, color: T.inkSoft, fontSize: 13 }}>{t('wc_none')}</td></tr>
                  )}

                  {d.cleans.map(c => {
                    const k = `${c.room}:${d.date}`;
                    return [
                      <tr key={'c' + c.room}>
                        <td style={td}><span style={roomBadge(T.navy, T.brass)}>{c.room}</span></td>
                        <td style={td} className="hidden md:table-cell">{c.type}</td>
                        <td style={td}>{guestCell(c, true)}</td>
                        <td style={{ ...td, fontSize: 13 }} className="hidden md:table-cell">{c.guests} · {c.checkIn} → {c.checkOut}</td>
                        <td style={td}><span style={pill(T.navy, '#fff')}>{t('wc_st_weekly')}</span></td>
                        <td style={td}>{linenCell(c, d.date)}</td>
                        <td style={td}>
                          <div style={cellActions}>
                            <button className="press focus-ring" disabled={!!busy} onClick={() => trySkip(c.room, d.date)} style={{ ...btn, minHeight: 40, padding: '6px 10px', color: T.wine }}>
                              {busy === `skip:${c.room}:${d.date}` ? Spin : <Ban size={14} />}{t('wc_skip')}
                            </button>
                            <button className="press focus-ring" disabled={!!busy} aria-expanded={rowExtra === k}
                              onClick={() => { setRowExtra(rowExtra === k ? '' : k); setRowExtraDate(addDays(today, 1)); }}
                              style={{ ...btn, minHeight: 40, padding: '6px 10px', color: T.brassDeep }}>
                              <BrushCleaning size={14} />{t('wc_extra_row')}
                            </button>
                          </div>
                        </td>
                      </tr>,
                      rowExtra === k && (
                        <tr key={'cx' + c.room}>
                          <td colSpan={COLS} style={{ ...td, background: T.brassPale }}>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                              <label style={{ fontSize: 13, color: T.inkSoft }} htmlFor={`xd-${c.room}-${d.date}`}>{t('wc_extra_date').replace('{room}', c.room)}</label>
                              <input id={`xd-${c.room}-${d.date}`} type="date" min={today} value={rowExtraDate} onChange={e => setRowExtraDate(e.target.value)} style={{ ...field, minWidth: 150 }} />
                              <button className="press focus-ring" disabled={!!busy || !rowExtraDate || rowExtraDate < today} onClick={() => tryRowExtra(c.room)} style={{ ...btn, background: T.navy, color: '#fff', borderColor: T.navy }}>
                                {busy.startsWith('extra:') ? Spin : <Sparkles size={14} />}{t('wc_extra_confirm')}
                              </button>
                              <span style={{ fontSize: 12, color: T.inkSoft }}>{t('wc_extra_hint')}</span>
                            </div>
                          </td>
                        </tr>
                      ),
                    ];
                  })}

                  {d.extras.map(c => (
                    <tr key={'x' + c.room} style={{ background: T.brassPale }}>
                      <td style={td}><span style={roomBadge(T.brassDeep, '#fff')}>{c.room}</span></td>
                      <td style={td} className="hidden md:table-cell">{c.type}</td>
                      <td style={td}>{guestCell(c, true)}</td>
                      <td style={{ ...td, fontSize: 13 }} className="hidden md:table-cell">{c.checkIn ? `${c.guests} · ${c.checkIn} → ${c.checkOut}` : '—'}</td>
                      <td style={td}><span style={pill(T.brassDeep, '#fff')}>{t('wc_st_extra')}</span></td>
                      <td style={td}>{linenCell(c, d.date)}</td>
                      <td style={td}>
                        <button className="press focus-ring" disabled={!!busy} onClick={() => flag('extra', c.room, d.date, false)} style={{ ...btn, minHeight: 40, padding: '6px 10px' }}>
                          {busy === `extra:${c.room}:${d.date}` ? Spin : <X size={14} />}{t('wc_extra_remove')}
                        </button>
                      </td>
                    </tr>
                  ))}

                  {d.skipped.map(c => (
                    <tr key={'s' + c.room} style={{ background: T.wineTint }}>
                      <td style={td}><span style={roomBadge(T.wine, '#fff')}>{c.room}</span></td>
                      <td style={td} className="hidden md:table-cell">{c.type}</td>
                      <td style={td}>{guestCell(c, false)}</td>
                      <td style={{ ...td, fontSize: 13 }} className="hidden md:table-cell">{c.checkIn} → {c.checkOut}</td>
                      <td style={td}><span style={pill(T.wine, '#fff')}>{c.reason === 'guest_skip' ? t('wc_st_skip') : t('wc_st_overflow')}</span></td>
                      <td style={td}>—</td>
                      <td style={td}>
                        {c.reason === 'guest_skip' && (
                          <button className="press focus-ring" disabled={!!busy} onClick={() => flag('skip', c.room, d.date, false)} style={{ ...btn, minHeight: 40, padding: '6px 10px' }}>
                            {busy === `skip:${c.room}:${d.date}` ? Spin : <Undo2 size={14} />}{t('wc_unskip')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}

                  <tr>
                    <td colSpan={COLS} style={{ ...td, background: '#fff' }}>
                      {addFor === d.date ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div style={{ fontSize: 12, color: T.inkSoft }}>{t('wc_extra_hint')}</div>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <select aria-label={t('wc_extra_pick')} value={addRoom} onChange={e => setAddRoom(e.target.value)} style={{ ...field, flex: 1, minWidth: 160 }}>
                              <option value="">{t('wc_extra_pick')}</option>
                              {plan.rooms.filter(r => !d.extras.some(x => x.room === r.room)).map(r => <option key={r.room} value={r.room}>{r.room} · {r.type}</option>)}
                            </select>
                            <button className="press focus-ring" disabled={!addRoom || !!busy} onClick={() => tryAddExtra(d)} style={{ ...btn, background: T.navy, color: '#fff', borderColor: T.navy }}>
                              {busy.startsWith('extra:') ? Spin : <Sparkles size={14} />}{t('wc_extra_confirm')}
                            </button>
                            <button className="press focus-ring" onClick={() => { setAddFor(''); setAddRoom(''); }} style={btn}>{t('wc_extra_cancel')}</button>
                          </div>
                        </div>
                      ) : (
                        <button className="press focus-ring" onClick={() => { setAddFor(d.date); setAddRoom(''); }} style={{ ...btn, minHeight: 40, fontSize: 13 }}>
                          {t('wc_extra_add_other')}
                        </button>
                      )}
                    </td>
                  </tr>
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      <div style={{ fontSize: 12, color: T.inkSoft }}>{t('wc_footer')}</div>
    </div>
  );
}
