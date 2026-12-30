// Performance page rule: money actually received = sold, whatever the booking status says.
export interface LedgerRow { date: string; bookingId: string; guest: string; room: string; checkin: string; checkout: string; nights: number; net: number; status: string; conf?: string; note?: string }
export interface Stay { room: string; guest: string; checkin: string; checkout: string; channel: string; note?: string }
export interface Sale { room: string; checkin: string; sold: number; paidNights: number; net: number; status: string; channel: string }

const DAY = 86400000;
const t = (s: string) => Date.parse((s || '').slice(0, 10));
const span = (a: string, b: string) => Math.max(0, Math.round((t(b) - t(a)) / DAY)) || 0;
const tokens = (s: string) => s.toLowerCase().split(/[\s,\/()]+/).filter(x => x.length > 1);
const cancelled = (s: Stay) => /ยกเลิก|cancel/i.test(`${s.room} ${s.note || ''}`);

interface Share { key: string; guest: string; net: number; row: LedgerRow; single: boolean }

// A combined transfer lists each guest's own amount in the note: "Name(CODE) NET ฿123"
function split(row: LedgerRow): Share[] {
  const codes = (row.conf || '').split(',').map(x => x.trim()).filter(Boolean);
  if (new Set(codes).size <= 1) return [{ key: codes[0] || row.guest || row.bookingId, guest: row.guest, net: row.net, row, single: true }];
  const found = [...(row.note || '').matchAll(/([^|]+?)\(([\w-]+)\)\s*(?:NET\s*)?(-?)฿(-?[\d,.]+)(?:\+฿([\d,.]+))?/g)];
  const num = (s?: string) => Number((s || '0').replace(/,/g, ''));
  if (found.length) return found.map(m => ({ key: m[2], guest: m[1].trim(), net: (m[3] ? -1 : 1) * num(m[4]) + num(m[5]), row, single: false }));
  const names = row.guest.split(',');
  return codes.map((c, i) => ({ key: c, guest: (names[i] || '').trim(), net: row.net / codes.length, row, single: false }));
}

export function buildSales(rows: LedgerRow[], stays: Stay[]): Sale[] {
  const groups = new Map<string, Share[]>();
  rows.flatMap(split).forEach(s => groups.set(s.key, [...(groups.get(s.key) || []), s]));
  const used = new Set<Stay>();
  const sales: Sale[] = [];
  groups.forEach(list => {
    const net = list.reduce((a, s) => a + s.net, 0);
    if (net <= 0) return;
    const own = list.find(s => s.single);
    const ref = (own || list[0]).row;
    const names = tokens(list[0].guest);
    const dist = (s: Stay) => Math.abs(t(s.checkin) - t(ref.checkin));
    // Payout names can differ from the booking name (e.g. Booking.com), so fall back to same room + check-in.
    const stay = stays.filter(s => tokens(s.guest).some(x => names.includes(x)) && dist(s) <= 20 * DAY)
      .sort((a, b) => dist(a) - dist(b))[0]
      || (own && stays.find(s => !used.has(s) && !cancelled(s) && s.room.split(' ')[0] === own.row.room && dist(s) === 0));
    if (stay) used.add(stay);
    const live = stay && !cancelled(stay) && span(stay.checkin, stay.checkout) > 0;
    const checkin = live ? stay!.checkin : own ? own.row.checkin : stay?.checkin || ref.checkin;
    // The payout can cover more nights than the booking sheet recorded: trust the money.
    const paidSpan = Math.max(0, ...list.filter(x => x.single).map(x => span(x.row.checkin, x.row.checkout)));
    const total = live ? Math.max(span(stay!.checkin, stay!.checkout), paidSpan) : paidSpan || 30;
    // Monthly stays are paid in 30-night instalments: only count the months paid so far.
    const last = Math.max(...list.filter(s => s.net >= 1000).map(s => t(s.row.date)), t(checkin));
    const months = Math.max(1, Math.floor((last - t(checkin) + 2 * DAY) / (30 * DAY)) + 1);
    const paidNights = total <= 31 ? total : Math.min(total, months * 30);
    sales.push({
      room: (stay?.room || ref.room).split(/[ ,]/)[0], checkin, net, paidNights,
      // A paid cancellation counts as one room-night; its money is still spread as before.
      sold: live ? span(stay!.checkin, stay!.checkout) : stay ? 1 : paidNights, status: ref.status, channel: stay?.channel || '',
    });
  });
  // Real bookings with no money in yet still count as sold rooms; unpaid cancellations do not.
  stays.filter(s => !used.has(s) && !cancelled(s)).forEach(s => {
    const n = span(s.checkin, s.checkout);
    if (n) sales.push({ room: s.room.split(' ')[0], checkin: s.checkin, sold: n, paidNights: 0, net: 0, status: '', channel: s.channel });
  });
  return sales;
}
