import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Banknote,
  Camera,
  CheckCircle2,
  Download,
  Image,
  Plus,
  Users,
  XCircle,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import type { SalaryKind, SalaryMethod } from '@shared/schemas';
import { amountToWords, formatINR, rupeesToPaise, todayIST } from '@shared/money';
import {
  apiJson,
  type AdminSalaryPaymentsResponse,
  type SalaryPayeeItem,
  type SalaryPaymentItem,
  type SiteItem,
} from '../lib/api';
import {
  formatPayMonth,
  formatSalaryMethodLabel,
  isSalaryJobOverdueDeposit,
} from '../lib/salaryView';

type SalarySubView = 'register' | 'record' | 'balances' | 'payees';

interface SalaryOwnerPanelProps {
  lang: Lang;
  t: Dict;
  payees: SalaryPayeeItem[];
  data: AdminSalaryPaymentsResponse | null;
  sites: SiteItem[];
  supervisors: Array<{ id: string; name: string; isActive: boolean }>;
  allUsers: Array<{ id: string; name: string; role: 'owner' | 'supervisor'; isActive: boolean }>;
  readOnly?: boolean;
  /** Show "Download Salary CSV". Defaults to the Owner's full view; salary Viewers pass it explicitly. */
  canExport?: boolean;
  onChanged: () => void;
  onPreviewUrl: (url: string) => void;
}

