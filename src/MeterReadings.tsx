import { useEffect, useState } from 'react';
import { Check, ClipboardCopy, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { T } from './theme';
import { useLang } from './LanguageContext';
import { getAuthToken } from './auth';

// แท็บ "ค่าไฟ" ในเมนูแม่บ้าน — กรอกเลขมิเตอร์ (เช็คอิน / สิ้นเดือน / เช็คเอาท์) ดูยอด ฿/หน่วย และคัดลอกข้อความไปส่งคำขอใน Airbnb Resolution Center
// คุยกับ hotel-line-bot ผ่าน /api/daily-summary?action=meter-* (admin + employee) · ไม่ลงบิลรายแขกใน Apartmentery

type Kind = 'checkin' | 'month' | 'checkout';
type Reading = { type: Kind; date: string; value: number; billed: boolean };
type Segment = { from: string; to: string; fromValue: number; toValue: number; units: number; amount: number; billed: boolean; endType: Kind; ok: boolean; text: string };
type Stay = { room: string; type: string; guest: string; guests: string; checkIn: string; checkOut: string; readings: Reading[]; segments: Segment[]; today: { type: Kind; done: boolean }[] };
type Data = { rate: number; today: string; stays: Stay[] };

async function call(action: 'meter-stays' | 'meter-reading', init?: { method?: string; body?: unknown }) {
  const res = await fetch(`/api/daily-summary?action=${action}`, {
    method: init?.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok || data.ok === false || data.error) throw new Error(String(data.error || `HTTP ${res.status}`));
  return data as Record<string, unknown>;
}

const baht = (n: number) => '฿' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });

const card: React.CSSProperties = { background: T.card, border: `1px solid ${T.hair}`, borderRadius: 14, padding: 16 };
const btn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, padding: '8px 12px', fontSize: 14, borderRadius: 10, border: `1px solid ${T.hair}`, background: '#fff', color: T.ink, cursor: 'pointer' };
const field: React.CSSProperties = { fontSize: 15, padding: '10px 12px', border: `1px solid ${T.hair}`, borderRadius: 10, minHeight: 44, background: '#fff', color: T.ink };

