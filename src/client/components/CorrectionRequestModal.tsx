import { useEffect, useState } from 'react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR, paiseToRupeesInput, rupeesToPaise } from '@shared/money';
import type { PaymentMode, TxnType } from '@shared/schemas';
import { apiJson, type SiteItem, type TransactionItem } from '../lib/api';

interface CorrectionRequestModalProps {
  transaction: TransactionItem | null;
  lang: Lang;
  t: Dict;
  sites: SiteItem[];
  onClose: () => void;
  onSubmitted: () => void;
}

export function CorrectionRequestModal({
  transaction,
  lang,
  t,
  sites,
  onClose,
  onSubmitted,
}: CorrectionRequestModalProps) {
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<TxnType>('paid');
  const [siteId, setSiteId] = useState('');
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!transaction) return;
    setAmount(paiseToRupeesInput(transaction.amountPaise));
    setType(transaction.type);
    setSiteId(transaction.siteId);
    setMode(transaction.mode);
    setReason('');
    setError('');
  }, [transaction]);

  if (!transaction) return null;

  const handleSubmit = async () => {
    if (busy) return;
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    const paise = rupeesToPaise(amount);
    if (!paise) {
      setError(lang === 'hi' ? 'सही रकम लिखें' : 'Enter a valid amount');
      return;
    }
    if (reason.trim().length < 3) {
      setError(
        lang === 'hi'
          ? 'बदलाव का कारण कम से कम 3 अक्षर का लिखें'
          : 'Reason must be at least 3 characters'
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/ledger/transactions/${transaction.id}/correction-requests`, {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: paise,
          type,
          siteId,
          mode,
          reason: reason.trim(),
        }),
      });
      onClose();
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border-2 border-[#E2DFD7] p-5 space-y-3.5 max-h-[90dvh] overflow-y-auto">
        <h3 className="text-lg font-extrabold text-slate-900">{t.requestChange}</h3>
        <div className="p-2.5 rounded-xl bg-[#F7F5F0] border border-[#E2DFD7] text-xs text-slate-700 break-words">
          {lang === 'hi' ? 'मूल:' : 'Original:'} {formatINR(transaction.amountPaise)} •{' '}
          {transaction.type === 'received' ? t.btnReceived : t.btnPaid} • {transaction.siteName} •{' '}
          {t[transaction.mode]}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setType('received')}
            className={`min-h-11 rounded-xl font-bold text-xs border-2 cursor-pointer ${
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
            className={`min-h-11 rounded-xl font-bold text-xs border-2 cursor-pointer ${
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
            <label className="block text-xs font-bold text-slate-600 mb-1">{t.siteLabel}</label>
            <select
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              className="w-full min-h-11 px-2.5 rounded-xl border-2 border-[#E2DFD7] text-xs font-semibold"
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">{t.modeLabel}</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as PaymentMode)}
              className="w-full min-h-11 px-2.5 rounded-xl border-2 border-[#E2DFD7] text-xs font-semibold"
            >
              <option value="cash">{t.cash}</option>
              <option value="upi">{t.upi}</option>
              <option value="bank">{t.bank}</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            {t.correctionReasonPrompt}
          </label>
          <input
            type="text"
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={lang === 'hi' ? 'जैसे: सही बिल ₹1,200 है' : 'e.g. Actual bill ₹1,200 via UPI'}
            className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
          />
        </div>

        {error ? <p className="text-xs font-bold text-red-700">{error}</p> : null}

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSubmit()}
            className="flex-1 min-h-11 rounded-xl bg-[#1E293B] text-white font-bold text-sm cursor-pointer disabled:opacity-60"
          >
            {t.requestChange}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-4 rounded-xl bg-slate-100 text-slate-800 font-bold text-sm cursor-pointer"
          >
            {t.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}
