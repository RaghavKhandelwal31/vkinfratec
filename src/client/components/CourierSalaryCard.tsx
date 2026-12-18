import { useState, type FormEvent } from 'react';
import { AlertTriangle, Banknote, Camera, CheckCircle2, Upload } from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR, paiseToRupeesInput, rupeesToPaise } from '@shared/money';
import { apiJson, type CourierSalaryJobItem } from '../lib/api';
import { getWaitingCourierJobs, isSalaryJobOverdueDeposit } from '../lib/salaryView';

interface CourierSalaryCardProps {
  lang: Lang;
  t: Dict;
  jobs: CourierSalaryJobItem[];
  onChanged: () => void;
}

export function CourierSalaryCard({ lang, t, jobs, onChanged }: CourierSalaryCardProps) {
  const waiting = getWaitingCourierJobs(jobs);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [depositJobId, setDepositJobId] = useState<string | null>(null);
  const [depositedAmount, setDepositedAmount] = useState('');
  const [slipFile, setSlipFile] = useState<File | null>(null);
  const [error, setError] = useState('');

  if (waiting.length === 0) {
    return null;
  }

  const handleConfirm = async (jobId: string) => {
    if (busyId) return;
    setError('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    setBusyId(jobId);
    try {
      await apiJson(`/api/salary/payments/${jobId}/courier-confirm`, { method: 'POST' });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm salary cash');
    } finally {
      setBusyId(null);
    }
  };

  const openDeposit = (job: CourierSalaryJobItem) => {
    setError('');
    setDepositJobId(job.id);
    setDepositedAmount(paiseToRupeesInput(job.amountPaise));
    setSlipFile(null);
  };

  const handleDepositSubmit = async (e: FormEvent, job: CourierSalaryJobItem) => {
    e.preventDefault();
    if (busyId) return;
    setError('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    const paise = rupeesToPaise(depositedAmount);
    if (!paise) {
      setError(lang === 'hi' ? 'सही जमा रकम लिखें' : 'Enter a valid deposited amount');
      return;
    }
    if (!slipFile) {
      setError(t.salaryDepositSlipRequired);
      return;
    }

    setBusyId(job.id);
    try {
      const fd = new FormData();
      fd.set('depositedAmountPaise', String(paise));
      fd.set('file', slipFile);
      const res = await fetch(`/api/salary/payments/${job.id}/courier-deposit`, {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Deposit failed (${res.status})`);
      }
      setDepositJobId(null);
      setSlipFile(null);
      setDepositedAmount('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deposit failed');
    } finally {
      setBusyId(null);
    }
  };

  const now = Date.now();

  return (
    <section
      aria-label={t.salaryCourierCardTitle}
      className="mb-4 rounded-2xl border-2 border-amber-500 bg-amber-50 p-4 space-y-3 shadow-sm"
    >
      <div className="flex items-start gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
          <Banknote className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-amber-950 leading-tight">
              {t.salaryCourierCardTitle}
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-amber-950 text-amber-100 text-[11px] font-mono-num font-bold shrink-0">
              {waiting.length}
            </span>
          </div>
          <p className="text-xs text-amber-900 mt-0.5">{t.salaryCourierCardDesc}</p>
        </div>
      </div>

      {error ? (
        <div role="alert" className="p-2.5 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-xs font-bold">
          {error}
        </div>
      ) : null}

      <div className="space-y-2.5">
        {waiting.map((job) => {
          const overdue = isSalaryJobOverdueDeposit(job, now);
          const isDepositOpen = depositJobId === job.id;
          const enteredPaise = rupeesToPaise(depositedAmount);
          const hasEnteredMismatch =
            isDepositOpen && enteredPaise !== null && enteredPaise !== job.amountPaise;

          return (
            <div
              key={job.id}
              className="rounded-xl bg-white border-2 border-amber-300 p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-extrabold text-sm text-slate-900 truncate">
                    {job.payeeName}
                  </div>
                  <div className="text-xs text-slate-500 font-mono-num">{job.paymentDate}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-lg font-extrabold font-mono-num text-[#1E293B]">
                    {formatINR(job.amountPaise)}
                  </div>
                  {overdue ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px] font-extrabold">
                      <AlertTriangle className="w-3 h-3" />
                      {lang === 'hi' ? '2+ दिन देरी' : '2d+ Overdue'}
                    </span>
                  ) : null}
                </div>
              </div>

              {!job.courierConfirmedAt ? (
                <button
                  type="button"
                  disabled={busyId === job.id}
                  onClick={() => void handleConfirm(job.id)}
                  className="w-full min-h-12 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  <span>
                    {t.salaryCourierConfirmPrefix} {formatINR(job.amountPaise)}
                  </span>
                </button>
              ) : !isDepositOpen ? (
                <button
                  type="button"
                  disabled={busyId === job.id}
                  onClick={() => openDeposit(job)}
                  className="w-full min-h-12 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-4 h-4" />
                  <span>{t.salaryCourierMarkDeposited}</span>
                </button>
              ) : (
                <form onSubmit={(e) => void handleDepositSubmit(e, job)} className="space-y-2.5 pt-1 border-t border-slate-100">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {t.salaryDepositedAmountLabel}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      required
                      value={depositedAmount}
                      onChange={(e) => setDepositedAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                      className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-lg font-mono-num font-extrabold"
                    />
                    {hasEnteredMismatch ? (
                      <div className="mt-1 text-[11px] font-bold text-red-700">
                        {lang === 'hi'
                          ? `अंतर: ${formatINR((enteredPaise ?? 0) - job.amountPaise, true)} (विक्रम सर को सूचना जाएगी)`
                          : `Mismatch: ${formatINR((enteredPaise ?? 0) - job.amountPaise, true)} (will be flagged to Vikram sir)`}
                      </div>
                    ) : null}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {t.salaryDepositSlipRequired}
                    </label>
                    <label className="flex items-center justify-center gap-2 min-h-11 px-3 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer">
                      <Camera className="w-4 h-4 text-amber-600" />
                      <span className="truncate">
                        {slipFile
                          ? slipFile.name
                          : lang === 'hi'
                            ? 'स्लिप फोटो चुनें / खींचें'
                            : 'Select or take deposit slip photo'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={(e) => setSlipFile(e.target.files?.[0] ?? null)}
                      />
                    </label>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={busyId === job.id}
                      className="flex-1 min-h-11 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                    >
                      {t.salarySubmitDeposit}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === job.id}
                      onClick={() => setDepositJobId(null)}
                      className="min-h-11 px-4 rounded-xl bg-slate-100 text-slate-800 text-xs font-bold cursor-pointer"
                    >
                      {lang === 'hi' ? 'बंद करें' : 'Close'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
