import { useState } from 'react';
import { T } from './theme';
import { useLang } from './LanguageContext';
import WeeklyCleaning from './WeeklyCleaning';
import MeterReadings from './MeterReadings';

// เมนูหลัก "แม่บ้าน / Maid" — แท็บ: รอบทำความสะอาดรายสัปดาห์ · ค่าไฟรายเดือน
export default function MaidPage() {
  const { t } = useLang();
  const [tab, setTab] = useState<'weekly' | 'meter'>('weekly');
  const tabBtn = (key: 'weekly' | 'meter', label: string) => (
    <button key={key} role="tab" aria-selected={tab === key} className="press focus-ring" onClick={() => setTab(key)}
      style={{ minHeight: 44, padding: '8px 16px', borderRadius: 999, fontSize: 14, fontWeight: 700, cursor: 'pointer',
        border: `1px solid ${tab === key ? T.navy : T.hair}`, background: tab === key ? T.navy : '#fff', color: tab === key ? '#fff' : T.ink }}>
      {label}
    </button>
  );
  return (
    <div>
      <div role="tablist" className="px-4 md:px-8 pt-4" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {tabBtn('weekly', t('maid_tab_weekly'))}
        {tabBtn('meter', t('maid_tab_meter'))}
      </div>
      {tab === 'weekly' ? <WeeklyCleaning /> : <MeterReadings />}
    </div>
  );
}
