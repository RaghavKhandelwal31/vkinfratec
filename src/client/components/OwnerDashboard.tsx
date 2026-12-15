import { useMemo, useState } from 'react';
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
}

interface OwnerDashboardProps {
  lang: Lang;
  t: Dict;
  data: TransactionsResponse | null;
  loading?: boolean;
  error?: string;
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
  loading = false,
  error = '',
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
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Instant client-side text search so typing causes zero server lag
  const view = useMemo(() => {
    const allTxns = data?.transactions ?? [];
    const needle = filters.q.trim().toLowerCase();
    const filteredTxns = needle
      ? allTxns.filter(
          (tx) =>
            tx.details.toLowerCase().includes(needle) ||
            tx.headNameEn.toLowerCase().includes(needle) ||
            tx.headNameHi.toLowerCase().includes(needle) ||
            tx.siteName.toLowerCase().includes(needle) ||
            tx.supervisorName.toLowerCase().includes(needle)
        )
      : allTxns;

    if (!needle && data) {
      return {
        transactions: filteredTxns,
        summary: data.summary,
        bySupervisor: data.bySupervisor,
        bySite: data.bySite,
      };
    }

    let receivedPaise = 0;
    let paidPaise = 0;
    const supMap = new Map<
      string,
      { supervisorId: string; supervisorName: string; receivedPaise: number; paidPaise: number; count: number }
    >();
    const siteMap = new Map<
      string,
      { siteId: string; siteName: string; receivedPaise: number; paidPaise: number; count: number }
    >();

    for (const tx of filteredTxns) {
      if (tx.type === 'received') receivedPaise += tx.amountPaise;
      else paidPaise += tx.amountPaise;

      const sAcc = supMap.get(tx.supervisorId) ?? {
        supervisorId: tx.supervisorId,
        supervisorName: tx.supervisorName,
        receivedPaise: 0,
        paidPaise: 0,
        count: 0,
      };
      if (tx.type === 'received') sAcc.receivedPaise += tx.amountPaise;
      else sAcc.paidPaise += tx.amountPaise;
      sAcc.count += 1;
      supMap.set(tx.supervisorId, sAcc);

      const siteAcc = siteMap.get(tx.siteId) ?? {
        siteId: tx.siteId,
        siteName: tx.siteName,
        receivedPaise: 0,
        paidPaise: 0,
        count: 0,
      };
      if (tx.type === 'received') siteAcc.receivedPaise += tx.amountPaise;
      else siteAcc.paidPaise += tx.amountPaise;
      siteAcc.count += 1;
      siteMap.set(tx.siteId, siteAcc);
    }

    return {
      transactions: filteredTxns,
      summary: {
        receivedPaise,
        paidPaise,
        balancePaise: receivedPaise - paidPaise,
        count: filteredTxns.length,
      },
      bySupervisor: Array.from(supMap.values()),
      bySite: Array.from(siteMap.values()),
    };
  }, [data, filters.q]);

  const handleDelete = async (tx: TransactionItem) => {
    const label = `${formatINR(tx.amountPaise)} (${tx.headNameEn})`;
    if (!window.confirm(`Permanently delete transaction ${label}?`)) return;
    setDeletingId(tx.id);
    setActionError('');
    try {
      await apiJson(`/api/ledger/transactions/${tx.id}`, { method: 'DELETE' });
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingId(null);
    }
  };

  const exportParams = new URLSearchParams();
  if (filters.siteId) exportParams.set('siteId', filters.siteId);
  if (filters.supervisorId) exportParams.set('supervisorId', filters.supervisorId);
  if (filters.type) exportParams.set('type', filters.type);
  if (filters.from) exportParams.set('from', filters.from);
  if (filters.to) exportParams.set('to', filters.to);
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

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#1E293B] text-white rounded-2xl p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            {t.balanceLabel}
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold font-mono-num mt-1">
            {formatINR(view.summary.balancePaise)}
          </div>
          <div className="text-xs text-slate-300 mt-1">{view.summary.count} entries</div>
        </div>

        <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
            <ArrowDownLeft className="w-4 h-4" />
            {t.receivedTotal}
          </div>
          <div className="text-2xl font-extrabold font-mono-num text-[#047857] mt-1">
            {formatINR(view.summary.receivedPaise)}
          </div>
        </div>

        <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-red-700 flex items-center gap-1.5">
            <ArrowUpRight className="w-4 h-4" />
            {t.paidTotal}
          </div>
          <div className="text-2xl font-extrabold font-mono-num text-[#B91C1C] mt-1">
            {formatINR(view.summary.paidPaise)}
          </div>
        </div>
      </div>

