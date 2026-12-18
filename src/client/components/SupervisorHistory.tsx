import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Camera,
  FileImage,
  Lock,
  Pencil,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR } from '@shared/money';
import {
  apiJson,
  type CategoryItem,
  type CorrectionRequestItem,
  type HeadItem,
  type SiteItem,
  type TransactionItem,
  type TransactionsResponse,
} from '../lib/api';
import { compressReceiptImage } from '../lib/imageCompress';
import type { OutboxEntry } from '../lib/offlineQueue';
import { shouldShowMainAttachPhoto } from '../lib/uiHelpers';
import { OutboxQueueSection } from './OutboxQueueSection';
import { TransactionEditModal } from './TransactionEditModal';
import { CorrectionRequestModal } from './CorrectionRequestModal';

interface SupervisorHistoryProps {
  lang: Lang;
  t: Dict;
  currentUserId: string;
  outbox: OutboxEntry[];
  syncing: boolean;
  onSyncNow: () => void;
  onRetryRejected: (clientMutationId: string) => void;
  onClaimLegacy: (clientMutationId: string) => void;
  onDiscardOutbox: (clientMutationId: string) => void;
  data: TransactionsResponse | null;
  correctionRequests: CorrectionRequestItem[];
  balanceHidden?: boolean;
  onOpenCashCount?: () => void;
  sites: SiteItem[];
  categories: CategoryItem[];
  heads: HeadItem[];
  onPreviewReceipt: (id: string) => void;
  onUpdated: () => void;
}

