import { useState } from 'react';
import { Check, FileImage, Flag, HelpCircle, RefreshCw } from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR } from '@shared/money';
import { apiJson, type TransactionItem } from '../lib/api';

interface DailyReviewPanelProps {
  lang: Lang;
  t: Dict;
  entries: TransactionItem[];
  loading: boolean;
  readOnly?: boolean;
  onRefresh: () => void;
  onPreviewUrl: (url: string) => void;
}

export function DailyReviewPanel({
  lang,
  t,
  entries,
  loading,
  readOnly = false,
  onRefresh,
  onPreviewUrl,
}: DailyReviewPanelProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [queryTargetId, setQueryTargetId] = useState<string | null>(null);
  const [queryNote, setQueryNote] = useState('');
  const [error, setError] = useState('');

  const handleChecked = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    setError('');
    try {
      await apiJson(`/api/admin/transactions/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: 'checked' }),
      });
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuerySubmit = async (id: string) => {
    if (busyId) return;
    if (queryNote.trim().length < 2) {
      setError(lang === 'hi' ? 'सवाल कम से कम 2 अक्षर लिखें' : 'Enter a query note (min 2 chars)');
      return;
    }
    setBusyId(id);
    setError('');
    try {
      await apiJson(`/api/admin/transactions/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: 'query', note: queryNote.trim() }),
      });
      setQueryTargetId(null);
      setQueryNote('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Query failed');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4 pb-12">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-extrabold text-slate-900">
          {t.dailyReviewTitle} ({entries.length})
        </h2>
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="min-h-11 px-3.5 rounded-xl bg-white border border-[#E2DFD7] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
        </button>
      </div>

      {error ? (
        <div role="alert" className="p-3 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-sm font-bold">
          {error}
        </div>
      ) : null}

      {entries.length === 0 ? (
        <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-6 text-center text-slate-500 text-sm font-semibold">
          {lang === 'hi' ? 'जाँच के लिए कोई एंट्री बाकी नहीं है।' : 'All entries checked! Nothing waiting for review.'}
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((tx) => {
            const isRec = tx.type === 'received';
            const isCancelled = Boolean(tx.cancelledAt);
            return (
              <article
                key={tx.id}
                className={`bg-white border-2 rounded-2xl p-4 space-y-2.5 ${
                  tx.isLargeFlagged ? 'border-orange-400 bg-orange-50/20' : 'border-[#E2DFD7]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap font-bold text-slate-900">
                      {tx.isLargeFlagged ? (
                        <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-900 text-[10px] font-extrabold uppercase inline-flex items-center gap-1">
                          <Flag className="w-3 h-3" />
                          {t.flaggedBadge}
                        </span>
                      ) : null}
                      {tx.reviewStatus === 'queried' ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold uppercase">
                          {t.queriedBadge}
                        </span>
                      ) : null}
                      {isCancelled ? (
                        <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px] font-extrabold uppercase">
                          {t.cancelledBadge}
                        </span>
                      ) : null}
                      <span>{lang === 'hi' ? tx.headNameHi : tx.headNameEn}</span>
                    </div>
                    <div className="text-xs text-slate-600">
                      {tx.supervisorName} • {tx.siteName} •{' '}
                      <span className="whitespace-nowrap">{tx.txnDate}</span> • {t[tx.mode]}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500">
                      {t.savedTimeLabel}: {new Date(tx.createdAt).toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div
                    className={`font-mono-num font-extrabold text-lg whitespace-nowrap shrink-0 ${
                      isCancelled
                        ? 'text-slate-400 line-through'
                        : isRec
                          ? 'text-[#047857]'
                          : 'text-[#B91C1C]'
                    }`}
                  >
                    {isRec ? '+' : '-'}
                    {formatINR(tx.amountPaise)}
                  </div>
                </div>

                {tx.details ? (
                  <p className="text-xs text-slate-700 bg-[#F7F5F0] rounded-lg px-2.5 py-1.5">
                    {tx.details}
                  </p>
                ) : null}

                {tx.reviews && tx.reviews.length > 0 ? (
                  <div className="space-y-1.5 pt-1 border-t border-slate-100">
                    {tx.reviews.map((rev) => (
                      <div key={rev.id} className="text-xs p-2 rounded-lg bg-[#F7F5F0] border border-[#E2DFD7]">
                        <div className="flex items-center justify-between gap-2 font-bold text-slate-800">
                          <span>
                            {rev.actorName} ({rev.action.toUpperCase()})
                          </span>
                          <span className="font-mono-num text-[11px] text-slate-500">
                            {new Date(rev.createdAt).toLocaleString('en-IN')}
                          </span>
                        </div>
                        {rev.note ? <div className="text-slate-700 mt-0.5">{rev.note}</div> : null}
                        {rev.photoKey ? (
                          <button
                            type="button"
                            onClick={() => onPreviewUrl(`/api/ledger/reviews/${rev.id}/photo`)}
                            className="mt-1 min-h-11 px-3 rounded-lg bg-white border border-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileImage className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'जवाब फोटो' : 'Reply Photo'}
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {tx.receiptKey ? (
                    <button
                      type="button"
                      onClick={() => onPreviewUrl(`/api/ledger/transactions/${tx.id}/receipt`)}
                      className="min-h-11 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileImage className="w-4 h-4" />
                      {t.viewBill}
                    </button>
                  ) : null}
                  {!readOnly ? (
                    <>
                      <button
                        type="button"
                        disabled={busyId === tx.id}
                        onClick={() => void handleChecked(tx.id)}
                        className="min-h-11 px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Check className="w-4 h-4" />
                        {t.markChecked}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === tx.id}
                        onClick={() => {
                          setQueryTargetId(queryTargetId === tx.id ? null : tx.id);
                          setQueryNote('');
                        }}
                        className="min-h-11 px-3.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <HelpCircle className="w-4 h-4" />
                        {t.queryBtn}
                      </button>
                    </>
                  ) : null}
                </div>

                {!readOnly && queryTargetId === tx.id ? (
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={queryNote}
                      onChange={(e) => setQueryNote(e.target.value)}
                      placeholder={lang === 'hi' ? 'सवाल लिखें...' : 'Ask supervisor about this entry...'}
                      className="flex-1 min-h-11 px-3 rounded-xl border-2 border-amber-300 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busyId === tx.id}
                      onClick={() => void handleQuerySubmit(tx.id)}
                      className="min-h-11 px-4 rounded-xl bg-[#1E293B] text-white text-xs font-bold cursor-pointer"
                    >
                      {lang === 'hi' ? 'भेजें' : 'Send'}
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