      {/* Supervisor & Site Breakdown */}
      {view.bySupervisor.length > 0 || view.bySite.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-amber-600" />
              Supervisor Balances
            </h2>
            <div className="divide-y divide-slate-100">
              {view.bySupervisor.map((s) => {
                const net = s.receivedPaise - s.paidPaise;
                return (
                  <div key={s.supervisorId} className="py-2 flex items-center justify-between gap-2 text-sm">
                    <div>
                      <div className="font-bold text-slate-900">{s.supervisorName}</div>
                      <div className="text-xs text-slate-500">
                        In {formatINR(s.receivedPaise)} • Out {formatINR(s.paidPaise)}
                      </div>
                    </div>
                    <div
                      className={`font-mono-num font-extrabold ${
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
              Site Summary
            </h2>
            <div className="divide-y divide-slate-100">
              {view.bySite.map((site) => {
                const net = site.receivedPaise - site.paidPaise;
                return (
                  <div key={site.siteId} className="py-2 flex items-center justify-between gap-2 text-sm">
                    <div>
                      <div className="font-bold text-slate-900">{site.siteName}</div>
                      <div className="text-xs text-slate-500">
                        In {formatINR(site.receivedPaise)} • Out {formatINR(site.paidPaise)} ({site.count})
                      </div>
                    </div>
                    <div
                      className={`font-mono-num font-extrabold ${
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
              <span>Filters</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="min-h-11 px-3 rounded-xl bg-[#F7F5F0] border border-[#E2DFD7] text-sm font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          <a
            href={exportHref}
            download="vkinfratec-ledger.csv"
            className="min-h-11 px-4 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>{t.exportCsv}</span>
          </a>
        </div>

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

            <select
              value={filters.siteId}
              onChange={(e) => onFiltersChange({ ...filters, siteId: e.target.value })}
              className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-medium"
            >
              <option value="">{t.filterAllSites}</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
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
              {view.transactions.map((tx) => {
                const isRec = tx.type === 'received';
                return (
                  <tr key={tx.id} className="hover:bg-[#F7F5F0]/60">
                    <td className="py-3 px-4 font-mono-num text-xs text-slate-700 whitespace-nowrap">
                      {tx.txnDate}
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-900">{tx.supervisorName}</td>
                    <td className="py-3 px-4 text-slate-700">{tx.siteName}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">
                      {lang === 'hi' ? tx.headNameHi : tx.headNameEn}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs truncate">{tx.details || '—'}</td>
                    <td className="py-3 px-4 uppercase text-xs font-bold text-slate-600">{tx.mode}</td>
                    <td
                      className={`py-3 px-4 text-right font-mono-num font-extrabold whitespace-nowrap ${
                        isRec ? 'text-[#047857]' : 'text-[#B91C1C]'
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
                          disabled={deletingId === tx.id}
                          onClick={() => void handleDelete(tx)}
                          aria-label={`Delete transaction ${tx.id}`}
                          className="min-h-9 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {view.transactions.length === 0 ? (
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
          {view.transactions.map((tx) => {
            const isRec = tx.type === 'received';
            return (
              <div key={tx.id} className="p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">
                      {lang === 'hi' ? tx.headNameHi : tx.headNameEn}
                    </div>
                    <div className="text-xs text-slate-600">
                      {tx.supervisorName} • {tx.siteName} • {tx.txnDate} • {tx.mode.toUpperCase()}
                    </div>
                  </div>
                  <div
                    className={`font-mono-num font-extrabold ${
                      isRec ? 'text-[#047857]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {isRec ? '+' : '-'}
                    {formatINR(tx.amountPaise)}
                  </div>
                </div>
                {tx.details ? <div className="text-xs text-slate-700">{tx.details}</div> : null}
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {tx.receiptKey ? (
                    <button
                      type="button"
                      onClick={() => onPreviewReceipt(tx.id)}
                      className="min-h-9 px-3 rounded-lg bg-slate-100 text-xs font-bold text-slate-800 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FileImage className="w-3.5 h-3.5" />
                      {t.viewBill}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setEditing(tx)}
                    className="min-h-9 px-3 rounded-lg bg-amber-100 text-amber-950 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    {t.edit}
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === tx.id}
                    onClick={() => void handleDelete(tx)}
                    className="min-h-9 px-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
          {view.transactions.length === 0 ? (
            <div className="p-6 text-center text-slate-500">{t.noEntries}</div>
          ) : null}
        </div>
      </section>

      <TransactionEditModal
        transaction={editing}
        lang={lang}
        t={t}
        sites={sites}
        categories={categories}
        heads={heads}
        onClose={() => setEditing(null)}
        onSaved={onRefresh}
      />
    </div>
  );
}
