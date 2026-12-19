import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Banknote,
  Calculator,
  ClipboardCheck,
  ClipboardList,
  Eye,
  HandCoins,
  HardHat,
  Languages,
  LayoutDashboard,
  LogOut,
  PlusCircle,
  Settings,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { STRINGS, type Lang } from '@shared/i18n';
import {
  ApiError,
  apiJson,
  type AdminCashCountsResponse,
  type AdminOverview,
  type AdminSalaryPaymentsResponse,
  type ApiUser,
  type BootstrapPayload,
  type CashCountStatusResponse,
  type CashHandoverItem,
  type CorrectionRequestItem,
  type CourierSalaryJobItem,
  type DailySummaryResponse,
  type PayeeMySalaryResponse,
  type SalaryPayeeItem,
  type TransactionItem,
  type TransactionsResponse,
} from './lib/api';
import {
  claimLegacyOutboxEntry,
  clearBootstrapCache,
  createResumeRefreshController,
  flushOutbox,
  handleReconnectWithPendingLogout,
  isPendingLogout,
  listOutbox,
  loadBootstrapCache,
  logoutWithServer,
  partitionOutboxForUser,
  performLogoutCleanup,
  removeOutbox,
  resolveStartupAction,
  retryOutboxEntry,
  saveBootstrapCache,
  setPendingLogout,
  SignedOutError,
  type OutboxEntry,
} from './lib/offlineQueue';
import { PinLogin } from './components/PinLogin';
import { SupervisorEntry } from './components/SupervisorEntry';
import { SupervisorHistory } from './components/SupervisorHistory';
import { OutboxQueueSection } from './components/OutboxQueueSection';
import { ReceiptModal } from './components/ReceiptModal';
import { OwnerDashboard, type FilterState } from './components/OwnerDashboard';
import { OwnerAdmin } from './components/OwnerAdmin';
import { HandoversPanel } from './components/HandoversPanel';
import { CashCountPanel } from './components/CashCountPanel';
import { DailyReviewPanel } from './components/DailyReviewPanel';
import { DailySummaryPanel, type SummaryTargetScreen } from './components/DailySummaryPanel';
import { SalaryOwnerPanel } from './components/SalaryOwnerPanel';
import { CourierSalaryCard } from './components/CourierSalaryCard';
import { PayeeSalaryPanel } from './components/PayeeSalaryPanel';
import { SupervisorTodoCard } from './components/SupervisorTodoCard';
import { ReviewOthersPanel } from './components/ReviewOthersPanel';
import { getWaitingCourierJobs } from './lib/salaryView';
import { buildSupervisorTodoItems } from './lib/uiHelpers';

type ActiveTab =
  | 'summary'
  | 'entry'
  | 'history'
  | 'handovers'
  | 'counts'
  | 'courier-salary'
  | 'review-others'
  | 'review'
  | 'audit'
  | 'salary'
  | 'my-salary'
  | 'admin';

