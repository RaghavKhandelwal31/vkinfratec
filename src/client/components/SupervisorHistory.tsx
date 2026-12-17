import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  FileImage,
  Lock,
  Pencil,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR } from '@shared/money';
import type {
  CategoryItem,
  HeadItem,
  SiteItem,
  TransactionItem,
  TransactionsResponse,
} from '../lib/api';
import type { OutboxEntry } from '../lib/offlineQueue';
import { OutboxQueueSection } from './OutboxQueueSection';
import { TransactionEditModal } from './TransactionEditModal';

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
  sites,
  categories,
  heads,
  onPreviewReceipt,
  onUpdated,
}: SupervisorHistoryProps) {
  const [editing, setEditing] = useState<TransactionItem | null>(null);

  const summary = data?.summary ?? { receivedPaise: 0, paidPaise: 0, balancePaise: 0, count: 0 };

  return (
    <div className="space-y-4 pb-10">
      {/* Summary Strip */}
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

        {!data || data.transactions.length === 0 ? (
          <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-6 text-center text-slate-500 font-medium">
            {t.noEntries}
          </div>
        ) : (
          data.transactions.map((tx) => {
            const isReceived = tx.type === 'received';
            return (
              <article
                key={tx.id}
                className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3.5 shadow-xs space-y-2"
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
                      <div className="font-bold text-slate-900 text-base truncate">
                        {lang === 'hi' ? tx.headNameHi : tx.headNameEn}
                      </div>
                      <div className="text-xs font-medium text-slate-600 truncate">
                        {tx.siteName} • {tx.txnDate} • {tx.mode.toUpperCase()}
                      </div>
                    </div>
                  </div>

                  <div
                    className={`font-mono-num font-extrabold text-lg shrink-0 ${
                      isReceived ? 'text-[#047857]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {isReceived ? '+' : '-'}
                    {formatINR(tx.amountPaise)}
                  </div>
                </div>

                {tx.details ? (
                  <p className="text-sm text-slate-700 bg-[#F7F5F0] rounded-lg px-2.5 py-1.5">
                    {tx.details}
                  </p>
                ) : null}

                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center gap-2">
                    {tx.receiptKey ? (
                      <button
                        type="button"
                        onClick={() => onPreviewReceipt(tx.id)}
                        className="min-h-10 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileImage className="w-4 h-4" />
                        <span>{t.viewBill}</span>
                      </button>
                    ) : null}
                  </div>

                  {tx.canEdit ? (
                    <button
                      type="button"
                      onClick={() => setEditing(tx)}
                      className="min-h-10 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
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
                </div>
              </article>
            );
          })
        )}
      </section>

      <TransactionEditModal
        transaction={editing}
        lang={lang}
        t={t}
        sites={sites}
        categories={categories}
        heads={heads}
        onClose={() => setEditing(null)}
        onSaved={onUpdated}
      />
    </div>
  );
}
