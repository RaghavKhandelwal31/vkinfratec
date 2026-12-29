import { useState } from 'react';
import { AlertTriangle, Check, HandCoins, Image as ImageIcon, MessageCircleQuestion, X } from 'lucide-react';
import type { Lang } from '@shared/i18n';
import { formatINR } from '@shared/money';
import { apiJson, type OwnerMoneyToCheckItem } from '../lib/api';

interface OwnerMoneyChecksProps {
  lang: Lang;
  items: OwnerMoneyToCheckItem[];
  /** Total waiting, which can be more than the rows sent */
  total: number;
  onChanged: () => void;
  onPreviewUrl?: (url: string) => void;
}

const MODE_LABEL: Record<string, { hi: string; en: string }> = {
  cash: { hi: 'नकद', en: 'Cash' },
  upi: { hi: 'UPI', en: 'UPI' },
  bank: { hi: 'बैंक', en: 'Bank' },
};

function shortDate(ymd: string, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(
    new Date(`${ymd}T12:00:00+05:30`)
  );
}

/**
 * Money from Vikram sir that supervisors wrote themselves. It already counts in their balance;
 * he only ticks it (verify) or, if something is wrong, sends the supervisor a question.
 */
export function OwnerMoneyChecks({ lang, items, total, onChanged, onPreviewUrl }: OwnerMoneyChecksProps) {
  const hi = lang === 'hi';
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [wrongId, setWrongId] = useState<string | null>(null);
  const [wrongNote, setWrongNote] = useState('');

  const verify = async (id: string) => {
    await apiJson(`/api/admin/transactions/${id}/verify`, { method: 'POST' });
  };

  const tick = async (id: string) => {
    if (busy) return;
    setBusy(id);
    setError('');
    try {
      await verify(id);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setBusy(null);
    }
  };

  const tickAll = async () => {
    if (busy) return;
    const open = items.filter((i) => i.reviewStatus !== 'queried');
    if (!open.length) return;
    const ok = window.confirm(
      hi
        ? `${open.length} एंट्री सही मानकर ✓ करें? (जिन पर आपने सवाल भेजा है, वे छोड़ दी जाएंगी)`
        : `Tick ${open.length} entries as correct? (Entries you asked about are skipped)`
    );
    if (!ok) return;
    setBusy('all');
    setError('');
    try {
      for (const item of open) await verify(item.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setBusy(null);
      onChanged();
    }
  };

  const sendWrong = async (id: string) => {
    const note = wrongNote.trim();
    if (busy || note.length < 2) return;
    setBusy(id);
    setError('');
    try {
      await apiJson(`/api/admin/transactions/${id}/review`, { method: 'POST', body: JSON.stringify({ action: 'query', note }) });
      setWrongId(null);
      setWrongNote('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send');
    } finally {
      setBusy(null);
    }
  };

  const quickReasons = hi
    ? ['रकम गलत है', 'मैंने यह पैसा नहीं दिया', 'तारीख या साइट गलत है']
    : ['The amount is wrong', 'I did not give this money', 'The date or site is wrong'];
  const openCount = items.filter((i) => i.reviewStatus !== 'queried').length;

  return (
    <section className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <HandCoins className="w-5 h-5 text-amber-700 shrink-0" />
            {hi ? `आपसे मिला पैसा, सुपरवाइज़र ने लिखा (${total})` : `Money from you, written by supervisors (${total})`}
          </h2>
          <p className="text-xs text-slate-700 mt-0.5">
            {hi
              ? 'यह पैसा उनके हिसाब में जुड़ चुका है। सही हो तो ✓ करें, गलत हो तो ✗ दबाकर पूछें।'
              : 'It already counts in their balance. Tick it if it is right; tap ✗ to ask if not.'}
          </p>
        </div>
        {openCount > 1 ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void tickAll()}
            className="min-h-11 px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-sm font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Check className="w-4 h-4" />
            {hi ? `सब सही (${openCount})` : `All correct (${openCount})`}
          </button>
        ) : null}
      </div>

      <ul className="divide-y divide-amber-200 bg-white rounded-xl border border-amber-200">
        {items.map((item) => (
          <li key={item.id} className="p-3 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-bold text-slate-900 break-words">{item.supervisorName}</div>
                <div className="text-xs text-slate-600">
                  {shortDate(item.txnDate, lang)} • {hi ? MODE_LABEL[item.mode]?.hi : MODE_LABEL[item.mode]?.en} • {item.siteName}
                </div>
                {item.details ? <div className="text-xs text-slate-800 mt-0.5 break-words">"{item.details}"</div> : null}
              </div>
              <div className="font-mono-num font-extrabold text-base text-[#047857] whitespace-nowrap">+{formatINR(item.amountPaise)}</div>
            </div>
            {item.similarHandoverDate ? (
              <div className="text-xs font-bold text-orange-900 bg-orange-100 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
                {hi
                  ? `आपने ${shortDate(item.similarHandoverDate, lang)} को भी इतने का हैंडओवर लिखा है। कहीं यह वही पैसा तो नहीं?`
                  : `You also entered a handover of this amount on ${shortDate(item.similarHandoverDate, lang)}. Is it the same money?`}
              </div>
            ) : null}
            {item.reviewStatus === 'queried' ? (
              <div className="text-xs font-semibold text-indigo-900 bg-indigo-50 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                <MessageCircleQuestion className="w-4 h-4 shrink-0 mt-px" />
                <span>
                  {hi ? 'आपने पूछा है' : 'You asked'}: {item.lastQuestion ?? ''}
                </span>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void tick(item.id)}
                className="min-h-11 px-4 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-sm font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Check className="w-4 h-4" />
                {busy === item.id ? (hi ? 'सेव हो रहा है…' : 'Saving…') : hi ? 'सही है' : 'Correct'}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  setWrongId(wrongId === item.id ? null : item.id);
                  setWrongNote('');
                }}
                className="min-h-11 px-4 rounded-xl bg-white border-2 border-slate-300 hover:bg-slate-50 text-slate-900 text-sm font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <X className="w-4 h-4" />
                {hi ? 'गलत है' : 'Wrong'}
              </button>
              {item.hasPhoto && onPreviewUrl ? (
                <button
                  type="button"
                  onClick={() => onPreviewUrl(`/api/ledger/transactions/${item.id}/receipt`)}
                  className="min-h-11 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 text-sm font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4" />
                  {hi ? 'फोटो' : 'Photo'}
                </button>
              ) : null}
            </div>
            {wrongId === item.id ? (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  {quickReasons.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setWrongNote(r)}
                      className={`min-h-9 px-3 rounded-full text-xs font-bold border cursor-pointer ${
                        wrongNote === r ? 'bg-[#1E293B] text-white border-[#1E293B]' : 'bg-white border-slate-300 text-slate-800'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <textarea
                  value={wrongNote}
                  maxLength={300}
                  rows={2}
                  onChange={(e) => setWrongNote(e.target.value)}
                  aria-label={hi ? 'क्या गलत है?' : 'What is wrong?'}
                  placeholder={hi ? 'क्या गलत है? यह सुपरवाइज़र को सवाल बनकर जाएगा' : 'What is wrong? This goes to the supervisor as a question'}
                  className="w-full rounded-xl border-2 border-slate-300 focus:border-amber-500 outline-none px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  disabled={busy !== null || wrongNote.trim().length < 2}
                  onClick={() => void sendWrong(item.id)}
                  className="min-h-11 px-4 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {hi ? 'सुपरवाइज़र से पूछें' : 'Ask the supervisor'}
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {total > items.length ? (
        <p className="text-xs text-slate-600">
          {hi ? `सबसे पुरानी ${items.length} दिख रही हैं। इन्हें ✓ करने पर बाकी आएंगी।` : `Showing the oldest ${items.length}. The rest appear as you tick these.`}
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="text-xs font-bold text-red-700">
          {error}
        </div>
      ) : null}
    </section>
  );
}
