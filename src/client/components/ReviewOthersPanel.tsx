import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Banknote,
  Calculator,
  ClipboardCheck,
  ClipboardList,
  Eye,
  HandCoins,
  LayoutDashboard,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import {
  apiJson,
  type AdminCashCountsResponse,
  type AdminSalaryPaymentsResponse,
  type CashHandoverItem,
  type CategoryItem,
  type CorrectionRequestItem,
  type DailySummaryResponse,
  type HeadItem,
  type ReviewDirectoryResponse,
  type SalaryPayeeItem,
  type SiteItem,
  type TransactionItem,
  type TransactionsResponse,
} from '../lib/api';
import { DailySummaryPanel, type SummaryTargetScreen } from './DailySummaryPanel';
import { OwnerDashboard, type FilterState } from './OwnerDashboard';
import { DailyReviewPanel } from './DailyReviewPanel';
import { HandoversPanel } from './HandoversPanel';
import { CashCountPanel } from './CashCountPanel';
import { SalaryOwnerPanel } from './SalaryOwnerPanel';

type ReviewSubTab = 'summary' | 'audit' | 'review' | 'handovers' | 'counts' | 'salary';

interface ReviewOthersPanelProps {
  lang: Lang;
  t: Dict;
  canReviewSalary: boolean;
  categories: CategoryItem[];
  heads: HeadItem[];
  onPreviewUrl: (url: string) => void;
  onAccessRevoked: () => void;
}

