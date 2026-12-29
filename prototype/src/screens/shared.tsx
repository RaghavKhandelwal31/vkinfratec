import { Camera, CheckCheck, ChevronRight, Clock, CloudUpload, MessageCircleQuestion, MessageSquareText, type LucideIcon } from 'lucide-react';
import { headById, personById, SITES, type Entry } from '../data';
import { useApp } from '../store';
import { Card, Chip, HeadIcon, inr, timeLabel } from '../ui/kit';

/** One "to do" item: icon, what happened, and the single action that resolves it. */
export function TodoRow({
  Icon,
  tone,
  title,
  sub,
  action,
  onClick,
}: {
  Icon: LucideIcon;
  tone: 'amber' | 'out' | 'info' | 'in';
  title: string;
  sub: string;
  action?: string;
  onClick?: () => void;
}) {
  const ring = {
    amber: 'bg-amber-soft text-amber-ink',
    out: 'bg-out-soft text-out',
    info: 'bg-info-soft text-info',
    in: 'bg-in-soft text-in',
  }[tone];
  return (
    <Card className="p-4" onClick={onClick}>
      <div className="flex items-center gap-3">
        <span className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${ring}`}>
          <Icon className="w-7 h-7" strokeWidth={2.2} />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-[17px] font-bold leading-snug">{title}</p>
          <p className="text-[14px] text-ink-3 leading-snug line-clamp-2">{sub}</p>
        </div>
        {action ? (
          <span className="shrink-0 inline-flex items-center gap-0.5 h-10 pl-3 pr-2 rounded-xl bg-ink text-white text-[15px] font-bold font-display">
            {action}
            <ChevronRight className="w-4 h-4" />
          </span>
        ) : null}
      </div>
    </Card>
  );
}

export function siteName(id: string, lang: 'hi' | 'en'): string {
  const s = SITES.find((x) => x.id === id);
  return s ? (lang === 'hi' ? s.hi : s.en) : id;
}

export function EntryStatus({ e, compact = false }: { e: Entry; compact?: boolean }) {
  const { tr } = useApp();
  const chips = [];
  if (e.sync === 'waiting') chips.push(<Chip key="w" tone="amber" icon={Clock}>{tr('भेजना बाकी', 'Not sent yet')}</Chip>);
  if (e.sync === 'sending') chips.push(<Chip key="s" tone="info" icon={CloudUpload}>{tr('भेज रहे हैं', 'Sending')}</Chip>);
  if (e.review === 'question') chips.push(<Chip key="q" tone="out" icon={MessageCircleQuestion}>{tr('सवाल है', 'Question')}</Chip>);
  if (e.review === 'replied') chips.push(<Chip key="r" tone="info" icon={MessageSquareText}>{tr('जवाब भेजा', 'Replied')}</Chip>);
  if (e.review === 'checked' && !compact) chips.push(<Chip key="c" tone="in" icon={CheckCheck}>{tr('जाँच हो गई', 'Checked')}</Chip>);
  if (!e.photo && e.kind === 'out') chips.push(<Chip key="p" tone="soft" icon={Camera}>{tr('बिल नहीं', 'No bill')}</Chip>);
  if (chips.length === 0) return null;
  return <div className="flex flex-wrap gap-1.5 mt-1.5">{chips}</div>;
}

export function EntryRow({ e, onClick, showPerson = false }: { e: Entry; onClick?: () => void; showPerson?: boolean }) {
  const { lang, tr } = useApp();
  const head = headById(e.headId);
  const title = e.kind === 'in' ? (e.payer ?? tr('पैसा आया', 'Money in')) : lang === 'hi' ? head.hi : head.en;
  const person = personById(e.by);
  return (
    <button type="button" onClick={onClick} className="press w-full text-left flex items-start gap-3 px-4 py-3.5 bg-white">
      <HeadIcon head={e.kind === 'in' ? { ...head, color: '#0E7A4B' } : head} size={48} />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <span className="text-[17px] font-bold text-ink leading-snug break-words">{title}</span>
          <span className={`num text-[19px] font-bold whitespace-nowrap ${e.kind === 'in' ? 'text-in' : 'text-out'}`}>
            {e.kind === 'in' ? '+' : '−'}
            {inr(e.paise)}
          </span>
        </div>
        <div className="text-[14px] text-ink-3 leading-snug mt-0.5">
          {showPerson ? `${lang === 'hi' ? person.hi : person.en} • ` : ''}
          {timeLabel(e.at, lang)} • {siteName(e.siteId, lang)}
          {e.mode !== 'cash' ? ` • ${e.mode === 'upi' ? 'UPI' : tr('बैंक', 'Bank')}` : ''}
        </div>
        <EntryStatus e={e} compact />
      </div>
    </button>
  );
}