export function App() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem('vk_lang');
    return saved === 'hi' ? 'hi' : 'en';
  });
  const t = STRINGS[lang];

  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(() =>
    navigator.onLine ? null : loadBootstrapCache()
  );
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [serverReachable, setServerReachable] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('entry');
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [ledgerData, setLedgerData] = useState<TransactionsResponse | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const [correctionRequests, setCorrectionRequests] = useState<CorrectionRequestItem[]>([]);
  const [handovers, setHandovers] = useState<CashHandoverItem[]>([]);
  const [supCountStatus, setSupCountStatus] = useState<CashCountStatusResponse | null>(null);
  const [adminCashCounts, setAdminCashCounts] = useState<AdminCashCountsResponse | null>(null);
  const [adminOverview, setAdminOverview] = useState<AdminOverview | null>(null);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [previewReceiptUrl, setPreviewReceiptUrl] = useState<string | null>(null);
  const [reviewEntries, setReviewEntries] = useState<TransactionItem[]>([]);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [dailySummary, setDailySummary] = useState<DailySummaryResponse | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [salaryPayees, setSalaryPayees] = useState<SalaryPayeeItem[]>([]);
  const [adminSalaryData, setAdminSalaryData] = useState<AdminSalaryPaymentsResponse | null>(null);
  const [courierJobs, setCourierJobs] = useState<CourierSalaryJobItem[]>([]);
  const [mySalaryData, setMySalaryData] = useState<PayeeMySalaryResponse | null>(null);
  const [filters, setFilters] = useState<FilterState>({
    siteId: '',
    supervisorId: '',
    type: '',
    from: '',
    to: '',
    q: '',
  });
  const txnReqIdRef = useRef(0);
  const lastNonSearchFiltersRef = useRef('');
  const bootstrapUserIdRef = useRef<string | null>(bootstrap?.user.id ?? null);
  bootstrapUserIdRef.current = bootstrap?.user.id ?? null;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const toggleLang = () => {
    setLang((prev) => {
      const next = prev === 'en' ? 'hi' : 'en';
      localStorage.setItem('vk_lang', next);
      return next;
    });
  };

  const refreshOutbox = useCallback(async () => {
    const items = await listOutbox();
    setOutbox(items);
  }, []);

  const loadCorrectionRequests = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const res = await apiJson<{ requests: CorrectionRequestItem[] }>('/api/ledger/correction-requests');
      setCorrectionRequests(res.requests);
    } catch {
      // Ignore offline/transient fetch errors here
    }
  }, []);

  const loadHandovers = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const res = await apiJson<{ handovers: CashHandoverItem[] }>('/api/ledger/handovers');
      setHandovers(res.handovers);
    } catch {
      // Ignore offline/transient fetch errors here
    }
  }, []);

  const loadCashCounts = useCallback(async (role?: 'owner' | 'supervisor') => {
    if (!navigator.onLine) return;
    try {
      if (role === 'owner') {
        const res = await apiJson<AdminCashCountsResponse>('/api/admin/cash-counts');
        setAdminCashCounts(res);
      } else {
        const res = await apiJson<CashCountStatusResponse>('/api/ledger/cash-counts/status');
        setSupCountStatus(res);
      }
    } catch {
      // Ignore offline/transient fetch errors
    }
  }, []);

  const loadDailyReviews = useCallback(async () => {
    if (!navigator.onLine) return;
    setReviewLoading(true);
    try {
      const res = await apiJson<{ entries: TransactionItem[] }>('/api/admin/reviews');
      setReviewEntries(res.entries);
    } catch {
      // Ignore offline/transient fetch errors
    } finally {
      setReviewLoading(false);
    }
  }, []);

  const loadDailySummary = useCallback(async () => {
    if (!navigator.onLine) return;
    setSummaryLoading(true);
    try {
      const res = await apiJson<DailySummaryResponse>('/api/admin/daily-summary');
      setDailySummary(res);
    } catch {
      // Ignore offline/transient fetch errors
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  const loadAdminSalary = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const [payeesRes, paymentsRes] = await Promise.all([
        apiJson<{ payees: SalaryPayeeItem[] }>('/api/salary/payees'),
        apiJson<AdminSalaryPaymentsResponse>('/api/salary/payments'),
      ]);
      setSalaryPayees(payeesRes.payees);
      setAdminSalaryData(paymentsRes);
    } catch {
      // Ignore offline/transient fetch errors
    }
  }, []);

  const loadSupervisorSalary = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const [jobsRes, myRes] = await Promise.all([
        apiJson<{ jobs: CourierSalaryJobItem[] }>('/api/salary/courier-jobs'),
        apiJson<PayeeMySalaryResponse>('/api/salary/my-payments'),
      ]);
      setCourierJobs(jobsRes.jobs);
      setMySalaryData(myRes);
    } catch {
      // Ignore offline/transient fetch errors
    }
  }, []);

  const loadTransactions = useCallback(async (f: FilterState) => {
    if (!navigator.onLine) return;
    const reqId = ++txnReqIdRef.current;
    setLedgerLoading(true);
    setLedgerError('');
    const params = new URLSearchParams();
    if (f.siteId) params.set('siteId', f.siteId);
    if (f.supervisorId) params.set('supervisorId', f.supervisorId);
    if (f.type) params.set('type', f.type);
    if (f.from) params.set('from', f.from);
    if (f.to) params.set('to', f.to);
    if (f.q.trim()) params.set('q', f.q.trim());
    try {
      const res = await apiJson<TransactionsResponse>(
        `/api/ledger/transactions${params.toString() ? `?${params.toString()}` : ''}`
      );
      if (reqId === txnReqIdRef.current) {
        setServerReachable(true);
        setLedgerData(res);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        performLogoutCleanup({ clearBootstrapCache });
        setBootstrap(null);
        return;
      }
      if (reqId === txnReqIdRef.current) {
        setLedgerError(err instanceof Error ? err.message : 'Failed to load transactions');
      }
    } finally {
      if (reqId === txnReqIdRef.current) {
        setLedgerLoading(false);
      }
    }
  }, []);

  const loadAdminOverview = useCallback(async () => {
    if (!navigator.onLine) return;
    setAdminLoading(true);
    setAdminError('');
    try {
      const data = await apiJson<AdminOverview>('/api/admin/overview');
      setAdminOverview(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        performLogoutCleanup({ clearBootstrapCache });
        setBootstrap(null);
        return;
      }
      setAdminError(err instanceof Error ? err.message : 'Failed to load admin overview');
    } finally {
      setAdminLoading(false);
    }
  }, []);

  const runSync = useCallback(
    async (targetUserId?: string) => {
      const uid = targetUserId ?? bootstrapUserIdRef.current;
      if (!uid || !navigator.onLine) return;
      setSyncing(true);
      try {
        const res = await flushOutbox(uid);
        await refreshOutbox();
        if (res.authError) {
          performLogoutCleanup({ clearBootstrapCache });
          setBootstrap(null);
          return;
        }
        if (res.synced > 0) {
          setServerReachable(true);
          await loadTransactions(filtersRef.current);
        }
      } finally {
        setSyncing(false);
      }
    },
    [loadTransactions, refreshOutbox]
  );

  const loadBootstrap = useCallback(
    async (skipSessionCheck = false) => {
      try {
        const outcome = await resolveStartupAction<BootstrapPayload>({
          isPendingLogout,
          setPendingLogout,
          clearBootstrapCache,
          callServerLogout: () => apiJson('/api/auth/logout', { method: 'POST' }),
          loadFromServer: async () => {
            if (!skipSessionCheck) {
              const sess = await apiJson<{ user: ApiUser | null }>('/api/auth/session', {
                signal:
                  typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
                    ? AbortSignal.timeout(5_000)
                    : undefined,
              });
              if (!sess.user) {
                throw new SignedOutError();
              }
            }
            return await apiJson<BootstrapPayload>('/api/ledger/bootstrap');
          },
          loadCache: loadBootstrapCache,
        });

        if (outcome.action === 'authenticated') {
          setServerReachable(true);
          setBootstrap(outcome.bootstrap);
          saveBootstrapCache(outcome.bootstrap);
          if (outcome.bootstrap.user.role === 'owner') {
            setActiveTab((prev) => (prev === 'entry' ? 'summary' : prev));
          }
          // App start (and fresh login) syncs pending entries for this user
          void runSync(outcome.bootstrap.user.id);
          return outcome.bootstrap;
        }

        if (outcome.action === 'use-cache') {
          setServerReachable(false);
          setBootstrap(outcome.bootstrap);
          if (outcome.bootstrap.user.role === 'owner') {
            setActiveTab((prev) => (prev === 'entry' ? 'summary' : prev));
          }
          return outcome.bootstrap;
        }

        if (outcome.clearCache) {
          clearBootstrapCache();
        }
        setBootstrap(null);
        return null;
      } finally {
        setCheckingAuth(false);
      }
    },
    [runSync]
  );

  useEffect(() => {
    void loadBootstrap();
    void refreshOutbox();
  }, [loadBootstrap, refreshOutbox]);

  // Load transactions from server on filter change (debouncing text search q)
  useEffect(() => {
    if (!bootstrap?.user) return;
    const nonSearchKey = JSON.stringify([
      bootstrap.user.id,
      filters.siteId,
      filters.supervisorId,
      filters.type,
      filters.from,
      filters.to,
    ]);
    const nonSearchChanged = lastNonSearchFiltersRef.current !== nonSearchKey;
    lastNonSearchFiltersRef.current = nonSearchKey;

    if (nonSearchChanged || !filters.q.trim()) {
      void loadTransactions(filters);
      void loadCorrectionRequests();
      void loadHandovers();
      void loadCashCounts(bootstrap.user.role);
      return;
    }

    const timer = window.setTimeout(() => {
      void loadTransactions(filters);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [bootstrap?.user, filters, loadTransactions, loadCorrectionRequests, loadHandovers, loadCashCounts]);

  useEffect(() => {
    if (bootstrap?.user.role === 'owner') {
      void loadAdminOverview();
      void loadDailyReviews();
      void loadDailySummary();
      void loadAdminSalary();
    } else if (bootstrap?.user.role === 'supervisor') {
      void loadSupervisorSalary();
    }
  }, [bootstrap?.user.role, loadAdminOverview, loadDailyReviews, loadDailySummary, loadAdminSalary, loadSupervisorSalary]);

  useEffect(() => {
    const resumeRefresh = createResumeRefreshController(async () => {
      if (!navigator.onLine || !bootstrapUserIdRef.current) return;
      const refreshed = await loadBootstrap(true);
      if (refreshed) {
        await Promise.all([
          runSync(refreshed.user.id),
          loadCashCounts(refreshed.user.role),
          loadHandovers(),
          loadTransactions(filtersRef.current),
          refreshed.user.role === 'owner' ? loadAdminSalary() : loadSupervisorSalary(),
        ]);
      }
    });

    const onOnline = () => {
      setOnline(true);
      void handleReconnectWithPendingLogout({
        isPendingLogout,
        setPendingLogout,
        callServerLogout: () => apiJson('/api/auth/logout', { method: 'POST' }),
        syncUser: () => runSync(),
        refreshBootstrap: () => loadBootstrap(true),
      });
    };
    const onOffline = () => setOnline(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void resumeRefresh.trigger();
      }
    };
    const onFocus = () => {
      void resumeRefresh.trigger();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [loadBootstrap, runSync, loadCashCounts, loadHandovers, loadTransactions, loadAdminSalary, loadSupervisorSalary]);

  const handleLoginSuccess = async (_user: ApiUser) => {
    setPendingLogout(false);
    const data = await loadBootstrap(true);
    if (data) {
      setActiveTab(data.user.role === 'owner' ? 'summary' : 'entry');
      await runSync(data.user.id);
    }
  };

  const handleLogout = async () => {
    setBootstrap(null);
    setLedgerData(null);
    setAdminOverview(null);
    setCorrectionRequests([]);
    setHandovers([]);
    setSupCountStatus(null);
    setAdminCashCounts(null);
    setReviewEntries([]);
    setDailySummary(null);
    setSalaryPayees([]);
    setAdminSalaryData(null);
    setCourierJobs([]);
    setMySalaryData(null);
    await logoutWithServer({
      setPendingLogout,
      clearBootstrapCache,
      callServerLogout: () => apiJson('/api/auth/logout', { method: 'POST' }),
    });
  };

  const handleRetryRejected = async (clientMutationId: string) => {
    if (!bootstrap?.user) return;
    await retryOutboxEntry(clientMutationId, bootstrap.user.id);
    await refreshOutbox();
    await runSync(bootstrap.user.id);
  };

  const handleClaimLegacy = async (clientMutationId: string) => {
    if (!bootstrap?.user) return;
    await claimLegacyOutboxEntry(clientMutationId, bootstrap.user.id);
    await refreshOutbox();
    await runSync(bootstrap.user.id);
  };

  const handleDiscardOutbox = async (clientMutationId: string) => {
    await removeOutbox(clientMutationId);
    await refreshOutbox();
  };

  const handleSummaryNavigate = (target: SummaryTargetScreen) => {
    if (target.tab === 'audit') {
      setFilters((prev) => ({
        ...prev,
        supervisorId: target.supervisorId ?? '',
        onlyUnverified: Boolean(target.onlyUnverified),
      }));
    }
    setActiveTab(target.tab);
  };

  if (checkingAuth && !bootstrap) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#F7F5F0] text-slate-600 font-semibold">
        Loading...
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <PinLogin
        lang={lang}
        t={t}
        onToggleLang={toggleLang}
        onSuccess={(u) => void handleLoginSuccess(u)}
      />
    );
  }

  const isOwner = bootstrap.user.role === 'owner';
  const pendingHandoverBadge = isOwner
    ? handovers.filter((h) => h.status === 'pending' || h.status === 'disputed').length
    : handovers.filter((h) => h.status === 'pending').length;
  const activeSupervisorsOnly = adminOverview
    ? adminOverview.users.filter((u) => u.role === 'supervisor' && u.isActive).map((u) => ({ id: u.id, name: u.name }))
    : (ledgerData?.bySupervisor ?? []).map((s) => ({ id: s.supervisorId, name: s.supervisorName }));
  const outboxParts = partitionOutboxForUser(outbox, bootstrap.user.id);
  const visibleOutbox = [
    ...outboxParts.pending,
    ...outboxParts.rejected,
    ...outboxParts.untaggedLegacy,
  ];
  const countBadge = isOwner
    ? (adminCashCounts?.supervisors.filter((s) => s.isOverdue || (s.lastCount && s.lastCount.differencePaise !== 0) || Boolean(s.pendingSurpriseRequest)).length ?? 0)
    : supCountStatus?.pendingSurpriseRequest || supCountStatus?.isOverdue || supCountStatus?.hasPendingSalaryConfirmation
      ? 1
      : 0;
  const salaryPendingBadge = dailySummary
    ? (dailySummary.pending.salaryAwaitingCourierCount ?? 0) +
      (dailySummary.pending.salaryOverdueDepositCount ?? 0) +
      (dailySummary.pending.salaryMismatchCount ?? 0) +
      (dailySummary.pending.salaryAwaitingPayeeCount ?? 0)
    : 0;
  const courierWaitingCount = getWaitingCourierJobs(courierJobs).length;
  const supervisorTodoItems = !isOwner
    ? buildSupervisorTodoItems({
        pendingSurprise: Boolean(supCountStatus?.pendingSurpriseRequest),
        overdueWeekly: Boolean(supCountStatus?.isOverdue),
        voidedWeeklyRecount: Boolean(supCountStatus?.voidedWeeklyRecount),
        pendingHandoversCount: pendingHandoverBadge,
        courierWaitingCount,
        unsyncedCount: visibleOutbox.length,
      })
    : [];
  const supervisorsForFilter = adminOverview
    ? adminOverview.users
        .filter((u) => u.role === 'supervisor' || u.role === 'owner')
        .map((u) => ({ id: u.id, name: u.name }))
    : (ledgerData?.bySupervisor ?? []).map((s) => ({
        id: s.supervisorId,
        name: s.supervisorName,
      }));

  return (
    <div className="min-h-dvh bg-[#F7F5F0] text-[#111827]">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#1E293B] text-white border-b border-slate-700">
        <div className="max-w-5xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
              <HardHat className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={2.4} />
            </div>
            <div className="min-w-0">
              <div className="font-display font-bold text-sm sm:text-base leading-tight truncate">
                {t.appTitle}
              </div>
              <div className="text-[11px] text-slate-300 truncate">{bootstrap.user.name}</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`min-h-8 px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 shrink-0 ${
                online ? 'bg-emerald-900/60 text-emerald-200' : 'bg-amber-600 text-slate-950'
              }`}
            >
              {online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{online ? t.onlineReady : 'Offline'}</span>
            </span>

            <button
              type="button"
              onClick={toggleLang}
              className="min-h-11 min-w-11 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer shrink-0"
              aria-label="Switch language"
            >
              <Languages className="w-4 h-4 text-amber-400" />
              <span>{lang === 'en' ? 'हिंदी' : 'EN'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              aria-label={t.signOut}
              className="min-h-11 min-w-11 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="no-scrollbar max-w-5xl mx-auto px-3 sm:px-5 flex gap-2 pb-2.5 overflow-x-auto">
          {isOwner ? (
            <button
              type="button"
              onClick={(e) => {
                setActiveTab('summary');
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
              }}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'summary'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              {t.tabDailySummary}
            </button>
          ) : null}

          {isOwner ? (
            <button
              type="button"
              onClick={(e) => {
                setActiveTab('review');
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
              }}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'review'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <ClipboardCheck className="w-4 h-4" />
              {t.tabDailyReview}
              {reviewEntries.length > 0 ? (
                <span className="ml-1 px-1.5 py-0.5 rounded-full bg-orange-600 text-white text-[10px]">
                  {reviewEntries.length}
                </span>
              ) : null}
            </button>
          ) : null}

          {isOwner ? (
            <button
              type="button"
              onClick={(e) => {
                setActiveTab('audit');
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
              }}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'audit'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              {t.tabOwnerAudit}
            </button>
          ) : null}

          <button
            type="button"
            onClick={(e) => {
              setActiveTab('entry');
              e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
            }}
            className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'entry'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <PlusCircle className="w-4 h-4" />
            {t.tabEntry}
          </button>

          {!isOwner ? (
            <button
              type="button"
              onClick={(e) => {
                setActiveTab('history');
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
              }}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              {t.tabHistory}
              {visibleOutbox.length > 0 ? (
                <span className="ml-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px]">
                  {visibleOutbox.length}
                </span>
              ) : null}
            </button>
          ) : null}

          <button
            type="button"
            onClick={(e) => {
              setActiveTab('handovers');
              e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
            }}
            className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'handovers'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <HandCoins className="w-4 h-4" />
            {t.tabHandovers}
            {pendingHandoverBadge > 0 ? (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px]">
                {pendingHandoverBadge}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={(e) => {
              setActiveTab('counts');
              e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
            }}
            className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'counts'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Calculator className="w-4 h-4" />
            {t.tabCashCount}
            {countBadge > 0 ? (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px]">
                {countBadge}
              </span>
            ) : null}
          </button>

          {isOwner ? (
            <button
              type="button"
              onClick={(e) => {
                setActiveTab('salary');
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
              }}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'salary'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Banknote className="w-4 h-4" />
              {t.tabSalary}
              {salaryPendingBadge > 0 ? (
                <span className="ml-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px]">
                  {salaryPendingBadge}
                </span>
              ) : null}
            </button>
          ) : null}

          {!isOwner && (courierWaitingCount > 0 || activeTab === 'courier-salary') ? (
            <button
              type="button"
              onClick={(e) => {
                setActiveTab('courier-salary');
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
              }}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'courier-salary'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Banknote className="w-4 h-4" />
              {lang === 'hi' ? 'वेतन नकद' : 'Salary Cash'}
              {courierWaitingCount > 0 ? (
                <span className="ml-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px]">
                  {courierWaitingCount}
                </span>
              ) : null}
            </button>
          ) : null}

          {!isOwner && bootstrap.user.canReviewOthers ? (
            <button
              type="button"
              onClick={(e) => {
                setActiveTab('review-others');
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
              }}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'review-others'
                  ? 'bg-indigo-500 text-white'
                  : 'bg-indigo-900/70 border border-indigo-400/50 text-indigo-100 hover:bg-indigo-800'
              }`}
            >
              <Eye className="w-4 h-4" />
              {t.tabReviewOthers}
            </button>
          ) : null}

          {!isOwner && mySalaryData?.payee ? (
            <button
              type="button"
              onClick={(e) => {
                setActiveTab('my-salary');
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
              }}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'my-salary'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Banknote className="w-4 h-4" />
              {t.tabMySalary}
            </button>
          ) : null}

          {isOwner ? (
            <button
              type="button"
              onClick={(e) => {
                setActiveTab('admin');
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
              }}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'admin'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Settings className="w-4 h-4" />
              {t.tabAdmin}
            </button>
          ) : null}
        </nav>
      </header>

      {!online ? (
        <div className="bg-amber-100 border-b border-amber-300 text-amber-950 text-[11px] font-bold px-3 py-1.5 text-center leading-tight">
          {t.offlineBanner}
        </div>
      ) : !serverReachable ? (
        <div className="bg-amber-100 border-b border-amber-300 text-amber-950 text-[11px] font-bold px-3 py-1.5 text-center leading-tight">
          {t.serverUnreachableBanner}
        </div>
      ) : null}

      <main className={`mx-auto px-3 sm:px-5 pt-2.5 ${(isOwner && activeTab !== 'entry') || activeTab === 'review-others' ? 'max-w-5xl' : 'max-w-xl'}`}>
        {!isOwner && activeTab !== 'review-others' ? (
          <SupervisorTodoCard
            lang={lang}
            items={supervisorTodoItems}
            onOpenTarget={(tab) => setActiveTab(tab)}
          />
        ) : null}

        {!isOwner && activeTab === 'review-others' && bootstrap.user.canReviewOthers ? (
          <ReviewOthersPanel
            lang={lang}
            t={t}
            canReviewSalary={Boolean(bootstrap.user.canReviewSalary)}
            categories={bootstrap.categories}
            heads={bootstrap.heads}
            onPreviewUrl={(url) => setPreviewReceiptUrl(url)}
            onAccessRevoked={() => {
              setActiveTab('entry');
              void loadBootstrap(true);
            }}
          />
        ) : null}

        {!isOwner && activeTab === 'courier-salary' ? (
          <div className="space-y-3">
            {courierWaitingCount > 0 ? (
              <CourierSalaryCard
                lang={lang}
                t={t}
                jobs={courierJobs}
                onChanged={() => {
                  void loadSupervisorSalary();
                  void loadCashCounts('supervisor');
                }}
              />
            ) : (
              <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 text-sm text-slate-600 space-y-2">
                <p>{t.noEntries}</p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('entry')}
              className="min-h-11 px-4 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-900 text-xs font-bold cursor-pointer"
            >
              {lang === 'hi' ? '← नई एंट्री पर वापस जाएं' : '← Back to New Entry'}
            </button>
          </div>
        ) : null}

        <div className={activeTab === 'entry' ? '' : 'hidden'}>
          <SupervisorEntry
            lang={lang}
            t={t}
            userRole={bootstrap.user.role}
            currentUserId={bootstrap.user.id}
            sites={bootstrap.sites}
            categories={bootstrap.categories}
            heads={bootstrap.heads}
            onSaved={(mode) => {
              void refreshOutbox();
              if (mode === 'online' || mode === 'partial') {
                void loadTransactions(filters);
                if (isOwner) void loadAdminOverview();
              }
            }}
            onAuthExpired={() => {
              performLogoutCleanup({ clearBootstrapCache });
              setBootstrap(null);
            }}
          />
        </div>

        {!isOwner ? (
          <div className={activeTab === 'history' ? '' : 'hidden'}>
            <SupervisorHistory
              lang={lang}
              t={t}
              currentUserId={bootstrap.user.id}
              outbox={visibleOutbox}
              syncing={syncing}
              onSyncNow={() => void runSync(bootstrap.user.id)}
              onRetryRejected={(id) => void handleRetryRejected(id)}
              onClaimLegacy={(id) => void handleClaimLegacy(id)}
              onDiscardOutbox={(id) => void handleDiscardOutbox(id)}
              data={ledgerData}
              correctionRequests={correctionRequests}
              balanceHidden={supCountStatus?.balanceHidden}
              onOpenCashCount={() => setActiveTab('counts')}
              sites={bootstrap.sites}
              categories={bootstrap.categories}
              heads={bootstrap.heads}
              onPreviewReceipt={(id) => setPreviewReceiptUrl(`/api/ledger/transactions/${id}/receipt`)}
              onUpdated={() => {
                void loadTransactions(filters);
                void loadCorrectionRequests();
              }}
            />
          </div>
        ) : null}

        {isOwner && activeTab === 'summary' ? (
          <DailySummaryPanel
            lang={lang}
            t={t}
            summary={dailySummary}
            loading={summaryLoading}
            onRefresh={() => {
              void loadDailySummary();
              void loadDailyReviews();
              void loadCorrectionRequests();
              void loadHandovers();
              void loadCashCounts('owner');
              void loadAdminSalary();
            }}
            onNavigate={handleSummaryNavigate}
          />
        ) : null}

        {isOwner ? (
          <div className={activeTab === 'audit' ? '' : 'hidden'}>
            {visibleOutbox.length > 0 ? (
              <div className="mb-4">
                <OutboxQueueSection
                  lang={lang}
                  t={t}
                  currentUserId={bootstrap.user.id}
                  entries={visibleOutbox}
                  syncing={syncing}
                  sites={bootstrap.sites}
                  heads={bootstrap.heads}
                  onSyncNow={() => void runSync(bootstrap.user.id)}
                  onRetryRejected={(id) => void handleRetryRejected(id)}
                  onClaimLegacy={(id) => void handleClaimLegacy(id)}
                  onDiscard={(id) => void handleDiscardOutbox(id)}
                />
              </div>
            ) : null}
            <OwnerDashboard
              lang={lang}
              t={t}
              data={ledgerData}
              correctionRequests={correctionRequests}
              loading={ledgerLoading}
              error={ledgerError}
              sites={adminOverview?.sites ?? bootstrap.sites}
              categories={bootstrap.categories}
              heads={bootstrap.heads}
              supervisors={supervisorsForFilter}
              filters={filters}
              onFiltersChange={setFilters}
              onRefresh={() => {
                void loadTransactions(filters);
                void loadCorrectionRequests();
                void loadAdminOverview();
                void loadDailyReviews();
                void loadDailySummary();
                void loadHandovers();
                void loadCashCounts('owner');
              }}
              onPreviewReceipt={(id) => setPreviewReceiptUrl(`/api/ledger/transactions/${id}/receipt`)}
            />
          </div>
        ) : null}

        {isOwner && activeTab === 'review' ? (
          <DailyReviewPanel
            lang={lang}
            t={t}
            entries={reviewEntries}
            loading={reviewLoading}
            onRefresh={() => {
              void loadDailyReviews();
              void loadTransactions(filters);
              void loadDailySummary();
            }}
            onPreviewUrl={(url) => setPreviewReceiptUrl(url)}
          />
        ) : null}

        {activeTab === 'handovers' ? (
          <HandoversPanel
            lang={lang}
            t={t}
            userRole={bootstrap.user.role}
            handovers={handovers}
            sites={adminOverview?.sites ?? bootstrap.sites}
            supervisors={activeSupervisorsOnly}
            onChanged={() => {
              void loadHandovers();
              void loadTransactions(filters);
              void loadCashCounts(bootstrap.user.role);
              if (isOwner) void loadDailySummary();
            }}
          />
        ) : null}

        {activeTab === 'counts' ? (
          <CashCountPanel
            lang={lang}
            t={t}
            userRole={bootstrap.user.role}
            supervisorName={bootstrap.user.name}
            assignedSiteNames={bootstrap.sites.map((s) => s.name)}
            unsyncedCount={visibleOutbox.length}
            supStatus={supCountStatus}
            adminData={adminCashCounts}
            onChanged={() => {
              void loadCashCounts(bootstrap.user.role);
              void loadTransactions(filters);
              if (isOwner) void loadDailySummary();
            }}
          />
        ) : null}

        {isOwner && activeTab === 'salary' ? (
          <SalaryOwnerPanel
            lang={lang}
            t={t}
            payees={salaryPayees}
            data={adminSalaryData}
            sites={adminOverview?.sites ?? bootstrap.sites}
            supervisors={
              adminOverview
                ? adminOverview.users.filter((u) => u.role === 'supervisor')
                : []
            }
            allUsers={adminOverview ? adminOverview.users : []}
            onChanged={() => {
              void loadAdminSalary();
              void loadCashCounts('owner');
              void loadDailySummary();
              void loadAdminOverview();
            }}
            onPreviewUrl={(url) => setPreviewReceiptUrl(url)}
          />
        ) : null}

        {!isOwner && activeTab === 'my-salary' && mySalaryData?.payee ? (
          <PayeeSalaryPanel
            lang={lang}
            t={t}
            data={mySalaryData}
            onRefresh={() => void loadSupervisorSalary()}
            onPreviewUrl={(url) => setPreviewReceiptUrl(url)}
          />
        ) : null}

        {isOwner ? (
          <div className={activeTab === 'admin' ? '' : 'hidden'}>
            <OwnerAdmin
              lang={lang}
              t={t}
              overview={adminOverview}
              loading={adminLoading}
              error={adminError}
              onReload={loadAdminOverview}
              onMasterDataChanged={() => {
                void loadBootstrap(true);
                void loadTransactions(filters);
              }}
            />
          </div>
        ) : null}
      </main>

      <ReceiptModal
        imageUrl={previewReceiptUrl}
        lang={lang}
        onClose={() => setPreviewReceiptUrl(null)}
      />
    </div>
  );
}
