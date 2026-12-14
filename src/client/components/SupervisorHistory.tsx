import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  FileImage,
  Lock,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR, paiseToRupeesInput, rupeesToPaise } from '@shared/money';
import type { PaymentMode, TxnType } from '@shared/schemas';
import {
  apiJson,
  type CategoryItem,
  type HeadItem,
  type SiteItem,
  type TransactionItem,
  type TransactionsResponse,
} from '../lib/api';
import type { OutboxEntry } from '../lib/offlineQueue';

interface SupervisorHistoryProps {
  lang: Lang;
  t: Dict;
  outbox: OutboxEntry[];
  syncing: boolean;
  onSyncNow: () => void;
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
  outbox,
  syncing,
  onSyncNow,
  data,
  sites,
  categories,
  heads,
  onPreviewReceipt,
  onUpdated,
}: SupervisorHistoryProps) {
  const [editing, setEditing] = useState<TransactionItem | null>(null);
  const [editAmount, setEditAmount] = useState('');
  const [editType, setEditType] = useState<TxnType>('paid');
  const [editMode, setEditMode] = useState<PaymentMode>('cash');
  const [editSiteId, setEditSiteId] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');
  const [editHeadId, setEditHeadId] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editDetails, setEditDetails] = useState('');
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const startEdit = (tx: TransactionItem) => {
    setEditing(tx);
    setEditAmount(paiseToRupeesInput(tx.amountPaise));
    setEditType(tx.type);
    setEditMode(tx.mode);
    setEditSiteId(tx.siteId);
    setEditCategoryId(tx.categoryId);
    setEditHeadId(tx.headId);
    setEditDate(tx.txnDate);
    setEditDetails(tx.details);
    setEditError('');
  };

  const saveEdit = async () => {
    if (!editing || savingEdit) return;
    const paise = rupeesToPaise(editAmount);
    if (!paise) {
      setEditError(lang === 'hi' ? 'सही रकम लिखें' : 'Enter valid amount');
      return;
    }
    setSavingEdit(true);
    setEditError('');
    try {
      await apiJson(`/api/ledger/transactions/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          siteId: editSiteId,
          type: editType,
          amountPaise: paise,
          mode: editMode,
          txnDate: editDate,
          categoryId: editCategoryId,
          headId: editHeadId,
          details: editDetails.trim(),
        }),
      });
      setEditing(null);
      onUpdated();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSavingEdit(false);
    }
  };

  const summary = data?.summary ?? { receivedPaise: 0, paidPaise: 0, balancePaise: 0, count: 0 };
  const siteMap = new Map(sites.map((s) => [s.id, s.name]));
  const headMap = new Map(heads.map((h) => [h.id, lang === 'hi' ? h.nameHi : h.nameEn]));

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
      {outbox.length > 0 ? (
        <section className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-950 font-bold text-sm">
              <Clock className="w-4 h-4" />
              <span>
                {outbox.length} {t.syncPending}
              </span>
            </div>
            <button
              type="button"
              disabled={syncing}
              onClick={onSyncNow}
              className="min-h-10 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? t.syncing : t.syncNow}</span>
            </button>
          </div>
          <div className="space-y-2">
            {outbox.map((item) => (
              <div
                key={item.clientMutationId}
                className="bg-white rounded-xl p-3 border border-amber-200 flex items-center justify-between gap-2 text-sm"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">
                    {headMap.get(item.payload.headId) ?? 'Entry'} •{' '}
                    {siteMap.get(item.payload.siteId) ?? ''}
                  </div>
                  <div className="text-xs text-slate-600 truncate">
                    {item.payload.txnDate} {item.payload.details ? `• ${item.payload.details}` : ''}
                  </div>
                  {item.lastError ? (
                    <div className="text-xs text-red-700 font-medium mt-0.5">{item.lastError}</div>
                  ) : null}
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
            ))}
          </div>
        </section>
      ) : null}

      {/* Synced Transactions */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-600 px-1">
          {t.recentTitle} ({data?.transactions.length ?? 0})
        </h2>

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
                      onClick={() => startEdit(tx)}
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

      {/* Edit Modal */}
      {editing ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border-2 border-[#E2DFD7] p-5 space-y-3.5 max-h-[90dvh] overflow-y-auto">
            <h3 className="text-lg font-extrabold text-slate-900">{t.edit}</h3>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setEditType('received')}
                className={`min-h-11 rounded-xl font-bold text-sm border-2 cursor-pointer ${
                  editType === 'received'
                    ? 'bg-[#047857] border-[#047857] text-white'
                    : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-700'
                }`}
              >
                {t.btnReceived}
              </button>
              <button
                type="button"
                onClick={() => setEditType('paid')}
                className={`min-h-11 rounded-xl font-bold text-sm border-2 cursor-pointer ${
                  editType === 'paid'
                    ? 'bg-[#B91C1C] border-[#B91C1C] text-white'
                    : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-700'
                }`}
              >
                {t.btnPaid}
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">{t.amountLabel}</label>
              <input
                type="text"
                inputMode="decimal"
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] font-mono-num text-lg font-bold"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">{t.dateLabel}</label>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">{t.modeLabel}</label>
                <select
                  value={editMode}
                  onChange={(e) => setEditMode(e.target.value as PaymentMode)}
                  className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                >
                  <option value="cash">{t.cash}</option>
                  <option value="upi">{t.upi}</option>
                  <option value="bank">{t.bank}</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">{t.siteLabel}</label>
              <select
                value={editSiteId}
                onChange={(e) => setEditSiteId(e.target.value)}
                className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">{t.categoryLabel}</label>
                <select
                  value={editCategoryId}
                  onChange={(e) => {
                    const nextCat = e.target.value;
                    setEditCategoryId(nextCat);
                    const firstHead = heads.find((h) => h.categoryId === nextCat);
                    if (firstHead) setEditHeadId(firstHead.id);
                  }}
                  className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {lang === 'hi' ? c.nameHi : c.nameEn}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">{t.headLabel}</label>
                <select
                  value={editHeadId}
                  onChange={(e) => setEditHeadId(e.target.value)}
                  className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                >
                  {heads
                    .filter((h) => h.categoryId === editCategoryId)
                    .map((h) => (
                      <option key={h.id} value={h.id}>
                        {lang === 'hi' ? h.nameHi : h.nameEn}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">{t.detailsLabel}</label>
              <input
                type="text"
                maxLength={200}
                value={editDetails}
                onChange={(e) => setEditDetails(e.target.value)}
                className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
              />
            </div>

            {editError ? <p className="text-xs font-bold text-red-700">{editError}</p> : null}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void saveEdit()}
                className="flex-1 min-h-12 rounded-xl bg-[#1E293B] text-white font-bold text-sm cursor-pointer disabled:opacity-60"
              >
                {t.saveChanges}
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="min-h-12 px-4 rounded-xl bg-slate-100 text-slate-800 font-bold text-sm cursor-pointer"
              >
                {t.cancel}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