export function ReviewOthersPanel({
  lang,
  t,
  canReviewSalary,
  categories,
  heads,
  onPreviewUrl,
  onAccessRevoked,
}: ReviewOthersPanelProps) {
  const [subTab, setSubTab] = useState<ReviewSubTab>('summary');
  const [directory, setDirectory] = useState<ReviewDirectoryResponse>({ sites: [], supervisors: [] });
  const [summary, setSummary] = useState<DailySummaryResponse | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [txData, setTxData] = useState<TransactionsResponse | null>(null);
  const [txLoading, setTxLoading] = useState(false);
  const [txError, setTxError] = useState('');
  const [corrections, setCorrections] = useState<CorrectionRequestItem[]>([]);
  const [handovers, setHandovers] = useState<CashHandoverItem[]>([]);
  const [reviews, setReviews] = useState<TransactionItem[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [counts, setCounts] = useState<AdminCashCountsResponse | null>(null);
  const [payees, setPayees] = useState<SalaryPayeeItem[]>([]);
  const [salaryData, setSalaryData] = useState<AdminSalaryPaymentsResponse | null>(null);
  const [filters, setFilters] = useState<FilterState>({
    siteId: '',
    supervisorId: '',
    type: '',
    from: '',
    to: '',
    q: '',
  });
  const reqIdRef = useRef(0);

  const handleErr = useCallback(
    (err: unknown) => {
      const status = (err as { status?: number } | null)?.status;
      if (status === 403) {
        onAccessRevoked();
      }
    },
    [onAccessRevoked]
  );

  const loadAll = useCallback(async () => {
    if (!navigator.onLine) return;
    setSummaryLoading(true);
    setReviewsLoading(true);
    try {
      const [dirRes, sumRes, corrRes, hndRes, revRes, cntRes] = await Promise.all([
        apiJson<ReviewDirectoryResponse>('/api/ledger/review-directory'),
        apiJson<DailySummaryResponse>('/api/admin/daily-summary'),
        apiJson<{ requests: CorrectionRequestItem[] }>('/api/ledger/correction-requests?scope=all'),
        apiJson<{ handovers: CashHandoverItem[] }>('/api/ledger/handovers?scope=all'),
        apiJson<{ entries: TransactionItem[] }>('/api/admin/reviews'),
        apiJson<AdminCashCountsResponse>('/api/admin/cash-counts'),
      ]);
      setDirectory(dirRes);
      setSummary(sumRes);
      setCorrections(corrRes.requests);
      setHandovers(hndRes.handovers);
      setReviews(revRes.entries);
      setCounts(cntRes);
      if (canReviewSalary && sumRes.salaryVisible !== false) {
        try {
          const [payeesRes, salRes] = await Promise.all([
            apiJson<{ payees: SalaryPayeeItem[] }>('/api/salary/payees'),
            apiJson<AdminSalaryPaymentsResponse>('/api/salary/payments'),
          ]);
          setPayees(payeesRes.payees);
          setSalaryData(salRes);
        } catch (salErr) {
          const status = (salErr as { status?: number } | null)?.status;
          if (status === 403) {
            setPayees([]);
            setSalaryData(null);
            setSubTab((prev) => (prev === 'salary' ? 'summary' : prev));
          } else {
            throw salErr;
          }
        }
      } else {
        setPayees([]);
        setSalaryData(null);
        setSubTab((prev) => (prev === 'salary' ? 'summary' : prev));
      }
    } catch (err) {
      handleErr(err);
    } finally {
      setSummaryLoading(false);
      setReviewsLoading(false);
    }
  }, [canReviewSalary, handleErr]);

  const loadTransactions = useCallback(
    async (f: FilterState) => {
      if (!navigator.onLine) return;
      const reqId = ++reqIdRef.current;
      setTxLoading(true);
      setTxError('');
      const params = new URLSearchParams({ scope: 'all' });
      if (f.siteId) params.set('siteId', f.siteId);
      if (f.supervisorId) params.set('supervisorId', f.supervisorId);
      if (f.type) params.set('type', f.type);
      if (f.from) params.set('from', f.from);
      if (f.to) params.set('to', f.to);
      if (f.q.trim()) params.set('q', f.q.trim());
      try {
        const res = await apiJson<TransactionsResponse>(`/api/ledger/transactions?${params.toString()}`);
        if (reqId === reqIdRef.current) setTxData(res);
      } catch (err) {
        if (reqId === reqIdRef.current) {
          setTxError(err instanceof Error ? err.message : 'Failed to load entries');
          handleErr(err);
        }
      } finally {
        if (reqId === reqIdRef.current) setTxLoading(false);
      }
    },
    [handleErr]
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadTransactions(filters);
    }, filters.q.trim() ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [filters, loadTransactions]);

  const handleSummaryNavigate = (target: SummaryTargetScreen) => {
    if (target.tab === 'ops') return;
    if (target.tab === 'audit') {
      setFilters((prev) => ({
        ...prev,
        supervisorId: target.supervisorId ?? '',
        type: target.onlyUnverified ? 'received' : '',
        onlyUnverified: Boolean(target.onlyUnverified),
      }));
    }
    setSubTab(target.tab);
  };

  const salaryAllowed = canReviewSalary && summary?.salaryVisible !== false;
  // The server marks only the viewer's own row as hidden, and only while her own cash count is due
  const ownCountPending = Boolean(counts?.supervisors.some((s) => s.balanceHidden));
  const navItems: Array<[ReviewSubTab, string, typeof LayoutDashboard]> = [
    ['summary', t.tabDailySummary, LayoutDashboard],
    ['audit', lang === 'hi' ? 'सभी एंट्री' : 'All Entries', ClipboardList],
    ['review', t.tabDailyReview, ClipboardCheck],
    ['handovers', t.tabHandovers, HandCoins],
    ['counts', t.tabCashCount, Calculator],
    ...(salaryAllowed ? ([['salary', t.tabSalary, Banknote]] as Array<[ReviewSubTab, string, typeof LayoutDashboard]>) : []),
  ];

  const sites: SiteItem[] = directory.sites;
  const supervisors = directory.supervisors;

  return (
    <div className="space-y-3 pb-10">
      <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-300 text-indigo-950 text-xs font-bold flex items-center gap-2">
        <Eye className="w-4 h-4 shrink-0 text-indigo-700" />
        <span>{t.reviewOthersReadOnlyBanner}</span>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {navItems.map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={(e) => {
              setSubTab(key);
              e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
            }}
            className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === key
                ? 'bg-indigo-700 text-white'
                : 'bg-white border border-[#E2DFD7] text-slate-800 hover:bg-slate-50'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {subTab === 'summary' ? (
        <DailySummaryPanel
          lang={lang}
          t={t}
          summary={summary}
          loading={summaryLoading}
          onRefresh={() => void loadAll()}
          onNavigate={handleSummaryNavigate}
        />
      ) : null}

      {subTab === 'audit' ? (
        <OwnerDashboard
          lang={lang}
          t={t}
          readOnly
          canExport
          exportBlockedNote={ownCountPending ? t.exportOwnCountPending : ''}
          data={txData}
          correctionRequests={corrections}
          loading={txLoading}
          error={txError}
          sites={sites}
          categories={categories}
          heads={heads}
          supervisors={supervisors}
          filters={filters}
          onFiltersChange={setFilters}
          onRefresh={() => {
            void loadTransactions(filters);
            void loadAll();
          }}
          onPreviewReceipt={(id) => onPreviewUrl(`/api/ledger/transactions/${id}/receipt`)}
        />
      ) : null}

      {subTab === 'review' ? (
        <DailyReviewPanel
          lang={lang}
          t={t}
          readOnly
          canAddReviewerNote
          entries={reviews}
          loading={reviewsLoading}
          onRefresh={() => void loadAll()}
          onPreviewUrl={onPreviewUrl}
        />
      ) : null}

      {subTab === 'handovers' ? (
        <HandoversPanel
          lang={lang}
          t={t}
          userRole="owner"
          readOnly
          handovers={handovers}
          sites={sites}
          supervisors={supervisors}
          onChanged={() => void loadAll()}
        />
      ) : null}

      {subTab === 'counts' ? (
        <CashCountPanel
          lang={lang}
          t={t}
          userRole="owner"
          readOnly
          supervisorName=""
          assignedSiteNames={[]}
          unsyncedCount={0}
          supStatus={null}
          adminData={counts}
          onChanged={() => void loadAll()}
        />
      ) : null}

      {subTab === 'salary' && salaryAllowed ? (
        <SalaryOwnerPanel
          lang={lang}
          t={t}
          readOnly
          canExport
          payees={payees}
          data={salaryData}
          sites={sites}
          supervisors={supervisors}
          allUsers={[]}
          onChanged={() => void loadAll()}
          onPreviewUrl={onPreviewUrl}
        />
      ) : null}
    </div>
  );
}
