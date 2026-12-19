import { useEffect, useState } from 'react';
import { Ban, ChevronLeft, ChevronRight, Loader2, RefreshCw, Shirt, Undo2 } from 'lucide-react';
import { T } from './theme';
import { useLang } from './LanguageContext';
import { getAuthToken } from './auth';

// หน้า "ทำความสะอาดรายสัปดาห์" (ผู้เช่ารายเดือน) — ดูแผนรายวัน + กดข้ามรอบ / เปลี่ยนผ้า
// คุยกับ hotel-line-bot ผ่าน /api/daily-summary?action=weekly-* (ตัวกลางบน Vercel, เฉพาะ role=admin — รวมไว้ที่เดียวเพราะแผน Hobby จำกัด 12 functions) — ผลเหมือนคำสั่ง LINE /skip /linen

type Item = { room: string; type?: string; guest: string; guests: string; checkIn: string; checkOut: string; linen: boolean; reason: 'guest_skip' | 'overflow' | null };
type Day = { date: string; dow: number; cleans: Item[]; skipped: Item[] };
type Plan = { enabled: boolean; window: string; fromCheckIn: string; minNights: number; maxPerDay: number; days: Day[] };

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

const card: React.CSSProperties = { background: T.card, border: `1px solid ${T.hair}`, borderRadius: 14, padding: 16 };
const btn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '8px 12px', fontSize: 14, borderRadius: 10, border: `1px solid ${T.hair}`, background: '#fff', color: T.ink, cursor: 'pointer' };

export default function WeeklyCleaning() {
  const { t, lang } = useLang();
  const [from, setFrom] = useState(bangkokToday);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');   // `${kind}:${room}:${date}`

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

  const flag = async (kind: 'skip' | 'linen', room: string, date: string, on: boolean) => {
    setBusy(`${kind}:${room}:${date}`); setErr('');
    try { await call('weekly-flag', { method: 'PUT', body: { kind, room, date, on } }); reload(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  };

  const dayLabel = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const Spin = <Loader2 size={14} className="animate-spin" />;
  const today = bangkokToday();

  return (
    <div className="p-4 md:p-8 f-thai" style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 820 }}>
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

      {plan?.days.map(d => {
        const isToday = d.date === today;
        return (
          <div key={d.date} style={{ ...card, borderColor: isToday ? T.brass : T.hair }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 700, fontSize: 16, color: T.ink }}>{dayLabel(d.date)}{isToday ? ` · ${t('wc_today')}` : ''}</div>
              <div style={{ fontSize: 12, color: T.inkSoft }}>{d.dow === 0 ? t('wc_day_off') : t('wc_count').replace('{n}', String(d.cleans.length))}</div>
            </div>

            {d.dow !== 0 && d.cleans.length === 0 && d.skipped.length === 0 && (
              <div style={{ fontSize: 13, color: T.inkSoft, marginTop: 8 }}>{t('wc_none')}</div>
            )}

            {d.cleans.map(c => {
              const kSkip = `skip:${c.room}:${d.date}`, kLinen = `linen:${c.room}:${d.date}`;
              return (
                <div key={c.room} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 10, padding: 10, borderRadius: 12, background: T.paper }}>
                  <div style={{ minWidth: 52, textAlign: 'center', padding: '8px 6px', borderRadius: 10, background: T.navy, color: T.brass, fontWeight: 800 }}>{c.room}</div>
                  <div style={{ flex: 1, minWidth: 150 }}>
                    <div style={{ fontWeight: 700, color: T.ink }}>{c.guest}</div>
                    <div style={{ fontSize: 12, color: T.inkSoft }}>{[c.type, c.guests, `${c.checkIn} → ${c.checkOut}`].filter(Boolean).join(' · ')}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="press focus-ring" disabled={!!busy} aria-pressed={c.linen}
                      onClick={() => flag('linen', c.room, d.date, !c.linen)}
                      style={{ ...btn, background: c.linen ? T.sageTint : '#fff', color: c.linen ? T.sage : T.ink, borderColor: c.linen ? T.sage : T.hair }}>
                      {busy === kLinen ? Spin : <Shirt size={14} />}{c.linen ? t('wc_linen_on') : t('wc_linen')}
                    </button>
                    <button className="press focus-ring" disabled={!!busy}
                      onClick={() => { if (window.confirm(t('wc_skip_confirm').replace('{room}', c.room))) flag('skip', c.room, d.date, true); }}
                      style={{ ...btn, color: T.wine }}>
                      {busy === kSkip ? Spin : <Ban size={14} />}{t('wc_skip')}
                    </button>
                  </div>
                </div>
              );
            })}

            {d.skipped.map(c => {
              const k = `skip:${c.room}:${d.date}`;
              return (
                <div key={c.room} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 10, padding: 10, borderRadius: 12, background: T.wineTint }}>
                  <div style={{ minWidth: 52, textAlign: 'center', padding: '8px 6px', borderRadius: 10, background: T.wine, color: '#fff', fontWeight: 800 }}>{c.room}</div>
                  <div style={{ flex: 1, minWidth: 150 }}>
                    <div style={{ fontWeight: 700, color: T.ink }}>{c.guest}</div>
                    <div style={{ fontSize: 12, color: T.wine }}>{c.reason === 'guest_skip' ? t('wc_skipped_guest') : t('wc_skipped_overflow')}</div>
                  </div>
                  {c.reason === 'guest_skip' && (
                    <button className="press focus-ring" disabled={!!busy} onClick={() => flag('skip', c.room, d.date, false)} style={btn}>
                      {busy === k ? Spin : <Undo2 size={14} />}{t('wc_unskip')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      <div style={{ fontSize: 12, color: T.inkSoft }}>{t('wc_footer')}</div>
    </div>
  );
}
