import { useState, useEffect, useRef } from 'react';
import BookingInvoiceTodo, { type BookingInvoiceTodoHandle } from './BookingInvoiceTodo';
import CheckInOut, { type CheckInOutHandle } from './CheckInOut';
import StockParking from './StockParking';
import UserManagement from './UserManagement';
import RevenueDashboard from './RevenueDashboard';
import PerformanceDashboard from './PerformanceDashboard';
import CalendarView from './CalendarView';
import RepairList from './RepairList';
import DailySummary from './DailySummary';
import WeeklyCleaning from './WeeklyCleaning';
import AiAssistant from './AiAssistant';
import { useLang } from './LanguageContext';
import { setAuthToken } from './auth';
import { sbGet, sbInsert, sbUpsert } from './api';
import { T, fontImports } from './theme';
import loftLogo from './assets/brand/loft-logo.png';
import { LayoutGrid, ClipboardList, Building2, Package, Car, Users2, Bell, BellRing, MoreHorizontal, TrendingUp, BarChart3, Receipt, AlertCircle, CalendarDays, Flag, Wrench, Sparkles, BrushCleaning } from 'lucide-react';
import { subscribeToPush, setForegroundBadge, getPushPermissionState } from './push';

// ─── Config ───────────────────────────────────────────────────────────────────
// Local (device-timezone) date as YYYY-MM-DD — NOT new Date().toISOString(),
// which returns the UTC date and rolls over to "tomorrow" a full 7 hours
// early in Bangkok (UTC+7): e.g. at 03:44 local on Aug 24 it still reads
// Aug 23 in UTC. CheckInOut.tsx / CalendarView.tsx already use this same
// local-component approach (toLocalDate/today()) — this keeps reportDate's
// "is this actually today" check consistent with theirs.
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// All database access goes through ./api (server gateway) — no keys in the browser.

// ─── Types ────────────────────────────────────────────────────────────────────
interface User {
  id: number;
  full_name: string;
  username: string;
  password: string;
  role: 'admin' | 'employee' | 'maintenance' | 'frontdesk';
}

interface Report {
  id: number;
  date: string;
  employee: string;
  check_in_time: string;
  submit_time: string;
  status: string;
  completed_tasks: string;
  pending_tasks: string;
  issues_found: string;
  suggestions: string;
  check_in_guests: string;
  check_in_rooms: string;
  check_out_guests: string;
  check_out_rooms: string;
  tm30_status: string;
  new_bookings: string;
  new_booking_rooms: string;
  invoice_rooms: string;
  invoice_total: string;
  invoice_room_numbers: string;
  created_at?: string;
}

const TASKS: { label: string; url?: string; tab?: 'checkinout' | 'todo' | 'stock' | 'parking'; todoTab?: 'booking' | 'invoice'; stockTab?: 'stock' | 'parking-in' | 'parking-out' | 'patrol' | 'warranty' }[] = [
  { label: 'ตอบข้อความลูกค้า', url: 'https://chat.line.biz/' },
  { label: 'อัปเดตราคา รายวัน', url: 'https://theloftlivingspace-droid.github.io/loft-pricing/' },
  { label: 'ลงทะเบียนแขก Check-in', tab: 'checkinout' },
  { label: 'ตรวจสอบรายการ Check-out', url: 'https://theloftlivingspace-droid.github.io/loft-pricing/checkout-checklist.html' },
  { label: 'ลงทะเบียน TM30', url: 'https://tm30.immigration.go.th/tm30api/loginExternal.jsp?value=EXT&id=d0c6b56279430512156a619772ece25a' },
  { label: 'บันทึกการจองเพิ่ม', tab: 'todo', todoTab: 'booking' },
  { label: 'สร้างใบแจ้งหนี้ / ใบเสร็จ', tab: 'todo', todoTab: 'invoice' },
  { label: 'ตรวจสอบสต๊อก', tab: 'stock', stockTab: 'stock' },
  { label: 'ตรวจสอบทะเบียนรถ', tab: 'parking', stockTab: 'patrol' },
  { label: 'เตรียมเอกสาร' },
  { label: 'สแกน / จัดเก็บไฟล์' },
  { label: 'สรุปรายงานประจำวัน' },
  { label: 'ตรวจสอบงานค้าง' },
];

// Translation keys parallel to TASKS array (for display only — generateSummary still uses task.label)
const TASK_LABEL_KEYS = [
  'adm_task_reply', 'adm_task_pricing', 'adm_task_checkin', 'adm_task_checkout_list',
  'adm_task_tm30', 'adm_task_booking', 'adm_task_invoice', 'adm_task_stock',
  'adm_task_car', 'adm_task_docs', 'adm_task_scan', 'adm_task_summary', 'adm_task_pending',
];

// ─── Auto-summary generator ───────────────────────────────────────────────────
function generateSummary(data: {
  taskStatus: Record<number, string>;
  checkInGuests: string; checkInRooms: string;
  checkOutGuests: string; checkOutRooms: string;
  tm30Status: string; newBookings: string; newBookingRooms: string;
  invoiceRooms: string; invoiceTotal: string; invoiceRoomNumbers: string;
  stockItems: string; stockQty: string; supplier: string;
  docList: string; docCount: string;
  extraTask: string; extraTaskStatus: string;
  kpiReply: string; kpiPending: string; kpiErrors: string;
}) {
  const done: string[]    = [];
  const pending: string[] = [];
  const issues: string[]  = [];

  // Checklist
  TASKS.forEach((task, i) => {
    const s = data.taskStatus[i] || '';
    if (s === 'เสร็จแล้ว')              done.push(`✅ ${task.label}`);
    else if (s === 'กำลังดำเนินการ')    pending.push(`🔄 ${task.label} (กำลังดำเนินการ)`);
    else if (s === 'รอติดตาม')          pending.push(`⏳ ${task.label} (รอติดตาม)`);
    else if (s === 'มีปัญหา')           issues.push(`⚠️ ${task.label}`);
  });

  // Check-in
  if (data.checkInGuests)
    done.push(`✅ Check-in แขก ${data.checkInGuests} ท่าน${data.checkInRooms ? ` (ห้อง ${data.checkInRooms})` : ''}`);

  // Check-out
  if (data.checkOutGuests)
    done.push(`✅ Check-out แขก ${data.checkOutGuests} ท่าน${data.checkOutRooms ? ` (ห้อง ${data.checkOutRooms})` : ''}`);

  // TM30
  if (data.tm30Status === 'ครบแล้ว')
    done.push('✅ ลงทะเบียน TM30 ครบแล้ว');
  else if (data.tm30Status === 'ยังไม่ครบ')
    pending.push('⏳ TM30 ยังไม่ครบ');

  // Booking
  if (data.newBookings)
    done.push(`✅ บันทึกการจองเพิ่ม ${data.newBookings} ห้อง${data.newBookingRooms ? ` (${data.newBookingRooms})` : ''}`);

  // Invoice
  if (data.invoiceRooms)
    done.push(`✅ สร้างใบแจ้งหนี้ ${data.invoiceRooms} ห้อง${data.invoiceTotal ? ` ยอดรวม ${Number(data.invoiceTotal).toLocaleString()} บาท` : ''}${data.invoiceRoomNumbers ? ` (ห้อง ${data.invoiceRoomNumbers})` : ''}`);

  // Stock
  if (data.stockItems)
    pending.push(`📦 สินค้าที่ต้องจัดซื้อ: ${data.stockItems}${data.stockQty ? ` — จำนวน: ${data.stockQty}` : ''}${data.supplier ? ` — ร้านค้า: ${data.supplier}` : ''}`);

  // Documents
  if (data.docList)
    done.push(`✅ เอกสารที่ดำเนินการ${data.docCount ? ` ${data.docCount} ฉบับ` : ''}: ${data.docList}`);

  // Extra tasks
  if (data.extraTask) {
    const line = `${data.extraTask}${data.extraTaskStatus ? ` (${data.extraTaskStatus})` : ''}`;
    if (data.extraTaskStatus === 'เสร็จแล้ว') done.push(`✅ ${line}`);
    else pending.push(`🔄 ${line}`);
  }

  // KPI → suggestions
  const suggestionLines: string[] = [];
  if (data.kpiReply)    suggestionLines.push(`ตอบลูกค้าครบ: ${data.kpiReply}`);
  if (data.kpiPending)  suggestionLines.push(`งานค้าง: ${data.kpiPending} รายการ`);
  if (data.kpiErrors)   suggestionLines.push(`ข้อผิดพลาด: ${data.kpiErrors} ครั้ง`);
  if (Number(data.kpiErrors) > 0) issues.push(`⚠️ พบข้อผิดพลาด ${data.kpiErrors} ครั้งในวันนี้`);

  return {
    completedTasks: done.join('\n') || '-',
    pendingTasks:   pending.join('\n') || '-',
    issuesFound:    issues.join('\n') || '-',
    suggestions:    suggestionLines.join('\n') || '-',
  };
}