export function SalaryOwnerPanel({
  lang,
  t,
  payees,
  data,
  sites,
  supervisors,
  allUsers,
  readOnly = false,
  canExport = !readOnly,
  onChanged,
  onPreviewUrl,
}: SalaryOwnerPanelProps) {
  const [subView, setSubView] = useState<SalarySubView>('register');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');

  // Filters for register
  const [filterMonth, setFilterMonth] = useState('');
  const [filterPayeeId, setFilterPayeeId] = useState('');

  // Record payment form
  const activePayees = payees.filter((p) => p.isActive);
  const [payeeId, setPayeeId] = useState('');
  const [payMonth, setPayMonth] = useState(() => todayIST().slice(0, 7));
  const [paymentDate, setPaymentDate] = useState(() => todayIST());
  const [kind, setKind] = useState<SalaryKind>('salary');
  const [method, setMethod] = useState<SalaryMethod>('direct_bank');
  const [courierSupervisorId, setCourierSupervisorId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [siteId, setSiteId] = useState('');
  const [note, setNote] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    payeeId: string;
    payeeName: string;
    month: string;
    paymentDate: string;
    kind: SalaryKind;
    method: SalaryMethod;
    courierSupervisorId: string | null;
    courierName: string | null;
    amountPaise: number;
    siteId: string | null;
    note: string;
    /** One key per confirm dialog: retrying Save after a timeout never records a payment twice */
    requestKey: string;
  } | null>(null);

  // Cancel modal
  const [cancelTarget, setCancelTarget] = useState<SalaryPaymentItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Payee creation form
  const [newPayeeName, setNewPayeeName] = useState('');
  const [newPayeeUserId, setNewPayeeUserId] = useState('');
  const [newPayeeNote, setNewPayeeNote] = useState('');

  const linkedUserIds = new Set(payees.map((p) => p.linkedUserId).filter((id): id is string => Boolean(id)));
  const linkableUsers = allUsers.filter((u) => u.isActive && !linkedUserIds.has(u.id));
  const activeSupervisors = supervisors.filter((s) => s.isActive);

  const selectedPayeeId = payeeId || activePayees[0]?.id || '';
  const selectedCourierId = courierSupervisorId || activeSupervisors[0]?.id || '';

  const effectiveMethod: SalaryMethod = kind === 'recovery' ? 'recovery' : method === 'recovery' ? 'direct_bank' : method;

  const handleOpenConfirm = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBanner('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    const chosenPayee = activePayees.find((p) => p.id === selectedPayeeId);
    if (!chosenPayee) {
      setError(lang === 'hi' ? 'कृपया व्यक्ति चुनें' : 'Select a payee first');
      return;
    }
    const paise = rupeesToPaise(amountInput);
    if (!paise) {
      setError(lang === 'hi' ? 'सही रकम लिखें' : 'Enter a valid amount');
      return;
    }
    if (effectiveMethod === 'cash_courier' && !selectedCourierId) {
      setError(lang === 'hi' ? 'सुपरवाइज़र (कोरियर) चुनें' : 'Select a courier supervisor');
      return;
    }
    const courierObj =
      effectiveMethod === 'cash_courier'
        ? activeSupervisors.find((s) => s.id === selectedCourierId) ?? null
        : null;

    setPendingConfirm({
      payeeId: chosenPayee.id,
      payeeName: chosenPayee.name,
      month: payMonth,
      paymentDate,
      kind,
      method: effectiveMethod,
      courierSupervisorId: courierObj?.id ?? null,
      courierName: courierObj?.name ?? null,
      amountPaise: paise,
      siteId: siteId || null,
      note: note.trim(),
      requestKey: crypto.randomUUID(),
    });
  };

  const handleConfirmSavePayment = async () => {
    if (!pendingConfirm || busy) return;
    setError('');
    setBusy(true);
    try {
      const created = await apiJson<{ payment: SalaryPaymentItem }>('/api/salary/payments', {
        method: 'POST',
        headers: { 'Idempotency-Key': pendingConfirm.requestKey },
        body: JSON.stringify({
          payeeId: pendingConfirm.payeeId,
          month: pendingConfirm.month,
          kind: pendingConfirm.kind,
          method: pendingConfirm.method,
          amountPaise: pendingConfirm.amountPaise,
          paymentDate: pendingConfirm.paymentDate,
          note: pendingConfirm.note,
          siteId: pendingConfirm.siteId,
          courierSupervisorId: pendingConfirm.courierSupervisorId,
        }),
      });
      let photoWarning = '';
      if (proofFile && created.payment?.id) {
        try {
          const fd = new FormData();
          fd.set('file', proofFile);
          const upRes = await fetch(`/api/salary/payments/${created.payment.id}/proof`, {
            method: 'PUT',
            credentials: 'include',
            body: fd,
          });
          if (!upRes.ok) {
            photoWarning =
              lang === 'hi'
                ? 'भुगतान सेव हो गया, लेकिन प्रमाण फोटो अपलोड नहीं हुई।'
                : 'Payment saved, but proof photo upload failed.';
          }
        } catch {
          photoWarning =
            lang === 'hi'
              ? 'भुगतान सेव हो गया, लेकिन प्रमाण फोटो अपलोड नहीं हुई।'
              : 'Payment saved, but proof photo upload failed.';
        }
      }
      setPendingConfirm(null);
      setAmountInput('');
      setNote('');
      setProofFile(null);
      setSubView('register');
      if (photoWarning) {
        setError(photoWarning);
      } else {
        setBanner(lang === 'hi' ? 'वेतन भुगतान सेव हो गया' : 'Salary payment saved');
      }
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAddPayee = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !newPayeeName.trim()) return;
    setError('');
    setBanner('');
    setBusy(true);
    try {
      await apiJson('/api/salary/payees', {
        method: 'POST',
        body: JSON.stringify({
          name: newPayeeName.trim(),
          linkedUserId: newPayeeUserId || null,
          note: newPayeeNote.trim(),
        }),
      });
      setNewPayeeName('');
      setNewPayeeUserId('');
      setNewPayeeNote('');
      setBanner(lang === 'hi' ? 'व्यक्ति जोड़ा गया' : 'Payee added');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add payee');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePayee = async (p: SalaryPayeeItem) => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await apiJson(`/api/salary/payees/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !p.isActive }),
      });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveMismatch = async (paymentId: string) => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await apiJson(`/api/salary/payments/${paymentId}/resolve-mismatch`, { method: 'POST' });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to acknowledge mismatch');
    } finally {
      setBusy(false);
    }
  };

  const handleOwnerConfirmPayeeReceipt = async (paymentId: string) => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await apiJson(`/api/salary/payments/${paymentId}/payee-confirm`, { method: 'POST' });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirm failed');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || busy) return;
    if (cancelReason.trim().length < 3) {
      setError(
        lang === 'hi' ? 'कारण कम से कम 3 अक्षर लिखें' : 'Cancel reason must be at least 3 characters'
      );
      return;
    }
    setError('');
    setBusy(true);
    try {
      await apiJson(`/api/salary/payments/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      setCancelTarget(null);
      setCancelReason('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancel failed');
    } finally {
      setBusy(false);
    }
  };

  const filteredPayments = (data?.payments ?? []).filter((p) => {
    if (filterMonth && p.month !== filterMonth) return false;
    if (filterPayeeId && p.payeeId !== filterPayeeId) return false;
    return true;
  });

  const filteredMonthlySummary = (data?.monthlySummary ?? []).filter((m) => {
    if (filterMonth && m.month !== filterMonth) return false;
    if (filterPayeeId && m.payeeId !== filterPayeeId) return false;
    return true;
  });

  const exportParams = new URLSearchParams();
  if (filterMonth) exportParams.set('month', filterMonth);
  if (filterPayeeId) exportParams.set('payeeId', filterPayeeId);
  const exportHref = `/api/salary/export.csv${exportParams.toString() ? `?${exportParams.toString()}` : ''}`;

  const kindText = (k: SalaryKind) => {
    if (k === 'advance') return lang === 'hi' ? 'एडवांस' : 'Advance';
    if (k === 'recovery') return lang === 'hi' ? 'कटौती' : 'Recovery';
    return lang === 'hi' ? 'वेतन' : 'Salary';
  };

  const now = Date.now();

  return (
    <div className="space-y-4 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
          <Banknote className="w-5 h-5 text-amber-600" />
          <span>{t.salaryModuleTitle}</span>
        </h1>
        {canExport ? (
          <a
            href={exportHref}
            download
            className="min-h-11 px-3.5 rounded-xl bg-white border border-[#E2DFD7] text-xs font-bold flex items-center gap-1.5 text-slate-800 hover:bg-slate-50"
          >
            <Download className="w-4 h-4 text-amber-600" />
            <span>{t.salaryExportCsv}</span>
          </a>
        ) : null}
      </div>

      {/* Sub-navigation pills */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['register', t.salarySubRegister],
            ...(readOnly ? [] : [['record', t.salarySubRecord]]),
            ['balances', t.salarySubBalances],
            ['payees', `${t.salarySubPayees} (${payees.length})`],
          ] as Array<[SalarySubView, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubView(key)}
            className={`min-h-11 px-3.5 rounded-xl text-xs font-extrabold cursor-pointer ${
              subView === key
                ? 'bg-[#1E293B] text-white'
                : 'bg-white border border-[#E2DFD7] text-slate-700 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error ? (
        <div role="alert" className="p-3 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-xs font-bold">
          {error}
        </div>
      ) : null}
      {banner ? (
        <div className="p-3 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-emerald-900 text-xs font-bold">
          {banner}
        </div>
      ) : null}

      {!readOnly && subView === 'record' ? (
        <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
          <h2 className="text-base font-extrabold text-slate-900">{t.salarySubRecord}</h2>
          {activePayees.length === 0 ? (
            <div className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-xl p-3 space-y-2">
              <div>
                {lang === 'hi'
                  ? 'पहले "कर्मचारी / पाने वाले" में जाकर कम से कम एक सक्रिय नाम जोड़ें।'
                  : 'Add at least one active payee in Payees before recording a salary payment.'}
              </div>
              <button
                type="button"
                onClick={() => setSubView('payees')}
                className="min-h-10 px-3 rounded-lg bg-[#1E293B] text-white text-xs font-bold cursor-pointer"
              >
                {t.salaryAddPayee}
              </button>
            </div>
          ) : (
            <form onSubmit={handleOpenConfirm} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {t.salaryPayeeName}
                </label>
                <select
                  value={selectedPayeeId}
                  onChange={(e) => setPayeeId(e.target.value)}
                  className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-bold"
                >
                  {activePayees.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {t.salaryMonthLabel}
                  </label>
                  <input
                    type="month"
                    required
                    value={payMonth}
                    onChange={(e) => setPayMonth(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-bold font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {t.dateLabel}
                  </label>
                  <input
                    type="date"
                    required
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-bold font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {lang === 'hi' ? 'भुगतान प्रकार' : 'Payment Kind'}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      ['salary', t.salaryKindSalary],
                      ['advance', t.salaryKindAdvance],
                      ['recovery', t.salaryKindRecovery],
                    ] as Array<[SalaryKind, string]>
                  ).map(([kVal, kLabel]) => (
                    <button
                      key={kVal}
                      type="button"
                      onClick={() => setKind(kVal)}
                      className={`min-h-11 px-3 rounded-xl border-2 text-xs font-extrabold cursor-pointer ${
                        kind === kVal
                          ? 'bg-[#1E293B] border-[#1E293B] text-white'
                          : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-800'
                      }`}
                    >
                      {kLabel}
                    </button>
                  ))}
                </div>
              </div>

              {kind !== 'recovery' ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {t.modeLabel}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setMethod('direct_bank')}
                      className={`min-h-11 px-3 rounded-xl border-2 text-xs font-extrabold cursor-pointer ${
                        method === 'direct_bank'
                          ? 'bg-emerald-700 border-emerald-700 text-white'
                          : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-800'
                      }`}
                    >
                      {t.salaryMethodDirectBank}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMethod('cash_courier')}
                      className={`min-h-11 px-3 rounded-xl border-2 text-xs font-extrabold cursor-pointer ${
                        method === 'cash_courier'
                          ? 'bg-amber-600 border-amber-600 text-white'
                          : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-800'
                      }`}
                    >
                      {t.salaryMethodCourier}
                    </button>
                  </div>
                </div>
              ) : null}

              {effectiveMethod === 'cash_courier' ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {t.salaryCourierSupervisor}
                  </label>
                  <select
                    required
                    value={selectedCourierId}
                    onChange={(e) => setCourierSupervisorId(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-bold"
                  >
                    {activeSupervisors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {t.amountLabel}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  placeholder="0"
                  className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-2xl font-mono-num font-extrabold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {t.siteLabel} ({lang === 'hi' ? 'वैकल्पिक' : 'Optional'})
                  </label>
                  <select
                    value={siteId}
                    onChange={(e) => setSiteId(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
                  >
                    <option value="">{lang === 'hi' ? 'कोई साइट नहीं' : 'No site'}</option>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {t.salaryProofOptional}
                  </label>
                  <label className="flex items-center justify-center gap-2 min-h-11 px-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer">
                    <Camera className="w-4 h-4 text-amber-600" />
                    <span className="truncate">
                      {proofFile ? proofFile.name : lang === 'hi' ? 'फोटो चुनें' : 'Select photo'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>
              </div>

              <input
                type="text"
                maxLength={240}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={lang === 'hi' ? 'टिप / नोट (वैकल्पिक)' : 'Note (optional)'}
                className="w-full min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
              />

              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-12 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-sm font-extrabold cursor-pointer disabled:opacity-60"
              >
                {lang === 'hi' ? 'आगे बढ़ें' : 'Continue'}
              </button>
            </form>
          )}
        </section>
      ) : null}

      {subView === 'register' ? (
        <div className="space-y-4">
          <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3 grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {t.salaryMonthLabel}
              </label>
              <input
                type="month"
                value={filterMonth}
                onChange={(e) => setFilterMonth(e.target.value)}
                aria-label={t.salaryMonthLabel}
                className="w-full min-h-11 px-2.5 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-xs font-bold font-mono-num"
              />
            </div>
            <div className="flex gap-2">
              <div className="flex-1 min-w-0">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {t.salaryPayeeName}
                </label>
                <select
                  value={filterPayeeId}
                  onChange={(e) => setFilterPayeeId(e.target.value)}
                  aria-label={t.salaryPayeeName}
                  className="w-full min-h-11 pl-3 pr-8 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-xs font-bold"
                >
                  <option value="">{lang === 'hi' ? 'सभी कर्मचारी' : 'All payees'}</option>
                  {payees.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              {filterMonth || filterPayeeId ? (
                <button
                  type="button"
                  onClick={() => {
                    setFilterMonth('');
                    setFilterPayeeId('');
                  }}
                  className="self-end min-h-11 px-3 rounded-xl bg-slate-100 text-xs font-bold cursor-pointer shrink-0"
                >
                  {lang === 'hi' ? 'साफ़ करें' : 'Clear'}
                </button>
              ) : null}
            </div>
          </div>

          {filteredMonthlySummary.length > 0 ? (
            <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                {t.salarySubRegister}
              </h2>
              <div className="divide-y divide-slate-100">
                {filteredMonthlySummary.map((m) => (
                  <div key={`${m.payeeId}-${m.month}`} className="py-2.5 text-xs space-y-1">
                    <div className="flex flex-wrap justify-between gap-2 font-extrabold text-slate-900">
                      <span>
                        {m.payeeName} • {formatPayMonth(m.month, lang)}
                      </span>
                      <span className="font-mono-num text-[#1E293B]">
                        {t.salaryRunningAdvanceCol}: {formatINR(m.runningAdvanceBalancePaise)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-slate-600">
                      <span>
                        {t.salaryPaidCol}:{' '}
                        <strong className="font-mono-num text-slate-900">
                          {formatINR(m.salaryPaidPaise)}
                        </strong>
                      </span>
                      <span>
                        {t.salaryAdvancesCol}:{' '}
                        <strong className="font-mono-num text-amber-800">
                          {formatINR(m.advancesPaise)}
                        </strong>
                      </span>
                      <span>
                        {t.salaryRecoveriesCol}:{' '}
                        <strong className="font-mono-num text-emerald-800">
                          {formatINR(m.recoveriesPaise)}
                        </strong>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              {lang === 'hi' ? 'भुगतान सूची' : 'Payments'} ({filteredPayments.length})
            </h2>
            {filteredPayments.length === 0 ? (
              <div className="text-xs text-slate-500">{t.noEntries}</div>
            ) : (
              <div className="space-y-2.5">
                {filteredPayments.map((p) => {
                  const overdueDeposit = isSalaryJobOverdueDeposit(p, now);
                  const awaitingCourier = !p.cancelledAt && p.method === 'cash_courier' && !p.courierConfirmedAt;
                  const awaitingDeposit =
                    !p.cancelledAt && p.method === 'cash_courier' && Boolean(p.courierConfirmedAt) && !p.courierDepositedAt;
                  const awaitingPayee =
                    !p.cancelledAt &&
                    p.method === 'cash_courier' &&
                    Boolean(p.courierDepositedAt) &&
                    !p.payeeConfirmedAt;
                  const unresolvedMismatch =
                    !p.cancelledAt && p.depositMismatchFlag && !p.mismatchResolvedAt;

                  return (
                    <div
                      key={p.id}
                      className={`rounded-xl border p-3 space-y-2 text-xs ${
                        p.cancelledAt
                          ? 'bg-slate-50 border-slate-200 opacity-75'
                          : unresolvedMismatch
                            ? 'bg-red-50 border-red-300'
                            : awaitingCourier || awaitingDeposit || awaitingPayee
                              ? 'bg-amber-50/70 border-amber-300'
                              : 'bg-[#F7F5F0]/60 border-[#E2DFD7]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5 flex-wrap">
                            <span>{p.payeeName}</span>
                            <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 text-[10px]">
                              {kindText(p.kind)}
                            </span>
                            {p.cancelledAt ? (
                              <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px]">
                                {t.cancelledBadge}
                              </span>
                            ) : p.payeeConfirmedAt ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px]">
                                {t.salaryConfirmedBadge}
                              </span>
                            ) : awaitingCourier ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-200 text-amber-950 text-[10px]">
                                {t.salaryAwaitingCourierBadge}
                              </span>
                            ) : awaitingDeposit ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-200 text-amber-950 text-[10px]">
                                {t.salaryAwaitingDepositBadge}
                                {overdueDeposit ? ' (2d+)' : ''}
                              </span>
                            ) : awaitingPayee ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-200 text-amber-950 text-[10px]">
                                {t.salaryAwaitingPayeeBadge}
                              </span>
                            ) : null}
                            {unresolvedMismatch ? (
                              <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] inline-flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                {t.salaryMismatchBadge}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-slate-600">
                            {formatPayMonth(p.month, lang)} • {p.paymentDate} •{' '}
                            {formatSalaryMethodLabel(p.method, p.courierName, t)}
                            {p.siteName ? ` • ${p.siteName}` : ''}
                          </div>
                          {p.depositedAmountPaise !== null && p.depositedAmountPaise !== p.amountPaise ? (
                            <div className="font-bold text-red-800">
                              {lang === 'hi' ? 'जमा राशि: ' : 'Deposited: '}
                              {formatINR(p.depositedAmountPaise)}
                            </div>
                          ) : null}
                          {p.note ? <div className="text-slate-700">{p.note}</div> : null}
                          {p.cancelReason ? (
                            <div className="text-red-800 font-bold">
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
                        {p.proofPhotoKey ? (
                          <button
                            type="button"
                            onClick={() => onPreviewUrl(`/api/salary/payments/${p.id}/proof`)}
                            className="min-h-11 px-3 rounded-xl bg-white border border-slate-300 font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Image className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'प्रमाण' : 'Proof'}
                          </button>
                        ) : null}
                        {p.depositSlipKey ? (
                          <button
                            type="button"
                            onClick={() => onPreviewUrl(`/api/salary/payments/${p.id}/deposit-slip`)}
                            className="min-h-11 px-3 rounded-xl bg-white border border-slate-300 font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Image className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'स्लिप' : 'Slip'}
                          </button>
                        ) : null}
                        {!readOnly && unresolvedMismatch ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResolveMismatch(p.id)}
                            className="min-h-11 px-3.5 rounded-xl bg-red-700 hover:bg-red-800 text-white font-bold cursor-pointer disabled:opacity-60"
                          >
                            {t.salaryAckMismatch}
                          </button>
                        ) : null}
                        {!readOnly && awaitingPayee && !p.payeeHasAccount ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleOwnerConfirmPayeeReceipt(p.id)}
                            className="min-h-11 px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {t.salaryOwnerConfirmReceipt}
                          </button>
                        ) : null}
                        {!readOnly && !p.cancelledAt ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setCancelTarget(p);
                              setCancelReason('');
                              setError('');
                            }}
                            className="min-h-11 px-3 rounded-xl bg-white border border-red-300 text-red-800 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            {t.salaryCancelPayment}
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
      ) : null}

      {subView === 'balances' ? (
        <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
            {t.salarySubBalances}
          </h2>
          {!data || data.advanceBalances.length === 0 ? (
            <div className="text-xs text-slate-500">{t.noEntries}</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.advanceBalances.map((b) => (
                <div key={b.payeeId} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                  <div className="font-bold text-slate-900 flex items-center gap-2">
                    <span>{b.payeeName}</span>
                    {!b.isActive ? (
                      <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">
                        {t.inactive}
                      </span>
                    ) : null}
                  </div>
                  <div
                    className={`font-mono-num font-extrabold ${
                      b.currentAdvanceBalancePaise > 0 ? 'text-amber-800' : 'text-emerald-800'
                    }`}
                  >
                    {formatINR(b.currentAdvanceBalancePaise)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {subView === 'payees' ? (
        <div className="space-y-4">
          {!readOnly ? (
          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
            <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-600" />
              <span>{t.salaryAddPayee}</span>
            </h2>
            <form onSubmit={(e) => void handleAddPayee(e)} className="space-y-2.5">
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={newPayeeName}
                onChange={(e) => setNewPayeeName(e.target.value)}
                placeholder={t.salaryPayeeName}
                className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-semibold"
              />
              <select
                value={newPayeeUserId}
                onChange={(e) => setNewPayeeUserId(e.target.value)}
                aria-label={t.salaryLinkedUser}
                className="w-full min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
              >
                <option value="">{t.salaryNoAccountOption}</option>
                {linkableUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                maxLength={200}
                value={newPayeeNote}
                onChange={(e) => setNewPayeeNote(e.target.value)}
                placeholder={lang === 'hi' ? 'टिप / पद (वैकल्पिक)' : 'Role / note (optional)'}
                className="w-full min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-11 rounded-xl bg-[#1E293B] text-white text-sm font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-4 h-4" />
                {t.salaryAddPayee}
              </button>
            </form>
          </section>
          ) : null}

          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              {t.salarySubPayees} ({payees.length})
            </h2>
            {payees.length === 0 ? (
              <div className="text-xs text-slate-500">{t.noEntries}</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {payees.map((p) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5 flex-wrap">
                        <span>{p.name}</span>
                        {!p.isActive ? (
                          <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-bold">
                            {t.inactive}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-slate-600">
                        {p.linkedUserName
                          ? `${lang === 'hi' ? 'खाता:' : 'Account:'} ${p.linkedUserName}`
                          : t.salaryNoAccountOption}
                        {p.note ? ` • ${p.note}` : ''}
                      </div>
                    </div>
                    {!readOnly ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleTogglePayee(p)}
                        className={`min-h-11 px-3.5 rounded-xl font-bold cursor-pointer disabled:opacity-60 ${
                          p.isActive
                            ? 'bg-red-50 border border-red-200 text-red-800'
                            : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                        }`}
                      >
                        {p.isActive ? (lang === 'hi' ? 'निष्क्रिय करें' : 'Disable') : lang === 'hi' ? 'सक्रिय करें' : 'Enable'}
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* Payment Confirmation Dialog (digits + EN/HI words) */}
      {pendingConfirm ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-end sm:items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] shadow-xl">
            <div className="px-5 py-4 bg-[#1E293B] text-white flex items-center gap-3">
              <Banknote className="w-6 h-6 text-amber-400" />
              <h2 className="text-lg font-extrabold">{t.salaryConfirmTitle}</h2>
            </div>

            <div className="p-5 space-y-3">
              <div className="text-center py-3 px-2 bg-[#F7F5F0] rounded-xl border border-[#E2DFD7] space-y-1">
                <div className="text-3xl font-extrabold font-mono-num text-[#1E293B]">
                  {formatINR(pendingConfirm.amountPaise)}
                </div>
                <div className="text-sm font-extrabold text-amber-900">
                  {amountToWords(pendingConfirm.amountPaise, lang)}
                </div>
              </div>

              <dl className="text-sm space-y-1.5">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{t.salaryPayeeName}</dt>
                  <dd className="font-bold text-slate-900 text-right">{pendingConfirm.payeeName}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{t.salaryMonthLabel}</dt>
                  <dd className="font-bold text-slate-900 text-right">
                    {formatPayMonth(pendingConfirm.month, lang)} ({pendingConfirm.month})
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{lang === 'hi' ? 'प्रकार' : 'Kind'}</dt>
                  <dd className="font-bold text-slate-900 text-right">{kindText(pendingConfirm.kind)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{t.modeLabel}</dt>
                  <dd className="font-bold text-slate-900 text-right">
                    {pendingConfirm.method === 'direct_bank'
                      ? t.salaryMethodDirectBank
                      : pendingConfirm.method === 'recovery'
                        ? t.salaryKindRecovery
                        : `${t.salaryMethodCourier}${pendingConfirm.courierName ? ` (${pendingConfirm.courierName})` : ''}`}
                  </dd>
                </div>
              </dl>

              {error ? (
                <div role="alert" className="text-xs font-bold text-red-700">
                  {error}
                </div>
              ) : null}

              <div className="pt-1 space-y-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmSavePayment()}
                  className="w-full min-h-12 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-base font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {t.salaryConfirmSave}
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

      {/* Cancel Payment Modal */}
      {cancelTarget ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-end sm:items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] shadow-xl p-5 space-y-3">
            <h2 className="text-base font-extrabold text-slate-900">
              {t.salaryCancelPayment} — {cancelTarget.payeeName} ({formatINR(cancelTarget.amountPaise)})
            </h2>
            <p className="text-xs text-slate-600">{t.salaryCancelReasonPrompt}</p>
            <textarea
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full p-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmCancel()}
                className="flex-1 min-h-11 rounded-xl bg-red-700 hover:bg-red-800 text-white text-sm font-extrabold cursor-pointer disabled:opacity-60"
              >
                {t.salaryCancelPayment}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setCancelTarget(null)}
                className="min-h-11 px-4 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold cursor-pointer"
              >
                {lang === 'hi' ? 'वापस जाएं' : 'Back'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
