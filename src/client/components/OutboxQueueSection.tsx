import { AlertTriangle, Clock, RefreshCw, ShieldAlert, Trash2, Upload } from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR } from '@shared/money';
import type { HeadItem, SiteItem } from '../lib/api';
import {
  getDiscardConfirmMessage,
  partitionOutboxForUser,
  type OutboxEntry,
} from '../lib/offlineQueue';

interface OutboxQueueSectionProps {
  lang: Lang;
  t: Dict;
  currentUserId: string;
  entries: OutboxEntry[];
  syncing: boolean;
  sites: SiteItem[];
  heads: HeadItem[];
  onSyncNow: () => void;
  onRetryRejected: (clientMutationId: string) => void;
  onClaimLegacy: (clientMutationId: string) => void;
  onDiscard: (clientMutationId: string) => void;
}

export function OutboxQueueSection({
  lang,
  t,
  currentUserId,
  entries,
  syncing,
  sites,
  heads,
  onSyncNow,
  onRetryRejected,
  onClaimLegacy,
  onDiscard,
}: OutboxQueueSectionProps) {
  const { pending, rejected, untaggedLegacy } = partitionOutboxForUser(entries, currentUserId);
  if (pending.length === 0 && rejected.length === 0 && untaggedLegacy.length === 0) {
    return null;
  }

  const siteMap = new Map(sites.map((s) => [s.id, s.name]));
  const headMap = new Map(heads.map((h) => [h.id, lang === 'hi' ? h.nameHi : h.nameEn]));

  const handleDiscardClick = (item: OutboxEntry) => {
    if (!window.confirm(getDiscardConfirmMessage(item, lang))) return;
    onDiscard(item.clientMutationId);
  };

  const handleClaimClick = (item: OutboxEntry) => {
    const msg =
      lang === 'hi'
        ? 'क्या इस पुरानी ऑफलाइन एंट्री को अपने खाते के नाम से अपलोड करें?'
        : 'Upload this untagged offline entry under your account?';
    if (!window.confirm(msg)) return;
    onClaimLegacy(item.clientMutationId);
  };

  return (
    <div className="space-y-3">
      {pending.length > 0 ? (
        <section className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-950 font-bold text-sm">
              <Clock className="w-4 h-4" />
              <span>
                {pending.length} {t.syncPending}
              </span>
            </div>
            <button
              type="button"
              disabled={syncing}
              onClick={onSyncNow}
              className="min-h-11 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? t.syncing : t.syncNow}</span>
            </button>
          </div>
          <div className="space-y-2">
            {pending.map((item) => (
              <div
                key={item.clientMutationId}
                className="bg-white rounded-xl p-3 border border-amber-200 flex items-start justify-between gap-2 text-sm"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 break-words leading-snug">
                    {headMap.get(item.payload.headId) ?? 'Entry'} •{' '}
                    {siteMap.get(item.payload.siteId) ?? ''}
                  </div>
                  <div className="text-xs text-slate-600 break-words mt-0.5">
                    <span className="whitespace-nowrap">{item.payload.txnDate}</span>{' '}
                    {item.payload.details ? `• ${item.payload.details}` : ''}
                  </div>
                  {item.entrySavedOnServer ? (
                    <div className="text-xs text-amber-800 font-semibold mt-0.5">
                      {t.entrySavedPhotoPending}
                    </div>
                  ) : null}
                </div>
                <div
                  className={`font-mono-num font-bold whitespace-nowrap shrink-0 ${
                    item.payload.type === 'received' ? 'text-[#047857]' : 'text-[#B91C1C]'
                  }`}
                >
                  {item.payload.type === 'received' ? '+' : '-'}
                  {formatINR(item.payload.amountPaise)}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {rejected.length > 0 ? (
        <section className="bg-red-50 border-2 border-red-400 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-red-950 font-bold text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {rejected.length} {t.rejectedTitle}
            </span>
          </div>
          <div className="space-y-2">
            {rejected.map((item) => {
              const photoOnly = item.rejectionScope === 'receipt' || Boolean(item.entrySavedOnServer);
              return (
                <div
                  key={item.clientMutationId}
                  className="bg-white rounded-xl p-3 border border-red-200 space-y-2 text-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-900 text-[11px] font-bold">
                          {t.rejectedTitle}
                        </span>
                        <span className="font-bold text-slate-900 break-words leading-snug">
                          {headMap.get(item.payload.headId) ?? 'Entry'} •{' '}
                          {siteMap.get(item.payload.siteId) ?? ''}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5 break-words">
                        <span className="whitespace-nowrap">{item.payload.txnDate}</span>{' '}
                        {item.payload.details ? `• ${item.payload.details}` : ''}
                      </div>
                    </div>
                    <div
                      className={`font-mono-num font-bold whitespace-nowrap shrink-0 ${
                        item.payload.type === 'received' ? 'text-[#047857]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {item.payload.type === 'received' ? '+' : '-'}
                      {formatINR(item.payload.amountPaise)}
                    </div>
                  </div>
                  <div className="text-xs font-semibold text-red-800 bg-red-50 rounded-lg px-2.5 py-1.5">
                    {photoOnly ? t.rejectedPhotoOnlyNote : t.rejectedEntryNotSaved}
                    {item.lastError ? `: ${item.lastError}` : ''}
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => onRetryRejected(item.clientMutationId)}
                      className="min-h-11 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                      <span>{t.tryAgain}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDiscardClick(item)}
                      className="min-h-11 px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t.discard}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {untaggedLegacy.length > 0 ? (
        <section className="bg-slate-100 border-2 border-slate-400 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-start gap-2 text-slate-900">
            <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" />
            <div>
              <div className="font-bold text-sm">
                {untaggedLegacy.length} {t.untaggedTitle}
              </div>
              <p className="text-xs text-slate-700 mt-0.5">{t.untaggedNote}</p>
            </div>
          </div>
          <div className="space-y-2">
            {untaggedLegacy.map((item) => (
              <div
                key={item.clientMutationId}
                className="bg-white rounded-xl p-3 border border-slate-300 space-y-2 text-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">
                      {headMap.get(item.payload.headId) ?? 'Entry'} •{' '}
                      {siteMap.get(item.payload.siteId) ?? ''}
                    </div>
                    <div className="text-xs text-slate-600 truncate">
                      {item.payload.txnDate} {item.payload.details ? `• ${item.payload.details}` : ''}
                    </div>
                  </div>
                  <div
                    className={`font-mono-num font-bold shrink-0 ${
                      item.payload.type === 'received' ? 'text-[#047857]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {item.payload.type === 'received' ? '+' : '-'}
                    {formatINR(item.payload.amountPaise)}
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => handleClaimClick(item)}
                    className="min-h-11 px-3.5 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{t.claimAndUpload}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDiscardClick(item)}
                    className="min-h-11 px-3.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-300 text-red-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t.discard}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