// Walks up from a touch target to find an element that can scroll
// horizontally (tables, pill-tab rows) so swipe-to-change-tab doesn't hijack
// gestures meant for those elements.
function findHScrollAncestor(el: EventTarget | null, root: HTMLElement | null): HTMLElement | null {
  let node = el as HTMLElement | null;
  while (node && node !== root && node !== document.body) {
    if (node.scrollWidth > node.clientWidth + 2) return node;
    node = node.parentElement;
  }
  return null;
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function AdminDailyDashboard() {
  const { lang, setLang, t } = useLang();
  // IP
  const [clientIP, setClientIP]   = useState('');
  const [inOffice, setInOffice]   = useState(false);
  const [ipLoading, setIpLoading] = useState(true);


  const scrollAreaRef = useRef<HTMLDivElement>(null);
  function scrollToTop() {
    scrollAreaRef.current?.scrollTo({ top: 0 });
  }



  useEffect(() => {
    const existingLink = document.querySelector("link[rel='apple-touch-icon']") as HTMLLinkElement | null;
    const link: HTMLLinkElement = existingLink ?? document.createElement('link') as HTMLLinkElement;
    if (!existingLink) {
      link.rel = 'apple-touch-icon';
      document.head.appendChild(link);
    }
    link.href = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAALQAAAC0CAIAAACyr5FlAAAABmJLR0QA/wD/AP+gvaeTAAAKG0lEQVR4nO3da2xT5x3H8XN8ie3EsZM4aRITEhNIQhIoFKXQlYQGeoGitUiDUroBoaRjbNWksUrsxYbGRhHa/UUrygpFIFWl40WpqFY0besooIoA5QXZ4sQhxoyQa+PYiR1f4steUDFE83fsYz8+59i/zysUbJ8nyjc+T855fA6vXfI6BzAThdgDAOlCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBCHEBSiT0AydGoom3Ng+sfHasoCvQ7NZ/eMJ28VB4I8WKPSwQ8Piv7oILc0Ftbe+vN3ge/aB3I+/H7Na6prPtFwm7l/0z66SNtPQ+VwXFcvdl7bGd3iWFalFGJCHF8rdwYPLaze0Gpb8b/tRT739tprSgKpHlU4kIcHMdxlmL/8Xbr3Jg/e3NB8OiObkuxP22jEh3i4OrKp+Lca5QYpo+3dzfOeXi/k6myPY4Gs/fwNltBbijOxxt0obe39S6Z62E6KolQqsqWiz0G0ayonnhr6029NpzQszSqyHOLxrvu5t0d1zAamERkbxwtta7fbbmpVUcEPFetjD63aNw+qnN8pU35wKQjS+NYt3js0Eu31Mqo4FdQKqJPN4z3OzU3R3JTODBJycY4NjaN7ttwW6kQXsY9Cp5rrXc7vWrrQF5KBiY1WRfHy8tH9q7/ryJFR8N5nmuucftCiht39Kl5RSnJrjjamof2rL3Dp/Q8Cc9zT8yf0KgiV+yGVL6uBGRLHDzPvbHuTvuqQUavv7TSk68NX+4zMnp9UWRFHAqe+/m3HS8tH2W6lcUV3orCwAVbQTSaIadwMz8OpSL6yw2OF5eNpWFbNWU+iynweXdBJCP6yPA4NKrIb1+2P9M4nrYtzn/EV1fuO28tCEdk30cmx6HLCf/hlb4nF7jTvN0qk/+xqsl/WQuDYXmfnZD36GPQa0OHt/euqJ4QZevLqjzvtNmMunhP2UhTZsZRpJ9+91Xb4grhp8cCIf7U5dJkVgfWm73v7LAV6WW8RCgDdytlxsCRHbb5JTMv24mHa0r101M1H10ruWo3tNS6c3OEnH/hOM6kn15T77pgK5j0y3KJYabFYS4MHGmzxV62E1vvkG73iYW9w7kcx41M5Pzt36amqsnifIFvAAZdeHW9+5LN6PbJr4+MimNesf/dHT1lBUHBr3Cp17jngxqnV33/K1MB5bnOourigKVE4BowvTb8bOP4ZbvR6VHP/mgpyZw4FpqnjrT1mPTC54Afdjyy/8y8QOjheVgorPh7VxHHccuqJoUdetflRNY2Oq/fzh+ZyBE8vPTLkDgeq5p8e1uvQZfYsp37giH+12fnnbxUHuXIH/6XjnzHmLal1q0SdDpXo46uXTT+H1ktEcqEOFbWuP/03ZuCp42uKdWeUzUXugtmfaR9RHfVni94iqpWRp9tdPYN5zrG5LFESPZxtNa5frO5T6MSuDjjwelnPJKcoioV3OoG1+2vNPZRnYCnp5m843h+sfPgJrvgBV3fnH7GI8kpqlIRXdMwPjyR0zMk9SVkMo5j0+Ojv3hR+IIuavoZjySnqDzPrapzeYPKzn5JLxGSaxxtzUNvrBO4bCee6Wc8kpmi8jz3rQVSXyIkyzh+sHrgh2vuCntu/NPPeCQ5RV1a6dGqo1duSbQPmcVxb0FXW/OQsKcnOv2MR5JT1CWVHpM+9EWvIcm3MRbkFIeCj+7f4PhOk8AFXeethT85tWB8KvWHKZOcojaYveaC4IWeAqn1Iac4dq0e3PLEiIAnRqPciYvlh/5aOc1sgUUorPhHV6FKwS2t9AiYCdWW+Tie/9KRz2BowskmjjxN5PdbbgqY+gVC/K8+rv6go5T172WU46/eMvQ7tStrXarEI1xU4f1LR+l0WEJvHrJZz1FXNqVRJTzpG/Ood5+oO9dZxGJIMzrXWbT7RN1Y4ufYNKpIXdkUiyEJJps4Ev24M8dxtqHc7Ufr038sobNfv/1ovS3xY1wCvkemZBNHos5bC9uP1w27xTkLOuzOaT9ed95aKMrWUyVj49h7utoXVIo4AF9Qufd0tYgDSF7GxiGFT45IYQzJyNg4IHmIA0iIA0iIA0iIA0iIA0jy+6RNSmjVkdhnUF1e5ZD762XilmK/NuZyje4BqS/4EyZL47CU+N/f1RXjAWeuFx88a7n37zc32heWxzrr0bS/KYVjkw7sVoCEOICEOICEOICEOICEOICUpX/KStMfX+md9TG+oPL6bf2xz8vTsMIN7xwyo8sJr6xxH9vZs6aB+fUzEYcsKRXRfS849Fq2VyvM0t2Ky6s8c704xgOuP/ARks+6Cq2DkjtAnq8Lt9S6z90wsdtElsYx5NbcPzo+q+MXy1mORThzElc/iwd2KzKW/P2EYkMcQMrS3Yql2P/mRnuMB3zWVXh/b3Jgo31ezHsNb/1zQyoHJxlZGoc2JxL7LPyDM9B5xf7YDxamsz+v3jwl7NqE6ZGlcUjBq8fq43nYrtaBXa0DrAczI8w5gIQ4gIQ4gIQ4gIQ4gIQ4gIQ4gIQ4gJSlB8G6B3Lj/yRSph4dn1Wa4lDw0UpTIPaHCmObUyjwLlogWDri2Ng0sqt10CTnm2hmJ+Zx7GwZ/NHTAi9iD+JiOyEtNQa/3zrIdBPADts4mmvcaqXweQaIi20c+RK7JC8khG0cjlF53AYRZsQ2ji/6jDK6jSo8hG0cwRD/s9PzXVNZeqhN7pj/2LoHczcfbtyyYmTpXE9uTsqmINMR3jqYt/lxIffmgTil43fa6VEf/uccFq+MOJjCiTcgIQ4gIQ4gIQ4gIQ4gIQ4gpeNP2cUVnteeGlxW5dGl7jiHYM80OL/35LAUPqR6bf81cQcwK+ZxrGkYP7TJzvpKEnHavfrua09hCUG82O5W9NrQvhccEimj3uxtX4UyEsA2jpZad75O/F3JPesfdQq4y3w2YxtHmZHtRasokZneqkoN4gyGnXCEbexs4xgS6YbQM64TGJ4QZzDsDLjYfkds47hoM076RLgt9IwXYPz0RlFUEpOf1Jj0KS/ajEw3wTYOj1914BML63e/h3T2609eKvvm160Dee9dkOhFIxMVjvAHPrF4/Gz/2FSqypYz3cCtUV1Hn6Ekf7okP6RWsv3N7XdqPuwoPXjWEgjNHP01h8E+oi01Bk36kEKek1NfUHnFbtj/saWjj+3bBsdxvHbJ66y3ATKFw+dAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxAQhxA+h+UXAHhIDVkCQAAAABJRU5ErkJggg==';
    document.title = 'Loft Admin';
  }, []);

  useEffect(() => {
    fetch('https://api.ipify.org?format=json')
      .then(r => r.json()).then(d => setClientIP(d.ip))
      .catch(() => setClientIP('unknown'))
      .finally(() => setIpLoading(false));
  }, []);


  // Auth
  const [loggedIn, setLoggedIn]             = useState(false);
  const [username, setUsername]             = useState('');
  const [password, setPassword]             = useState('');
  const [isRegisterMode, setIsRegisterMode] = useState(false);
  const [currentUser, setCurrentUser]       = useState<User | null>(null);
  const [fullName, setFullName]             = useState('');
  const [authLoading, setAuthLoading]       = useState(false);

  // Office-network badge on the login screen (server decides; no settings read needed)
  useEffect(() => {
    fetch('/api/login').then(r => r.json()).then(d => setInOffice(!!d.in_office)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!loggedIn) return;
    sbGet('settings', 'key=eq.office_ip_prefix')
      .then(rows => {
        if (rows && rows.length > 0) {
          setOfficeIpPrefix(rows[0].value);
          setIpPrefixInput(rows[0].value);
        }
      });
    sbGet('settings', 'key=eq.ip_exempt_usernames')
      .then(rows => {
        if (rows && rows.length > 0) {
          setIpExemptUsernames(rows[0].value);
          setIpExemptInput(rows[0].value);
        }
      });
    sbGet('settings', 'key=eq.stock_draft')
      .then(rows => {
        if (rows?.[0]?.value) {
          try {
            const d = JSON.parse(rows[0].value);
            if (d.stockItems)     setStockItems(d.stockItems);
            if (d.stockQty)       setStockQty(d.stockQty);
            if (d.supplier)       setSupplier(d.supplier);
            if (d.budget)         setBudget(d.budget);
            if (d.purchaseStatus) setPurchaseStatus(d.purchaseStatus);
            if (d.purchaseNote)   setPurchaseNote(d.purchaseNote);
          } catch { /* ignore */ }
        }
      });
  }, [loggedIn]);

  // Reports
  const [reports, setReports]               = useState<Report[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [submitted, setSubmitted]           = useState(false);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [adminTab, setAdminTab]             = useState<'dashboard' | 'todo' | 'checkinout' | 'stock' | 'parking' | 'users' | 'revenue' | 'performance' | 'calendar' | 'repair' | 'summary' | 'weekly' | 'ai'>('checkinout');
  // ── Main menu reorganized to 4 icon-only entries: checkinout, stock,
  // parking, etc. "etc" groups everything else (daily dashboard home,
  // booking/invoice, revenue summary, user management) behind a secondary
  // (labeled) sub-menu, since those pages don't need top-level real estate.
  const mainSection: 'checkinout' | 'stock' | 'parking' | 'calendar' | 'performance' | 'weekly' | 'etc' =
    (adminTab === 'checkinout' || adminTab === 'stock' || adminTab === 'parking' || adminTab === 'calendar' || adminTab === 'performance' || adminTab === 'weekly') ? adminTab : 'etc';

  // ── Pull-to-refresh (mobile only) — wired to whichever tab has a manual
  // refresh button (Check-in/out, Booking/Invoice To-Do). Other tabs ignore it.
  const checkInOutRef = useRef<CheckInOutHandle>(null);
  const bookingTodoRef = useRef<BookingInvoiceTodoHandle>(null);
  const [ptrPulling, setPtrPulling] = useState(false);
  const [ptrDist, setPtrDist] = useState(0);
  const [ptrRefreshing, setPtrRefreshing] = useState(false);
  const ptrStartY = useRef(0);
  const ptrActive = useRef(false);
  const PTR_THRESHOLD = 64;
  const PTR_MAX = 96;

  const ptrRefreshableTab = adminTab === 'checkinout' || adminTab === 'todo';

  // ── Swipe left/right to change tabs (mobile) ──────────────────────────────
  // Turned off per request — swiping should no longer switch between the
  // main tabs (Dashboard/Booking/Check-in-out/...). Pull-to-refresh (the
  // vertical gesture handled by the same touch handlers) is unaffected.
  const SWIPE_TAB_CHANGE_ENABLED = false;
  const swipeStartX = useRef(0);
  const swipeDir = useRef<'none' | 'horizontal' | 'vertical'>('none');
  const swipeBlocked = useRef(false);
  const SWIPE_THRESHOLD = 60;
  const mobileTabOrderRef = useRef<Array<'dashboard' | 'todo' | 'checkinout' | 'stock' | 'parking' | 'users' | 'revenue' | 'performance' | 'calendar' | 'repair' | 'summary' | 'weekly' | 'ai'>>(
    ['dashboard', 'checkinout', 'calendar', 'stock', 'parking']
  );
  // Kept in sync with the visible tab set on every render (cheap, no need for
  // an effect) — must not live after any early `return`, or it'd violate the
  // Rules of Hooks... actually this isn't a hook at all, just a ref mutation,
  // so it's safe here regardless, but we compute it where isAdmin is easy to
  // derive without depending on the later `isAdmin` const.
  {
    const isAdminNow = currentUser?.role === 'admin';
    const isMaintenanceNow = currentUser?.role === 'maintenance';
    const isFrontdeskNow = currentUser?.role === 'frontdesk';
    // Maintenance (ช่างอาคาร) accounts see Stock/Warranty, Calendar, Parking,
    // and now Repairs (via Etc) — every other tab (check-in/out, and the
    // admin-only "etc" pages) is closed off to them.
    const order: Array<'dashboard' | 'todo' | 'checkinout' | 'stock' | 'parking' | 'users' | 'revenue' | 'performance' | 'calendar' | 'repair'> = isFrontdeskNow
      ? ['checkinout', 'calendar', 'stock']
      : isMaintenanceNow
      ? ['calendar', 'stock', 'parking', 'repair']
      : ['dashboard'];
    if (!isMaintenanceNow && !isFrontdeskNow) {
      if (isAdminNow) order.push('todo', 'revenue', 'performance');
      order.push('checkinout', 'calendar', 'stock', 'parking', 'repair');
      if (isAdminNow) order.push('users');
    }
    mobileTabOrderRef.current = order;
  }

  function handlePtrTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    const el = scrollAreaRef.current;
    swipeDir.current = 'none';
    swipeStartX.current = e.touches[0].clientX;
    ptrStartY.current = e.touches[0].clientY;
    swipeBlocked.current = !!findHScrollAncestor(e.target, el);

    if (!ptrRefreshableTab || !el || el.scrollTop > 0 || ptrRefreshing) { ptrActive.current = false; return; }
    ptrActive.current = true;
  }

  function handlePtrTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    const dx = e.touches[0].clientX - swipeStartX.current;
    const dy = e.touches[0].clientY - ptrStartY.current;

    if (swipeDir.current === 'none' && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      swipeDir.current = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'horizontal' : 'vertical';
    }
    if (swipeDir.current === 'horizontal') return; // handled on release; don't fight vertical pull state

    if (!ptrActive.current) return;
    const el = scrollAreaRef.current;
    if (el && el.scrollTop > 0) { ptrActive.current = false; setPtrDist(0); setPtrPulling(false); return; }
    if (dy > 0) {
      setPtrPulling(true);
      setPtrDist(Math.min(dy * 0.5, PTR_MAX));
    }
  }

  async function handlePtrTouchEnd(e: React.TouchEvent<HTMLDivElement>) {
    const dir = swipeDir.current;
    swipeDir.current = 'none';

    if (SWIPE_TAB_CHANGE_ENABLED && dir === 'horizontal' && !swipeBlocked.current) {
      const endX = e.changedTouches[0]?.clientX ?? swipeStartX.current;
      const dx = endX - swipeStartX.current;
      if (Math.abs(dx) > SWIPE_THRESHOLD) {
        const order = mobileTabOrderRef.current;
        const idx = order.indexOf(adminTab);
        if (idx !== -1) {
          const nextIdx = Math.max(0, Math.min(order.length - 1, dx < 0 ? idx + 1 : idx - 1));
          if (nextIdx !== idx) { setAdminTab(order[nextIdx]); scrollToTop(); }
        }
      }
      ptrActive.current = false;
      setPtrPulling(false);
      setPtrDist(0);
      return;
    }

    if (!ptrActive.current) return;
    ptrActive.current = false;
    setPtrPulling(false);
    if (ptrDist >= PTR_THRESHOLD) {
      setPtrRefreshing(true);
      setPtrDist(PTR_THRESHOLD);
      try {
        if (adminTab === 'checkinout') checkInOutRef.current?.refresh();
        else if (adminTab === 'todo') bookingTodoRef.current?.refresh();
        // give the refresh a moment to visibly spin even if it resolves instantly
        await new Promise(r => setTimeout(r, 500));
      } finally {
        setPtrRefreshing(false);
        setPtrDist(0);
      }
    } else {
      setPtrDist(0);
    }
  }
  const [todoInitialTab, setTodoInitialTab] = useState<'booking' | 'invoice'>('booking');
  const [stockInitialTab, setStockInitialTab] = useState<'stock'|'parking-in'|'parking-out'|'patrol'|'warranty'>('stock');
  const [notifBooking, setNotifBooking]     = useState(0);
  const [showBillingModal, setShowBillingModal] = useState(false);
  const [billingToken, setBillingToken]     = useState(() => localStorage.getItem('billing_token') || '');
  const [notifInvoice, setNotifInvoice]     = useState(0);
  const [notifLowStock, setNotifLowStock]   = useState(0);

  // Scroll to top whenever the active tab changes
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [adminTab]);

  // Notification counts from BookingInvoiceTodo GAS — auto-refresh every 10 min
  useEffect(() => {
    if (!loggedIn || currentUser?.role !== 'admin') return;
    const fetchNotif = () => {
      fetch('/api/gas-proxy?app=todo&action=getData')
        .then(r => r.json())
        .then(j => {
          console.log('[notif] GAS response:', j);
          const d = j.data ?? j;
          const booking = (d.booking ?? d.bookings ?? []) as {done?:boolean}[];
          const invoice = (d.invoice ?? d.ledger ?? []) as {done?:boolean}[];
          if (!Array.isArray(booking)) return;
          console.log('[notif] booking:', booking.length, 'invoice:', invoice.length);
          setNotifBooking(booking.filter((x) => !x.done).length);
          setNotifInvoice(invoice.filter((x) => !x.done).length);
        })
        .catch((e) => console.log('[notif] fetch error:', e));
    };
    fetchNotif();
    const timer = setInterval(fetchNotif, 10 * 60 * 1000);
    return () => clearInterval(timer);
  }, [loggedIn, currentUser]);

  // Live check-in/check-out counts — same GAS endpoint & date logic as
  // CheckInOut.tsx, so the overview cards stay in sync with the actual
  // checkout button state instead of drifting from it. Auto-refresh every 2 min.
  useEffect(() => {
    if (!loggedIn) return;
    const fetchRoomCounts = () => {
      fetch(`/api/gas-proxy?app=checkinout&action=getRoomStatus&_ts=${Date.now()}`, { cache: 'no-store' })
        .then(r => r.json())
        .then((json: { today: string; stays: Array<{ checkin: string; checkout: string; checkedInAt?: string; checkedOutAt?: string }> }) => {
          if (!Array.isArray(json.stays)) return;
          const tod = json.today;
          let arrivingToday = 0, checkedInToday = 0, checkingOutToday = 0, checkedOutToday = 0, currentlyIn = 0;
          for (const row of json.stays) {
            const ciStr = (row.checkin || '').substring(0, 10);
            const coStr = (row.checkout || '').substring(0, 10);
            if (!ciStr || !coStr) continue;
            const isArrivingToday    = ciStr === tod;
            const isCheckingOutToday = coStr === tod && ciStr < tod;
            const isCurrentlyIn      = ciStr <= tod && coStr > tod;
            if (isArrivingToday) { arrivingToday++; if (row.checkedInAt) checkedInToday++; }
            if (isCheckingOutToday) { checkingOutToday++; if (row.checkedOutAt) checkedOutToday++; }
            if (isCurrentlyIn) currentlyIn++;
          }
          setRoomCounts({ arrivingToday, checkedInToday, checkingOutToday, checkedOutToday, currentlyIn });
        })
        .catch((e) => console.log('[roomCounts] fetch error:', e));
    };
    fetchRoomCounts();
    const timer = setInterval(fetchRoomCounts, 2 * 60 * 1000);
    return () => clearInterval(timer);
  }, [loggedIn]);

  // Keep the iOS home-screen app badge in sync while the app is open.
  // (When the app is closed, a server-side Web Push updates the badge instead.)
  const [pushPerm, setPushPerm] = useState<string>('default');
  useEffect(() => { setPushPerm(getPushPermissionState()); }, []);
  useEffect(() => {
    setForegroundBadge(notifBooking + notifInvoice + notifLowStock);
  }, [notifBooking, notifInvoice, notifLowStock]);
  const handleEnableNotifications = async () => {
    // Force a fresh subscription every time — fixes the case where a stale
    // subscription silently stops working and re-pressing the bell did nothing.
    const res = await subscribeToPush(true);
    setPushPerm(getPushPermissionState());
    if (!res.ok) {
      console.log('[push] subscribe failed:', res.reason);
      alert(res.reason === 'denied'
        ? t('push_denied_alert')
        : t('push_failed_alert'));
    } else {
      alert(t('push_enabled_alert'));
    }
  };
  const [officeIpPrefix, setOfficeIpPrefix] = useState('');
  const [ipPrefixInput, setIpPrefixInput]   = useState('');
  const [ipPrefixSaving, setIpPrefixSaving] = useState(false);
  // Usernames exempted from the office-network requirement (comma-separated),
  // stored under settings.key = 'ip_exempt_usernames'. Lets admins allow a
  // specific employee to log in from anywhere without opening it up for everyone.
  const [ipExemptUsernames, setIpExemptUsernames] = useState('');
  const [ipExemptInput, setIpExemptInput]         = useState('');
  const [ipExemptSaving, setIpExemptSaving]       = useState(false);

  // Form — basic
  const [employeeName, setEmployeeName] = useState('');
  const [checkInTime] = useState(
    new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  );
  const [reportDate, setReportDate] = useState(localToday());
  // Flags the shared date pill (mobile + desktop) whenever it's not pointed
  // at the real today, so preview mode is visible right on the control
  // itself — not just in the banner further down the page.
  const isPreviewDate = reportDate !== localToday();
  // Mobile header floating menu (TH/EN, date, notifications, logout) — kept
  // out of the always-visible header row so the header stays one line and
  // never eats into content space. Opens as a floating card over the
  // content below instead of pushing it down.
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);

  // Form — checklist (controlled)
  const [taskChecked, setTaskChecked] = useState<Record<number, boolean>>({});
  const [taskStatus, setTaskStatus]   = useState<Record<number, string>>({});

  // Form — check-in/out (manual report text, kept for the submitted daily report)
  const [checkInGuests, setCheckInGuests]   = useState('');
  const [checkInRooms, setCheckInRooms]     = useState('');
  const [checkOutGuests, setCheckOutGuests] = useState('');
  const [checkOutRooms, setCheckOutRooms]   = useState('');

  // Live room-status counts — real source of truth, shared with CheckInOut.tsx
  // via the same GAS endpoint, so the overview stat cards always reflect the
  // actual checked-in/checked-out state instead of the manually-typed report fields.
  const [roomCounts, setRoomCounts] = useState({
    arrivingToday: 0, checkedInToday: 0,
    checkingOutToday: 0, checkedOutToday: 0,
    currentlyIn: 0,
  });

  // Form — TM30 / booking
  const [tm30Status, setTm30Status]           = useState('');
  const [newBookings, setNewBookings]         = useState('');
  const [newBookingRooms, setNewBookingRooms] = useState('');

  // Form — invoice
  const [invoiceRooms, setInvoiceRooms]           = useState('');
  const [invoiceTotal, setInvoiceTotal]           = useState('');
  const [invoiceRoomNumbers, setInvoiceRoomNumbers] = useState('');

  // Form — stock
  const [stockItems, setStockItems]         = useState('');
  const [stockQty, setStockQty]             = useState('');
  const [supplier, setSupplier]             = useState('');
  const [budget, setBudget]                 = useState('');
  const [purchaseStatus, setPurchaseStatus] = useState('');
  const [purchaseNote, setPurchaseNote]     = useState('');
  const [stockSaving, setStockSaving]       = useState(false);
  const [stockSaved, setStockSaved]         = useState(false);

  // Form — documents
  const [docList, setDocList]               = useState('');
  const [docCount, setDocCount]             = useState('');
  const [extraTask, setExtraTask]           = useState('');
  const [extraTaskStatus, setExtraTaskStatus] = useState('');

  // Form — KPI
  const [kpiReply, setKpiReply]   = useState('');
  const [kpiPending, setKpiPending] = useState('');
  const [kpiErrors, setKpiErrors]   = useState('');

  const today = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
  });

  // โหลด reports
  useEffect(() => {
    if (!loggedIn || !currentUser) return;
    setReportsLoading(true);
    const params = currentUser.role === 'admin'
      ? 'order=created_at.desc'
      : `employee=eq.${encodeURIComponent(currentUser.full_name)}&order=created_at.desc`;
    sbGet('reports', params)
      .then(d => setReports(Array.isArray(d) ? d : []))
      .finally(() => setReportsLoading(false));
  }, [loggedIn, currentUser]);

  const isOfficeNetwork = inOffice;

  // ─── Auth ──────────────────────────────────────────────────────────────────
  const handleRegister = async () => {
    if (!username || !password || !fullName) { alert(t('adm_alert_fill_all')); return; }
    setAuthLoading(true);
    try {
      const res = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: fullName, username, password }),
      });
      if (res.status === 409) { alert(t('adm_alert_username_taken')); return; }
      if (!res.ok) { alert('เกิดข้อผิดพลาด กรุณาลองใหม่ / Something went wrong, please try again'); return; }
      alert(t('adm_alert_register_success'));
      setIsRegisterMode(false); setFullName(''); setUsername(''); setPassword('');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogin = async () => {
    if (!username || !password) { alert(t('adm_alert_fill_credentials')); return; }
    setAuthLoading(true);
    try {
      // Credentials + office-IP rule are now checked on the server (/api/login).
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403 && data.error === 'ip_denied') {
        if (data.ip) setClientIP(data.ip);
        alert(`${t('adm_alert_denied_title')}\n${t('adm_alert_denied_body')}\n\n${t('adm_alert_current_ip')}: ${data.ip || t('adm_alert_unknown')}\n${t('adm_alert_notify_admin')}`);
        return;
      }
      if (res.status === 429) { alert(t('adm_alert_too_many_attempts')); return; }
      if (!res.ok || !data.ok) { alert(t('adm_alert_wrong_credentials')); return; }
      setAuthToken(data.token);
      setInOffice(!!data.in_office);
      const matched: User = { ...data.user, password: '' };
      setPassword('');
      setLoggedIn(true); setEmployeeName(matched.full_name); setCurrentUser(matched);
      // Maintenance accounts land on Stock/Warranty by default — they can
      // also switch to Calendar and Parking, but not Check-in/out or the
      // admin-only "etc" pages.
      if (matched.role === 'maintenance') { setAdminTab('stock'); setStockInitialTab('stock'); }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    setLoggedIn(false); setCurrentUser(null); setSubmitted(false);
    setUsername(''); setPassword(''); setEmployeeName(''); setReports([]);
    setTaskChecked({}); setTaskStatus({});
  };

  // ─── Submit — auto-generate summary ────────────────────────────────────────
  const handleSubmitReport = async () => {
    if (!employeeName) { alert(t('adm_alert_fill_employee_name')); return; }
    setAuthLoading(true);

    const summary = generateSummary({
      taskStatus, checkInGuests, checkInRooms, checkOutGuests, checkOutRooms,
      tm30Status, newBookings, newBookingRooms, invoiceRooms, invoiceTotal, invoiceRoomNumbers,
      stockItems, stockQty, supplier, docList, docCount, extraTask, extraTaskStatus,
      kpiReply, kpiPending, kpiErrors,
    });

    await sbInsert('reports', {
      date: today, employee: employeeName,
      check_in_time: checkInTime,
      submit_time: new Date().toLocaleTimeString('en-GB'),
      status: 'ส่งแล้ว',
      completed_tasks: summary.completedTasks,
      pending_tasks:   summary.pendingTasks,
      issues_found:    summary.issuesFound,
      suggestions:     summary.suggestions,
      check_in_guests: checkInGuests, check_in_rooms: checkInRooms,
      check_out_guests: checkOutGuests, check_out_rooms: checkOutRooms,
      tm30_status: tm30Status, new_bookings: newBookings, new_booking_rooms: newBookingRooms,
      invoice_rooms: invoiceRooms, invoice_total: invoiceTotal, invoice_room_numbers: invoiceRoomNumbers,
    });

    const params = currentUser?.role === 'admin'
      ? 'order=created_at.desc'
      : `employee=eq.${encodeURIComponent(employeeName)}&order=created_at.desc`;
    const updated = await sbGet('reports', params);
    setReports(Array.isArray(updated) ? updated : []);
    setSubmitted(true); setAuthLoading(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveStock = async () => {
    setStockSaving(true); setStockSaved(false);
    await sbUpsert("settings", {
      key: "stock_draft",
      value: JSON.stringify({ stockItems, stockQty, supplier, budget, purchaseStatus, purchaseNote, date: today }),
    });
    setStockSaving(false); setStockSaved(true);
    setTimeout(() => setStockSaved(false), 3000);
  };

  // ─── Loading ───────────────────────────────────────────────────────────────
  if (ipLoading) return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: T.navyDeep }}>
      <div className="text-center text-white">
        <div className="w-12 h-12 rounded-full animate-spin mx-auto mb-4" style={{ border: `4px solid ${T.brass}55`, borderTopColor: T.brass }} />
        <p className="f-thai text-sm opacity-80">{t('adm_checking_network')}</p>
      </div>
    </div>
  );

  // ─── Login ─────────────────────────────────────────────────────────────────
  if (!loggedIn) return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{ background: T.navyDeep }}>
      <style>{fontImports}</style>
      <div className="rounded-[32px] p-10 w-full max-w-md" style={{ background: T.card, boxShadow: '0 20px 50px rgba(11,30,66,0.5)' }}>
        <div className="text-center mb-8">
          <div className="rounded-full mx-auto mb-5 overflow-hidden" style={{ width: 88, height: 88, border: `1px solid ${T.brass}55`, boxShadow: '0 10px 24px rgba(11,30,66,0.25)' }}>
            <img src={loftLogo} alt="The Loft Living Space" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          </div>
          <p className="f-thai" style={{ fontSize: 11, fontWeight: 700, color: T.brassDeep, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
            The Loft Living Space
          </p>
          <h1 className="f-display text-2xl font-bold mt-1" style={{ color: T.ink }}>Admin Dashboard</h1>
          <p className="f-thai mt-2 text-sm" style={{ color: T.inkSoft }}>{isRegisterMode ? t('adm_register_subtitle') : t('adm_login_subtitle')}</p>
        </div>
        {isOfficeNetwork && (
          <div className="f-thai flex items-center justify-center gap-2 text-xs font-medium px-4 py-2 rounded-full mb-6 mx-auto w-fit" style={{ background: T.sageTint, color: T.sage, border: `1px solid ${T.sage}30` }}>
            <span className="w-2 h-2 rounded-full" style={{ background: T.sage }} />{t('adm_office_network_badge')}
          </div>
        )}
        <div className="space-y-5">
          {isRegisterMode && (
            <div><label className="f-thai block text-sm font-medium mb-2" style={{ color: T.ink }}>{t('adm_fullname_label')}</label>
              <input type="text" value={fullName} onChange={e => setFullName(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_fullname_placeholder')} /></div>
          )}
          <div><label className="f-thai block text-sm font-medium mb-2" style={{ color: T.ink }}>{t('adm_username_label')}</label>
            <input type="text" value={username} onChange={e => setUsername(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_username_placeholder')} /></div>
          <div><label className="f-thai block text-sm font-medium mb-2" style={{ color: T.ink }}>{t('adm_password_label')}</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && !isRegisterMode && handleLogin()}
              className="focus-ring w-full rounded-2xl px-4 py-3" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_password_placeholder')} /></div>
          <button onClick={isRegisterMode ? handleRegister : handleLogin} disabled={authLoading}
            className="press focus-ring f-thai w-full py-3 rounded-2xl font-semibold disabled:opacity-60"
            style={{ background: `linear-gradient(90deg, ${T.brass}, ${T.navy})`, color: '#fff' }}>
            {authLoading ? t('adm_processing') : isRegisterMode ? t('adm_register_btn') : t('adm_login_btn')}
          </button>
          <button onClick={() => { setIsRegisterMode(!isRegisterMode); setUsername(''); setPassword(''); setFullName(''); }}
            className="press focus-ring f-thai w-full py-3 rounded-2xl font-medium"
            style={{ border: `1px solid ${T.hairGold}`, color: T.inkSoft }}>
            {isRegisterMode ? t('adm_back_to_login') : t('adm_create_employee_account')}
          </button>
        </div>
      </div>
    </div>
  );

  // ─── Dashboard ─────────────────────────────────────────────────────────────
  const isAdmin = currentUser?.role === 'admin';
  // ช่างอาคาร (building maintenance) — sees Calendar, Stock/Warranty, and
  // Parking only; Check-in/out and the admin-only "etc" pages stay closed.
  const isMaintenance = currentUser?.role === 'maintenance';
  // frontdesk — outsourced daily-booking admin: Check-in/out + Calendar, plus
  // view-only Stock. Everything else (Repair, Dashboard, Accounting, Revenue,
  // Performance, Users) is closed off.
  const isFrontdesk = currentUser?.role === 'frontdesk';
  // employee — ใช้หน้า "ทำความสะอาดรายสัปดาห์" (ข้ามรอบ/เปลี่ยนผ้า/ทำความสะอาดพิเศษ) ได้ด้วย
  const isEmployee = currentUser?.role === 'employee';

  // Mobile bottom-nav tab list, shared between the click handler and the
  // swipe-to-select touch handler below.
  const mobileNavItems = (isFrontdesk ? [
    { key: 'checkinout' as const, Icon: Building2,    label: t('tab_checkinout') },
    { key: 'calendar' as const,   Icon: CalendarDays, label: t('tab_calendar') },
    { key: 'stock' as const,      Icon: Package,      label: t('tab_stock') },
  ] : isMaintenance ? [
    { key: 'calendar' as const, Icon: CalendarDays,   label: t('tab_calendar') },
    { key: 'stock' as const,    Icon: Package,        label: t('tab_stock') },
    { key: 'parking' as const,  Icon: Car,            label: t('tab_parking') },
    { key: 'etc' as const,      Icon: MoreHorizontal, label: t('tab_etc') },
  ] : [
    { key: 'checkinout' as const, Icon: Building2,      label: t('tab_checkinout') },
    { key: 'calendar' as const,   Icon: CalendarDays,   label: t('tab_calendar') },
    { key: 'stock' as const,      Icon: Package,        label: t('tab_stock') },
    { key: 'parking' as const,    Icon: Car,            label: t('tab_parking') },
    ...((isAdmin || isEmployee) ? [{ key: 'weekly' as const, Icon: BrushCleaning, label: t('tab_weekly') }] : []),
    ...(isAdmin ? [{ key: 'performance' as const, Icon: BarChart3, label: t('tab_performance') }] : []),
    { key: 'etc' as const,        Icon: MoreHorizontal, label: t('tab_etc') },
  ]);
  function selectMobileTab(key: string) {
    if (!mobileNavItems.some(m => m.key === key)) return;
    if (key === 'etc') { if (mainSection !== 'etc') setAdminTab(isMaintenance ? 'repair' : 'dashboard'); }
    else { setAdminTab(key as typeof adminTab); }
  }
  // Lets a finger land anywhere on the pill and drag across it — the tab
  // under the finger is selected live, like a segmented-control scrubber,
  // instead of requiring a precise tap on each icon.
  function handleMobileNavTouch(e: React.TouchEvent<HTMLDivElement>) {
    const touch = e.touches[0];
    if (!touch) return;
    const el = document.elementFromPoint(touch.clientX, touch.clientY) as HTMLElement | null;
    const key = el?.closest('[data-navkey]')?.getAttribute('data-navkey');
    if (key) selectMobileTab(key);
  }


  // ── Desktop PMS sidebar nav (md+). Same sections/role gating as the mobile
  // bottom bar + "etc" sub-menu, flattened into one always-visible list.
  type DeskItem = { key: typeof adminTab; Icon: typeof Building2; label: string; badge?: number };
  const deskMain: DeskItem[] = isFrontdesk ? [
    { key: 'checkinout', Icon: Building2,    label: t('tab_checkinout') },
    { key: 'calendar',   Icon: CalendarDays, label: t('tab_calendar') },
    { key: 'stock',      Icon: Package,      label: t('tab_stock'), badge: notifLowStock },
  ] : [
    ...(!isMaintenance ? [{ key: 'checkinout' as const, Icon: Building2, label: t('tab_checkinout') }] : []),
    { key: 'calendar', Icon: CalendarDays, label: t('tab_calendar') },
    { key: 'stock',    Icon: Package,      label: t('tab_stock'), badge: notifLowStock },
    { key: 'parking',  Icon: Car,          label: t('tab_parking') },
    ...((isAdmin || isEmployee) ? [{ key: 'weekly' as const, Icon: BrushCleaning, label: t('tab_weekly') }] : []),
    ...(isAdmin ? [{ key: 'performance' as const, Icon: BarChart3, label: t('tab_performance') }] : []),
  ];
  const deskManage: DeskItem[] = isFrontdesk ? [] : [
    ...(!isMaintenance ? [{ key: 'dashboard' as const, Icon: LayoutGrid, label: t('tab_dashboard') }] : []),
    ...(isAdmin ? [{ key: 'todo' as const, Icon: ClipboardList, label: t('tab_booking'), badge: notifBooking + notifInvoice }] : []),
    ...(isAdmin ? [{ key: 'revenue' as const, Icon: TrendingUp, label: t('tab_revenue') }] : []),
    ...((isAdmin || isMaintenance) ? [{ key: 'repair' as const, Icon: Wrench, label: t('tab_repair') }] : []),
    ...(isAdmin ? [{ key: 'users' as const, Icon: Users2, label: t('adm_tab_users') }] : []),
  ];
  const deskAll = [...deskMain, ...deskManage];
  const deskActive = deskAll.find(i => i.key === adminTab);
  const deskTitle = deskActive?.label ?? '';
  const DeskIcon = deskActive?.Icon ?? CalendarDays;
  // Sub-tabs under the page title (like Little Hotelier's Calendar | Dashboard | List row)
  const deskGroups: (typeof adminTab)[][] = [['calendar', 'checkinout', 'todo'], ['stock', 'parking', 'repair'], ['performance', 'revenue', 'dashboard']];
  const deskTabs = (deskGroups.find(g => g.includes(adminTab)) ?? []).map(k => deskAll.find(i => i.key === k)).filter((x): x is DeskItem => !!x);

  return (
    <div className="h-screen overflow-hidden" style={{ background: T.bone }}>
      <style>{fontImports}</style>

      {/* ── Desktop PMS sidebar (md+) — replaces the floating pill header ── */}
      <aside
        className="hidden md:flex fixed left-0 top-0 bottom-0 z-50 flex-col"
        style={{ width: 216, background: T.pmsSide }}>
        <div className="flex items-center gap-3 px-4 py-4">
          <div className="rounded-lg overflow-hidden shrink-0" style={{ width: 38, height: 38, border: `1px solid ${T.brass}66` }}>
            <img src={loftLogo} alt="The Loft Living Space" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          </div>
          <div className="min-w-0">
            <div className="f-display truncate" style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>The Loft</div>
            <div className="f-thai truncate" style={{ fontSize: 11, color: T.brass }}>
              {isAdmin ? t('admin_mgmt_title') : isMaintenance ? t('maintenance_title') : t('daily_admin_title')}
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto loft-scroll px-2.5 py-3" aria-label="Main">
          {([['', deskMain], [lang === 'th' ? 'จัดการ' : 'Management', deskManage]] as [string, DeskItem[]][]).map(([group, items]) => items.length === 0 ? null : (
            <div key={group || 'main'} className="mb-3">
              {group && <div className="f-thai px-3 pb-1.5 pt-2 eyebrow" style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.40)', fontWeight: 600 }}>{group}</div>}
              {items.map(m => {
                const on = adminTab === m.key;
                return (
                  <button key={m.key} onClick={() => { setAdminTab(m.key); scrollToTop(); }}
                    aria-current={on ? 'page' : undefined}
                    className="press focus-ring w-full flex items-center gap-3 px-3 py-2.5 rounded-lg f-thai text-left mb-0.5"
                    style={{
                      fontSize: 13.5,
                      background: on ? T.pmsSideOn : 'transparent',
                      color: on ? '#fff' : 'rgba(255,255,255,0.70)',
                      fontWeight: on ? 600 : 400,
                    }}>
                    <m.Icon size={17} strokeWidth={on ? 2.2 : 1.7} color={on ? '#fff' : 'rgba(255,255,255,0.6)'} />
                    <span className="flex-1 truncate">{m.label}</span>
                    {!!m.badge && m.badge > 0 && (
                      <span className="f-num rounded-full px-1.5" style={{ fontSize: 10.5, fontWeight: 700, background: T.wine, color: '#fff', minWidth: 18, textAlign: 'center' }}>{m.badge}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="px-3 py-3 flex flex-col gap-2" style={{ borderTop: '1px solid rgba(255,255,255,0.10)' }}>
          <div className="flex items-center gap-1.5 f-thai px-2.5 py-1.5 rounded-lg" style={{ fontSize: 11, background: isOfficeNetwork ? 'rgba(63,130,86,0.9)' : 'rgba(255,255,255,0.08)', color: isOfficeNetwork ? '#EAF7EE' : T.brass }}>
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: isOfficeNetwork ? '#EAF7EE' : T.brass }} />
            {isOfficeNetwork ? t('office_badge') : t('online_badge')}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-full p-0.5 flex-1" style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)' }}>
              {(['th', 'en'] as const).map(l => (
                <button key={l} onClick={() => setLang(l)} className="press focus-ring flex-1 rounded-full"
                  style={{ padding: '4px 0', fontSize: 11, fontWeight: 700, color: lang === l ? T.navyDeep : 'rgba(255,255,255,0.7)', background: lang === l ? T.brass : 'transparent' }}>
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
            <button onClick={handleEnableNotifications} title={pushPerm === 'granted' ? 'Notifications on' : 'Enable notifications'}
              className="press focus-ring flex items-center justify-center rounded-full shrink-0"
              style={{ width: 30, height: 30, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: pushPerm === 'granted' ? T.brass : 'rgba(255,255,255,0.85)' }}>
              {pushPerm === 'granted' ? <BellRing size={14} /> : <Bell size={14} />}
            </button>
          </div>
          <button onClick={handleLogout} className="press focus-ring w-full f-thai rounded-lg py-2"
            style={{ fontSize: 12, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.9)' }}>
            {t('logout_btn')}
          </button>
        </div>
      </aside>
      <div className="h-full flex flex-col overflow-hidden md:pl-[216px]" style={{ background: T.paper }}>

        {/* Header — desktop uses the same "no shared bar" language as
            mobile: each cluster (brand card, TH/EN, badge, date, bell,
            logout) is its own separate floating pill with its own navy
            background and shadow, with visible gaps between them, instead
            of one connected strip. Kept to a single row and small sizes so
            it doesn't eat up vertical space on shorter laptop screens. */}
        <div
          className="hidden"
          style={{ top: 12 }}>
          <div className="flex items-center gap-2.5 rounded-full pl-2 pr-4 py-2 flex-shrink-0" style={{ background: T.navyDeep, border: `1px solid ${T.hairGold}`, boxShadow: '0 8px 20px rgba(11,30,66,0.3)' }}>
            <div className="flex items-center justify-center rounded-full shrink-0 overflow-hidden" style={{ width: 32, height: 32, border: `1px solid ${T.brass}55` }}>
              <img src={loftLogo} alt="The Loft Living Space" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            </div>
            <h1 className="f-display whitespace-nowrap hidden lg:block" style={{ fontSize: 14.5, fontWeight: 700, color: '#FFFFFF' }}>
              {isAdmin ? t('admin_mgmt_title') : isMaintenance ? t('maintenance_title') : t('daily_admin_title')}
            </h1>
          </div>

          {/* Main tab nav — merged into the same fixed row as the header
              (was a separate fixed row below it) so desktop stays down
              to one top row. Labels show from lg up; wrapped in a
              flex-1/overflow-x-auto container so if it's ever wider than
              the space left between the logo and the right-side date/more
              cluster, it scrolls internally instead of pushing the right
              cluster off-screen. */}
          <div className="min-w-0 flex-1 overflow-x-auto flex justify-center">
            <div className="flex items-center gap-1 rounded-full px-1.5 py-1.5 flex-shrink-0" style={{ background: T.card, border: `1px solid ${T.hair}`, boxShadow: '0 8px 20px rgba(11,30,66,0.10)' }}>
              {(isFrontdesk ? [
                { key: 'checkinout' as const, Icon: Building2,    label: t('tab_checkinout') },
                { key: 'calendar' as const,   Icon: CalendarDays, label: t('tab_calendar') },
                { key: 'stock' as const,      Icon: Package,      label: t('tab_stock') },
              ] : isMaintenance ? [
                { key: 'calendar' as const, Icon: CalendarDays,   label: t('tab_calendar') },
                { key: 'stock' as const,    Icon: Package,        label: t('tab_stock') },
                { key: 'parking' as const,  Icon: Car,            label: t('tab_parking') },
                { key: 'etc' as const,      Icon: MoreHorizontal, label: t('tab_etc') },
              ] : [
                { key: 'checkinout' as const, Icon: Building2,      label: t('tab_checkinout') },
                { key: 'calendar' as const,   Icon: CalendarDays,   label: t('tab_calendar') },
                { key: 'stock' as const,      Icon: Package,        label: t('tab_stock') },
                { key: 'parking' as const,    Icon: Car,            label: t('tab_parking') },
                ...((isAdmin || isEmployee) ? [{ key: 'weekly' as const, Icon: BrushCleaning, label: t('tab_weekly') }] : []),
                ...(isAdmin ? [{ key: 'performance' as const, Icon: BarChart3, label: t('tab_performance') }] : []),
                { key: 'etc' as const,        Icon: MoreHorizontal, label: t('tab_etc') },
              ]).map(m => (
                <button key={m.key} aria-label={m.label} title={m.label}
                  onClick={() => { if (m.key === 'etc') { if (mainSection !== 'etc') setAdminTab(isMaintenance ? 'repair' : 'dashboard'); } else { setAdminTab(m.key); } scrollToTop(); }}
                  className="press focus-ring flex items-center gap-1.5 px-3 py-1.5 rounded-full f-thai text-sm whitespace-nowrap"
                  style={{ background: mainSection === m.key ? T.navy : 'transparent', color: mainSection === m.key ? '#fff' : T.inkSoft, fontWeight: mainSection === m.key ? 600 : 400 }}>
                  <m.Icon size={17} strokeWidth={mainSection === m.key ? 2.3 : 1.8} />
                  <span className="hidden lg:inline">{m.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="hidden xl:flex items-center gap-1.5 flex-shrink-0">
            <div className="flex items-center gap-0.5 rounded-full p-0.5" style={{ background: T.navyDeep, border: `1px solid ${T.hairGold}`, boxShadow: '0 8px 20px rgba(11,30,66,0.25)' }}>
              <button
                onClick={() => setLang('th')}
                className="press focus-ring rounded-full"
                style={{ padding: '3px 8px', fontSize: 10, fontWeight: 700, color: lang === 'th' ? T.navyDeep : 'rgba(255,255,255,0.7)', background: lang === 'th' ? T.brass : 'transparent' }}>
                TH
              </button>
              <button
                onClick={() => setLang('en')}
                className="press focus-ring rounded-full"
                style={{ padding: '3px 8px', fontSize: 10, fontWeight: 700, color: lang === 'en' ? T.navyDeep : 'rgba(255,255,255,0.7)', background: lang === 'en' ? T.brass : 'transparent' }}>
                EN
              </button>
            </div>
            <div
              className="flex items-center gap-1 text-[10px] px-2 py-1 rounded-full font-medium f-thai whitespace-nowrap"
              style={{
                background: isOfficeNetwork ? 'rgba(63,130,86,0.94)' : T.navyDeep,
                color: isOfficeNetwork ? '#EAF7EE' : T.brass,
                border: `1px solid ${isOfficeNetwork ? 'rgba(143,212,165,0.5)' : T.hairGold}`,
                boxShadow: '0 8px 20px rgba(11,30,66,0.25)',
              }}>
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: isOfficeNetwork ? '#EAF7EE' : T.brass }} />
              {isOfficeNetwork ? t('office_badge') : t('online_badge')}
            </div>
            {(mainSection === 'checkinout' || mainSection === 'calendar') && (
              <div className="flex items-center gap-1.5">
                {!isPreviewDate && (
                  <span className="inline-block f-thai text-[9px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: T.brass, color: T.navyDeep }}>
                    {t('cal_today')}
                  </span>
                )}
                <div className="relative">
                  <div
                    className="flex items-center rounded-full px-2 py-1"
                    style={{
                      background: T.navyDeep,
                      border: `1px solid ${isPreviewDate ? T.brass : T.hairGold}`,
                      boxShadow: isPreviewDate ? `0 8px 20px rgba(11,30,66,0.25), 0 0 0 2px ${T.brass}55` : '0 8px 20px rgba(11,30,66,0.25)',
                    }}>
                    <input
                      type="date"
                      value={reportDate}
                      onChange={e => setReportDate(e.target.value)}
                      title={t('report_date_label')}
                      className="text-[10px] focus-ring"
                      style={{ background: 'transparent', border: 'none', color: '#FFFFFF' }}
                    />
                  </div>
                  {isPreviewDate && (
                    <span
                      className="absolute flex items-center justify-center rounded-full"
                      title={t('ci_preview_readonly')}
                      style={{ top: -5, right: -5, width: 15, height: 15, background: T.brass, border: `1.5px solid ${T.navyDeep}`, color: T.navyDeep }}>
                      <Flag size={9} strokeWidth={2.5} fill={T.navyDeep} />
                    </span>
                  )}
                </div>
              </div>
            )}
            <button
              onClick={handleEnableNotifications}
              title={pushPerm === 'granted' ? 'Notifications on' : 'Enable notifications'}
              className="press focus-ring flex items-center justify-center rounded-full shrink-0"
              style={{ width: 26, height: 26, background: T.navyDeep, border: `1px solid ${T.hairGold}`, boxShadow: '0 8px 20px rgba(11,30,66,0.25)', color: pushPerm === 'granted' ? T.brass : 'rgba(255,255,255,0.85)' }}>
              {pushPerm === 'granted' ? <BellRing size={12} /> : <Bell size={12} />}
            </button>
            <button
              onClick={handleLogout}
              className="press focus-ring flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] f-thai whitespace-nowrap"
              style={{ background: T.navyDeep, border: `1px solid ${T.hairGold}`, boxShadow: '0 8px 20px rgba(11,30,66,0.25)', color: 'rgba(255,255,255,0.9)' }}>
              {t('logout_btn')}
            </button>
          </div>

          {/* Compact tablet variant (md–xl, e.g. iPad landscape) — the full
              cluster above doesn't reliably fit in this range once every
              lg: badge reappears, so instead of letting it overflow or
              scroll, collapse everything except the date into a single
              "more" button + dropdown, same idea as the mobile header. */}
          <div className="flex xl:hidden items-center gap-1.5 flex-shrink-0">
            {(mainSection === 'checkinout' || mainSection === 'calendar') && (
              <div className="relative">
                <div
                  className="flex items-center rounded-full px-2 py-1"
                  style={{
                    background: T.navyDeep,
                    border: `1px solid ${isPreviewDate ? T.brass : T.hairGold}`,
                    boxShadow: isPreviewDate ? `0 8px 20px rgba(11,30,66,0.25), 0 0 0 2px ${T.brass}55` : '0 8px 20px rgba(11,30,66,0.25)',
                  }}>
                  <input
                    type="date"
                    value={reportDate}
                    onChange={e => setReportDate(e.target.value)}
                    title={t('report_date_label')}
                    className="text-[10px] focus-ring"
                    style={{ background: 'transparent', border: 'none', color: '#FFFFFF' }}
                  />
                </div>
                {isPreviewDate && (
                  <span
                    className="absolute flex items-center justify-center rounded-full"
                    title={t('ci_preview_readonly')}
                    style={{ top: -5, right: -5, width: 15, height: 15, background: T.brass, border: `1.5px solid ${T.navyDeep}`, color: T.navyDeep }}>
                    <Flag size={9} strokeWidth={2.5} fill={T.navyDeep} />
                  </span>
                )}
              </div>
            )}
            <div className="relative">
              <button
                onClick={() => setHeaderMenuOpen(v => !v)}
                className="press focus-ring flex items-center justify-center rounded-full shrink-0"
                style={{
                  width: 30, height: 30,
                  background: headerMenuOpen ? T.brass : T.navyDeep,
                  border: `1px solid ${headerMenuOpen ? T.brass : T.hairGold}`,
                  boxShadow: '0 8px 20px rgba(11,30,66,0.25)',
                  color: headerMenuOpen ? T.navyDeep : 'rgba(255,255,255,0.85)',
                }}>
                <MoreHorizontal size={16} />
              </button>
              {((isAdmin && (notifBooking > 0 || notifInvoice > 0)) || notifLowStock > 0) && (
                <span
                  className="absolute rounded-full"
                  style={{ top: -1, right: -1, width: 9, height: 9, background: T.wine, border: `2px solid ${T.navyDeep}` }}
                />
              )}

              {headerMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setHeaderMenuOpen(false)} />
                  <div
                    className="absolute right-0 top-full mt-2.5 z-50 w-48 rounded-2xl p-1.5 flex flex-col gap-1"
                    style={{ background: T.navyDeep, border: `1px solid ${T.brass}40`, boxShadow: '0 16px 40px rgba(11,30,66,0.55)' }}>
                    <div className="flex items-center gap-0.5 rounded-full p-0.5" style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)' }}>
                      <button
                        onClick={() => setLang('th')}
                        className="press focus-ring flex-1 rounded-full"
                        style={{ padding: '6px 0', fontSize: 11.5, fontWeight: 700, color: lang === 'th' ? T.navyDeep : 'rgba(255,255,255,0.7)', background: lang === 'th' ? T.brass : 'transparent' }}>
                        TH
                      </button>
                      <button
                        onClick={() => setLang('en')}
                        className="press focus-ring flex-1 rounded-full"
                        style={{ padding: '6px 0', fontSize: 11.5, fontWeight: 700, color: lang === 'en' ? T.navyDeep : 'rgba(255,255,255,0.7)', background: lang === 'en' ? T.brass : 'transparent' }}>
                        EN
                      </button>
                    </div>

                    <div
                      className="flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-[11px] font-medium f-thai"
                      style={{
                        background: isOfficeNetwork ? 'rgba(63,130,86,0.94)' : 'rgba(255,255,255,0.08)',
                        color: isOfficeNetwork ? '#EAF7EE' : T.brass,
                        border: `1px solid ${isOfficeNetwork ? 'rgba(143,212,165,0.5)' : 'rgba(255,255,255,0.14)'}`,
                      }}>
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: isOfficeNetwork ? '#EAF7EE' : T.brass }} />
                      {isOfficeNetwork ? t('office_badge') : t('online_badge')}
                    </div>

                    {(mainSection === 'checkinout' || mainSection === 'calendar') && !isPreviewDate && (
                      <div className="flex items-center justify-center px-2 py-2 rounded-xl text-[11px] font-bold f-thai" style={{ background: T.brass, color: T.navyDeep }}>
                        {t('cal_today')}
                      </div>
                    )}

                    <button
                      onClick={handleEnableNotifications}
                      className="press focus-ring w-full flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs f-thai text-center"
                      style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: pushPerm === 'granted' ? T.brass : 'rgba(255,255,255,0.85)' }}>
                      {pushPerm === 'granted' ? <BellRing size={14} className="shrink-0" /> : <Bell size={14} className="shrink-0" />}
                      <span>{pushPerm === 'granted' ? t('notif_on') : t('notif_enable')}</span>
                    </button>

                    {isAdmin && (notifBooking > 0 || notifInvoice > 0) && (
                      <button
                        onClick={() => { setTodoInitialTab(notifBooking > 0 ? 'booking' : 'invoice'); setAdminTab('todo'); setHeaderMenuOpen(false); }}
                        className="press focus-ring w-full flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs font-semibold text-center"
                        style={{ background: T.brassPale, border: `1px solid ${T.hairGold}`, color: T.brassDeep }}>
                        {notifBooking > 0 && <span>📋 {notifBooking} {t('notif_booking_invoice')}</span>}
                        {notifBooking > 0 && notifInvoice > 0 && <span style={{ opacity: 0.5 }}>·</span>}
                        {notifInvoice > 0 && <span>🧾 {notifInvoice} {t('notif_invoice_pending')}</span>}
                      </button>
                    )}
                    {notifLowStock > 0 && (
                      <button
                        onClick={() => { setStockInitialTab('stock'); setAdminTab('stock'); setHeaderMenuOpen(false); }}
                        className="press focus-ring w-full flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs font-semibold text-center"
                        style={{ background: T.wineTint, border: `1px solid ${T.wine}30`, color: T.wine }}>
                        🔴 {notifLowStock} {t('notif_low_stock')}
                      </button>
                    )}

                    <button
                      onClick={handleLogout}
                      className="press focus-ring w-full flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs f-thai text-center"
                      style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.85)' }}>
                      <span>{t('logout_btn')}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
        {/* Spacer — reserves room for the now-fixed desktop header (which
            now also holds the main nav) so content below doesn't render
            underneath it */}
        <header className="hidden md:flex flex-shrink-0 items-center gap-4 px-8 py-2.5" style={{ minHeight: 72, background: T.card, borderBottom: `1px solid ${T.hair}` }}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center justify-center rounded-xl shrink-0" style={{ width: 40, height: 40, background: T.teal }}>
              <DeskIcon size={20} color="#fff" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <h2 className="f-display truncate" style={{ fontSize: 17, fontWeight: 700, color: T.ink, lineHeight: 1.25 }}>{deskTitle}</h2>
              {deskTabs.length > 1 && (
                <div className="flex items-center gap-5 mt-0.5">
                  {deskTabs.map(tb => {
                    const on = tb.key === adminTab;
                    return (
                      <button key={tb.key} onClick={() => { setAdminTab(tb.key); scrollToTop(); }}
                        className="focus-ring f-thai"
                        style={{ fontSize: 12.5, fontWeight: on ? 600 : 400, color: on ? T.teal : T.inkSoft, padding: '2px 0', borderBottom: `2px solid ${on ? T.teal : 'transparent'}` }}>
                        {tb.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2.5">
            {isAdmin && (notifBooking > 0 || notifInvoice > 0) && (
              <button onClick={() => { setTodoInitialTab(notifBooking > 0 ? 'booking' : 'invoice'); setAdminTab('todo'); }}
                className="press focus-ring flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
                style={{ background: T.brassPale, border: `1px solid ${T.hairGold}`, color: T.brassDeep }}>
                <ClipboardList size={13} /> {notifBooking} booking · <Receipt size={13} /> {notifInvoice} invoice
              </button>
            )}
            {notifLowStock > 0 && (
              <button onClick={() => { setStockInitialTab('stock'); setAdminTab('stock'); }}
                className="press focus-ring flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
                style={{ background: T.wineTint, border: `1px solid ${T.wine}30`, color: T.wine }}>
                <AlertCircle size={13} /> {notifLowStock} {t('notif_low_stock')}
              </button>
            )}
            {(mainSection === 'checkinout' || mainSection === 'calendar') && (
              <div className="flex items-center gap-2">
                {!isPreviewDate && (
                  <span className="f-thai text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: T.teal, color: '#fff' }}>{t('cal_today')}</span>
                )}
                <div className="relative flex items-center rounded-lg px-2.5 py-1.5" style={{ background: T.paper, border: `1px solid ${isPreviewDate ? T.teal : T.hair}` }}>
                  <input type="date" value={reportDate} onChange={e => setReportDate(e.target.value)} title={t('report_date_label')}
                    className="text-xs f-num focus-ring" style={{ background: 'transparent', border: 'none', color: T.ink }} />
                  {isPreviewDate && (
                    <span className="flex items-center ml-1" title={t('ci_preview_readonly')}><Flag size={12} color={T.brassDeep} fill={T.brass} /></span>
                  )}
                </div>
              </div>
            )}
            <span className="f-thai text-[13px] whitespace-nowrap pl-2" style={{ color: T.inkSoft }}>The Loft Living Space ⌄</span>
          </div>
        </header>

        {/* Desktop notification row — own separate pills, floating below the two header clusters */}
        {((isAdmin && (notifBooking > 0 || notifInvoice > 0)) || notifLowStock > 0) && (
          <div className="hidden">
            {isAdmin && (notifBooking > 0 || notifInvoice > 0) && (
              <button
                onClick={() => { setTodoInitialTab(notifBooking > 0 ? 'booking' : 'invoice'); setAdminTab('todo'); }}
                className="press focus-ring flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold"
                style={{ background: T.brassPale, border: `1px solid ${T.hairGold}`, boxShadow: '0 8px 20px rgba(11,30,66,0.14)', color: T.brassDeep }}>
                {notifBooking > 0 && <span className="flex items-center gap-1"><ClipboardList size={13} /> {notifBooking} booking</span>}
                {notifBooking > 0 && notifInvoice > 0 && <span style={{ opacity: 0.5 }}>·</span>}
                {notifInvoice > 0 && <span className="flex items-center gap-1"><Receipt size={13} /> {notifInvoice} invoice</span>}
                <span>→</span>
              </button>
            )}
            {notifLowStock > 0 && (
              <button
                onClick={() => { setStockInitialTab('stock'); setAdminTab('stock'); }}
                className="press focus-ring flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold"
                style={{ background: T.wineTint, border: `1px solid ${T.wine}30`, boxShadow: '0 8px 20px rgba(11,30,66,0.14)', color: T.wine }}>
                <AlertCircle size={13} /> {notifLowStock} {t('notif_low_stock')}
                <span>→</span>
              </button>
            )}
          </div>
        )}


        {/* Mobile header — NO shared bar/background. The outer row is purely
            for layout (transparent, no border/shadow); the logo, the date
            input, and the menu button are each their own independently
            floating pill — same idea as Claude's own header, where the
            hamburger and the +/… controls read as separate objects, not
            one continuous strip. */}
        <div
          className="md:hidden fixed left-4 right-4 z-50 flex items-center justify-between gap-2.5"
          style={{ top: 'calc(env(safe-area-inset-top, 0px) + 14px)' }}>

          {/* Pill 1 — logo */}
          <div
            className="flex items-center justify-center rounded-full shrink-0 overflow-hidden"
            style={{
              width: 46, height: 46,
              background: T.navyDeep,
              border: `1px solid ${T.hairGold}`,
              boxShadow: '0 12px 28px rgba(11,30,66,0.32), 0 3px 10px rgba(11,30,66,0.18)',
              backdropFilter: 'saturate(180%) blur(20px)',
              WebkitBackdropFilter: 'saturate(180%) blur(20px)',
            }}>
            <img src={loftLogo} alt="The Loft Living Space" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          </div>

          {/* Pill 2 — date, and Pill 3 — menu button, each floating on their
              own; this wrapper is layout-only (no bg/border/shadow of its own) */}
          <div className="flex items-center gap-2.5 shrink-0">
            {/* Pill 2 — shared date picker, used by both Check-in/out (report /
                room-status date) and Calendar (which day range to view) — one
                control instead of two so they never look duplicated. */}
            {(mainSection === 'checkinout' || mainSection === 'calendar') && (
              <div className="flex items-center gap-1.5">
                {!isPreviewDate && (
                  <span className="f-thai text-[9px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: T.brass, color: T.navyDeep }}>
                    {t('cal_today')}
                  </span>
                )}
                <div className="relative">
                  <div
                    className="flex items-center rounded-full px-3.5 py-2.5"
                    style={{
                      background: T.navyDeep,
                      border: `1px solid ${isPreviewDate ? T.brass : T.hairGold}`,
                      boxShadow: isPreviewDate
                        ? `0 12px 28px rgba(11,30,66,0.32), 0 3px 10px rgba(11,30,66,0.18), 0 0 0 2px ${T.brass}55`
                        : '0 12px 28px rgba(11,30,66,0.32), 0 3px 10px rgba(11,30,66,0.18)',
                      backdropFilter: 'saturate(180%) blur(20px)',
                      WebkitBackdropFilter: 'saturate(180%) blur(20px)',
                    }}>
                    <input
                      type="date"
                      value={reportDate}
                      onChange={e => setReportDate(e.target.value)}
                      className="text-xs font-medium f-thai focus-ring"
                      style={{ background: 'transparent', border: 'none', color: '#FFFFFF' }}
                    />
                  </div>
                  {isPreviewDate && (
                    <span
                      className="absolute flex items-center justify-center rounded-full"
                      title={t('ci_preview_readonly')}
                      style={{ top: -5, right: -5, width: 17, height: 17, background: T.brass, border: `1.5px solid ${T.navyDeep}`, color: T.navyDeep, boxShadow: '0 2px 6px rgba(11,30,66,0.4)' }}>
                      <Flag size={10} strokeWidth={2.5} fill={T.navyDeep} />
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Pill 3 — menu button (+ notif badge + dropdown anchored to it) */}
            <div className="relative">
              <button
                onClick={() => setHeaderMenuOpen(v => !v)}
                className="press focus-ring flex items-center justify-center rounded-full shrink-0"
                style={{
                  width: 46, height: 46,
                  background: headerMenuOpen ? T.brass : T.navyDeep,
                  border: `1px solid ${headerMenuOpen ? T.brass : T.hairGold}`,
                  boxShadow: '0 12px 28px rgba(11,30,66,0.32), 0 3px 10px rgba(11,30,66,0.18)',
                  backdropFilter: 'saturate(180%) blur(20px)',
                  WebkitBackdropFilter: 'saturate(180%) blur(20px)',
                  color: headerMenuOpen ? T.navyDeep : 'rgba(255,255,255,0.85)',
                }}>
                <MoreHorizontal size={19} />
              </button>
              {((isAdmin && (notifBooking > 0 || notifInvoice > 0)) || notifLowStock > 0) && (
                <span
                  className="absolute rounded-full"
                  style={{ top: 1, right: 1, width: 10, height: 10, background: T.wine, border: `2px solid ${T.navyDeep}` }}
                />
              )}

              {headerMenuOpen && (
                <>
                  {/* backdrop — tap outside to close */}
                  <div className="fixed inset-0 z-40" onClick={() => setHeaderMenuOpen(false)} />
                  {/* dropdown — its own floating pill, anchored under the menu button; compact + centered */}
                  <div
                    className="absolute right-0 top-full mt-2.5 z-50 w-48 rounded-2xl p-1.5 flex flex-col gap-1"
                    style={{ background: T.navyDeep, border: `1px solid ${T.brass}40`, boxShadow: '0 16px 40px rgba(11,30,66,0.55)' }}>
                    <div className="flex items-center gap-0.5 rounded-full p-0.5" style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)' }}>
                      <button
                        onClick={() => setLang('th')}
                        className="press focus-ring flex-1 rounded-full"
                        style={{ padding: '6px 0', fontSize: 11.5, fontWeight: 700, color: lang === 'th' ? T.navyDeep : 'rgba(255,255,255,0.7)', background: lang === 'th' ? T.brass : 'transparent' }}>
                        TH
                      </button>
                      <button
                        onClick={() => setLang('en')}
                        className="press focus-ring flex-1 rounded-full"
                        style={{ padding: '6px 0', fontSize: 11.5, fontWeight: 700, color: lang === 'en' ? T.navyDeep : 'rgba(255,255,255,0.7)', background: lang === 'en' ? T.brass : 'transparent' }}>
                        EN
                      </button>
                    </div>

                    <button
                      onClick={handleEnableNotifications}
                      className="press focus-ring w-full flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs f-thai text-center"
                      style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: pushPerm === 'granted' ? T.brass : 'rgba(255,255,255,0.85)' }}>
                      {pushPerm === 'granted' ? <BellRing size={14} className="shrink-0" /> : <Bell size={14} className="shrink-0" />}
                      <span>{pushPerm === 'granted' ? t('notif_on') : t('notif_enable')}</span>
                    </button>

                    {isAdmin && (notifBooking > 0 || notifInvoice > 0) && (
                      <button
                        onClick={() => { setTodoInitialTab(notifBooking > 0 ? 'booking' : 'invoice'); setAdminTab('todo'); setHeaderMenuOpen(false); }}
                        className="press focus-ring w-full flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs font-semibold text-center"
                        style={{ background: T.brassPale, border: `1px solid ${T.hairGold}`, color: T.brassDeep }}>
                        {notifBooking > 0 && <span>📋 {notifBooking} {t('notif_booking_invoice')}</span>}
                        {notifBooking > 0 && notifInvoice > 0 && <span style={{ opacity: 0.5 }}>·</span>}
                        {notifInvoice > 0 && <span>🧾 {notifInvoice} {t('notif_invoice_pending')}</span>}
                      </button>
                    )}
                    {notifLowStock > 0 && (
                      <button
                        onClick={() => { setStockInitialTab('stock'); setAdminTab('stock'); setHeaderMenuOpen(false); }}
                        className="press focus-ring w-full flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs font-semibold text-center"
                        style={{ background: T.wineTint, border: `1px solid ${T.wine}30`, color: T.wine }}>
                        🔴 {notifLowStock} {t('notif_low_stock')}
                      </button>
                    )}

                    <button
                      onClick={handleLogout}
                      className="press focus-ring w-full flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs f-thai text-center"
                      style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: 'rgba(255,255,255,0.85)' }}>
                      <span className="shrink-0">🚪</span>
                      <span>{t('logout_label')}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
        {/* Tab Switcher — desktop: border-b tabs, mobile: bottom bar */}


        {/* Mobile main nav — floating bottom pill (thumb-reach friendly).
            Desktop uses the fixed top tab row above instead (see the
            "Desktop top nav" block); this whole bar is hidden on desktop
            now rather than double-rendering the same tabs twice. */}
        <div
          className="md:hidden fixed left-1/2 z-50 flex items-center gap-1"
          style={{
            bottom: 'calc(env(safe-area-inset-bottom, 0px) + 6px)',
            transform: 'translateX(-50%)',
            touchAction: 'none',
            background: 'rgba(255,255,255,0.14)',
            border: '1px solid rgba(255,255,255,0.32)',
            borderRadius: 999,
            padding: '8px 10px',
            boxShadow: '0 16px 36px rgba(11,30,66,0.20), 0 4px 12px rgba(11,30,66,0.10)',
            backdropFilter: 'saturate(180%) blur(20px)',
            WebkitBackdropFilter: 'saturate(180%) blur(20px)',
          }}
          onTouchStart={(e) => { handleMobileNavTouch(e); }}
          onTouchMove={(e) => { handleMobileNavTouch(e); }}
          onTouchEnd={() => { scrollToTop(); }}>
          {mobileNavItems.map(m => (
            <button key={m.key} aria-label={m.label} data-navkey={m.key}
              onClick={() => { selectMobileTab(m.key); scrollToTop(); }}
              className="press focus-ring flex items-center justify-center"
              style={{ width: mobileNavItems.length > 6 ? 42 : 46, height: 46 }}>
              <div className="flex items-center justify-center rounded-full transition-all"
                style={{ width: mobileNavItems.length > 6 ? 38 : 40, height: mobileNavItems.length > 6 ? 38 : 40, background: mainSection === m.key ? T.navy : 'transparent' }}>
                <m.Icon size={21} color={mainSection === m.key ? '#fff' : '#8A8570'} strokeWidth={mainSection === m.key ? 2.3 : 1.8} />
              </div>
            </button>
          ))}
        </div>

        {/* Etc sub-menu — labeled, shown only when the "Etc" main section is active */}
        {mainSection === 'etc' && (
          <div className="flex-shrink-0 flex md:hidden px-4 py-2.5 gap-2 overflow-x-auto mt-16" style={{ borderBottom: `1px solid ${T.hair}`, background: T.paper }}>
            {([
              ...(!isMaintenance ? [{ key: 'dashboard' as const, Icon: LayoutGrid, label: t('tab_dashboard') }] : []),
              ...(isAdmin ? [{ key: 'todo' as const, Icon: ClipboardList, label: t('tab_booking') }] : []),
              ...(isAdmin ? [{ key: 'revenue' as const, Icon: TrendingUp, label: t('tab_revenue') }] : []),
              ...((isAdmin || isMaintenance) ? [{ key: 'repair' as const, Icon: Wrench, label: t('tab_repair') }] : []),
              ...(isAdmin ? [{ key: 'summary' as const, Icon: BellRing, label: t('tab_summary') }] : []),
              ...((isAdmin || isFrontdesk) ? [{ key: 'ai' as const, Icon: Sparkles, label: t('tab_ai') }] : []),
              ...(isAdmin ? [{ key: 'users' as const, Icon: Users2, label: t('adm_tab_users') }] : []),
            ]).map(s => (
              <button key={s.key} onClick={() => { setAdminTab(s.key); scrollToTop(); }}
                className="press focus-ring f-thai flex-shrink-0 whitespace-nowrap px-3.5 py-2 rounded-full text-xs font-semibold flex items-center gap-1.5"
                style={{
                  background: adminTab === s.key ? T.navy : T.card,
                  color: adminTab === s.key ? '#fff' : T.inkSoft,
                  border: `1px solid ${adminTab === s.key ? T.navy : T.hair}`,
                }}>
                <s.Icon size={14} strokeWidth={2} />
                {s.label}
              </button>
            ))}
          </div>
        )}

        {/* Scrollable content */}
        <div
          ref={scrollAreaRef}
          className="flex-1 overflow-y-auto px-4 md:px-8 pb-32 md:pb-8 pt-20 md:pt-6"
          onTouchStart={handlePtrTouchStart}
          onTouchMove={handlePtrTouchMove}
          onTouchEnd={handlePtrTouchEnd}
        >
        {ptrRefreshableTab && (
          <div
            className="md:hidden flex items-center justify-center overflow-hidden"
            style={{ height: ptrRefreshing ? PTR_THRESHOLD : ptrDist, transition: ptrPulling ? 'none' : 'height 0.2s ease' }}
          >
            <div
              className="rounded-full"
              style={{
                width: 22, height: 22,
                border: `2.5px solid ${T.brass}`,
                borderTopColor: 'transparent',
                animation: (ptrRefreshing || ptrDist >= PTR_THRESHOLD) ? 'ptrSpin 0.7s linear infinite' : 'none',
                transform: ptrRefreshing ? 'none' : `rotate(${ptrDist * 3}deg)`,
                opacity: ptrDist > 4 || ptrRefreshing ? 1 : 0,
              }}
            />
          </div>
        )}
        {/* Admin IP Management */}
        {isAdmin && adminTab === 'dashboard' && (
          <div className="rounded-2xl px-5 py-4 mb-6 flex flex-col md:flex-row md:items-center gap-3" style={{ background: T.navyTint, border: `1px solid ${T.hairGold}` }}>
            <div className="flex-1">
              <p className="f-thai text-xs font-semibold mb-1" style={{ color: T.navy }}>{t('adm_current_ip')}</p>
              <p className="f-num text-sm font-bold" style={{ color: T.ink }}>{clientIP || '...'}</p>
            </div>
            <div className="flex-1">
              <p className="f-thai text-xs font-semibold mb-1" style={{ color: T.navy }}>{t('adm_office_ip_prefix')}</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={ipPrefixInput}
                  onChange={e => setIpPrefixInput(e.target.value)}
                  placeholder={t('adm_ip_placeholder')}
                  className="focus-ring f-num rounded-xl px-3 py-1.5 text-sm flex-1"
                  style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }}
                />
                <button
                  onClick={async () => {
                    setIpPrefixSaving(true);
                    await sbUpsert('settings', { key: 'office_ip_prefix', value: ipPrefixInput });
                    setOfficeIpPrefix(ipPrefixInput);
                    setIpPrefixSaving(false);
                  }}
                  disabled={ipPrefixSaving || ipPrefixInput === officeIpPrefix}
                  className="press focus-ring f-thai px-4 py-1.5 rounded-xl text-sm font-semibold disabled:opacity-50"
                  style={{ background: T.navy, color: '#fff' }}>
                  {ipPrefixSaving ? '...' : t('adm_save')}
                </button>
              </div>
              <p className="f-thai text-xs mt-1" style={{ color: T.inkSoft }}>
                {clientIP && ipPrefixInput
                  ? clientIP.startsWith(ipPrefixInput)
                    ? t('adm_ip_match')
                    : t('adm_ip_mismatch')
                  : ''}
              </p>
            </div>
            <div className="flex-1">
              <p className="f-thai text-xs font-semibold mb-1" style={{ color: T.navy }}>
                🔓 Exempt usernames (เข้าได้ทุก IP)
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={ipExemptInput}
                  onChange={e => setIpExemptInput(e.target.value)}
                  placeholder="username1, username2"
                  className="focus-ring f-num rounded-xl px-3 py-1.5 text-sm flex-1"
                  style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }}
                />
                <button
                  onClick={async () => {
                    setIpExemptSaving(true);
                    await sbUpsert('settings', { key: 'ip_exempt_usernames', value: ipExemptInput });
                    setIpExemptUsernames(ipExemptInput);
                    setIpExemptSaving(false);
                  }}
                  disabled={ipExemptSaving || ipExemptInput === ipExemptUsernames}
                  className="press focus-ring f-thai px-4 py-1.5 rounded-xl text-sm font-semibold disabled:opacity-50"
                  style={{ background: T.navy, color: '#fff' }}>
                  {ipExemptSaving ? '...' : t('adm_save')}
                </button>
              </div>
              <p className="f-thai text-xs mt-1" style={{ color: T.inkSoft }}>
                รายชื่อ username (คั่นด้วย , ) ที่ล็อกอินได้จากทุก IP โดยไม่ต้องอยู่ office network
              </p>
            </div>
          </div>
        )}

        {/* To-Do Tab */}
        {isAdmin && adminTab === 'todo' && (
          <BookingInvoiceTodo ref={bookingTodoRef} key={todoInitialTab} initialTab={todoInitialTab} onCountChange={(b: number, i: number) => { setNotifBooking(b); setNotifInvoice(i); }} />
        )}
        {adminTab === 'checkinout' && !isMaintenance && (
          <CheckInOut ref={checkInOutRef} viewDate={reportDate} onViewDateChange={setReportDate} hideDocs={isFrontdesk} />
        )}
        {/* Always mounted (hidden when inactive) so onLowStockChange fires on login */}
        <div className={adminTab === 'stock' || adminTab === 'parking' ? '' : 'hidden'}>
          <StockParking group={adminTab === 'parking' ? 'parking' : 'stock'} initialTab={stockInitialTab} onLowStockChange={(n) => setNotifLowStock(n)} isAdmin={isAdmin} readOnly={isFrontdesk} hiddenSections={isFrontdesk ? ['warranty', 'equipment', 'parking-in', 'parking-out', 'patrol'] : undefined} />
        </div>
        {isAdmin && adminTab === 'users' && (
          <UserManagement />
        )}
        {isAdmin && adminTab === 'summary' && (
          <DailySummary />
        )}
        {(isAdmin || isEmployee) && adminTab === 'weekly' && (
          <WeeklyCleaning />
        )}
        {(isAdmin || isFrontdesk) && adminTab === 'ai' && (
          <div className="p-4 md:p-8"><AiAssistant isAdmin={isAdmin} /></div>
        )}
        {isAdmin && adminTab === 'revenue' && (
          <RevenueDashboard />
        )}
        {isAdmin && adminTab === 'performance' && (
          <PerformanceDashboard />
        )}
        {adminTab === 'calendar' && (
          <CalendarView viewDate={reportDate} onViewDateChange={setReportDate} />
        )}
        {(isAdmin || isMaintenance) && adminTab === 'repair' && (
          <RepairList currentUser={currentUser} />
        )}

        {/* Dashboard Tab */}
        {adminTab === 'dashboard' && !isMaintenance && !isFrontdesk && <div>

        {/* Quick Links — shortcut buttons */}
        <div className="grid grid-cols-3 gap-3 mb-5">
          {([
            { icon: '✅', line1: t('adm_ql_checklist1'), line2: t('adm_ql_checklist2'), tab: 'dashboard' as const, scroll: 'checklist' },
            { icon: '📦', line1: t('adm_ql_check'),  line2: t('adm_ql_stock'),       tab: 'stock' as const, scroll: '' },
            { icon: '🚨', line1: t('adm_ql_check'),  line2: t('adm_ql_car'),   tab: 'parking' as const, scroll: 'patrol' },
          ]).map((q, i) => (
            <button key={i}
              onClick={() => {
                if (q.scroll === 'patrol') setStockInitialTab('patrol');
                else if (q.scroll === '') setStockInitialTab('stock');
                setAdminTab(q.tab);
                if (q.scroll === 'checklist') {
                  setTimeout(() => document.getElementById('daily-checklist')?.scrollIntoView({ behavior: 'smooth' }), 100);
                }
              }}
              className="press focus-ring rounded-2xl p-3 flex flex-col items-center gap-1.5 text-center"
              style={{ background: T.card, border: `1px solid ${T.hair}` }}>
              <span className="text-2xl">{q.icon}</span>
              <span className="f-thai text-xs font-semibold leading-tight" style={{ color: T.ink }}>{q.line1}<br/>{q.line2}</span>
            </button>
          ))}
        </div>

        {/* Billing Console — token modal */}
        <button
          onClick={() => setShowBillingModal(true)}
          className="press focus-ring f-thai w-full mb-5 rounded-2xl px-5 py-3 flex items-center justify-center gap-2 font-semibold"
          style={{ background: '#3A817D', color: '#FFFFFF' }}
        >
          <span className="text-lg">💳</span>
          <span>{t('adm_billing_btn')}</span>
          <span className="ml-auto text-xs" style={{ color: T.brassPale }}>{t('adm_open_new_tab')}</span>
        </button>

        {/* Billing Token Modal */}
        {showBillingModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
            <div className="rounded-2xl w-full max-w-sm p-6" style={{ background: T.card, boxShadow: '0 20px 50px rgba(11,30,66,0.4)' }}>
              <h3 className="f-display text-base font-bold mb-1" style={{ color: T.ink }}>💳 Billing Console</h3>
              <p className="f-thai text-xs mb-4" style={{ color: T.inkSoft }}>{t('adm_billing_token_prompt')}</p>
              <input
                type="password"
                value={billingToken}
                onChange={e => setBillingToken(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    localStorage.setItem('billing_token', billingToken);
                    window.open(`https://hotel-line-bot.onrender.com/?token=${encodeURIComponent(billingToken)}`, '_blank');
                    setShowBillingModal(false);
                  }
                }}
                placeholder="Admin Token"
                autoFocus
                className="focus-ring w-full rounded-xl px-4 py-2.5 text-sm mb-4"
                style={{ border: `1px solid ${T.hairGold}`, color: T.ink }}
              />
              <div className="flex gap-2">
                <button
                  onClick={() => setShowBillingModal(false)}
                  className="press focus-ring f-thai flex-1 rounded-xl py-2 text-sm"
                  style={{ border: `1px solid ${T.hairGold}`, color: T.inkSoft }}
                >{t('adm_cancel')}</button>
                <button
                  onClick={() => {
                    localStorage.setItem('billing_token', billingToken);
                    window.open(`https://hotel-line-bot.onrender.com/?token=${encodeURIComponent(billingToken)}`, '_blank');
                    setShowBillingModal(false);
                  }}
                  className="press focus-ring f-thai flex-1 rounded-xl py-2 text-sm font-semibold"
                  style={{ background: T.navy, color: '#fff' }}
                >{t('adm_enter_system')}</button>
              </div>
              {billingToken && (
                <p className="f-thai text-xs text-center mt-3" style={{ color: T.inkSoft }}>{t('adm_token_remembered')}</p>
              )}
            </div>
          </div>
        )}

        {/* Stat Cards — check-in/out counts are live-synced from the same GAS
            endpoint CheckInOut.tsx uses, so they always match the real
            checked-in/checked-out state (not the manually-typed report fields). */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-8">
          {[
            { icon: '👤', label: t('adm_stat_user'), value: currentUser?.full_name || '-' },
            { icon: '📋', label: t('adm_stat_done_tasks'), value: `${Object.values(taskStatus).filter(s => s === 'เสร็จแล้ว').length} / ${TASKS.length}` },
            { icon: '🏠', label: t('adm_stat_checkin_today'), value: `${roomCounts.checkedInToday} / ${roomCounts.arrivingToday} ${t('adm_stat_rooms')}` },
            { icon: '🧳', label: t('adm_stat_checkout_today'), value: `${roomCounts.checkedOutToday} / ${roomCounts.checkingOutToday} ${t('adm_stat_rooms')}` },
            { icon: '📄', label: t('adm_stat_all_reports'), value: `${reports.length} ${t('adm_stat_docs_unit')}` },
          ].map((c, i) => (
            <div key={i} className="rounded-2xl p-4" style={{ background: T.card, border: `1px solid ${T.hair}` }}>
              <div className="flex items-center gap-2 mb-2"><span className="text-lg">{c.icon}</span><p className="f-thai text-xs" style={{ color: T.inkSoft }}>{c.label}</p></div>
              <p className="f-num text-lg font-bold truncate" style={{ color: T.ink }}>{c.value}</p>
            </div>
          ))}
        </div>

        {submitted && (
          <div className="mb-6 rounded-2xl px-5 py-4 font-medium text-sm f-thai" style={{ background: T.sageTint, border: `1px solid ${T.sage}30`, color: T.sage }}>
            {t('adm_submitted_banner')} {today}
          </div>
        )}

        {/* Employee Info */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
          <div><label className="f-thai block text-sm font-medium mb-2" style={{ color: T.ink }}>{t('adm_employee_name_label')}</label>
            <input type="text" value={employeeName} onChange={e => setEmployeeName(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_fullname_placeholder')} /></div>
          <div><label className="f-thai block text-sm font-medium mb-2" style={{ color: T.ink }}>{t('adm_checkin_time_label')}</label>
            <input type="text" value={checkInTime} disabled className="w-full rounded-2xl px-4 py-3 cursor-not-allowed" style={{ background: T.bone, border: `1px solid ${T.hair}`, color: T.inkSoft }} /></div>
        </div>

        {/* Checklist */}
        <div id="daily-checklist" className="rounded-3xl p-6 mb-8" style={{ background: T.navyTint, border: `1px solid ${T.hairGold}` }}>
          <h2 className="f-display text-xl font-semibold mb-4" style={{ color: T.ink }}>{t('adm_checklist_title')}</h2>
          <div className="space-y-3">
            {TASKS.map((task, i) => (
              <div key={i} className="flex items-center justify-between rounded-2xl p-4" style={{ background: T.card, border: `1px solid ${T.hair}` }}>
                <div className="flex items-center gap-3">
                  <input type="checkbox" className="w-5 h-5" style={{ accentColor: T.brass }}
                    checked={!!taskChecked[i]}
                    onChange={e => setTaskChecked(prev => ({ ...prev, [i]: e.target.checked }))} />
                  <span className="f-thai text-sm" style={{ color: taskChecked[i] ? '#9CA3AF' : T.ink, textDecoration: taskChecked[i] ? 'line-through' : 'none' }}>
                    {task.url
                      ? <a href={task.url} target="_blank" rel="noreferrer" className="underline" style={{ color: T.navy }}>{t(TASK_LABEL_KEYS[i])}</a>
                      : task.tab
                        ? <button onClick={() => { if (task.todoTab) setTodoInitialTab(task.todoTab); if (task.stockTab) setStockInitialTab(task.stockTab); setAdminTab(task.tab!); }} className="underline text-left" style={{ color: T.navy }}>{t(TASK_LABEL_KEYS[i])}</button>
                        : t(TASK_LABEL_KEYS[i])}
                  </span>
                </div>
                <select className="focus-ring rounded-xl px-3 py-2 text-sm f-thai" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }}
                  value={taskStatus[i] || ''}
                  onChange={e => setTaskStatus(prev => ({ ...prev, [i]: e.target.value }))}>
                  <option value="">{t('adm_status_select')}</option>
                  <option value="เสร็จแล้ว">{t('adm_status_done')}</option>
                  <option value="กำลังดำเนินการ">{t('adm_status_inprogress')}</option>
                  <option value="รอติดตาม">{t('adm_status_followup')}</option>
                  <option value="มีปัญหา">{t('adm_status_issue')}</option>
                </select>
              </div>
            ))}
          </div>

          {/* Check-in / Check-out / TM30 / Invoice */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-8">
            <div className="rounded-2xl p-5" style={{ background: T.card, border: `1px solid ${T.hair}` }}>
              <h3 className="f-thai font-semibold mb-4" style={{ color: T.ink }}>{t('adm_checkin_today_title')}</h3>
              <div className="space-y-4">
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_checkin_guest_count')}</label>
                  <input type="number" value={checkInGuests} onChange={e => setCheckInGuests(e.target.value)} className="focus-ring w-full rounded-xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder="0" /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_checkin_rooms_label')}</label>
                  <textarea rows={3} value={checkInRooms} onChange={e => setCheckInRooms(e.target.value)} className="focus-ring w-full rounded-xl p-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_rooms_eg1')} /></div>
              </div>
            </div>
            <div className="rounded-2xl p-5" style={{ background: T.card, border: `1px solid ${T.hair}` }}>
              <h3 className="f-thai font-semibold mb-4" style={{ color: T.ink }}>{t('adm_checkout_today_title')}</h3>
              <div className="space-y-4">
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_checkout_guest_count')}</label>
                  <input type="number" value={checkOutGuests} onChange={e => setCheckOutGuests(e.target.value)} className="focus-ring w-full rounded-xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder="0" /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_checkout_rooms_label')}</label>
                  <textarea rows={3} value={checkOutRooms} onChange={e => setCheckOutRooms(e.target.value)} className="focus-ring w-full rounded-xl p-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_rooms_eg2')} /></div>
              </div>
            </div>
            <div className="rounded-2xl p-5" style={{ background: T.card, border: `1px solid ${T.hair}` }}>
              <h3 className="f-thai font-semibold mb-4" style={{ color: T.ink }}>{t('adm_tm30_booking_title')}</h3>
              <div className="space-y-4">
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_tm30_complete_q')}</label>
                  <select value={tm30Status} onChange={e => setTm30Status(e.target.value)} className="focus-ring w-full rounded-xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }}>
                    <option value="">{t('adm_select')}</option><option value="ครบแล้ว">{t('adm_tm30_complete')}</option><option value="ยังไม่ครบ">{t('adm_tm30_incomplete')}</option>
                  </select></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_new_bookings_count')}</label>
                  <input type="number" value={newBookings} onChange={e => setNewBookings(e.target.value)} className="focus-ring w-full rounded-xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder="0" /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_new_booking_rooms_label')}</label>
                  <textarea rows={3} value={newBookingRooms} onChange={e => setNewBookingRooms(e.target.value)} className="focus-ring w-full rounded-xl p-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_rooms_eg3')} /></div>
              </div>
            </div>
            <div className="rounded-2xl p-5" style={{ background: T.card, border: `1px solid ${T.hair}` }}>
              <h3 className="f-thai font-semibold mb-4" style={{ color: T.ink }}>{t('adm_invoice_receipt_title')}</h3>
              <div className="space-y-4">
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_invoice_count')}</label>
                  <input type="number" value={invoiceRooms} onChange={e => setInvoiceRooms(e.target.value)} className="focus-ring w-full rounded-xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder="0" /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_invoice_total_label')}</label>
                  <input type="number" value={invoiceTotal} onChange={e => setInvoiceTotal(e.target.value)} className="focus-ring w-full rounded-xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder="0.00" /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_invoice_room_numbers_label')}</label>
                  <textarea rows={3} value={invoiceRoomNumbers} onChange={e => setInvoiceRoomNumbers(e.target.value)} className="focus-ring w-full rounded-xl p-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_rooms_eg4')} /></div>
              </div>
            </div>
          </div>
        </div>

        {/* Stock */}
        <div className="rounded-3xl p-6 mb-8" style={{ background: T.navyDeep }}>
          <h2 className="f-display text-xl font-semibold mb-6" style={{ color: T.brass }}>{t('adm_stock_purchase_title')}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-2xl p-5" style={{ background: T.card }}>
              <h3 className="f-thai font-semibold mb-4" style={{ color: T.ink }}>{t('adm_stock_low_title')}</h3>
              <div className="space-y-4">
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_stock_items_label')}</label>
                  <textarea rows={5} value={stockItems} onChange={e => setStockItems(e.target.value)} className="focus-ring w-full rounded-2xl p-4" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_stock_items_eg')} /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_stock_qty_label')}</label>
                  <textarea rows={4} value={stockQty} onChange={e => setStockQty(e.target.value)} className="focus-ring w-full rounded-2xl p-4" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_stock_qty_eg')} /></div>
              </div>
            </div>
            <div className="rounded-2xl p-5" style={{ background: T.card }}>
              <h3 className="f-thai font-semibold mb-4" style={{ color: T.ink }}>{t('adm_create_purchase_title')}</h3>
              <div className="space-y-4">
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_supplier_label')}</label>
                  <input type="text" value={supplier} onChange={e => setSupplier(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_supplier_placeholder')} /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_budget_label')}</label>
                  <input type="number" value={budget} onChange={e => setBudget(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder="0.00" /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_purchase_status_label')}</label>
                  <select value={purchaseStatus} onChange={e => setPurchaseStatus(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }}>
                    <option value="">{t('adm_select_status')}</option><option value="รออนุมัติ">{t('adm_purchase_status_pending')}</option><option value="สั่งซื้อแล้ว">{t('adm_purchase_status_ordered')}</option><option value="ได้รับสินค้าแล้ว">{t('adm_purchase_status_received')}</option>
                  </select></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_purchase_note_label')}</label>
                  <textarea rows={4} value={purchaseNote} onChange={e => setPurchaseNote(e.target.value)} className="focus-ring w-full rounded-2xl p-4" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_purchase_note_placeholder')} /></div>
              </div>
            </div>
          </div>
          <div className="flex justify-end mt-4">
            <button
              onClick={handleSaveStock}
              disabled={stockSaving}
              className="press focus-ring f-thai px-6 py-2.5 rounded-xl text-sm font-semibold"
              style={
                stockSaved ? { background: T.sage, color: '#fff' } :
                stockSaving ? { background: '#4B5563', color: '#9CA3AF', cursor: 'not-allowed' } :
                { background: T.brass, color: T.navyDeep }
              }
            >
              {stockSaving ? t('adm_stock_saving') : stockSaved ? t('adm_stock_saved') : t('adm_stock_save_btn')}
            </button>
          </div>
        </div>

        {/* Documents */}
        <div className="rounded-3xl p-6 mb-8" style={{ background: T.navyTint, border: `1px solid ${T.hairGold}` }}>
          <h2 className="f-display text-xl font-semibold mb-6" style={{ color: T.navy }}>{t('adm_docs_extra_title')}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-2xl p-5" style={{ background: T.card, border: `1px solid ${T.hair}` }}>
              <h3 className="f-thai font-semibold mb-4" style={{ color: T.ink }}>{t('adm_docs_today_title')}</h3>
              <div className="space-y-4">
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_doc_list_label')}</label>
                  <textarea rows={6} value={docList} onChange={e => setDocList(e.target.value)} className="focus-ring w-full rounded-2xl p-4" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_doc_list_eg')} /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_doc_count_label')}</label>
                  <input type="number" value={docCount} onChange={e => setDocCount(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder="0" /></div>
              </div>
            </div>
            <div className="rounded-2xl p-5" style={{ background: T.card, border: `1px solid ${T.hair}` }}>
              <h3 className="f-thai font-semibold mb-4" style={{ color: T.ink }}>{t('adm_extra_tasks_title')}</h3>
              <div className="space-y-4">
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_task_detail_label')}</label>
                  <textarea rows={6} value={extraTask} onChange={e => setExtraTask(e.target.value)} className="focus-ring w-full rounded-2xl p-4" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder={t('adm_task_detail_placeholder')} /></div>
                <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_task_status_label')}</label>
                  <select value={extraTaskStatus} onChange={e => setExtraTaskStatus(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ border: `1px solid ${T.hairGold}`, color: T.ink }}>
                    <option value="">{t('adm_select_status')}</option><option value="เสร็จแล้ว">{t('adm_status_done')}</option><option value="กำลังดำเนินการ">{t('adm_status_inprogress')}</option><option value="รอติดตาม">{t('adm_status_followup')}</option>
                  </select></div>
              </div>
            </div>
          </div>
        </div>

        {/* KPI */}
        <div className="rounded-3xl p-6 mb-8" style={{ background: T.brassPale, border: `1px solid ${T.hairGold}` }}>
          <h2 className="f-display text-lg font-semibold mb-4" style={{ color: T.brassDeep }}>Daily KPI</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_kpi_reply_label')}</label>
              <select value={kpiReply} onChange={e => setKpiReply(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }}>
                <option value="">{t('adm_select')}</option><option>{t('adm_yes')}</option><option>{t('adm_no')}</option>
              </select></div>
            <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_kpi_pending_label')}</label>
              <input type="number" value={kpiPending} onChange={e => setKpiPending(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder="0" /></div>
            <div><label className="f-thai block text-sm mb-2" style={{ color: T.inkSoft }}>{t('adm_kpi_errors_label')}</label>
              <input type="number" value={kpiErrors} onChange={e => setKpiErrors(e.target.value)} className="focus-ring w-full rounded-2xl px-4 py-3" style={{ background: T.card, border: `1px solid ${T.hairGold}`, color: T.ink }} placeholder="0" /></div>
          </div>
        </div>

        {/* Footer */}
        <div className="rounded-3xl p-5 mb-8" style={{ background: T.navyDeep }}>
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <h2 className="f-display text-base font-semibold" style={{ color: T.brass }}>{t('adm_report_system_title')}</h2>
              <p className="f-thai text-sm mt-1" style={{ color: 'rgba(255,255,255,0.6)' }}>{t('adm_report_system_desc')}</p>
            </div>
            <div className="rounded-2xl px-4 py-3 text-sm flex-shrink-0" style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)' }}>
              <p className="f-thai font-medium" style={{ color: '#FFFFFF' }}>{t('report_date_label')}</p>
              <p className="f-num" style={{ color: 'rgba(255,255,255,0.6)' }}>{today}</p>
            </div>
          </div>
        </div>

        {/* Report History */}
        <div className="rounded-3xl p-6 mb-8" style={{ background: T.card, border: `1px solid ${T.hair}` }}>
          <div className="flex items-center justify-between mb-4">
            <h2 className="f-display text-xl font-semibold" style={{ color: T.ink }}>{isAdmin ? t('adm_all_reports') : t('adm_my_reports')}</h2>
            <span className="f-thai text-sm" style={{ color: T.inkSoft }}>{reports.length} {t('adm_reports_unit')}</span>
          </div>
          {reportsLoading ? (
            <div className="text-center py-10 text-sm f-thai" style={{ color: T.inkSoft }}>{t('adm_loading')}</div>
          ) : reports.length === 0 ? (
            <div className="text-center py-10 text-sm f-thai" style={{ color: T.inkSoft }}>{t('adm_no_reports_yet')}</div>
          ) : (
            <div className="space-y-3">
              {reports.map(report => (
                <div key={report.id} className="press rounded-2xl p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4" style={{ border: `1px solid ${T.hair}` }}>
                  <div>
                    <p className="f-thai font-semibold" style={{ color: T.ink }}>{report.employee}</p>
                    <p className="f-thai text-sm" style={{ color: T.inkSoft }}>{report.date} • {t('adm_sent_at')} {report.submit_time}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="f-thai px-3 py-1 rounded-full text-sm font-medium" style={{ background: T.sageTint, color: T.sage }}>{report.status}</span>
                    <button onClick={() => setSelectedReport(report)}
                      className="press focus-ring f-thai px-4 py-2 rounded-xl text-sm" style={{ background: T.navy, color: '#fff' }}>{t('adm_view_report')}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Submit */}
        <div className="flex justify-center mb-4">
          <button onClick={handleSubmitReport} disabled={submitted || authLoading}
            className="press focus-ring f-thai px-10 py-4 rounded-2xl text-lg font-semibold"
            style={
              submitted ? { background: '#8FD4A5', color: '#fff', cursor: 'not-allowed', opacity: 0.8 }
              : authLoading ? { background: '#9CA3AF', color: '#fff', cursor: 'not-allowed' }
              : { background: `linear-gradient(90deg, ${T.brass}, ${T.navy})`, color: '#fff' }
            }>
            {authLoading ? t('adm_submitting') : submitted ? t('adm_submitted_done') : t('adm_submit_daily_report')}
          </button>
        </div>

        </div>
      }{/* end dashboard tab */}

      </div>{/* end inner card */}
    </div>{/* end outer wrapper */}

      {/* Modal — แสดงสรุปอัตโนมัติ */}
      {selectedReport && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="rounded-3xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto" style={{ background: T.card, boxShadow: '0 20px 50px rgba(11,30,66,0.4)' }}>
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="f-display text-xl font-bold" style={{ color: T.ink }}>{t('adm_report_detail_title')}</h2>
                <p className="f-thai text-sm mt-1" style={{ color: T.inkSoft }}>{selectedReport.employee} • {selectedReport.date} • {selectedReport.submit_time}</p>
              </div>
              <button onClick={() => setSelectedReport(null)} className="press focus-ring f-thai px-4 py-2 rounded-xl text-sm" style={{ border: `1px solid ${T.hairGold}`, color: T.inkSoft }}>{t('adm_close')}</button>
            </div>

            {/* ข้อมูลหลัก */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
              {[
                { label: 'Check-in', value: `${selectedReport.check_in_guests || '0'} ${t('adm_guests_unit')}` },
                { label: 'Check-out', value: `${selectedReport.check_out_guests || '0'} ${t('adm_guests_unit')}` },
                { label: 'TM30', value: selectedReport.tm30_status || '-' },
                { label: 'Invoice', value: selectedReport.invoice_total ? `฿${Number(selectedReport.invoice_total).toLocaleString()}` : '-' },
              ].map((c, i) => (
                <div key={i} className="rounded-2xl p-3 text-center" style={{ background: T.bone }}>
                  <p className="f-thai text-xs mb-1" style={{ color: T.inkSoft }}>{c.label}</p>
                  <p className="f-num font-bold text-sm" style={{ color: T.ink }}>{c.value}</p>
                </div>
              ))}
            </div>

            {/* สรุปอัตโนมัติ */}
            <div className="space-y-4 text-sm">
              <div className="rounded-2xl p-4" style={{ background: T.sageTint, border: `1px solid ${T.sage}30` }}>
                <p className="f-thai font-semibold mb-2" style={{ color: T.sage }}>{t('adm_completed_tasks')}</p>
                <p className="f-thai whitespace-pre-wrap leading-relaxed" style={{ color: T.inkSoft }}>{selectedReport.completed_tasks || '-'}</p>
              </div>
              <div className="rounded-2xl p-4" style={{ background: T.brassPale, border: `1px solid ${T.hairGold}` }}>
                <p className="f-thai font-semibold mb-2" style={{ color: T.brassDeep }}>{t('adm_pending_followup_tasks')}</p>
                <p className="f-thai whitespace-pre-wrap leading-relaxed" style={{ color: T.inkSoft }}>{selectedReport.pending_tasks || '-'}</p>
              </div>
              <div className="rounded-2xl p-4" style={{ background: T.wineTint, border: `1px solid ${T.wine}30` }}>
                <p className="f-thai font-semibold mb-2" style={{ color: T.wine }}>{t('adm_issues_found')}</p>
                <p className="f-thai whitespace-pre-wrap leading-relaxed" style={{ color: T.inkSoft }}>{selectedReport.issues_found || '-'}</p>
              </div>
              <div className="rounded-2xl p-4" style={{ background: T.navyTint, border: `1px solid ${T.hairGold}` }}>
                <p className="f-thai font-semibold mb-2" style={{ color: T.navy }}>{t('adm_kpi_summary')}</p>
                <p className="f-thai whitespace-pre-wrap leading-relaxed" style={{ color: T.inkSoft }}>{selectedReport.suggestions || '-'}</p>
              </div>

              {/* รายละเอียดเพิ่มเติม */}
              <details className="rounded-2xl overflow-hidden" style={{ border: `1px solid ${T.hair}` }}>
                <summary className="f-thai px-4 py-3 font-medium cursor-pointer" style={{ color: T.ink }}>{t('adm_more_details')}</summary>
                <div className="f-thai px-4 pb-4 space-y-2 pt-2" style={{ color: T.inkSoft }}>
                  <p><span className="font-medium" style={{ color: T.ink }}>{t('adm_checkin_time_colon')}</span> {selectedReport.check_in_time || '-'}</p>
                  <p><span className="font-medium" style={{ color: T.ink }}>{t('adm_checkin_rooms_colon')}</span> {selectedReport.check_in_rooms || '-'}</p>
                  <p><span className="font-medium" style={{ color: T.ink }}>{t('adm_checkout_rooms_colon')}</span> {selectedReport.check_out_rooms || '-'}</p>
                  <p><span className="font-medium" style={{ color: T.ink }}>{t('adm_extra_bookings_colon')}</span> {selectedReport.new_bookings || '-'} {t('adm_rooms_unit')} ({selectedReport.new_booking_rooms || '-'})</p>
                  <p><span className="font-medium" style={{ color: T.ink }}>{t('adm_invoice_colon')}</span> {selectedReport.invoice_rooms || '-'} {t('adm_rooms_unit')} {t('adm_room_number_label')} {selectedReport.invoice_room_numbers || '-'}</p>
                </div>
              </details>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
// trigger Fri Jun  5 06:18:58 +07 2026
// rebuild Fri Jun  5 06:21:47 +07 2026

