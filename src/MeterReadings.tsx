import { useEffect, useState } from 'react';
import { Camera, Check, ClipboardCopy, Image as ImageIcon, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { T } from './theme';
import { useLang } from './LanguageContext';
import { getAuthToken } from './auth';

// แท็บ "ค่าไฟ" ในเมนูแม่บ้าน — กรอกเลขมิเตอร์ (เช็คอิน / สิ้นเดือน / เช็คเอาท์) ดูยอด ฿/หน่วย และคัดลอกข้อความไปส่งคำขอใน Airbnb Resolution Center
// คุยกับ hotel-line-bot ผ่าน /api/daily-summary?action=meter-* (admin + employee) · ไม่ลงบิลรายแขกใน Apartmentery

type Kind = 'checkin' | 'month' | 'checkout';
type Reading = { type: Kind; date: string; value: number; billed: boolean; photo?: boolean; src?: string };
type Segment = { from: string; to: string; fromValue: number; toValue: number; units: number; amount: number; billed: boolean; endType: Kind; ok: boolean; text: string };
type Stay = { room: string; type: string; guest: string; guests: string; checkIn: string; checkOut: string; readings: Reading[]; segments: Segment[]; today: { type: Kind; done: boolean }[] };
type Form = { type: Kind; date: string; value: string; image?: string; ai?: 'ok' | 'check' | 'fail' };
type Data = { rate: number; today: string; stays: Stay[] };

async function call(action: 'meter-stays' | 'meter-reading' | 'meter-photo' | 'meter-read', init?: { method?: string; body?: unknown; query?: Record<string, string> }) {
  const qs = new URLSearchParams({ action, ...init?.query });
  const res = await fetch(`/api/daily-summary?${qs}`, {
    method: init?.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok || data.ok === false || data.error) throw new Error(String(data.error || `HTTP ${res.status}`));
  return data as Record<string, unknown>;
}

// วันที่-เวลาที่ถ่าย (เวลาไทย) จากไฟล์รูป — รูปจากกล้องจะได้เวลาตอนกดถ่าย
function stampText(ms: number) {
  return new Date(ms || Date.now()).toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' }).slice(0, 16);
}

// ย่อรูปจากกล้องมือถือให้เหลือด้านยาว 1280px (JPEG) ก่อนส่ง — คืน base64 ไม่มี prefix
async function shrinkPhoto(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  // ประทับวันที่-เวลามุมขวาล่าง พื้นหลังทึบให้อ่านออกทุกสภาพแสง
  const text = stampText(file.lastModified);
  const size = Math.max(14, Math.round(Math.max(canvas.width, canvas.height) / 36));
  const pad = Math.round(size / 3);
  ctx.font = `bold ${size}px sans-serif`;
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + pad * 2, h = size + pad * 2;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(canvas.width - w - pad, canvas.height - h - pad, w, h);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, canvas.width - w, canvas.height - pad - h / 2);
  return canvas.toDataURL('image/jpeg', 0.75).split(',')[1];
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
  const [form, setForm] = useState<Record<string, Form>>({});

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
  const errText = (code: string) => code === 'lower_than_previous' ? t('mt_err_lower') : code === 'photo_not_found' ? t('mt_err_photo') : code;
  const [viewer, setViewer] = useState('');
  const [viewerName, setViewerName] = useState('meter.jpg');

  // ถ่ายก่อน → AI อ่านเลขมาเติมในช่อง (ยังไม่บันทึกจนกว่าจะกดบันทึก)
  const scan = async (k: string, base: Form, file?: File) => {
    if (!file) return;
    setBusy(`sc:${k}`); setErr('');
    const patch = (p: Partial<Form>) => setForm(prev => ({ ...prev, [k]: { ...(prev[k] || base), ...p } }));
    try {
      const image = await shrinkPhoto(file);
      patch({ image, value: '', ai: undefined });
      try {
        const r = await call('meter-read', { method: 'POST', body: { image } });
        if (typeof r.value === 'number') patch({ value: String(r.value), ai: r.confidence === 'high' ? 'ok' : 'check' });
        else patch({ ai: 'fail' });
      } catch { patch({ ai: 'fail' }); }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  };
  const view = async (key: string, query: Record<string, string>) => {
    setBusy(key); setErr('');
    try {
      const image = String((await call('meter-photo', { query })).image);
      setViewerName(['meter', query.room, query.type, query.date].filter(Boolean).join('-').replace(/[^A-Za-z0-9_-]/g, '') + '.jpg');
      setViewer('data:image/jpeg;base64,' + image);
    }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  };
  // บันทึกรูปลงเครื่อง — <a download> กับ data URL ใช้ไม่ได้บน iPhone (Safari เมินคำสั่ง download) จึงแปลงเป็นไฟล์จริง:
  // มือถือ → แผ่นแชร์ (บันทึกรูป/ลงไฟล์) · เดสก์ท็อป/Android → ดาวน์โหลดผ่าน blob · ล้มเหลวทั้งคู่ → เปิดรูปในแท็บใหม่ให้กดค้างบันทึก
  const savePhoto = async () => {
    let file: File;
    try {
      const bin = atob(viewer.slice(viewer.indexOf(',') + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      file = new File([bytes.buffer as ArrayBuffer], viewerName, { type: 'image/jpeg' });
    } catch { window.open(viewer, '_blank'); return; }
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    if (navigator.maxTouchPoints > 0 && nav.canShare && nav.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: file.name }); return; }
      catch (e) { if ((e as Error).name === 'AbortError') return; }   // ผู้ใช้กดยกเลิก = ไม่ต้องทำต่อ
    }
    try {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url; a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    } catch { window.open(viewer, '_blank'); }
  };
  const typeLabel = (k: Kind) => t(k === 'checkin' ? 'mt_type_checkin' : k === 'month' ? 'mt_type_month' : 'mt_type_checkout');
  const Spin = <Loader2 size={14} className="animate-spin" />;

  const copy = async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(''), 2000); } catch { window.prompt(t('mt_copy'), text); }
  };

  // ห้องที่ยังต้องจดวันนี้ขึ้นบนสุด (ลำดับเดิมภายในกลุ่ม)
  const isDue = (s: Stay) => s.today.some(x => !x.done);
  const stays = data ? [...data.stays].sort((a, b) => Number(isDue(b)) - Number(isDue(a))) : [];
  const todayStays = stays.filter(s => s.today.length > 0);
  const stayId = (s: Stay) => `meter-${s.room}-${s.checkIn}`;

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

      {todayStays.length > 0 && (() => {
        const left = todayStays.filter(isDue).length;
        return (
          <div role="status" style={{ ...card, background: left ? T.wineTint : T.sageTint, border: `2px solid ${left ? T.wine : T.sage}` }}>
            <div style={{ fontWeight: 800, fontSize: 17, color: left ? T.wine : T.sage }}>
              {left ? t('mt_today_left').replace('{n}', String(left)) : t('mt_today_done')}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              {todayStays.map(s => (
                <button key={stayId(s)} className="press focus-ring"
                  onClick={() => document.getElementById(stayId(s))?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  style={{ ...btn, minWidth: 72, fontSize: 18, fontWeight: 800, background: isDue(s) ? T.wine : '#fff', color: isDue(s) ? '#fff' : T.sage, borderColor: isDue(s) ? T.wine : T.sage }}>
                  {!isDue(s) && <Check size={16} />}{s.room}
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      {stays.map(s => {
        const k = `${s.room}|${s.checkIn}`;
        const f: Form = form[k] || { type: (s.readings.length === 0 ? 'checkin' : 'month') as Kind, date: data!.today, value: '' };
        const set = (patch: Partial<typeof f>) => setForm(prev => ({ ...prev, [k]: { ...f, ...patch } }));
        const due = s.today.filter(x => !x.done);
        return (
          <div key={k} id={stayId(s)} style={{ ...card, scrollMarginTop: 16, ...(due.length > 0 ? { border: `3px solid ${T.wine}` } : {}) }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ minWidth: 52, textAlign: 'center', padding: '8px 6px', borderRadius: 10, background: due.length > 0 ? T.wine : T.navy, color: due.length > 0 ? '#fff' : T.brass, fontWeight: 800, fontSize: due.length > 0 ? 20 : undefined }}>{s.room}</div>
              <div style={{ flex: 1, minWidth: 160 }}>
                <div style={{ fontWeight: 700, color: T.ink }}>{s.guest}</div>
                <div style={{ fontSize: 12, color: T.inkSoft }}>{[s.type, s.guests, `${s.checkIn} → ${s.checkOut}`].filter(Boolean).join(' · ')}</div>
              </div>
            </div>

            {due.length > 0 && (
              <div style={{ marginTop: 10, padding: 10, borderRadius: 10, background: T.wine, color: '#fff', fontSize: 15, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Camera size={18} />
                {t('mt_due_today').replace('{what}', due.map(x => typeLabel(x.type)).join(', '))}
              </div>
            )}

            {s.readings.length === 0
              ? <div style={{ marginTop: 10, fontSize: 13, color: T.inkSoft }}>{t('mt_no_readings')}</div>
              : (
                <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {s.readings.map(r => (
                    <div key={r.type + r.date} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px', borderRadius: 10, background: T.paper, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, minWidth: 78 }}>{typeLabel(r.type)}{r.src === 'apartmentery' && <span title={t('mt_src_apt_hint')} style={{ marginLeft: 6, padding: '1px 8px', borderRadius: 999, background: T.paper, border: `1px solid ${T.hair}`, color: T.inkSoft, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>{t('mt_src_apt')}</span>}</span>
                      <span style={{ color: T.inkSoft, minWidth: 92 }}>{r.date}</span>
                      <span style={{ fontWeight: 800, flex: 1 }}>{r.value.toLocaleString('en-US')}</span>
                      {r.photo && (
                        <button className="press focus-ring" aria-label={t('mt_view_photo')} disabled={!!busy} style={{ ...btn, minHeight: 40, padding: '6px 10px', color: T.sage }}
                          onClick={() => view(`vw:${k}:${r.type}:${r.date}`, { room: s.room, checkIn: s.checkIn, type: r.type, date: r.date })}>
                          {busy === `vw:${k}:${r.type}:${r.date}` ? Spin : <ImageIcon size={14} />}
                        </button>
                      )}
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

            <label className="press focus-ring" style={{ ...btn, marginTop: 12, width: '100%', background: due.length > 0 ? T.wine : T.brassPale, color: due.length > 0 ? '#fff' : T.ink, fontWeight: 700, opacity: busy ? 0.6 : 1 }}>
              {busy === `sc:${k}` ? Spin : <Camera size={16} />}{busy === `sc:${k}` ? t('mt_reading') : t('mt_take_photo')}
              <input type="file" accept="image/*" hidden disabled={!!busy}
                onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; scan(k, f, file); }} />
            </label>
            {f.image && (
              <div style={{ marginTop: 8 }}>
                <img src={`data:image/jpeg;base64,${f.image}`} alt={t('mt_view_photo')} onClick={() => { setViewerName('meter.jpg'); setViewer(`data:image/jpeg;base64,${f.image}`); }} style={{ width: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 10, cursor: 'zoom-in' }} />
                {f.ai && <div role="status" style={{ marginTop: 6, fontSize: 13, fontWeight: 700, color: f.ai === 'ok' ? T.sage : T.wine }}>{t(f.ai === 'ok' ? 'mt_ai_ok' : f.ai === 'check' ? 'mt_ai_check' : 'mt_ai_fail')}</div>}
              </div>
            )}

            <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select aria-label={t('mt_type')} value={f.type} onChange={e => set({ type: e.target.value as Kind })} style={{ ...field, minWidth: 120 }}>
                {(['checkin', 'month', 'checkout'] as Kind[]).map(x => <option key={x} value={x}>{typeLabel(x)}</option>)}
              </select>
              <input aria-label={t('mt_date')} type="date" value={f.date} onChange={e => set({ date: e.target.value })} style={{ ...field, minWidth: 150 }} />
              <input aria-label={t('mt_value')} type="number" inputMode="numeric" min={0} step={1} placeholder={t('mt_value')} value={f.value} onChange={e => set({ value: e.target.value })} style={{ ...field, flex: 1, minWidth: 110 }} />
              <button className="press focus-ring" disabled={!!busy || f.value === '' || !f.date}
                onClick={async () => {
                  const target = { room: s.room, checkIn: s.checkIn, type: f.type, date: f.date };
                  if (!await act(`add:${k}`, { ...target, op: 'add', value: Number(f.value) })) return;
                  set({ value: '', image: undefined, ai: undefined });
                  if (f.image) await act(`add:${k}`, { ...target, op: 'photo', image: f.image });
                }}
                style={{ ...btn, background: T.navy, color: '#fff', borderColor: T.navy }}>
                {busy === `add:${k}` ? Spin : null}{t('mt_add')}
              </button>
            </div>
          </div>
        );
      })}
      <div style={{ fontSize: 12, color: T.inkSoft }}>{t('mt_hint')}</div>

      {viewer && (
        <div role="dialog" aria-modal="true" onClick={() => setViewer('')} style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(0,0,0,.85)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 16 }}>
          <img src={viewer} alt={t('mt_view_photo')} style={{ maxWidth: '100%', maxHeight: '80vh', borderRadius: 10 }} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btn} onClick={e => { e.stopPropagation(); savePhoto(); }}>{t('mt_download')}</button>
            <button style={btn} onClick={() => setViewer('')}>{t('mt_close')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