export default function MeterReadings() {
  const { t } = useLang();
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [tick, setTick] = useState(0);
  const [copied, setCopied] = useState('');
  // ฟอร์มเพิ่มเลขต่อ stay (key = room|checkIn)
  const [form, setForm] = useState<Record<string, { type: Kind; date: string; value: string }>>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      try { const d = await call('meter-stays') as unknown as Data; if (alive) { setData(d); setErr(''); } }
      catch (e) { if (alive) setErr((e as Error).message); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [tick]);
  const reload = () => { setLoading(true); setTick(n => n + 1); };

  const act = async (key: string, body: Record<string, unknown>) => {
    setBusy(key); setErr('');
    try { await call('meter-reading', { method: 'PUT', body }); reload(); return true; }
    catch (e) { setErr((e as Error).message); return false; }
    finally { setBusy(''); }
  };
  const errText = (code: string) => code === 'lower_than_previous' ? t('mt_err_lower') : code;
  const typeLabel = (k: Kind) => t(k === 'checkin' ? 'mt_type_checkin' : k === 'month' ? 'mt_type_month' : 'mt_type_checkout');
  const Spin = <Loader2 size={14} className="animate-spin" />;

  const copy = async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(''), 2000); } catch { window.prompt(t('mt_copy'), text); }
  };

  return (
    <div className="p-4 md:p-8 f-thai" style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 820 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 800, fontSize: 20, color: T.ink }}>{t('mt_title')}</div>
        <div style={{ fontSize: 13, color: T.inkSoft }}>{data ? t('mt_rate').replace('{rate}', String(data.rate)) : ''}</div>
      </div>
      <div><button style={btn} className="press focus-ring" onClick={reload} disabled={loading}>{loading ? Spin : <RefreshCw size={14} />}{t('wc_refresh')}</button></div>

      {err && <div role="alert" style={{ ...card, background: T.wineTint, color: T.wine, fontSize: 14 }}>{t('wc_error')}: {errText(err)}</div>}
      {loading && !data && <div style={{ fontSize: 14, color: T.inkSoft }}>{t('wc_loading')}</div>}
      {data && data.stays.length === 0 && <div style={{ ...card, fontSize: 14, color: T.inkSoft }}>{t('mt_empty')}</div>}

      {data?.stays.map(s => {
        const k = `${s.room}|${s.checkIn}`;
        const f = form[k] || { type: (s.readings.length === 0 ? 'checkin' : 'month') as Kind, date: data.today, value: '' };
        const set = (patch: Partial<typeof f>) => setForm(prev => ({ ...prev, [k]: { ...f, ...patch } }));
        const due = s.today.filter(x => !x.done);
        return (
          <div key={k} style={card}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ minWidth: 52, textAlign: 'center', padding: '8px 6px', borderRadius: 10, background: T.navy, color: T.brass, fontWeight: 800 }}>{s.room}</div>
              <div style={{ flex: 1, minWidth: 160 }}>
                <div style={{ fontWeight: 700, color: T.ink }}>{s.guest}</div>
                <div style={{ fontSize: 12, color: T.inkSoft }}>{[s.type, s.guests, `${s.checkIn} → ${s.checkOut}`].filter(Boolean).join(' · ')}</div>
              </div>
            </div>

            {due.length > 0 && (
              <div style={{ marginTop: 10, padding: 10, borderRadius: 10, background: T.brassPale, color: T.ink, fontSize: 14, fontWeight: 700 }}>
                {t('mt_due_today').replace('{what}', due.map(x => typeLabel(x.type)).join(', '))}
              </div>
            )}

            {s.readings.length === 0
              ? <div style={{ marginTop: 10, fontSize: 13, color: T.inkSoft }}>{t('mt_no_readings')}</div>
              : (
                <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {s.readings.map(r => (
                    <div key={r.type + r.date} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px', borderRadius: 10, background: T.paper, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, minWidth: 78 }}>{typeLabel(r.type)}</span>
                      <span style={{ color: T.inkSoft, minWidth: 92 }}>{r.date}</span>
                      <span style={{ fontWeight: 800, flex: 1 }}>{r.value.toLocaleString('en-US')}</span>
                      <button className="press focus-ring" aria-label={t('mt_remove')} disabled={!!busy}
                        onClick={() => { if (window.confirm(t('mt_confirm_remove'))) act(`rm:${k}:${r.type}:${r.date}`, { op: 'remove', room: s.room, checkIn: s.checkIn, type: r.type, date: r.date }); }}
                        style={{ ...btn, minHeight: 40, padding: '6px 10px', color: T.wine }}>
                        {busy === `rm:${k}:${r.type}:${r.date}` ? Spin : <Trash2 size={14} />}
                      </button>
                    </div>
                  ))}
                </div>
              )}

            {s.segments.map(g => {
              const ck = `${k}:${g.to}`;
              return (
                <div key={ck} style={{ marginTop: 10, padding: 10, borderRadius: 12, background: g.billed ? T.sageTint : T.brassPale }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
                    <div style={{ fontSize: 13, color: T.inkSoft }}>{g.from} → {g.to}</div>
                    <div style={{ fontWeight: 800, color: T.ink }}>{g.ok ? `${t('mt_units').replace('{n}', String(g.units))} · ${baht(g.amount)}` : t('mt_err_lower')}</div>
                  </div>
                  {g.ok && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginTop: 8 }}>
                      <button className="press focus-ring" onClick={() => copy(ck, g.text)} style={btn}>
                        {copied === ck ? <Check size={14} /> : <ClipboardCopy size={14} />}{copied === ck ? t('mt_copied') : t('mt_copy')}
                      </button>
                      <button className="press focus-ring" disabled={!!busy} aria-pressed={g.billed}
                        onClick={() => act(`bl:${ck}`, { op: 'billed', room: s.room, checkIn: s.checkIn, type: g.endType, date: g.to, billed: !g.billed })}
                        style={{ ...btn, background: g.billed ? '#fff' : T.navy, color: g.billed ? T.sage : '#fff', borderColor: g.billed ? T.sage : T.navy }}>
                        {busy === `bl:${ck}` ? Spin : <Check size={14} />}{g.billed ? t('mt_billed') : t('mt_mark_billed')}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select aria-label={t('mt_type')} value={f.type} onChange={e => set({ type: e.target.value as Kind })} style={{ ...field, minWidth: 120 }}>
                {(['checkin', 'month', 'checkout'] as Kind[]).map(x => <option key={x} value={x}>{typeLabel(x)}</option>)}
              </select>
              <input aria-label={t('mt_date')} type="date" value={f.date} onChange={e => set({ date: e.target.value })} style={{ ...field, minWidth: 150 }} />
              <input aria-label={t('mt_value')} type="number" inputMode="numeric" min={0} step={1} placeholder={t('mt_value')} value={f.value} onChange={e => set({ value: e.target.value })} style={{ ...field, flex: 1, minWidth: 110 }} />
              <button className="press focus-ring" disabled={!!busy || f.value === '' || !f.date}
                onClick={async () => { if (await act(`add:${k}`, { op: 'add', room: s.room, checkIn: s.checkIn, type: f.type, date: f.date, value: Number(f.value) })) set({ value: '' }); }}
                style={{ ...btn, background: T.navy, color: '#fff', borderColor: T.navy }}>
                {busy === `add:${k}` ? Spin : null}{t('mt_add')}
              </button>
            </div>
          </div>
        );
      })}
      <div style={{ fontSize: 12, color: T.inkSoft }}>{t('mt_hint')}</div>
    </div>
  );
}
