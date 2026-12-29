import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Download,
  FileImage,
  Filter,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR } from '@shared/money';
import {
  apiJson,
  type CategoryItem,
  type CorrectionRequestItem,
  type HeadItem,
  type SiteItem,
  type TransactionItem,
  type TransactionsResponse,
} from '../lib/api';
import { TransactionEditModal } from './TransactionEditModal';

export interface FilterState {
  siteId: string;
  supervisorId: string;
  type: string;
  from: string;
  to: string;
  q: string;
  onlyUnverified?: boolean;
}

interface OwnerDashboardProps {
  lang: Lang;
  t: Dict;
  data: TransactionsResponse | null;
  correctionRequests?: CorrectionRequestItem[];
  loading?: boolean;
  error?: string;
  readOnly?: boolean;
  /** Show "Download Excel". Defaults to the Owner's full view; Viewers pass it explicitly. */
  canExport?: boolean;
  /** When set, the download is paused and this note explains why. */
  exportBlockedNote?: string;
  sites: SiteItem[];
  categories: CategoryItem[];
  heads: HeadItem[];
  supervisors: Array<{ id: string; name: string }>;
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
  onRefresh: () => void;
  onPreviewReceipt: (id: string) => void;
}

export function OwnerDashboard({
  lang,
  t,
  data,
  correctionRequests = [],
  loading = false,
  error = '',
  readOnly = false,
  canExport = !readOnly,
  exportBlockedNote = '',
  sites,
  categories,
  heads,
  supervisors,
  filters,
  onFiltersChange,
  onRefresh,
  onPreviewReceipt,
}: OwnerDashboardProps) {
  const [showFilters, setShowFilters] = useState(true);
  const [editing, setEditing] = useState<TransactionItem | null>(null);
  const [actionError, setActionError] = useState('');
  const [cancellingTx, setCancellingTx] = useState<TransactionItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancellingBusy, setCancellingBusy] = useState(false);
  const [corrBusyId, setCorrBusyId] = useState<string | null>(null);
  const [corrDecisionTarget, setCorrDecisionTarget] = useState<{
    id: string;
    decision: 'approve' | 'reject';
    label: string;
  } | null>(null);
  const [corrReviewNote, setCorrReviewNote] = useState('');

  const handleConfirmReviewCorrection = async () => {
    if (!corrDecisionTarget || corrBusyId) return;
    setCorrBusyId(corrDecisionTarget.id);
    setActionError('');
    try {
      await apiJson(
        `/api/admin/correction-requests/${corrDecisionTarget.id}/${corrDecisionTarget.decision}`,
        {
          method: 'POST',
          body: JSON.stringify({ reviewNote: corrReviewNote.trim() }),
        }
      );
      setCorrDecisionTarget(null);
      setCorrReviewNote('');
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setCorrBusyId(null);
    }
  };

  const handleVerifyClientMoney = async (txId: string) => {
    setActionError('');
    try {
      await apiJson(`/api/admin/transactions/${txId}/verify`, { method: 'POST' });
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Verify failed');
    }
  };

  const view = data ?? {
    transactions: [],
    summary: { receivedPaise: 0, paidPaise: 0, balancePaise: 0, count: 0 },
    totalCount: 0,
    limit: 200,
    isTruncated: false,
    bySupervisor: [],
    bySite: [],
  };
  const visibleRows = filters.onlyUnverified
    ? view.transactions.filter(
        (tx) => tx.type === 'received' && tx.verificationStatus === 'unverified' && !tx.cancelledAt
      )
    : view.transactions;
  const isTruncated = view.isTruncated || view.summary.count > view.transactions.length;

  const handleConfirmCancel = async () => {
    if (!cancellingTx || cancellingBusy) return;
    if (cancelReason.trim().length < 3) {
      setActionError(
        lang === 'hi'
          ? 'रद्द करने का कारण कम से कम 3 अक्षर का लिखें'
          : 'Cancellation reason must be at least 3 characters'
      );
      return;
    }
    setCancellingBusy(true);
    setActionError('');
    try {
      await apiJson(`/api/ledger/transactions/${cancellingTx.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      setCancellingTx(null);
      setCancelReason('');
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Cancel failed');
    } finally {
      setCancellingBusy(false);
    }
  };

  const exportParams = new URLSearchParams();
  if (filters.siteId) exportParams.set('siteId', filters.siteId);
  if (filters.supervisorId) exportParams.set('supervisorId', filters.supervisorId);
  if (filters.type) exportParams.set('type', filters.type);
  if (filters.from) exportParams.set('from', filters.from);
  if (filters.to) exportParams.set('to', filters.to);
  if (filters.q.trim()) exportParams.set('q', filters.q.trim());
  const exportHref = `/api/admin/export.csv${exportParams.toString() ? `?${exportParams.toString()}` : ''}`;

  const combinedError = actionError || error;

  return (
    <div className="space-y-5 pb-12">
      {combinedError ? (
        <div className="p-3.5 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-sm font-bold flex items-center justify-between gap-2">
          <span>{combinedError}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="min-h-9 px-3 rounded-lg bg-red-700 text-white text-xs font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : null}

      {view.selfBalanceHidden ? (
        <div className="p-3 rounded-xl bg-amber-50 border-2 border-amber-300 text-amber-950 text-xs font-bold">
          {t.selfBalanceExcludedNotice}
        </div>
      ) : null}

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#1E293B] text-white rounded-2xl p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            {t.balanceLabel}
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold font-mono-num mt-1">
            {view.balanceHidden ? '—' : formatINR(view.summary.balancePaise)}
          </div>
          <div className="text-xs text-slate-300 mt-1">
            {view.balanceHidden
              ? t.balanceHiddenNotice
              : `${view.summary.count} ${lang === 'en' && view.summary.count === 1 ? 'entry' : t.entriesWord}`}
          </div>
        </div>

        <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
            <ArrowDownLeft className="w-4 h-4" />
            {t.receivedTotal}
          </div>
          <div className="text-2xl font-extrabold font-mono-num text-[#047857] mt-1">
            {view.balanceHidden ? '—' : formatINR(view.summary.receivedPaise)}
          </div>
        </div>

        <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-red-700 flex items-center gap-1.5">
            <ArrowUpRight className="w-4 h-4" />
            {t.paidTotal}
          </div>
          <div className="text-2xl font-extrabold font-mono-num text-[#B91C1C] mt-1">
            {view.balanceHidden ? '—' : formatINR(view.summary.paidPaise)}
          </div>
        </div>
      </div>

      {/* Supervisor & Site Breakdown */}
      {view.bySupervisor.length > 0 || view.bySite.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-amber-600" />
              {lang === 'hi' ? 'सुपरवाइज़र बैलेंस' : 'Supervisor Balances'}
            </h2>
            <div className="divide-y divide-slate-100">
              {view.bySupervisor.map((s) => {
                const net = s.receivedPaise - s.paidPaise;
                return (
                  <div key={s.supervisorId} className="py-2 flex items-center justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900">{s.supervisorName}</div>
                      <div className="text-xs text-slate-500">
                        {lang === 'hi' ? 'आया' : 'In'}{' '}
                        <span className="whitespace-nowrap">{formatINR(s.receivedPaise)}</span> •{' '}
                        {lang === 'hi' ? 'गया' : 'Out'}{' '}
                        <span className="whitespace-nowrap">{formatINR(s.paidPaise)}</span>
                      </div>
                    </div>
                    <div
                      className={`font-mono-num font-extrabold whitespace-nowrap shrink-0 ${
                        net >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {formatINR(net)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-amber-600" />
              {lang === 'hi' ? 'साइट सारांश' : 'Site Summary'}
            </h2>
            <div className="divide-y divide-slate-100">
              {view.bySite.map((site) => {
                const net = site.receivedPaise - site.paidPaise;
                return (
                  <div key={site.siteId} className="py-2 flex items-center justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                        <span>{site.siteName}</span>
                        {site.isActive === false ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-100 text-red-800 font-bold">
                            {t.inactive}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs text-slate-500">
                        {lang === 'hi' ? 'आया' : 'In'}{' '}
                        <span className="whitespace-nowrap">{formatINR(site.receivedPaise)}</span> •{' '}
                        {lang === 'hi' ? 'गया' : 'Out'}{' '}
                        <span className="whitespace-nowrap">{formatINR(site.paidPaise)}</span> ({site.count})
                      </div>
                    </div>
                    <div
                      className={`font-mono-num font-extrabold whitespace-nowrap shrink-0 ${
                        net >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {formatINR(net)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      ) : null}

      {correctionRequests.length > 0 ? (
        <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
            {t.correctionRequestsTitle} ({correctionRequests.filter((r) => r.status === 'pending').length}{' '}
            {lang === 'hi' ? 'बाकी' : 'pending'})
          </h2>
          <div className="divide-y divide-slate-100 space-y-2 max-h-72 overflow-y-auto">
            {correctionRequests.map((cr) => {
              const diffs: string[] = [];
              if (cr.newAmountPaise !== null) {
                diffs.push(`${formatINR(cr.origAmountPaise)} -> ${formatINR(cr.newAmountPaise)}`);
              }
              if (cr.newType !== null) {
                diffs.push(`${cr.origType.toUpperCase()} -> ${cr.newType.toUpperCase()}`);
              }
              if (cr.newSiteName !== null) {
                diffs.push(`${cr.origSiteName} -> ${cr.newSiteName}`);
              }
              if (cr.newMode !== null) {
                diffs.push(`${cr.origMode.toUpperCase()} -> ${cr.newMode.toUpperCase()}`);
              }
              return (
                <div key={cr.id} className="pt-2 flex flex-wrap items-start justify-between gap-2 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-bold text-slate-900">
                      {cr.requesterName} • {cr.txnDate} • {lang === 'hi' ? cr.headNameHi : cr.headNameEn}
                    </div>
                    <div className="font-bold text-amber-900">{diffs.join(' • ')}</div>
                    <div className="text-slate-600">
                      {cr.reason} • {new Date(cr.createdAt).toLocaleString('en-IN')}
                    </div>
                    {cr.reviewerName && cr.reviewedAt ? (
                      <div className="text-slate-500">
                        {cr.status.toUpperCase()} by {cr.reviewerName} ({new Date(cr.reviewedAt).toLocaleString('en-IN')})
                        {cr.reviewNote ? ` • ${cr.reviewNote}` : ''}
                      </div>
                    ) : null}
                  </div>
                  {cr.status === 'pending' ? (
                    !readOnly ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={corrBusyId === cr.id}
                          onClick={() => {
                            setCorrDecisionTarget({
                              id: cr.id,
                              decision: 'approve',
                              label: `${cr.requesterName} • ${cr.txnDate}`,
                            });
                            setCorrReviewNote('');
                            setActionError('');
                          }}
                          className="min-h-11 px-3.5 rounded-xl bg-[#047857] text-white font-bold cursor-pointer disabled:opacity-60"
                        >
                          {t.approve}
                        </button>
                        <button
                          type="button"
                          disabled={corrBusyId === cr.id}
                          onClick={() => {
                            setCorrDecisionTarget({
                              id: cr.id,
                              decision: 'reject',
                              label: `${cr.requesterName} • ${cr.txnDate}`,
                            });
                            setCorrReviewNote('');
                            setActionError('');
                          }}
                          className="min-h-11 px-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 font-bold cursor-pointer disabled:opacity-60"
                        >
                          {t.reject}
                        </button>
                      </div>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full font-bold bg-amber-100 text-amber-900">
                        {t.correctionPendingBadge}
                      </span>
                    )
                  ) : (
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold ${
                        cr.status === 'approved'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {cr.status === 'approved' ? t.correctionApprovedBadge : t.correctionRejectedBadge}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Filter Bar & CSV Export */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className="min-h-11 px-3 rounded-xl bg-[#F7F5F0] border border-[#E2DFD7] text-sm font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              <Filter className="w-4 h-4" />
              <span>{lang === 'hi' ? 'फ़िल्टर' : 'Filters'}</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="min-h-11 px-3 rounded-xl bg-[#F7F5F0] border border-[#E2DFD7] text-sm font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>{lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
            </button>
          </div>

          {canExport && !exportBlockedNote ? (
            <a
              href={exportHref}
              download="vkinfratec-ledger.csv"
              className="min-h-11 px-4 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>{t.exportCsv}</span>
            </a>
          ) : null}
          {canExport && exportBlockedNote ? (
            <span
              aria-disabled="true"
              className="min-h-11 px-4 rounded-xl bg-slate-200 text-slate-500 text-sm font-bold flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>{t.exportCsv}</span>
            </span>
          ) : null}
        </div>
        {canExport && exportBlockedNote ? (
          <p role="note" className="text-xs font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2">
            {exportBlockedNote}
          </p>
        ) : null}

        {showFilters ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 pt-1">
            <div className="lg:col-span-2 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={filters.q}
                onChange={(e) => onFiltersChange({ ...filters, q: e.target.value })}
                placeholder={t.searchPlaceholder}
                className="w-full min-h-11 pl-9 pr-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm"
              />
            </div>

            {filters.onlyUnverified ? (
              <div className="sm:col-span-2 lg:col-span-6 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950">
                <span>
                  {lang === 'hi'
                    ? 'केवल अपुष्ट क्लाइंट एंट्री दिख रही हैं'
                    : 'Showing Unverified Client Money entries only'}
                </span>
                <button
                  type="button"
                  onClick={() => onFiltersChange({ ...filters, onlyUnverified: false })}
                  className="min-h-11 px-3 rounded-lg bg-white border border-amber-300 text-xs font-bold cursor-pointer"
                >
                  {lang === 'hi' ? 'सभी दिखाएं' : 'Show All'}
                </button>
              </div>
            ) : null}

            <select
              value={filters.siteId}
              onChange={(e) => onFiltersChange({ ...filters, siteId: e.target.value })}
              className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-medium"
            >
              <option value="">{t.filterAllSites}</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {!s.isActive ? ` (${t.inactive})` : ''}
                </option>
              ))}
            </select>

            <select
              value={filters.supervisorId}
              onChange={(e) => onFiltersChange({ ...filters, supervisorId: e.target.value })}
              className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-medium"
            >
              <option value="">{t.filterAllSupervisors}</option>
              {supervisors.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>

            <select
              value={filters.type}
              onChange={(e) => onFiltersChange({ ...filters, type: e.target.value })}
              className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-medium"
            >
              <option value="">{t.filterAllTypes}</option>
              <option value="received">{t.receivedTotal}</option>
              <option value="paid">{t.paidTotal}</option>
            </select>

            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="date"
                aria-label="From date"
                value={filters.from}
                onChange={(e) => onFiltersChange({ ...filters, from: e.target.value })}
                className="min-h-11 px-2 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-xs"
              />
              <input
                type="date"
                aria-label="To date"
                value={filters.to}
                onChange={(e) => onFiltersChange({ ...filters, to: e.target.value })}
                className="min-h-11 px-2 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-xs"
              />
            </div>
          </div>
        ) : null}
      </section>

      {/* Audit Ledger Table (Desktop) / Cards (Mobile) */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl overflow-hidden">
        {isTruncated ? (
          <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-xs font-semibold text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              {t.showingLatest} {view.transactions.length} / {view.summary.count} {t.entriesWord}
            </span>
            <span className="text-amber-800">{t.totalsAllMatchNote}</span>
          </div>
        ) : null}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-[#F7F5F0] border-b-2 border-[#E2DFD7] text-xs uppercase tracking-wider text-slate-600">
                <th className="py-3 px-4 font-bold">Date</th>
                <th className="py-3 px-4 font-bold">Supervisor</th>
                <th className="py-3 px-4 font-bold">Site</th>
                <th className="py-3 px-4 font-bold">Head</th>
                <th className="py-3 px-4 font-bold">Details</th>
                <th className="py-3 px-4 font-bold">Mode</th>
                <th className="py-3 px-4 font-bold text-right">Amount</th>
                <th className="py-3 px-4 font-bold text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRows.map((tx) => {
                const isRec = tx.type === 'received';
                const isCancelled = Boolean(tx.cancelledAt);
                return (
                  <tr key={tx.id} className={isCancelled ? 'bg-red-50/40 opacity-80' : 'hover:bg-[#F7F5F0]/60'}>
                    <td className="py-3 px-4 font-mono-num text-xs text-slate-700 whitespace-nowrap">
                      {tx.txnDate}
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-900">{tx.supervisorName}</td>
                    <td className="py-3 px-4 text-slate-700">{tx.siteName}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span>{lang === 'hi' ? tx.headNameHi : tx.headNameEn}</span>
                        {tx.verificationStatus === 'unverified' && !isCancelled ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold uppercase">
                            {t.unverifiedBadge}
                          </span>
                        ) : null}
                        {tx.isLargeFlagged && !isCancelled ? (
                          <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-900 text-[10px] font-extrabold uppercase">
                            {t.flaggedBadge}
                          </span>
                        ) : null}
                        {isCancelled ? (
                          <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px] font-extrabold uppercase">
                            {t.cancelledBadge}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs truncate">
                      {isCancelled && tx.cancelReason
                        ? `${t.cancelledBadge}: ${tx.cancelReason}`
                        : `${tx.payerName ? `${tx.payerName}${tx.details ? ' — ' : ''}` : ''}${tx.details || (tx.payerName ? '' : '—')}`}
                    </td>
                    <td className="py-3 px-4 uppercase text-xs font-bold text-slate-600">{tx.mode}</td>
                    <td
                      className={`py-3 px-4 text-right font-mono-num font-extrabold whitespace-nowrap ${
                        isCancelled
                          ? 'text-slate-400 line-through'
                          : isRec
                            ? 'text-[#047857]'
                            : 'text-[#B91C1C]'
                      }`}
                    >
                      {isRec ? '+' : '-'}
                      {formatINR(tx.amountPaise)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-center gap-1.5">
                        {tx.receiptKey ? (
                          <button
                            type="button"
                            onClick={() => onPreviewReceipt(tx.id)}
                            aria-label="View bill"
                            className="min-h-9 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-800 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileImage className="w-3.5 h-3.5" />
                          </button>
                        ) : null}
                        {!readOnly && !isCancelled ? (
                          <>
                            {tx.verificationStatus === 'unverified' && tx.type === 'received' ? (
                              <button
                                type="button"
                                onClick={() => void handleVerifyClientMoney(tx.id)}
                                className="min-h-9 px-2.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-950 text-xs font-bold cursor-pointer"
                              >
                                {t.verifyAction}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => setEditing(tx)}
                              aria-label={`Edit transaction ${tx.id}`}
                              className="min-h-9 px-2.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              {t.edit}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCancellingTx(tx);
                                setCancelReason('');
                                setActionError('');
                              }}
                              aria-label={`Cancel transaction ${tx.id}`}
                              className="min-h-9 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              {t.cancel}
                            </button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    {t.noEntries}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {/* Mobile card list */}
        <div className="md:hidden divide-y divide-slate-100">
          {visibleRows.map((tx) => {
            const isRec = tx.type === 'received';
            const isCancelled = Boolean(tx.cancelledAt);
            return (
              <div key={tx.id} className={`p-3.5 space-y-2 ${isCancelled ? 'bg-red-50/40 opacity-80' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                      <span>{lang === 'hi' ? tx.headNameHi : tx.headNameEn}</span>
                      {tx.verificationStatus === 'unverified' && !isCancelled ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold uppercase">
                          {t.unverifiedBadge}
                        </span>
                      ) : null}
                      {tx.isLargeFlagged && !isCancelled ? (
                        <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-900 text-[10px] font-extrabold uppercase">
                          {t.flaggedBadge}
                        </span>
                      ) : null}
                      {isCancelled ? (
                        <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px] font-extrabold uppercase">
                          {t.cancelledBadge}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-xs text-slate-600">
                      {tx.supervisorName} • {tx.siteName} • {tx.txnDate} • {t[tx.mode]}
                    </div>
                  </div>
                  <div
                    className={`font-mono-num font-extrabold whitespace-nowrap shrink-0 ${
                      isCancelled
                        ? 'text-slate-400 line-through'
                        : isRec
                          ? 'text-[#047857]'
                          : 'text-[#B91C1C]'
                    }`}
                  >
                    {isRec ? '+' : '-'}
                    {formatINR(tx.amountPaise)}
                  </div>
                </div>
                {isCancelled && tx.cancelReason ? (
                  <div className="text-xs text-red-800 font-semibold">
                    {t.cancelledBadge}: {tx.cancelReason}
                  </div>
                ) : null}
                {tx.details ? <div className="text-xs text-slate-700 break-words">{tx.details}</div> : null}
                {tx.reviewerNotes && tx.reviewerNotes.length > 0 ? (
                  <div className="space-y-1 pt-1">
                    {tx.reviewerNotes.map((rn) => (
                      <div key={rn.id} className="text-xs p-2 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-950 break-words">
                        <span className="font-bold">{rn.authorName}:</span> {rn.note}
                      </div>
                    ))}
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {tx.receiptKey ? (
                    <button
                      type="button"
                      onClick={() => onPreviewReceipt(tx.id)}
                      className="min-h-11 px-3 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FileImage className="w-3.5 h-3.5" />
                      {t.viewBill}
                    </button>
                  ) : null}
                  {!readOnly && !isCancelled ? (
                    <>
                      {tx.verificationStatus === 'unverified' && tx.type === 'received' ? (
                        <button
                          type="button"
                          onClick={() => void handleVerifyClientMoney(tx.id)}
                          className="min-h-11 px-3 rounded-xl bg-emerald-100 text-emerald-950 text-xs font-bold cursor-pointer"
                        >
                          {t.verifyAction}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setEditing(tx)}
                        className="min-h-11 px-3 rounded-xl bg-amber-100 text-amber-950 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        {t.edit}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCancellingTx(tx);
                          setCancelReason('');
                          setActionError('');
                        }}
                        className="min-h-11 px-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {t.cancel}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            );
          })}
          {visibleRows.length === 0 ? (
            <div className="p-6 text-center text-slate-500">{t.noEntries}</div>
          ) : null}
        </div>
      </section>

      <TransactionEditModal
        transaction={editing}
        userRole="owner"
        lang={lang}
        t={t}
        sites={sites}
        categories={categories}
        heads={heads}
        onClose={() => setEditing(null)}
        onSaved={onRefresh}
      />

      {corrDecisionTarget ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleConfirmReviewCorrection();
            }}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] p-5 space-y-3"
          >
            <h3 className="text-lg font-extrabold text-slate-900">
              {corrDecisionTarget.decision === 'approve' ? t.approve : t.reject}
            </h3>
            <p className="text-sm font-bold text-slate-700 break-words">
              {corrDecisionTarget.label}
            </p>
            <div>
              <label htmlFor="corr-review-note" className="block text-xs font-bold text-slate-700 mb-1">
                {lang === 'hi' ? 'टिप / कारण (वैकल्पिक)' : 'Review note (optional)'}
              </label>
              <input
                id="corr-review-note"
                type="text"
                maxLength={300}
                value={corrReviewNote}
                onChange={(e) => setCorrReviewNote(e.target.value)}
                placeholder={lang === 'hi' ? 'अधिकतम 300 अक्षर...' : 'Max 300 characters...'}
                className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
              />
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={corrBusyId === corrDecisionTarget.id}
                className={`flex-1 min-h-11 px-4 rounded-xl text-white text-sm font-bold cursor-pointer disabled:opacity-60 ${
                  corrDecisionTarget.decision === 'approve' ? 'bg-[#047857]' : 'bg-[#B91C1C]'
                }`}
              >
                {corrDecisionTarget.decision === 'approve' ? t.approve : t.reject}
              </button>
              <button
                type="button"
                disabled={corrBusyId === corrDecisionTarget.id}
                onClick={() => setCorrDecisionTarget(null)}
                className="min-h-11 px-4 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold cursor-pointer"
              >
                {lang === 'hi' ? 'वापस जाएं' : 'Back'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {cancellingTx ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border-2 border-[#E2DFD7] p-5 space-y-3">
            <h3 className="text-lg font-extrabold text-slate-900">{t.cancelEntry}</h3>
            <p className="text-sm text-slate-600">
              {formatINR(cancellingTx.amountPaise)} •{' '}
              {lang === 'hi' ? cancellingTx.headNameHi : cancellingTx.headNameEn} ({cancellingTx.siteName})
            </p>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {t.cancelReasonPrompt}
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                maxLength={300}
                placeholder={lang === 'hi' ? 'कारण लिखें (कम से कम 3 अक्षर)' : 'Reason (min 3 characters)'}
                className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={cancellingBusy}
                onClick={() => void handleConfirmCancel()}
                className="flex-1 min-h-11 rounded-xl bg-[#B91C1C] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                {t.cancelEntry}
              </button>
              <button
                type="button"
                onClick={() => setCancellingTx(null)}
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
