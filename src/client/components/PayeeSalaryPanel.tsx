import { useState } from 'react';
import { Banknote, CheckCircle2, Image, RefreshCw } from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR } from '@shared/money';
import { apiJson, type PayeeMySalaryResponse } from '../lib/api';
import { formatPayMonth } from '../lib/salaryView';

interface PayeeSalaryPanelProps {
  lang: Lang;
  t: Dict;
  data: PayeeMySalaryResponse | null;
  onRefresh: () => void;
  onPreviewUrl: (url: string) => void;
}

export function PayeeSalaryPanel({
  lang,
  t,
  data,
  onRefresh,
  onPreviewUrl,
}: PayeeSalaryPanelProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  if (!data?.payee) {
    return null;
  }

  const handlePayeeConfirm = async (paymentId: string) => {
    if (busyId) return;
    setError('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    setBusyId(paymentId);
    try {
      await apiJson(`/api/salary/payments/${paymentId}/payee-confirm`, { method: 'POST' });
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirmation failed');
    } finally {
      setBusyId(null);
    }
  };

  const kindLabel = (kind: 'salary' | 'advance' | 'recovery') => {
    if (kind === 'advance') return lang === 'hi' ? 'एडवांस' : 'Advance';
    if (kind === 'recovery') return lang === 'hi' ? 'कटौती' : 'Recovery';
    return lang === 'hi' ? 'वेतन' : 'Salary';
  };

  return (
    <div className="space-y-4 pb-10">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <Banknote className="w-5 h-5 text-amber-600" />
            <span>{t.tabMySalary}</span>
          </h1>
          <div className="text-xs text-slate-600 font-semibold">{data.payee.name}</div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="min-h-10 px-3 rounded-xl bg-white border border-[#E2DFD7] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}
        </button>
      </div>

      {error ? (
        <div role="alert" className="p-3 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-xs font-bold">
          {error}
        </div>
      ) : null}

      <section className="rounded-2xl bg-[#1E293B] text-white p-4 flex items-center justify-between gap-3">
        <div>
          <div className="text-xs text-slate-300 font-bold">{t.salaryRunningAdvanceCol}</div>
          <div className="text-2xl font-mono-num font-extrabold mt-0.5">
            {formatINR(data.currentAdvanceBalancePaise)}
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-[11px] font-bold text-amber-300">
          {data.payee.isActive ? (lang === 'hi' ? 'सक्रिय' : 'Active') : t.inactive}
        </span>
      </section>

      {data.monthlySummary.length > 0 ? (
        <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
            {t.salarySubRegister}
          </h2>
          <div className="divide-y divide-slate-100">
            {data.monthlySummary.map((m) => (
              <div key={m.month} className="py-2 text-xs space-y-1">
                <div className="flex justify-between font-extrabold text-slate-900">
                  <span>{formatPayMonth(m.month, lang)}</span>
                  <span className="font-mono-num">
                    {t.salaryRunningAdvanceCol}: {formatINR(m.runningAdvanceBalancePaise)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-3 text-slate-600">
                  <span>
                    {t.salaryPaidCol}:{' '}
                    <strong className="font-mono-num text-slate-900">{formatINR(m.salaryPaidPaise)}</strong>
                  </span>
                  <span>
                    {t.salaryAdvancesCol}:{' '}
                    <strong className="font-mono-num text-amber-800">{formatINR(m.advancesPaise)}</strong>
                  </span>
                  <span>
                    {t.salaryRecoveriesCol}:{' '}
                    <strong className="font-mono-num text-emerald-800">{formatINR(m.recoveriesPaise)}</strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
        <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
          {lang === 'hi' ? 'भुगतान इतिहास' : 'Payments'} ({data.payments.length})
        </h2>
        {data.payments.length === 0 ? (
          <div className="text-xs text-slate-500">{t.noEntries}</div>
        ) : (
          <div className="space-y-2.5">
            {data.payments.map((p) => {
              const awaitingMyConfirm =
                !p.cancelledAt && p.method === 'cash_courier' && Boolean(p.courierDepositedAt) && !p.payeeConfirmedAt;
              return (
                <div
                  key={p.id}
                  className={`rounded-xl border p-3 space-y-2 text-xs ${
                    p.cancelledAt
                      ? 'bg-slate-50 border-slate-200 opacity-70'
                      : awaitingMyConfirm
                        ? 'bg-amber-50 border-amber-300'
                        : 'bg-[#F7F5F0]/60 border-[#E2DFD7]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
                        <span>{formatPayMonth(p.month, lang)}</span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 text-[10px]">
                          {kindLabel(p.kind)}
                        </span>
                        {p.cancelledAt ? (
                          <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px]">
                            {t.cancelledBadge}
                          </span>
                        ) : p.payeeConfirmedAt ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px]">
                            {t.salaryConfirmedBadge}
                          </span>
                        ) : awaitingMyConfirm ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-200 text-amber-950 text-[10px]">
                            {t.salaryAwaitingPayeeBadge}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-slate-600 mt-0.5">
                        {p.paymentDate} •{' '}
                        {p.method === 'direct_bank' ? t.salaryMethodDirectBank : `${t.salaryMethodCourier}${p.courierName ? ` (${p.courierName})` : ''}`}
                      </div>
                      {p.note ? <div className="text-slate-700 mt-0.5">{p.note}</div> : null}
                      {p.cancelReason ? (
                        <div className="text-red-800 font-bold mt-0.5">
                          {lang === 'hi' ? 'कारण: ' : 'Reason: '}
                          {p.cancelReason}
                        </div>
                      ) : null}
                    </div>
                    <div
                      className={`font-mono-num text-base font-extrabold shrink-0 ${
                        p.cancelledAt ? 'line-through text-slate-400' : 'text-[#1E293B]'
                      }`}
                    >
                      {formatINR(p.amountPaise)}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {awaitingMyConfirm ? (
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        onClick={() => void handlePayeeConfirm(p.id)}
                        className="min-h-11 px-4 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {t.salaryPayeeConfirmBtn}
                      </button>
                    ) : null}
                    {p.hasProofPhoto ? (
                      <button
                        type="button"
                        onClick={() => onPreviewUrl(`/api/salary/payments/${p.id}/proof`)}
                        className="min-h-10 px-3 rounded-xl bg-white border border-slate-300 text-slate-800 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Image className="w-3.5 h-3.5" />
                        {lang === 'hi' ? 'प्रमाण' : 'Proof'}
                      </button>
                    ) : null}
                    {p.hasDepositSlip ? (
                      <button
                        type="button"
                        onClick={() => onPreviewUrl(`/api/salary/payments/${p.id}/deposit-slip`)}
                        className="min-h-10 px-3 rounded-xl bg-white border border-slate-300 text-slate-800 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Image className="w-3.5 h-3.5" />
                        {lang === 'hi' ? 'जमा स्लिप' : 'Deposit Slip'}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
