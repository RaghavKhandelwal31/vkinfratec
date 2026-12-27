import { useState, type FormEvent } from 'react';
import { AlertTriangle, Calculator, CheckCircle2, Lock, XCircle } from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { amountToWords, formatINR, rupeesToPaise } from '@shared/money';
import {
  apiJson,
  type AdminCashCountsResponse,
  type CashCountItem,
  type CashCountStatusResponse,
} from '../lib/api';

interface CashCountPanelProps {
  lang: Lang;
  t: Dict;
  userRole: 'owner' | 'supervisor';
  readOnly?: boolean;
  supervisorName: string;
  assignedSiteNames: string[];
  unsyncedCount: number;
  supStatus: CashCountStatusResponse | null;
  adminData: AdminCashCountsResponse | null;
  onChanged: () => void;
}

export function CashCountPanel({
  lang,
  t,
  userRole,
  readOnly = false,
  supervisorName,
  assignedSiteNames,
  unsyncedCount,
  supStatus,
  adminData,
  onChanged,
}: CashCountPanelProps) {
  const [cashInput, setCashInput] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lastResult, setLastResult] = useState<CashCountItem | null>(null);
  const [voidTarget, setVoidTarget] = useState<CashCountItem | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<{
    countedPaise: number;
    note: string;
    /** One key per confirm dialog: retrying Save after a timeout never saves two counts */
    requestKey: string;
  } | null>(null);
  const [surpriseTarget, setSurpriseTarget] = useState<{ id: string; name: string } | null>(null);
  const [surpriseNote, setSurpriseNote] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    if (unsyncedCount > 0) {
      setError(t.countUnsyncedBlock);
      return;
    }
    if (supStatus?.hasPendingHandover) {
      setError(t.countPendingHandoverBlock);
      return;
    }
    if (supStatus?.hasPendingSalaryConfirmation) {
      setError(t.countPendingSalaryBlock);
      return;
    }
    const normalized = cashInput.replace(/,/g, '').trim();
    const paise = normalized === '0' || normalized === '0.00' ? 0 : rupeesToPaise(normalized);
    if (paise === null) {
      setError(lang === 'hi' ? 'सही नकद रकम लिखें (0 या अधिक)' : 'Enter valid cash amount (0 or more)');
      return;
    }
    setPendingConfirm({ countedPaise: paise, note: note.trim(), requestKey: crypto.randomUUID() });
  };

  const handleConfirmSubmit = async () => {
    if (!pendingConfirm || busy) return;
    setError('');
    setBusy(true);
    try {
      const res = await apiJson<{ count: CashCountItem }>('/api/ledger/cash-counts', {
        method: 'POST',
        headers: { 'Idempotency-Key': pendingConfirm.requestKey },
        body: JSON.stringify({
          countedPaise: pendingConfirm.countedPaise,
          note: pendingConfirm.note,
          hasUnsynced: unsyncedCount > 0,
        }),
      });
      setPendingConfirm(null);
      setLastResult(res.count);
      setCashInput('');
      setNote('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Count submission failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptBaseline = async (id: string) => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await apiJson(`/api/admin/cash-counts/${id}/accept`, { method: 'POST' });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accept failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestSurprise = async () => {
    if (!surpriseTarget || busy) return;
    setError('');
    setBusy(true);
    try {
      await apiJson('/api/admin/cash-counts/request', {
        method: 'POST',
        body: JSON.stringify({ supervisorId: surpriseTarget.id, note: surpriseNote.trim() }),
      });
      setSurpriseTarget(null);
      setSurpriseNote('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmVoid = async () => {
    if (!voidTarget || busy) return;
    setError('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    if (voidReason.trim().length < 3) {
      setError(
        lang === 'hi'
          ? 'रद्द करने का कारण कम से कम 3 अक्षर लिखें'
          : 'Void reason must be at least 3 characters'
      );
      return;
    }
    setBusy(true);
    try {
      await apiJson(`/api/admin/cash-counts/${voidTarget.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason.trim() }),
      });
      setVoidTarget(null);
      setVoidReason('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Void failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pb-10">
      {error ? (
        <div role="alert" className="p-3 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-sm font-bold">
          {error}
        </div>
      ) : null}

      {userRole === 'supervisor' ? (
        <>
          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Calculator className="w-5 h-5 text-amber-600" />
                {t.cashCountTitle}
              </h2>
              {supStatus?.pendingSurpriseRequest ? (
                <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-900 text-[10px] font-extrabold">
                  {t.surpriseRequestedBadge}
                </span>
              ) : supStatus?.isOverdue ? (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-950 text-[10px] font-extrabold">
                  {t.countOverdueBadge}
                </span>
              ) : null}
            </div>
            <form onSubmit={handleSubmit} className="space-y-2.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {t.cashHeldLabel}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={cashInput}
                  onChange={(e) => setCashInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  placeholder="0"
                  className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-2xl font-mono-num font-extrabold"
                />
              </div>
              <input
                type="text"
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={lang === 'hi' ? 'टिप / नोट (वैकल्पिक)' : 'Note (optional)'}
                className="w-full min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
              />
              {unsyncedCount > 0 ? (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-300 text-red-900 text-xs font-bold flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    {t.countUnsyncedBlock} ({unsyncedCount})
                  </span>
                </div>
              ) : supStatus?.hasPendingHandover ? (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-300 text-red-900 text-xs font-bold flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>{t.countPendingHandoverBlock}</span>
                </div>
              ) : supStatus?.hasPendingSalaryConfirmation ? (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-300 text-red-900 text-xs font-bold flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>{t.countPendingSalaryBlock}</span>
                </div>
              ) : null}
              <button
                type="submit"
                disabled={
                  busy ||
                  unsyncedCount > 0 ||
                  Boolean(supStatus?.hasPendingHandover) ||
                  Boolean(supStatus?.hasPendingSalaryConfirmation)
                }
                className="w-full min-h-12 rounded-xl bg-[#1E293B] text-white text-sm font-bold cursor-pointer disabled:opacity-50"
              >
                {t.submitCount}
              </button>
            </form>

            {supStatus?.pendingSurpriseRequest ? (
              <div className="p-2.5 rounded-xl bg-red-50 border border-red-300 text-red-950 text-xs font-bold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div>{t.surpriseCountBanner}</div>
                  <div className="text-[11px] font-normal mt-0.5">
                    {lang === 'hi' ? 'मांग समय: ' : 'Requested: '}
                    {new Date(supStatus.pendingSurpriseRequest.requestedAt).toLocaleString('en-IN')}
                    {supStatus.pendingSurpriseRequest.note ? ` • ${supStatus.pendingSurpriseRequest.note}` : ''}
                  </div>
                </div>
              </div>
            ) : supStatus?.isOverdue && supStatus?.voidedWeeklyRecount ? (
              <div className="p-2.5 rounded-xl bg-amber-100 border border-amber-300 text-amber-950 text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{t.voidedWeeklyBanner}</span>
              </div>
            ) : null}

            {!supStatus?.balanceHidden && (supStatus?.heldSalaryCashPaise ?? 0) > 0 ? (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 font-bold flex flex-wrap justify-between gap-2">
                <span>
                  {t.salarySiteExpectedLine}:{' '}
                  <strong className="font-mono-num">{formatINR(supStatus?.siteExpectedCashPaise ?? 0)}</strong>
                </span>
                <span>
                  {t.salaryHeldCashLine}:{' '}
                  <strong className="font-mono-num">{formatINR(supStatus?.heldSalaryCashPaise ?? 0)}</strong>
                </span>
              </div>
            ) : null}

            {lastResult ? (
              <div className="p-3 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-xs space-y-1 font-bold text-emerald-950">
                <div>{t.countCounted}: {formatINR(lastResult.countedPaise)}</div>
                <div>{t.countExpected}: {lastResult.expectedPaise === null ? '—' : formatINR(lastResult.expectedPaise)}</div>
                <div className={(lastResult.differencePaise ?? 0) === 0 ? 'text-emerald-800' : 'text-red-800'}>
                  {t.countDifference}: {lastResult.differencePaise === null ? '—' : formatINR(lastResult.differencePaise, true)}
                </div>
              </div>
            ) : null}
          </section>

          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
            <h3 className="text-sm font-extrabold text-slate-700">
              {lang === 'hi' ? 'पिछली कैश गिनती' : 'Past Cash Counts'} ({supStatus?.recentCounts.length ?? 0})
            </h3>
            {!supStatus || supStatus.recentCounts.length === 0 ? (
              <div className="text-xs text-slate-500">{t.noEntries}</div>
            ) : (
              <div className="divide-y divide-slate-100 space-y-2">
                {supStatus.recentCounts.map((cnt) => (
                  <div key={cnt.id} className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                        <span className={cnt.voidedAt ? 'line-through text-slate-500' : ''}>
                          {new Date(cnt.createdAt).toLocaleString('en-IN')}
                        </span>
                        {cnt.voidedAt ? (
                          <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 text-[10px] font-extrabold uppercase">
                            {t.voidedBadge}
                          </span>
                        ) : cnt.isBaselineAccepted ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            {t.countBaselineAccepted}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-slate-600">
                        {t.countCounted}: {formatINR(cnt.countedPaise)} • {t.countExpected}:{' '}
                        {cnt.expectedPaise === null ? '—' : formatINR(cnt.expectedPaise)}
                        {cnt.note ? ` • ${cnt.note}` : ''}
                      </div>
                      {cnt.voidReason ? (
                        <div className="text-red-800 font-semibold">
                          {lang === 'hi' ? 'कारण: ' : 'Reason: '}
                          {cnt.voidReason}
                        </div>
                      ) : null}
                    </div>
                    <div
                      className={`font-mono-num font-extrabold ${
                        cnt.voidedAt
                          ? 'text-slate-400 line-through'
                          : cnt.differencePaise === null
                            ? 'text-slate-500'
                            : cnt.differencePaise === 0
                              ? 'text-[#047857]'
                              : 'text-[#B91C1C]'
                      }`}
                    >
                      {cnt.differencePaise === null ? '—' : formatINR(cnt.differencePaise, true)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {pendingConfirm ? (
            <div
              className="fixed inset-0 z-50 bg-slate-950/75 flex items-end sm:items-center justify-center p-3"
              role="dialog"
              aria-modal="true"
            >
              <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] shadow-xl">
                <div className="px-5 py-4 bg-[#1E293B] text-white flex items-center gap-3">
                  <Calculator className="w-6 h-6 text-amber-400" />
                  <h2 className="text-lg font-extrabold">{t.confirmCountTitle}</h2>
                </div>

                <div className="p-5 space-y-3">
                  <div className="text-center py-3 px-2 bg-[#F7F5F0] rounded-xl border border-[#E2DFD7] space-y-1">
                    <div className="text-3xl font-extrabold font-mono-num text-[#1E293B]">
                      {formatINR(pendingConfirm.countedPaise)}
                    </div>
                    <div className="text-sm font-extrabold text-amber-900">
                      {amountToWords(pendingConfirm.countedPaise, lang)}
                    </div>
                  </div>

                  <dl className="text-sm space-y-1.5">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">{t.supervisorLabel}</dt>
                      <dd className="font-bold text-slate-900 text-right">{supervisorName}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">{t.siteLabel}</dt>
                      <dd className="font-bold text-slate-900 text-right">
                        {assignedSiteNames.length > 0
                          ? assignedSiteNames.join(', ')
                          : lang === 'hi'
                            ? 'कोई साइट नहीं'
                            : 'No assigned sites'}
                      </dd>
                    </div>
                    {pendingConfirm.note ? (
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">{lang === 'hi' ? 'नोट' : 'Note'}</dt>
                        <dd className="font-bold text-slate-900 text-right">{pendingConfirm.note}</dd>
                      </div>
                    ) : null}
                  </dl>

                  <p className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg p-2.5">
                    {t.countImmutableNote}
                  </p>

                  {error ? (
                    <div role="alert" className="text-xs font-bold text-red-700">
                      {error}
                    </div>
                  ) : null}
                  <div className="pt-1 space-y-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConfirmSubmit()}
                      className="w-full min-h-12 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-base font-extrabold cursor-pointer disabled:opacity-60"
                    >
                      {t.confirmCountSave}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPendingConfirm(null)}
                      className="w-full min-h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-bold cursor-pointer"
                    >
                      {t.confirmCancel}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Calculator className="w-5 h-5 text-amber-600" />
              {t.cashCountTitle}
            </h2>
            {!adminData || adminData.supervisors.length === 0 ? (
              <div className="text-xs text-slate-500">{t.noEntries}</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {adminData.supervisors.map((s) => (
                  <div key={s.supervisorId} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                        <span>{s.supervisorName}</span>
                        {s.isOverdue ? (
                          <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px] font-extrabold">
                            {lang === 'hi' ? `बाकी (${s.daysSinceLast} दिन)` : `Overdue (${s.daysSinceLast}d)`}
                          </span>
                        ) : null}
                        {s.cashCountsEnabled === false ? (
                          <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-extrabold">
                            {t.cashCountsOffBadge}
                          </span>
                        ) : null}
                        {s.pendingSurpriseRequest ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                            {t.surpriseRequestedBadge}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-slate-600">
                        {s.balanceHidden || s.expectedCashPaise === null ? (
                          <span className="font-bold text-amber-900">{t.balanceHiddenNotice}</span>
                        ) : (
                          <>
                            {t.countExpected}:{' '}
                            <span className="whitespace-nowrap">{formatINR(s.expectedCashPaise)}</span>
                            {(s.heldSalaryCashPaise ?? 0) > 0
                              ? ` (${t.salarySiteExpectedLine}: ${formatINR(s.siteExpectedCashPaise ?? 0)} + ${t.salaryHeldCashLine}: ${formatINR(s.heldSalaryCashPaise ?? 0)})`
                              : ''}
                          </>
                        )}
                        {s.lastCount
                          ? ` • ${lang === 'hi' ? 'अंतिम' : 'Last'} ${formatINR(s.lastCount.countedPaise)} (${new Date(s.lastCount.createdAt).toLocaleDateString('en-IN')})`
                          : lang === 'hi'
                            ? ' • अभी कोई गिनती नहीं'
                            : ' • No count yet'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {s.lastCount && !s.balanceHidden && s.lastCount.differencePaise !== null ? (
                        <span
                          className={`font-mono-num font-extrabold whitespace-nowrap ${
                            s.lastCount.differencePaise === 0 ? 'text-[#047857]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {t.countDifference}: {formatINR(s.lastCount.differencePaise, true)}
                        </span>
                      ) : null}
                      {!readOnly && s.isActive && s.cashCountsEnabled !== false && !s.pendingSurpriseRequest ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setError('');
                            setSurpriseTarget({ id: s.supervisorId, name: s.supervisorName });
                            setSurpriseNote('');
                          }}
                          className="min-h-11 px-3.5 rounded-xl bg-[#1E293B] text-white font-bold cursor-pointer disabled:opacity-60"
                        >
                          {t.requestSurpriseCount}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {adminData?.surpriseRequests && adminData.surpriseRequests.length > 0 ? (
            <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-700">
                {t.surpriseRequestsTitle} ({adminData.surpriseRequests.length})
              </h3>
              <div className="divide-y divide-slate-100 space-y-2 text-xs">
                {adminData.surpriseRequests.map((sr) => (
                  <div key={sr.id} className="pt-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">
                        {sr.supervisorName} •{' '}
                        <span
                          className={
                            sr.status === 'pending' ? 'text-amber-800' : 'text-emerald-800'
                          }
                        >
                          {sr.status === 'pending'
                            ? lang === 'hi'
                              ? 'बाकी'
                              : 'PENDING'
                            : lang === 'hi'
                              ? 'जमा'
                              : 'SUBMITTED'}
                        </span>
                      </div>
                      <div className="text-slate-600">
                        {lang === 'hi' ? 'मांगा गया: ' : 'Requested: '}
                        {new Date(sr.requestedAt).toLocaleString('en-IN')}
                        {sr.submittedAt
                          ? ` • ${lang === 'hi' ? 'सबमिट: ' : 'Submitted: '}${new Date(sr.submittedAt).toLocaleString('en-IN')}`
                          : lang === 'hi'
                            ? ' • सुपरवाइज़र की प्रतीक्षा'
                            : ' • Awaiting supervisor'}
                      </div>
                      {sr.note ? <div className="text-slate-500">{sr.note}</div> : null}
                    </div>
                    {sr.differencePaise !== null && sr.differencePaise !== undefined ? (
                      <span
                        className={`font-mono-num font-extrabold whitespace-nowrap ${
                          sr.differencePaise === 0 ? 'text-[#047857]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {t.countDifference}: {formatINR(sr.differencePaise, true)}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
            <h3 className="text-sm font-extrabold text-slate-700">
              {lang === 'hi' ? 'गिनती इतिहास' : 'Count History'} ({adminData?.counts.length ?? 0})
            </h3>
            <div className="divide-y divide-slate-100 space-y-2">
              {adminData?.counts.map((cnt) => (
                <div key={cnt.id} className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                      <span className={cnt.voidedAt ? 'line-through text-slate-500' : ''}>
                        {cnt.supervisorName}
                      </span>
                      <span className="text-slate-500 font-normal">
                        {new Date(cnt.createdAt).toLocaleString('en-IN')}
                      </span>
                      {cnt.voidedAt ? (
                        <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 text-[10px] font-extrabold uppercase">
                          {t.voidedBadge}
                        </span>
                      ) : cnt.isBaselineAccepted ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                          {t.countBaselineAccepted}
                        </span>
                      ) : null}
                    </div>
                    <div className={`text-slate-600 ${cnt.voidedAt ? 'line-through text-slate-400' : ''}`}>
                      {t.countCounted}: {formatINR(cnt.countedPaise)} • {t.countExpected}:{' '}
                      {cnt.expectedPaise === null ? '—' : formatINR(cnt.expectedPaise)} • {t.countDifference}:{' '}
                      <span
                        className={
                          cnt.voidedAt
                            ? 'font-bold text-slate-400'
                            : cnt.differencePaise === null
                              ? 'font-bold text-slate-500'
                              : cnt.differencePaise === 0
                                ? 'font-bold text-[#047857]'
                                : 'font-bold text-[#B91C1C]'
                        }
                      >
                        {cnt.differencePaise === null ? '—' : formatINR(cnt.differencePaise, true)}
                      </span>
                      {cnt.note ? ` • ${cnt.note}` : ''}
                    </div>
                    {cnt.voidReason ? (
                      <div className="text-red-800 font-semibold">
                        {lang === 'hi' ? 'कारण: ' : 'Reason: '}
                        {cnt.voidReason}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!readOnly && cnt.canAcceptBaseline ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAcceptBaseline(cnt.id)}
                        className="min-h-11 px-3 rounded-xl bg-[#047857] text-white font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {t.acceptBaselineBtn}
                      </button>
                    ) : null}
                    {!readOnly && !cnt.voidedAt ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setVoidTarget(cnt);
                          setVoidReason('');
                          setError('');
                        }}
                        className="min-h-11 px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        {t.voidCountBtn}
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {surpriseTarget ? (
            <div
              className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRequestSurprise();
                }}
                className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] p-5 space-y-3"
              >
                <h3 className="text-lg font-extrabold text-slate-900">{t.requestSurpriseCount}</h3>
                <p className="text-sm font-bold text-slate-700">{surpriseTarget.name}</p>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {lang === 'hi' ? 'टिप / नोट (वैकल्पिक)' : 'Note for surprise count (optional)'}
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={surpriseNote}
                    onChange={(e) => setSurpriseNote(e.target.value)}
                    placeholder={lang === 'hi' ? 'कोई निर्देश लिखें (वैकल्पिक)...' : 'Optional instruction...'}
                    className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                  />
                </div>
                {error ? (
                  <div role="alert" className="text-xs font-bold text-red-700">
                    {error}
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex-1 min-h-11 px-4 rounded-xl bg-[#1E293B] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                  >
                    {t.requestSurpriseCount}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setSurpriseTarget(null)}
                    className="min-h-11 px-4 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold cursor-pointer"
                  >
                    {lang === 'hi' ? 'वापस जाएं' : 'Back'}
                  </button>
                </div>
              </form>
            </div>
          ) : null}

          {voidTarget ? (
            <div
              className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
            >
              <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] p-5 space-y-3">
                <h3 className="text-lg font-extrabold text-slate-900">{t.voidCountTitle}</h3>
                <p className="text-sm font-bold text-slate-700">
                  {voidTarget.supervisorName} •{' '}
                  <span className="whitespace-nowrap">{formatINR(voidTarget.countedPaise)}</span> ({t.countDifference}:{' '}
                  <span className="whitespace-nowrap">{voidTarget.differencePaise === null ? '—' : formatINR(voidTarget.differencePaise, true)}</span>)
                </p>
                {voidTarget.isBaselineAccepted ? (
                  <p className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg p-2.5">
                    {t.voidCountWarnBaseline}
                  </p>
                ) : null}
                {voidTarget.countKind === 'surprise' ? (
                  <p className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg p-2.5">
                    {t.voidCountWarnSurprise}
                  </p>
                ) : null}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {t.voidReasonPrompt}
                  </label>
                  <input
                    type="text"
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    maxLength={300}
                    placeholder={lang === 'hi' ? 'कम से कम 3 अक्षर लिखें...' : 'Reason (min 3 characters)'}
                    className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                  />
                </div>
                {error ? (
                  <div role="alert" className="text-xs font-bold text-red-700">
                    {error}
                  </div>
                ) : null}
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConfirmVoid()}
                    className="flex-1 min-h-11 rounded-xl bg-[#B91C1C] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                  >
                    {t.voidCountTitle}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setVoidTarget(null)}
                    className="min-h-11 px-4 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold cursor-pointer"
                  >
                    {lang === 'hi' ? 'वापस जाएं' : 'Back'}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
