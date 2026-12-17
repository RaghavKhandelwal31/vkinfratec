import { useState, type FormEvent } from 'react';
import { AlertTriangle, Check, HandCoins, XCircle } from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR, rupeesToPaise, todayIST } from '@shared/money';
import type { PaymentMode } from '@shared/schemas';
import { apiJson, type CashHandoverItem, type SiteItem } from '../lib/api';

interface HandoversPanelProps {
  lang: Lang;
  t: Dict;
  userRole: 'owner' | 'supervisor';
  handovers: CashHandoverItem[];
  sites: SiteItem[];
  supervisors: Array<{ id: string; name: string }>;
  onChanged: () => void;
}

export function HandoversPanel({
  lang,
  t,
  userRole,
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

  const activeSites = sites.filter((s) => s.isActive);
  const selectedSupId = supId || supervisors[0]?.id || '';
  const selectedSiteId = siteId || activeSites[0]?.id || '';

  const handleCreate = async (e: FormEvent) => {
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
    setCreating(true);
    try {
      await apiJson('/api/admin/handovers', {
        method: 'POST',
        body: JSON.stringify({
          supervisorId: selectedSupId,
          siteId: selectedSiteId,
          amountPaise: paise,
          mode,
          handoverDate,
          note: note.trim(),
        }),
      });
      setAmountInput('');
      setNote('');
      setNotice(
        lang === 'hi'
          ? 'हैंडओवर दर्ज हो गया — सुपरवाइज़र की पुष्टि बाकी है'
          : 'Handover recorded — waiting for supervisor confirmation'
      );
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create handover');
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

  const pendingOrDisputed = handovers.filter((h) => h.status !== 'confirmed');
  const confirmed = handovers.filter((h) => h.status === 'confirmed');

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

      {userRole === 'owner' ? (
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

            <div className="grid grid-cols-2 gap-2">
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
              {t.handoverPendingLabel} / {t.handoverDisputedLabel} ({pendingOrDisputed.length})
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
                      {h.siteName} • {h.handoverDate} • {h.mode.toUpperCase()} • By {h.ownerName}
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

                {userRole === 'supervisor' && h.status === 'pending' ? (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyId === h.id}
                        onClick={() => void handleConfirm(h.id)}
                        className="min-h-10 px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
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
                        className="min-h-10 px-3.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-300 text-red-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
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
                          className="flex-1 min-h-10 px-2.5 rounded-xl border border-red-300 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busyId === h.id}
                          onClick={() => void handleDisputeSubmit(h.id)}
                          className="min-h-10 px-3 rounded-xl bg-red-700 text-white text-xs font-bold cursor-pointer"
                        >
                          Submit
                        </button>
                      </div>
                    ) : null}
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
                    {h.handoverDate} • {h.mode.toUpperCase()} {h.note ? `• ${h.note}` : ''}
                  </div>
                </div>
                <div className="font-mono-num font-bold text-[#047857] shrink-0">
                  +{formatINR(h.amountPaise)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
