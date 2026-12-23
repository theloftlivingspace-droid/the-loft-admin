// /api/daily-summary — Vercel serverless: relay for the "สรุปประจำวัน" settings page.
// ต่างจาก /api/maid-note: ตรวจ session token และอนุญาตเฉพาะ role=admin ก่อนส่งต่อไปยัง hotel-line-bot
// (LINE_BOT_ADMIN_TOKEN อยู่ฝั่งเซิร์ฟเวอร์เท่านั้น)
//
// GET  /api/daily-summary?action=settings
// PUT  /api/daily-summary?action=settings     body: { morning:{enabled,time}, evening:{enabled,time,onlyWhenFlagged} }
// GET  /api/daily-summary?action=history&days=14
// POST /api/daily-summary?action=run          body: { kind:'morning'|'evening', dryRun?:boolean }   (dryRun=false → ส่งทดสอบเข้า LINE แอดมินทันที)
//
// รวมหน้า "ทำความสะอาดรายสัปดาห์" (ผู้เช่ารายเดือน) ไว้ที่นี่ด้วย เพราะแผน Vercel Hobby จำกัด 12 Serverless Functions — เพิ่มไฟล์ใหม่ไม่ได้
// GET /api/daily-summary?action=weekly-plan&from=YYYY-MM-DD&days=7
// GET /api/daily-summary?action=meter-stays  ·  PUT /api/daily-summary?action=meter-reading  (ค่าไฟรายเดือน — เลขมิเตอร์; admin + employee)
// GET /api/daily-summary?action=meter-photo&room&checkIn&type&date  (รูปมิเตอร์; อัปโหลดใช้ meter-reading op=photo)
// POST /api/daily-summary?action=meter-read   body: { image }  (AI อ่านเลขจากรูป ไม่บันทึก)
// PUT /api/daily-summary?action=weekly-flag   body: { kind:'skip'|'linen'|'extra', room:'204', date:'YYYY-MM-DD', on:boolean }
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

  const action = String((req.query && req.query.action) || '');
  // หน้า "ทำความสะอาดรายสัปดาห์" (weekly-*) ใช้ได้ทั้ง admin และ employee · action อื่น (ตั้งค่า/ส่งสรุปประจำวัน) เฉพาะ admin
  const isWeekly = action === 'weekly-plan' || action === 'weekly-flag' || action === 'meter-stays' || action === 'meter-reading' || action === 'meter-photo' || action === 'meter-read';
  if (user.role !== 'admin' && !(isWeekly && user.role === 'employee')) { res.status(403).json({ ok: false, error: 'forbidden' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body && typeof body === 'object' ? body : {};

  let path, method, payload;
  if (action === 'settings' && req.method === 'GET') { path = '/api/daily-summary/settings'; method = 'GET'; }
  else if (action === 'settings' && req.method === 'PUT') {
    path = '/api/daily-summary/settings'; method = 'PUT';
    payload = { morning: body.morning, evening: body.evening };           // ส่งเฉพาะฟิลด์ที่รู้จัก (บอทตรวจรูปแบบซ้ำอีกชั้น)
  }
  else if (action === 'history' && req.method === 'GET') {
    const days = Math.min(Math.max(parseInt(String((req.query && req.query.days) || '14'), 10) || 14, 1), 30);
    path = '/api/daily-summary/history?days=' + days; method = 'GET';
  }
  else if (action === 'run' && req.method === 'POST') {
    const kind = body.kind === 'morning' ? 'morning' : 'evening';
    path = '/api/daily-summary/run'; method = 'POST';
    // dryRun=false = ส่งทดสอบจริง (force) เข้า LINE แอดมิน; ค่าอื่นทั้งหมด = ดูตัวอย่างเฉยๆ
    payload = body.dryRun === false ? { kind, dryRun: false, force: true } : { kind, dryRun: true };
  }
  else if (action === 'weekly-plan' && req.method === 'GET') {
    const from = String((req.query && req.query.from) || '');
    const days = Math.min(Math.max(parseInt(String((req.query && req.query.days) || '7'), 10) || 7, 1), 14);
    path = '/api/weekly-cleaning/plan?days=' + days + (ISO.test(from) ? '&from=' + from : ''); method = 'GET';
  }
  else if (action === 'weekly-flag' && req.method === 'PUT') {
    const kind = body.kind === 'linen' ? 'linen' : body.kind === 'skip' ? 'skip' : body.kind === 'extra' ? 'extra' : '';
    const room = String(body.room || '');
    const date = String(body.date || '');
    if (!kind || !/^\d{3}$/.test(room) || !ISO.test(date)) { res.status(400).json({ ok: false, error: 'bad_request' }); return; }
    path = '/api/weekly-cleaning/flag'; method = 'PUT';
    payload = { kind, room, date, on: body.on !== false };            // ส่งเฉพาะฟิลด์ที่รู้จัก (บอทตรวจซ้ำอีกชั้น)
  }
  else if (action === 'meter-stays' && req.method === 'GET') {
    path = '/api/meter/stays'; method = 'GET';
  }
  else if (action === 'meter-read' && req.method === 'POST') {
    if (typeof body.image !== 'string' || body.image.length > 800000) { res.status(400).json({ ok: false, error: 'bad_image' }); return; }
    path = '/api/meter/read'; method = 'POST'; payload = { image: body.image };
  }
  else if (action === 'meter-photo' && req.method === 'GET') {
    const q = req.query || {};
    path = '/api/meter/photo?' + new URLSearchParams({ room: String(q.room || ''), checkIn: String(q.checkIn || ''), type: String(q.type || ''), date: String(q.date || '') }); method = 'GET';
  }
  else if (action === 'meter-reading' && req.method === 'PUT') {
    const op = ['add', 'remove', 'billed', 'photo'].includes(body.op) ? body.op : '';
    const type = ['checkin', 'month', 'checkout'].includes(body.type) ? body.type : '';
    const room = String(body.room || ''), checkIn = String(body.checkIn || ''), date = String(body.date || '');
    if (!op || !type || !/^\d{3}$/.test(room) || !ISO.test(checkIn) || !ISO.test(date)) { res.status(400).json({ ok: false, error: 'bad_request' }); return; }
    payload = { op, room, checkIn, type, date };
    if (op === 'add') {
      const value = Number(body.value);
      if (!Number.isInteger(value) || value < 0 || value > 9999999) { res.status(400).json({ ok: false, error: 'bad_value' }); return; }
      payload.value = value;
    }
    if (op === 'photo') {
      if (typeof body.image !== 'string' || body.image.length > 800000) { res.status(400).json({ ok: false, error: 'bad_image' }); return; }
      payload.image = body.image;
    }
    if (op === 'billed') payload.billed = body.billed !== false;
    path = '/api/meter/reading'; method = 'PUT';
  }
  else { res.status(400).json({ ok: false, error: 'bad_request' }); return; }

  try {
    const r = await fetch(BOT + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-admin-token': BOT_TOKEN },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(55000),
    });
    const text = await r.text();
    // บอทตอบไม่ใช่ JSON (เช่น 404 "Cannot GET" เมื่อบอทยังเป็นเวอร์ชันเก่า) → ส่ง error ที่อ่านรู้เรื่องกลับไปให้หน้าเว็บ
    try { res.status(r.status).json(JSON.parse(text)); } catch { res.status(r.status).json({ ok: false, error: 'bot_http_' + r.status }); }
  } catch (e) {
    res.status(502).json({ ok: false, error: 'bot_unreachable' });
  }
}
