import { AlertTriangle, ChevronRight } from 'lucide-react';
import type { Lang } from '@shared/i18n';
import type { SupervisorTodoItem, SupervisorTodoTarget } from '../lib/uiHelpers';

interface SupervisorTodoCardProps {
  lang: Lang;
  items: SupervisorTodoItem[];
  onOpenTarget: (tab: SupervisorTodoTarget) => void;
}

const ITEM_LABELS: Record<Lang, Record<SupervisorTodoItem['key'], string>> = {
  en: {
    surprise_count: 'Surprise Count',
    weekly_count: 'Cash Count Due',
    pending_handover: 'Confirm Cash',
    courier_salary: 'Salary Cash',
    offline_queue: 'Offline Queue',
  },
  hi: {
    surprise_count: 'सरप्राइज़ गिनती',
    weekly_count: 'कैश गिनती बाकी',
    pending_handover: 'हैंडओवर पुष्टि',
    courier_salary: 'वेतन नकद',
    offline_queue: 'ऑफलाइन कतार',
  },
};

export function SupervisorTodoCard({ lang, items, onOpenTarget }: SupervisorTodoCardProps) {
  if (items.length === 0) return null;

  const totalWaiting = items.reduce((sum, item) => sum + item.count, 0);

  return (
    <section
      aria-label={lang === 'hi' ? 'बाकी काम' : 'To do'}
      className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-2.5 mb-2.5 space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          <span>
            {lang === 'hi' ? `बाकी काम (${totalWaiting})` : `To do (${totalWaiting})`}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => onOpenTarget(item.targetTab)}
            className={`min-h-11 px-2.5 py-1.5 rounded-xl border text-left text-[11px] leading-tight font-bold flex items-center justify-between gap-1 cursor-pointer ${
              item.urgent
                ? 'bg-red-50 hover:bg-red-100 border-red-300 text-red-950'
                : 'bg-white hover:bg-amber-100/60 border-amber-300 text-slate-900'
            }`}
          >
            <span className="min-w-0 break-words">{ITEM_LABELS[lang][item.key]}</span>
            <span className="inline-flex items-center gap-0.5 shrink-0 font-mono-num">
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                  item.urgent ? 'bg-red-600 text-white' : 'bg-[#1E293B] text-white'
                }`}
              >
                {item.count}
              </span>
              <ChevronRight className="w-3.5 h-3.5 opacity-70" />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
