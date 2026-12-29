import { useState, type FormEvent } from 'react';
import { AlertTriangle, Check, HandCoins, XCircle } from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { amountToWords, formatINR, rupeesToPaise, todayIST } from '@shared/money';
import type { PaymentMode } from '@shared/schemas';
import { ApiError, apiJson, type CashHandoverItem, type SiteItem } from '../lib/api';

/** Supervisor-written money from Vikram sir that looks like the handover being entered */
interface DuplicateMatch {
  id: string;
  txnDate: string;
  amountPaise: number;
  mode: PaymentMode;
  verificationStatus: 'verified' | 'unverified' | null;
}

interface HandoversPanelProps {
  lang: Lang;
  t: Dict;
  userRole: 'owner' | 'supervisor';
  readOnly?: boolean;
  handovers: CashHandoverItem[];
  sites: SiteItem[];
  supervisors: Array<{ id: string; name: string }>;
  onChanged: () => void;
}

export function HandoversPanel({
  lang,
  t,
  userRole,
  readOnly = false,
  handovers,
  sites,
  supervisors,
  onChanged,
}: HandoversPanelProps) {
  const [supId, setSupId] = useState(() => supervisors[0]?.id ?? '');
  const [siteId, setSiteId] = useState(() => sites.find((s) => s.isActive)?.id ?? sites[0]?.id ?? '');
  const [amountInput, setAmountInput] = useState('');
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [handoverDate, setHandoverDate] = useState(() => todayIST());
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [disputeTargetId, setDisputeTargetId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [cancelTarget, setCancelTarget] = useState<CashHandoverItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [receiveConfirmTarget, setReceiveConfirmTarget] = useState<CashHandoverItem | null>(null);
  const [dupMatches, setDupMatches] = useState<DuplicateMatch[] | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    supervisorId: string;
    supervisorName: string;
    siteId: string;
    siteName: string;
    amountPaise: number;
    mode: PaymentMode;
    handoverDate: string;
    note: string;
    /** One key per confirm dialog: retrying Save after a timeout never records the money twice */
    requestKey: string;
  } | null>(null);

  const activeSites = sites.filter((s) => s.isActive);
  const selectedSupId = supId || supervisors[0]?.id || '';
  const selectedSiteId = siteId || activeSites[0]?.id || '';

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setError('');
    setNotice('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    const paise = rupeesToPaise(amountInput);
    if (!paise) {
      setError(lang === 'hi' ? 'सही रकम लिखें' : 'Enter a valid amount');
      return;
    }
    const supName = supervisors.find((s) => s.id === selectedSupId)?.name ?? selectedSupId;
    const siteObj = activeSites.find((s) => s.id === selectedSiteId);
    const siteLabel = siteObj ? `${siteObj.name} (${siteObj.code})` : selectedSiteId;
    setPendingConfirm({
      supervisorId: selectedSupId,
      supervisorName: supName,
      siteId: selectedSiteId,
      siteName: siteLabel,
      amountPaise: paise,
      mode,
      handoverDate,
      note: note.trim(),
      requestKey: crypto.randomUUID(),
    });
  };

  const closeConfirm = () => {
    setPendingConfirm(null);
    setDupMatches(null);
  };

  const handleConfirmCreate = async (allowPossibleDuplicate = false) => {
    if (!pendingConfirm || creating) return;
    setError('');
    setNotice('');
    setCreating(true);
    try {
      await apiJson('/api/admin/handovers', {
        method: 'POST',
        headers: { 'Idempotency-Key': pendingConfirm.requestKey },
        body: JSON.stringify({
          supervisorId: pendingConfirm.supervisorId,
          siteId: pendingConfirm.siteId,
          amountPaise: pendingConfirm.amountPaise,
          mode: pendingConfirm.mode,
          handoverDate: pendingConfirm.handoverDate,
          note: pendingConfirm.note,
          ...(allowPossibleDuplicate ? { allowPossibleDuplicate: true } : {}),
        }),
      });
      closeConfirm();
      setAmountInput('');
      setNote('');
      setNotice(
        lang === 'hi'
          ? 'हैंडओवर दर्ज हो गया — सुपरवाइज़र की पुष्टि बाकी है'
          : 'Handover recorded — waiting for supervisor confirmation'
      );
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'POSSIBLE_DUPLICATE') {
        // The supervisor already wrote this money themselves: ask before counting it twice
        setDupMatches((err.details as { matches?: DuplicateMatch[] } | undefined)?.matches ?? []);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to create handover');
    } finally {
      setCreating(false);
    }
  };

  /** "Same money": tick the supervisor's own entry instead of entering a second handover */
  const handleTickExisting = async () => {
    if (!dupMatches || creating) return;
    setError('');
    setCreating(true);
    try {
      for (const m of dupMatches) {
        if (m.verificationStatus !== 'verified') {
          await apiJson(`/api/admin/transactions/${m.id}/verify`, { method: 'POST' });
        }
      }
      closeConfirm();
      setAmountInput('');
      setNote('');
      setNotice(
        lang === 'hi'
          ? 'सुपरवाइज़र की लिखी एंट्री ✓ हो गई — नया हैंडओवर नहीं बना'
          : "The supervisor's own entry is ticked — no second handover was made"
      );
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not tick the entry');
    } finally {
      setCreating(false);
    }
  };

  const handleConfirm = async (id: string) => {
    if (busyId) return;
    setError('');
    setNotice('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    setBusyId(id);
    try {
      await apiJson(`/api/ledger/handovers/${id}/confirm`, { method: 'POST' });
      setReceiveConfirmTarget(null);
      setNotice(
        lang === 'hi'
          ? 'हैंडओवर स्वीकार हो गया और खाते में जुड़ गया'
          : 'Handover confirmed and added to received ledger'
      );
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirm failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleDisputeSubmit = async (id: string) => {
    if (busyId) return;
    setError('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    if (disputeReason.trim().length < 3) {
      setError(
        lang === 'hi'
          ? 'असहमति का कारण कम से कम 3 अक्षर लिखें'
          : 'Dispute reason must be at least 3 characters'
      );
      return;
    }
    setBusyId(id);
    try {
      await apiJson(`/api/ledger/handovers/${id}/dispute`, {
        method: 'POST',
        body: JSON.stringify({ reason: disputeReason.trim() }),
      });
      setDisputeTargetId(null);
      setDisputeReason('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dispute failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelSubmit = async () => {
    if (!cancelTarget || busyId) return;
    setError('');
    setNotice('');
    if (!navigator.onLine) {
      setError(t.onlineRequiredForAction);
      return;
    }
    if (cancelReason.trim().length < 3) {
      setError(
        lang === 'hi'
          ? 'रद्द करने का कारण कम से कम 3 अक्षर लिखें'
          : 'Cancellation reason must be at least 3 characters'
      );
      return;
    }
    setBusyId(cancelTarget.id);
    try {
      await apiJson(`/api/admin/handovers/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      setCancelTarget(null);
      setCancelReason('');
      setNotice(
        lang === 'hi'
          ? 'हैंडओवर रद्द कर दिया गया'
          : 'Handover cancelled'
      );
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancel failed');
    } finally {
      setBusyId(null);
    }
  };

  const pendingOrDisputed = handovers.filter((h) => h.status === 'pending' || h.status === 'disputed');
  const confirmed = handovers.filter((h) => h.status === 'confirmed');
  const cancelled = handovers.filter((h) => h.status === 'cancelled');

  return (
    <div className="space-y-4 pb-10">
      {error ? (
        <div role="alert" className="p-3 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-sm font-bold">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="p-3 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-emerald-900 text-sm font-bold">
          {notice}
        </div>
      ) : null}

      {!readOnly && userRole === 'owner' ? (
        <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <HandCoins className="w-5 h-5 text-amber-600" />
            {t.handoverGive}
          </h2>
          <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <select
              aria-label="Supervisor"
              value={selectedSupId}
              onChange={(e) => setSupId(e.target.value)}
              className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm font-medium"
            >
              {supervisors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Site"
              value={selectedSiteId}
              onChange={(e) => setSiteId(e.target.value)}
              className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm font-medium"
            >
              {activeSites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <input
              type="text"
              inputMode="decimal"
              required
              placeholder={t.amountLabel}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value.replace(/[^0-9.]/g, ''))}
              className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm font-mono-num font-bold"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                aria-label="Mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as PaymentMode)}
                className="min-h-11 px-2.5 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm font-medium"
              >
                <option value="cash">{t.cash}</option>
                <option value="upi">{t.upi}</option>
                <option value="bank">{t.bank}</option>
              </select>
              <input
                type="date"
                value={handoverDate}
                onChange={(e) => setHandoverDate(e.target.value)}
                className="min-h-11 px-2 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-xs"
              />
            </div>

            <input
              type="text"
              maxLength={200}
              placeholder={lang === 'hi' ? 'टिप / नोट (वैकल्पिक)' : 'Note (optional)'}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="sm:col-span-2 min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
            />

            <button
              type="submit"
              disabled={creating || supervisors.length === 0 || activeSites.length === 0}
              className="sm:col-span-2 min-h-11 px-4 rounded-xl bg-[#1E293B] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
            >
              {t.handoverGive}
            </button>
          </form>
        </section>
      ) : null}

      {pendingOrDisputed.length > 0 ? (
        <section className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold text-amber-950 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {lang === 'hi'
                ? `पुष्टि बाकी / विवादित (${pendingOrDisputed.length}) — बैलेंस में शामिल नहीं`
                : `${t.handoverPendingLabel} / ${t.handoverDisputedLabel} (${pendingOrDisputed.length})`}
            </span>
          </h3>
          <div className="space-y-2">
            {pendingOrDisputed.map((h) => (
              <div
                key={h.id}
                className={`bg-white rounded-xl p-3 border-2 space-y-2 text-sm ${
                  h.status === 'disputed' ? 'border-red-300' : 'border-amber-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                      <span>{h.supervisorName}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                          h.status === 'disputed'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {h.status === 'disputed' ? t.handoverDisputedLabel : t.handoverPendingLabel}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600">
                      {h.siteName} • <span className="whitespace-nowrap">{h.handoverDate}</span> •{' '}
                      {t[h.mode]} • {lang === 'hi' ? `द्वारा ${h.ownerName}` : `By ${h.ownerName}`}
                    </div>
                    {h.note ? <div className="text-xs text-slate-700 mt-0.5">{h.note}</div> : null}
                    {h.disputeReason ? (
                      <div className="text-xs text-red-800 font-bold mt-1">
                        {t.handoverDispute}: {h.disputeReason}
                      </div>
                    ) : null}
                  </div>
                  <div className="font-mono-num font-extrabold text-base text-amber-900 shrink-0">
                    {formatINR(h.amountPaise)}
                  </div>
                </div>

                {!readOnly && userRole === 'supervisor' && h.status === 'pending' ? (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyId === h.id}
                        onClick={() => {
                          setError('');
                          setReceiveConfirmTarget(h);
                        }}
                        className="min-h-11 px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <Check className="w-4 h-4" />
                        {t.handoverConfirm}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === h.id}
                        onClick={() => {
                          setDisputeTargetId(disputeTargetId === h.id ? null : h.id);
                          setDisputeReason('');
                        }}
                        className="min-h-11 px-3.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-300 text-red-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        {t.handoverDispute}
                      </button>
                    </div>
                    {disputeTargetId === h.id ? (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={disputeReason}
                          onChange={(e) => setDisputeReason(e.target.value)}
                          placeholder={lang === 'hi' ? 'कारण लिखें...' : 'Enter dispute reason...'}
                          className="flex-1 min-h-11 px-3 rounded-xl border border-red-300 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busyId === h.id}
                          onClick={() => void handleDisputeSubmit(h.id)}
                          className="min-h-11 px-3.5 rounded-xl bg-red-700 text-white text-xs font-bold cursor-pointer"
                        >
                          {lang === 'hi' ? 'भेजें' : 'Submit'}
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {!readOnly && userRole === 'owner' ? (
                  <div className="pt-1">
                    <button
                      type="button"
                      disabled={busyId === h.id}
                      onClick={() => {
                        setCancelTarget(h);
                        setCancelReason('');
                        setError('');
                      }}
                      className="min-h-11 px-3.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {t.cancelHandoverBtn}
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
        <h3 className="text-sm font-extrabold text-slate-700">
          {t.handoverConfirmedLabel} ({confirmed.length})
        </h3>
        {confirmed.length === 0 ? (
          <div className="text-xs text-slate-500 py-2">{t.noEntries}</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {confirmed.map((h) => (
              <div key={h.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold text-slate-900">
                    {h.supervisorName} • {h.siteName}
                  </div>
                  <div className="text-slate-600">
                    <span className="whitespace-nowrap">{h.handoverDate}</span> • {t[h.mode]}{' '}
                    {h.note ? `• ${h.note}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="font-mono-num font-bold text-[#047857] whitespace-nowrap">
                    +{formatINR(h.amountPaise)}
                  </div>
                  {!readOnly && userRole === 'owner' ? (
                    <button
                      type="button"
                      disabled={busyId === h.id}
                      onClick={() => {
                        setCancelTarget(h);
                        setCancelReason('');
                        setError('');
                      }}
                      className="min-h-11 px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {t.cancel}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {cancelled.length > 0 ? (
        <section className="bg-slate-50 border-2 border-slate-200 rounded-2xl p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold text-slate-700">
            {t.handoverCancelledByOwner} ({cancelled.length})
          </h3>
          <div className="divide-y divide-slate-200">
            {cancelled.map((h) => (
              <div key={h.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <div className="font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
                    <span>{h.supervisorName} • {h.siteName}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 text-[10px] font-extrabold">
                      {t.handoverCancelledByOwner}
                    </span>
                  </div>
                  <div className="text-slate-600">
                    <span className="whitespace-nowrap">{h.handoverDate}</span> • {t[h.mode]}{' '}
                    {h.note ? `• ${h.note}` : ''}
                  </div>
                  {h.cancelReason ? (
                    <div className="text-red-800 font-semibold">
                      {lang === 'hi' ? 'कारण: ' : 'Reason: '}
                      {h.cancelReason}
                    </div>
                  ) : null}
                </div>
                <div className="font-mono-num font-bold text-slate-500 line-through whitespace-nowrap shrink-0">
                  {formatINR(h.amountPaise)}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {receiveConfirmTarget ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-end sm:items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] shadow-xl">
            <div className="px-5 py-4 bg-[#1E293B] text-white flex items-center gap-3">
              <HandCoins className="w-6 h-6 text-emerald-400 shrink-0" />
              <h2 className="text-lg font-extrabold">
                {lang === 'hi' ? 'नकद मिलने की पुष्टि करें' : 'Confirm Cash Received'}
              </h2>
            </div>

            <div className="p-5 space-y-3">
              <div className="text-center py-3 px-2 bg-[#F7F5F0] rounded-xl border border-[#E2DFD7] space-y-1">
                <div className="text-3xl font-extrabold font-mono-num text-[#047857]">
                  {formatINR(receiveConfirmTarget.amountPaise)}
                </div>
                <div className="text-sm font-extrabold text-amber-900">
                  {amountToWords(receiveConfirmTarget.amountPaise, lang)}
                </div>
                <div className="text-xs font-semibold text-slate-600">
                  {receiveConfirmTarget.handoverDate} • {t[receiveConfirmTarget.mode]}
                </div>
              </div>

              <dl className="text-sm space-y-1.5">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{lang === 'hi' ? 'द्वारा' : 'From'}</dt>
                  <dd className="font-bold text-slate-900 text-right">{receiveConfirmTarget.ownerName}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{t.siteLabel}</dt>
                  <dd className="font-bold text-slate-900 text-right">{receiveConfirmTarget.siteName}</dd>
                </div>
                {receiveConfirmTarget.note ? (
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">{lang === 'hi' ? 'नोट' : 'Note'}</dt>
                    <dd className="font-bold text-slate-900 text-right">{receiveConfirmTarget.note}</dd>
                  </div>
                ) : null}
              </dl>

              {error ? (
                <div role="alert" className="text-xs font-bold text-red-700">
                  {error}
                </div>
              ) : null}

              <div className="pt-2 space-y-2">
                <button
                  type="button"
                  disabled={busyId === receiveConfirmTarget.id}
                  onClick={() => void handleConfirm(receiveConfirmTarget.id)}
                  className="w-full min-h-12 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-base font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {lang === 'hi' ? 'हाँ, नकद मिल गया' : 'Yes, Cash Received'}
                </button>
                <button
                  type="button"
                  disabled={busyId === receiveConfirmTarget.id}
                  onClick={() => setReceiveConfirmTarget(null)}
                  className="w-full min-h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-bold cursor-pointer"
                >
                  {lang === 'hi' ? 'वापस जाएं' : 'Back'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {cancelTarget ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] p-5 space-y-3">
            <h3 className="text-lg font-extrabold text-slate-900">{t.cancelHandoverTitle}</h3>
            <p className="text-sm font-bold text-slate-700">
              {cancelTarget.supervisorName} • {cancelTarget.siteName} • {formatINR(cancelTarget.amountPaise)}
            </p>
            {cancelTarget.status === 'confirmed' ? (
              <p className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg p-2.5">
                {t.handoverCancelConfirmedNote}
              </p>
            ) : null}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {t.handoverCancelReasonPrompt}
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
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
                disabled={busyId === cancelTarget.id}
                onClick={() => void handleCancelSubmit()}
                className="flex-1 min-h-11 rounded-xl bg-[#B91C1C] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                {t.cancelHandoverBtn}
              </button>
              <button
                type="button"
                disabled={busyId === cancelTarget.id}
                onClick={() => setCancelTarget(null)}
                className="min-h-11 px-4 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold cursor-pointer"
              >
                {lang === 'hi' ? 'वापस जाएं' : 'Back'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {pendingConfirm ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-end sm:items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] shadow-xl">
            <div className="px-5 py-4 bg-[#1E293B] text-white flex items-center gap-3">
              <HandCoins className="w-6 h-6 text-amber-400" />
              <h2 className="text-lg font-extrabold">{t.confirmHandoverTitle}</h2>
            </div>

            <div className="p-5 space-y-3">
              <div className="text-center py-3 px-2 bg-[#F7F5F0] rounded-xl border border-[#E2DFD7] space-y-1">
                <div className="text-3xl font-extrabold font-mono-num text-[#1E293B]">
                  {formatINR(pendingConfirm.amountPaise)}
                </div>
                <div className="text-sm font-extrabold text-amber-900">
                  {amountToWords(pendingConfirm.amountPaise, lang)}
                </div>
                <div className="text-xs font-semibold text-slate-600">
                  {pendingConfirm.handoverDate} • {t[pendingConfirm.mode]}
                </div>
              </div>

              <dl className="text-sm space-y-1.5">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{t.supervisorLabel}</dt>
                  <dd className="font-bold text-slate-900 text-right">{pendingConfirm.supervisorName}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{t.siteLabel}</dt>
                  <dd className="font-bold text-slate-900 text-right">{pendingConfirm.siteName}</dd>
                </div>
                {pendingConfirm.note ? (
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">{lang === 'hi' ? 'नोट' : 'Note'}</dt>
                    <dd className="font-bold text-slate-900 text-right">{pendingConfirm.note}</dd>
                  </div>
                ) : null}
              </dl>

              {error ? (
                <div role="alert" className="text-xs font-bold text-red-700">
                  {error}
                </div>
              ) : null}
              {dupMatches ? (
                <div role="alert" className="rounded-xl border-2 border-orange-300 bg-orange-50 p-3 space-y-1.5">
                  <p className="text-sm font-extrabold text-orange-950">
                    {lang === 'hi'
                      ? `${pendingConfirm.supervisorName} ने यह पैसा पहले ही खुद लिख दिया है:`
                      : `${pendingConfirm.supervisorName} already wrote this money themselves:`}
                  </p>
                  <ul className="text-sm font-bold text-orange-950 space-y-0.5">
                    {dupMatches.map((m) => (
                      <li key={m.id}>
                        {formatINR(m.amountPaise)} • {m.txnDate} • {t[m.mode]}{' '}
                        <span className="font-semibold text-orange-800">
                          ({m.verificationStatus === 'verified'
                            ? lang === 'hi'
                              ? '✓ हो चुका'
                              : 'already ticked'
                            : lang === 'hi'
                              ? '✓ बाकी'
                              : 'not ticked yet'})
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs font-semibold text-orange-900">
                    {lang === 'hi'
                      ? 'अगर यह वही पैसा है, तो दोबारा न लिखें — बस उनकी एंट्री ✓ कर दें।'
                      : 'If it is the same money, do not enter it again — just tick their entry.'}
                  </p>
                </div>
              ) : null}
              <div className="pt-2 space-y-2">
                {dupMatches ? (
                  <>
                    <button
                      type="button"
                      disabled={creating}
                      onClick={() => void handleTickExisting()}
                      className="w-full min-h-12 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-base font-extrabold cursor-pointer disabled:opacity-60"
                    >
                      {lang === 'hi' ? 'यह वही पैसा है — उनकी एंट्री ✓ करें' : 'Same money — tick their entry'}
                    </button>
                    <button
                      type="button"
                      disabled={creating}
                      onClick={() => void handleConfirmCreate(true)}
                      className="w-full min-h-11 rounded-xl bg-white border-2 border-slate-300 hover:bg-slate-50 text-slate-900 text-sm font-bold cursor-pointer disabled:opacity-60"
                    >
                      {lang === 'hi' ? 'यह अलग पैसा है — फिर भी दर्ज करें' : 'Different money — record it anyway'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={creating}
                    onClick={() => void handleConfirmCreate()}
                    className="w-full min-h-12 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-base font-extrabold cursor-pointer disabled:opacity-60"
                  >
                    {t.confirmHandoverSave}
                  </button>
                )}
                <button
                  type="button"
                  disabled={creating}
                  onClick={closeConfirm}
                  className="w-full min-h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-bold cursor-pointer"
                >
                  {t.confirmCancel}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