export function SupervisorHistory({
  lang,
  t,
  currentUserId,
  outbox,
  syncing,
  onSyncNow,
  onRetryRejected,
  onClaimLegacy,
  onDiscardOutbox,
  data,
  correctionRequests,
  balanceHidden = false,
  onOpenCashCount,
  sites,
  categories,
  heads,
  onPreviewReceipt,
  onUpdated,
}: SupervisorHistoryProps) {
  const [editing, setEditing] = useState<TransactionItem | null>(null);
  const [requestingTx, setRequestingTx] = useState<TransactionItem | null>(null);
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [replyNote, setReplyNote] = useState('');
  const [replyPhoto, setReplyPhoto] = useState<{ blob: Blob; contentType: string } | null>(null);
  const [replyBusy, setReplyBusy] = useState(false);
  const [photoUploadingId, setPhotoUploadingId] = useState<string | null>(null);
  const [photoErr, setPhotoErr] = useState('');

  const handleSubmitReply = async (txId: string) => {
    if (replyBusy) return;
    setPhotoErr('');
    if (!navigator.onLine) {
      setPhotoErr(t.onlineRequiredForAction);
      return;
    }
    if (replyNote.trim().length < 2) {
      setPhotoErr(lang === 'hi' ? 'जवाब कम से कम 2 अक्षर लिखें' : 'Enter explanation (min 2 chars)');
      return;
    }
    setReplyBusy(true);
    try {
      const res = await apiJson<{ review: { id: string } }>(
        `/api/ledger/transactions/${txId}/review-reply`,
        {
          method: 'POST',
          body: JSON.stringify({ note: replyNote.trim() }),
        }
      );
      if (replyPhoto) {
        const photoRes = await fetch(`/api/ledger/reviews/${res.review.id}/photo`, {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': replyPhoto.contentType || 'image/jpeg' },
          body: replyPhoto.blob,
        });
        if (!photoRes.ok) {
          const d = (await photoRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(d.error ?? 'Reply photo upload failed');
        }
      }
      setReplyTargetId(null);
      setReplyNote('');
      setReplyPhoto(null);
      onUpdated();
    } catch (err) {
      setPhotoErr(err instanceof Error ? err.message : 'Reply failed');
    } finally {
      setReplyBusy(false);
    }
  };

  const handleAttachMissingPhoto = async (tx: TransactionItem, file: File | undefined) => {
    if (!file) return;
    setPhotoErr('');
    setPhotoUploadingId(tx.id);
    try {
      const compressed = await compressReceiptImage(file);
      const res = await fetch(`/api/ledger/transactions/${tx.id}/receipt`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': compressed.contentType || 'image/jpeg' },
        body: compressed.blob,
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? 'Upload failed');
      }
      onUpdated();
    } catch (err) {
      setPhotoErr(err instanceof Error ? err.message : 'Photo upload failed');
    } finally {
      setPhotoUploadingId(null);
    }
  };

  const summary = data?.summary ?? { receivedPaise: 0, paidPaise: 0, balancePaise: 0, count: 0 };
  const isBalanceHidden = Boolean(data?.balanceHidden || balanceHidden);

  return (
    <div className="space-y-4 pb-10">
      {/* Summary Strip (Hidden while surprise or weekly cash count is pending!) */}
      {isBalanceHidden ? (
        <div className="bg-[#1E293B] text-white rounded-2xl p-4 shadow-xs space-y-2.5">
          <div className="flex items-center gap-2 text-amber-300 font-extrabold text-sm">
            <Lock className="w-4 h-4 shrink-0" />
            <span>{t.balanceHiddenTitle}</span>
          </div>
          <p className="text-xs text-slate-300">{t.balanceHiddenDesc}</p>
          {onOpenCashCount ? (
            <button
              type="button"
              onClick={onOpenCashCount}
              className="min-h-11 px-4 rounded-xl bg-amber-500 text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              {t.tabCashCount}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="bg-[#1E293B] text-white rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            {t.balanceLabel}
          </div>
          <div className="text-3xl font-extrabold font-mono-num mt-1">
            {formatINR(summary.balancePaise)}
          </div>
          <div className="grid grid-cols-2 gap-3 mt-4 pt-3 border-t border-slate-700 text-sm">
            <div>
              <div className="text-emerald-300 text-xs font-semibold">{t.receivedTotal}</div>
              <div className="font-mono-num font-bold text-base">
                {formatINR(summary.receivedPaise)}
              </div>
            </div>
            <div>
              <div className="text-red-300 text-xs font-semibold">{t.paidTotal}</div>
              <div className="font-mono-num font-bold text-base">
                {formatINR(summary.paidPaise)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Offline Outbox Queue */}
      <OutboxQueueSection
        lang={lang}
        t={t}
        currentUserId={currentUserId}
        entries={outbox}
        syncing={syncing}
        sites={sites}
        heads={heads}
        onSyncNow={onSyncNow}
        onRetryRejected={onRetryRejected}
        onClaimLegacy={onClaimLegacy}
        onDiscard={onDiscardOutbox}
      />

      {/* Synced Transactions */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-600">
            {t.recentTitle} ({data?.transactions.length ?? 0}
            {data && data.summary.count > data.transactions.length ? ` / ${data.summary.count}` : ''})
          </h2>
          {data && (data.isTruncated || data.summary.count > data.transactions.length) ? (
            <span className="text-xs font-semibold text-amber-900 bg-amber-100 px-2.5 py-0.5 rounded-full">
              {t.showingLatest} {data.transactions.length} / {data.summary.count}
            </span>
          ) : null}
        </div>

        {photoErr ? (
          <div className="p-3 rounded-xl bg-red-50 border border-red-300 text-red-900 text-xs font-bold">
            {photoErr}
          </div>
        ) : null}

        {!data || data.transactions.length === 0 ? (
          <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-6 text-center text-slate-500 font-medium">
            {t.noEntries}
          </div>
        ) : (
          data.transactions.map((tx) => {
            const isReceived = tx.type === 'received';
            const isCancelled = Boolean(tx.cancelledAt);
            const txCorrections = correctionRequests.filter((r) => r.transactionId === tx.id);
            const hasPendingCorrection = txCorrections.some((r) => r.status === 'pending');
            return (
              <article
                key={tx.id}
                className={`border-2 rounded-2xl p-3.5 shadow-xs space-y-2 ${
                  isCancelled
                    ? 'bg-slate-50 border-red-200 opacity-85'
                    : 'bg-white border-[#E2DFD7]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        isReceived
                          ? 'bg-emerald-100 text-[#047857]'
                          : 'bg-red-100 text-[#B91C1C]'
                      }`}
                    >
                      {isReceived ? (
                        <ArrowDownLeft className="w-5 h-5" />
                      ) : (
                        <ArrowUpRight className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 text-base flex items-center gap-1.5 flex-wrap">
                        <span className="leading-snug">{lang === 'hi' ? tx.headNameHi : tx.headNameEn}</span>
                        {tx.verificationStatus === 'unverified' && !isCancelled ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold uppercase">
                            {t.unverifiedBadge}
                          </span>
                        ) : null}
                        {tx.reviewStatus === 'queried' ? (
                          <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-900 text-[10px] font-extrabold uppercase">
                            {t.queriedBadge}
                          </span>
                        ) : null}
                        {isCancelled ? (
                          <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px] font-extrabold uppercase">
                            {t.cancelledBadge}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div
                    className={`font-mono-num font-extrabold text-lg whitespace-nowrap shrink-0 ${
                      isCancelled
                        ? 'text-slate-400 line-through'
                        : isReceived
                          ? 'text-[#047857]'
                          : 'text-[#B91C1C]'
                    }`}
                  >
                    {isReceived ? '+' : '-'}
                    {formatINR(tx.amountPaise)}
                  </div>
                </div>

                <div className="text-xs font-medium text-slate-600 leading-snug">
                  {tx.siteName} • <span className="whitespace-nowrap">{tx.txnDate}</span> •{' '}
                  {t[tx.mode]}
                  {tx.payerName ? ` • ${tx.payerName}` : ''}
                </div>

                {isCancelled && tx.cancelReason ? (
                  <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 font-semibold">
                    {t.cancelledBadge}: {tx.cancelReason}
                  </p>
                ) : null}

                {tx.details ? (
                  <p className="text-sm text-slate-700 bg-[#F7F5F0] rounded-lg px-2.5 py-1.5">
                    {tx.details}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    {tx.receiptKey ? (
                      <button
                        type="button"
                        onClick={() => onPreviewReceipt(tx.id)}
                        className="min-h-11 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileImage className="w-4 h-4" />
                        <span>{t.viewBill}</span>
                      </button>
                    ) : shouldShowMainAttachPhoto(tx) ? (
                      <label className="min-h-11 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                        <Camera className="w-4 h-4" />
                        <span>
                          {photoUploadingId === tx.id ? '...' : t.attachPhotoNow}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="sr-only"
                          disabled={photoUploadingId === tx.id}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleAttachMissingPhoto(tx, f);
                          }}
                        />
                      </label>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {tx.reviewStatus === 'queried' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTargetId(replyTargetId === tx.id ? null : tx.id);
                          setReplyNote('');
                          setReplyPhoto(null);
                        }}
                        className="min-h-11 px-3 rounded-xl bg-orange-100 hover:bg-orange-200 text-orange-950 text-xs font-bold cursor-pointer"
                      >
                        {t.replyToQuery}
                      </button>
                    ) : null}
                    {isCancelled ? null : tx.canEdit ? (
                      <button
                        type="button"
                        onClick={() => setEditing(tx)}
                        className="min-h-11 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>{t.edit}</span>
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400 flex items-center gap-1">
                        <Lock className="w-3.5 h-3.5" />
                        {t.editWindowExpired}
                      </span>
                    )}
                    {isCancelled ? null : hasPendingCorrection ? (
                      <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 text-[11px] font-bold">
                        {t.correctionPendingBadge}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setRequestingTx(tx)}
                        className="min-h-11 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                      >
                        {t.requestChange}
                      </button>
                    )}
                  </div>
                </div>

                {replyTargetId === tx.id ? (
                  <div className="p-2.5 rounded-xl bg-orange-50 border border-orange-300 space-y-2 text-xs">
                    <input
                      type="text"
                      maxLength={300}
                      value={replyNote}
                      onChange={(e) => setReplyNote(e.target.value)}
                      placeholder={t.replyPlaceholder}
                      className="w-full min-h-10 px-2.5 rounded-lg border border-orange-300 bg-white"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="min-h-11 px-3 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold inline-flex items-center gap-1.5 cursor-pointer">
                        <Camera className="w-3.5 h-3.5" />
                        <span>{replyPhoto ? t.photoReady : t.extraPhotoOptional}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="sr-only"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void compressReceiptImage(f).then(setReplyPhoto);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={replyBusy}
                        onClick={() => void handleSubmitReply(tx.id)}
                        className="min-h-11 px-4 rounded-xl bg-[#1E293B] text-white font-bold cursor-pointer disabled:opacity-60"
                      >
                        {lang === 'hi' ? 'जवाब भेजें' : 'Send Reply'}
                      </button>
                    </div>
                  </div>
                ) : null}

                {tx.reviews && tx.reviews.length > 0 ? (
                  <div className="pt-1 space-y-1 border-t border-slate-100">
                    {tx.reviews.map((rev) => {
                      const revActionLabel =
                        lang === 'hi'
                          ? rev.action === 'query'
                            ? 'सवाल'
                            : rev.action === 'reply'
                              ? 'जवाब'
                              : rev.action === 'checked'
                                ? 'जाँच पूरी'
                                : 'पुनः खुला'
                          : rev.action;
                      return (
                        <div key={rev.id} className="text-[11px] text-slate-600 bg-[#F7F5F0] rounded-lg px-2 py-1 break-words">
                          <span className="font-bold text-slate-800">
                            {rev.actorName} ({revActionLabel}):
                          </span>{' '}
                          {rev.note}
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {txCorrections.length > 0 ? (
                  <div className="pt-1 space-y-1.5 border-t border-slate-100">
                    {txCorrections.map((cr) => {
                      const diffs: string[] = [];
                      if (cr.newAmountPaise !== null) {
                        diffs.push(`${formatINR(cr.origAmountPaise)} -> ${formatINR(cr.newAmountPaise)}`);
                      }
                      if (cr.newType !== null) {
                        diffs.push(`${cr.origType.toUpperCase()} -> ${cr.newType.toUpperCase()}`);
                      }
                      if (cr.newSiteName !== null) {
                        diffs.push(`${cr.origSiteName} -> ${cr.newSiteName}`);
                      }
                      if (cr.newMode !== null) {
                        diffs.push(`${cr.origMode.toUpperCase()} -> ${cr.newMode.toUpperCase()}`);
                      }
                      return (
                        <div
                          key={cr.id}
                          className="p-2 rounded-lg bg-[#F7F5F0] border border-[#E2DFD7] text-xs space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2 font-bold">
                            <span>{diffs.join(' • ')}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] ${
                                cr.status === 'approved'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : cr.status === 'rejected'
                                    ? 'bg-red-100 text-red-800'
                                    : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {cr.status === 'approved'
                                ? t.correctionApprovedBadge
                                : cr.status === 'rejected'
                                  ? t.correctionRejectedBadge
                                  : t.correctionPendingBadge}
                            </span>
                          </div>
                          <div className="text-slate-600">
                            {cr.reason} — {cr.requesterName} ({new Date(cr.createdAt).toLocaleString('en-IN')})
                          </div>
                          {cr.reviewerName && cr.reviewedAt ? (
                            <div className="text-slate-500">
                              {cr.reviewerName} ({new Date(cr.reviewedAt).toLocaleString('en-IN')})
                              {cr.reviewNote ? ` • ${cr.reviewNote}` : ''}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </article>
            );
          })
        )}
      </section>

      <TransactionEditModal
        transaction={editing}
        userRole="supervisor"
        lang={lang}
        t={t}
        sites={sites}
        categories={categories}
        heads={heads}
        onClose={() => setEditing(null)}
        onSaved={onUpdated}
      />

      <CorrectionRequestModal
        transaction={requestingTx}
        lang={lang}
        t={t}
        sites={sites}
        onClose={() => setRequestingTx(null)}
        onSubmitted={onUpdated}
      />
    </div>
  );
}
