import { useEffect, useState } from 'react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR, paiseToRupeesInput, rupeesToPaise } from '@shared/money';
import type { PaymentMode, TxnType } from '@shared/schemas';
import {
  apiJson,
  type CategoryItem,
  type HeadItem,
  type SiteItem,
  type TransactionItem,
} from '../lib/api';

interface TransactionEditModalProps {
  transaction: TransactionItem | null;
  userRole: 'owner' | 'supervisor';
  lang: Lang;
  t: Dict;
  sites: SiteItem[];
  categories: CategoryItem[];
  heads: HeadItem[];
  onClose: () => void;
  onSaved: () => void;
}

export function TransactionEditModal({
  transaction,
  userRole,
  lang,
  t,
  sites,
  categories,
  heads,
  onClose,
  onSaved,
}: TransactionEditModalProps) {
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<TxnType>('paid');
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [siteId, setSiteId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [headId, setHeadId] = useState('');
  const [txnDate, setTxnDate] = useState('');
  const [details, setDetails] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!transaction) return;
    setAmount(paiseToRupeesInput(transaction.amountPaise));
    setType(transaction.type);
    setMode(transaction.mode);
    setSiteId(transaction.siteId);
    setCategoryId(transaction.categoryId);
    setHeadId(transaction.headId);
    setTxnDate(transaction.txnDate);
    setDetails(transaction.details);
    setError('');
  }, [transaction]);

  if (!transaction) return null;
  const fieldsLockedForSupervisor = userRole === 'supervisor';

  const handleSave = async () => {
    if (saving) return;
    const paise = rupeesToPaise(amount);
    if (!paise) {
      setError(lang === 'hi' ? 'सही रकम लिखें' : 'Enter valid amount');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await apiJson(`/api/ledger/transactions/${transaction.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          siteId,
          type,
          amountPaise: paise,
          mode,
          txnDate,
          categoryId,
          headId,
          details: details.trim(),
        }),
      });
      onClose();
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border-2 border-[#E2DFD7] p-5 space-y-3.5 max-h-[90dvh] overflow-y-auto">
        <h3 className="text-lg font-extrabold text-slate-900">{t.edit}</h3>
        {fieldsLockedForSupervisor ? (
          <>
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold">
              {t.supervisorEditLimitedNote}
            </div>
            <div className="p-2.5 rounded-xl bg-[#F7F5F0] border border-[#E2DFD7] text-xs text-slate-700 space-y-0.5 break-words">
              <div className="font-extrabold text-slate-900">
                {type === 'received' ? t.btnReceived : t.btnPaid} • {formatINR(transaction.amountPaise)} •{' '}
                {t[mode]}
              </div>
              <div>
                {transaction.siteName} • <span className="whitespace-nowrap">{txnDate}</span>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setType('received')}
                className={`min-h-11 rounded-xl font-bold text-sm border-2 cursor-pointer ${
                  type === 'received'
                    ? 'bg-[#047857] border-[#047857] text-white'
                    : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-700'
                }`}
              >
                {t.btnReceived}
              </button>
              <button
                type="button"
                onClick={() => setType('paid')}
                className={`min-h-11 rounded-xl font-bold text-sm border-2 cursor-pointer ${
                  type === 'paid'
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
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] font-mono-num text-lg font-bold"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">{t.dateLabel}</label>
                <input
                  type="date"
                  value={txnDate}
                  onChange={(e) => setTxnDate(e.target.value)}
                  className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">{t.modeLabel}</label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as PaymentMode)}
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
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
                className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        <div>
          <label className="block text-xs font-bold text-slate-600 mb-1">{t.headLabel}</label>
          <select
            value={headId}
            onChange={(e) => {
              const nextHeadId = e.target.value;
              setHeadId(nextHeadId);
              const found = heads.find((h) => h.id === nextHeadId);
              if (found) setCategoryId(found.categoryId);
            }}
            className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-medium"
          >
            {heads.map((h) => {
              const cat = categories.find((c) => c.id === h.categoryId);
              const headLabel = lang === 'hi' ? h.nameHi : h.nameEn;
              const catLabel = cat ? (lang === 'hi' ? cat.nameHi : cat.nameEn) : '';
              return (
                <option key={h.id} value={h.id}>
                  {headLabel} {catLabel ? `(${catLabel})` : ''}
                </option>
              );
            })}
          </select>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-600 mb-1">{t.detailsLabel}</label>
          <input
            type="text"
            maxLength={200}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
          />
        </div>

        {error ? <p className="text-xs font-bold text-red-700">{error}</p> : null}

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="flex-1 min-h-12 rounded-xl bg-[#1E293B] text-white font-bold text-sm cursor-pointer disabled:opacity-60"
          >
            {t.saveChanges}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 px-4 rounded-xl bg-slate-100 text-slate-800 font-bold text-sm cursor-pointer"
          >
            {t.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}
