// /api/weekly-cleaning — Vercel serverless: relay สำหรับหน้า "ทำความสะอาดรายสัปดาห์" ของผู้เช่ารายเดือน
// ตรวจ session token และอนุญาตเฉพาะ role=admin ก่อนส่งต่อไปยัง hotel-line-bot (LINE_BOT_ADMIN_TOKEN อยู่ฝั่งเซิร์ฟเวอร์เท่านั้น)
//
// GET /api/weekly-cleaning?action=plan&from=YYYY-MM-DD&days=7
// PUT /api/weekly-cleaning?action=flag     body: { kind:'skip'|'linen', room:'204', date:'YYYY-MM-DD', on:boolean }
import { verifyToken } from '../lib/session.js';

const BOT = (process.env.LINE_BOT_URL || '').replace(/\/$/, '');
const BOT_TOKEN = process.env.LINE_BOT_ADMIN_TOKEN || '';
const SECRET = process.env.SESSION_SECRET || '';
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Render แผน free ตื่นช้า (30-60 วิ) — ขอเวลาเพิ่ม
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!BOT || !BOT_TOKEN || !SECRET) { res.status(500).json({ ok: false, error: 'server_not_configured' }); return; }

  const auth = String(req.headers.authorization || '');
  const user = verifyToken(auth.startsWith('Bearer ') ? auth.slice(7) : '', SECRET);
  if (!user) { res.status(401).json({ ok: false, error: 'unauthorized' }); return; }
  if (user.role !== 'admin') { res.status(403).json({ ok: false, error: 'forbidden' }); return; }

  const action = String((req.query && req.query.action) || '');
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body && typeof body === 'object' ? body : {};

  let path, method, payload;
  if (action === 'plan' && req.method === 'GET') {
    const from = String((req.query && req.query.from) || '');
    const days = Math.min(Math.max(parseInt(String((req.query && req.query.days) || '7'), 10) || 7, 1), 14);
    path = '/api/weekly-cleaning/plan?days=' + days + (ISO.test(from) ? '&from=' + from : ''); method = 'GET';
  } else if (action === 'flag' && req.method === 'PUT') {
    const kind = body.kind === 'linen' ? 'linen' : body.kind === 'skip' ? 'skip' : '';
    const room = String(body.room || '');
    const date = String(body.date || '');
    if (!kind || !/^\d{3}$/.test(room) || !ISO.test(date)) { res.status(400).json({ ok: false, error: 'bad_request' }); return; }
    path = '/api/weekly-cleaning/flag'; method = 'PUT';
    payload = { kind, room, date, on: body.on !== false };            // ส่งเฉพาะฟิลด์ที่รู้จัก (บอทตรวจซ้ำอีกชั้น)
  } else { res.status(400).json({ ok: false, error: 'bad_request' }); return; }

  try {
    const r = await fetch(BOT + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-admin-token': BOT_TOKEN },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(55000),
    });
    const text = await r.text();
    // บอทตอบไม่ใช่ JSON (เช่น 404 เมื่อบอทยังเป็นเวอร์ชันเก่า) → ส่ง error ที่อ่านรู้เรื่องกลับไปให้หน้าเว็บ
    try { res.status(r.status).json(JSON.parse(text)); } catch { res.status(r.status).json({ ok: false, error: 'bot_http_' + r.status }); }
  } catch {
    res.status(502).json({ ok: false, error: 'bot_unreachable' });
  }
}
