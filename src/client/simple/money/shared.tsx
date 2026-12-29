import { Ban, Camera, CheckCheck, Clock, MessageCircleQuestion, MessageSquareText, Wrench } from 'lucide-react';
import type { Lang } from '@shared/i18n';
import type { CorrectionRequestItem, TransactionItem } from '../../lib/api';
import type { OutboxEntry } from '../../lib/offlineQueue';
import { plainServerMessage, timeLabel, useSimple } from '../context';
import { headLook, headName, IN_COLOR } from '../heads';
import { Chip, IconTile, inr } from '../kit';

export function latestQuestion(tx: TransactionItem): string | null {
  const q = [...(tx.reviews ?? [])].reverse().find((r) => r.action === 'query');
  return q?.note ?? null;
}

export function hasReplied(tx: TransactionItem): boolean {
  const last = (tx.reviews ?? [])[tx.reviews ? tx.reviews.length - 1 : 0];
  return last?.action === 'reply';
}

export function entryTitle(tx: Pick<TransactionItem, 'type' | 'payerName' | 'headId' | 'headNameHi' | 'headNameEn'>, lang: Lang): string {
  if (tx.type === 'received' && tx.payerName) return tx.payerName;
  return headName({ id: tx.headId, nameHi: tx.headNameHi, nameEn: tx.headNameEn }, lang);
}

/** Money from Vikram sir that the supervisor wrote (entries from his own handovers have ids "txn_hnd_…") */
export function isOwnerMoneyWrittenByMe(tx: Pick<TransactionItem, 'id' | 'type' | 'receivedSource'>): boolean {
  return tx.type === 'received' && tx.receivedSource === 'owner_handover' && !tx.id.startsWith('txn_hnd_');
}

export function modeLabel(mode: string, lang: Lang): string {
  if (mode === 'upi') return 'UPI';
  if (mode === 'bank') return lang === 'hi' ? 'बैंक' : 'Bank';
  return lang === 'hi' ? 'नकद' : 'Cash';
}

export function EntryChips({ tx, correction }: { tx: TransactionItem; correction?: CorrectionRequestItem }) {
  const { tr } = useSimple();
  const chips = [];
  if (tx.cancelledAt) chips.push(<Chip key="x" tone="out" icon={Ban}>{tr('रद्द', 'Cancelled')}</Chip>);
  else {
    if (tx.reviewStatus === 'queried' && !hasReplied(tx)) chips.push(<Chip key="q" tone="out" icon={MessageCircleQuestion}>{tr('सवाल है', 'Question')}</Chip>);
    if (tx.reviewStatus === 'queried' && hasReplied(tx)) chips.push(<Chip key="r" tone="info" icon={MessageSquareText}>{tr('जवाब भेजा', 'Replied')}</Chip>);
    if (tx.reviewStatus === 'checked') chips.push(<Chip key="c" tone="in" icon={CheckCheck}>{tr('जाँच हो गई', 'Checked')}</Chip>);
    if (isOwnerMoneyWrittenByMe(tx) && tx.verificationStatus === 'unverified') {
      chips.push(<Chip key="o" tone="amber" icon={Clock}>{tr('विक्रम सर देखेंगे', 'Vikram sir will check')}</Chip>);
    }
    if (!tx.receiptKey && tx.type === 'paid') chips.push(<Chip key="p" tone="soft" icon={Camera}>{tr('बिल नहीं', 'No bill')}</Chip>);
    if (correction?.status === 'pending') chips.push(<Chip key="f" tone="amber" icon={Wrench}>{tr('ठीक करने को भेजा', 'Fix requested')}</Chip>);
  }
  if (chips.length === 0) return null;
  return <div className="flex flex-wrap gap-1.5 mt-1.5">{chips}</div>;
}

export function EntryRow({ tx, onClick, correction }: { tx: TransactionItem; onClick?: () => void; correction?: CorrectionRequestItem }) {
  const { lang } = useSimple();
  const look = headLook(tx.headId);
  const isIn = tx.type === 'received';
  return (
    <button type="button" onClick={onClick} className="press w-full text-left flex items-start gap-3 px-4 py-3.5 bg-white">
      <IconTile Icon={look.Icon} color={isIn ? IN_COLOR : look.color} size={48} />
      <span className="flex-1 min-w-0">
        <span className="flex items-start justify-between gap-2">
          <span className={`text-[17px] font-bold leading-snug break-words ${tx.cancelledAt ? 'line-through text-ink-3' : 'text-ink'}`}>
            {entryTitle(tx, lang)}
          </span>
          <span className={`num text-[19px] font-bold whitespace-nowrap ${tx.cancelledAt ? 'text-ink-3 line-through' : isIn ? 'text-in' : 'text-out'}`}>
            {isIn ? '+' : '−'}
            {inr(tx.amountPaise)}
          </span>
        </span>
        <span className="block text-[14px] text-ink-3 leading-snug mt-0.5">
          {timeLabel(tx.createdAt, lang)} • {tx.siteName}
          {tx.mode !== 'cash' ? ` • ${modeLabel(tx.mode, lang)}` : ''}
        </span>
        <EntryChips tx={tx} correction={correction} />
      </span>
    </button>
  );
}

/** A money entry still on the phone (not on the server yet) */
export function QueuedRow({ entry }: { entry: OutboxEntry }) {
  const { lang, tr, session } = useSimple();
  const p = entry.payload;
  const head = session.bootstrap.heads.find((h) => h.id === p.headId);
  const look = headLook(p.headId);
  const isIn = p.type === 'received';
  const title = isIn && p.payerName ? p.payerName : head ? headName(head, lang) : p.headId;
  return (
    <div className="flex items-start gap-3 px-4 py-3.5 bg-white">
      <IconTile Icon={look.Icon} color={isIn ? IN_COLOR : look.color} size={48} />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <span className="text-[17px] font-bold leading-snug break-words">{title}</span>
          <span className={`num text-[19px] font-bold whitespace-nowrap ${isIn ? 'text-in' : 'text-out'}`}>
            {isIn ? '+' : '−'}
            {inr(p.amountPaise)}
          </span>
        </div>
        <p className="text-[14px] text-ink-3 leading-snug mt-0.5">{timeLabel(entry.createdAt, lang)}</p>
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {entry.status === 'rejected' ? (
            <Chip tone="out">{entry.rejectionScope === 'receipt' ? tr('एंट्री गई, फोटो नहीं गई', 'Entry sent, photo failed') : tr('नहीं गई', 'Not accepted')}</Chip>
          ) : (
            <Chip tone="amber" icon={Clock}>
              {entry.entrySavedOnServer ? tr('फोटो भेजना बाकी', 'Photo not sent yet') : tr('भेजना बाकी', 'Not sent yet')}
            </Chip>
          )}
        </div>
        {entry.status === 'rejected' && entry.lastError ? (
          <p className="text-[14px] font-semibold text-out-dark mt-1.5">{plainServerMessage(entry.lastError, lang)}</p>
        ) : null}
      </div>
    </div>
  );
}
