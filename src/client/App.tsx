import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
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
  Menu,
  PlusCircle,
  Settings,
  Truck,
  Users,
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
import type { FilterState } from './components/OwnerDashboard';
import { HandoversPanel } from './components/HandoversPanel';
import { CashCountPanel } from './components/CashCountPanel';
import { DailyReviewPanel } from './components/DailyReviewPanel';
import { DailySummaryPanel, type SummaryTargetScreen } from './components/DailySummaryPanel';
import { CourierSalaryCard } from './components/CourierSalaryCard';
import { PayeeSalaryPanel } from './components/PayeeSalaryPanel';
import { SupervisorTodoCard } from './components/SupervisorTodoCard';
import { NavDrawer, type NavDrawerItem } from './components/NavDrawer';
import { getWaitingCourierJobs } from './lib/salaryView';
import { buildSupervisorTodoItems } from './lib/uiHelpers';
import type { ClassicScreen } from './simple/context';

const OwnerDashboard = lazy(() =>
  import('./components/OwnerDashboard').then((m) => ({ default: m.OwnerDashboard }))
);
const OwnerAdmin = lazy(() =>
  import('./components/OwnerAdmin').then((m) => ({ default: m.OwnerAdmin }))
);
const SalaryOwnerPanel = lazy(() =>
  import('./components/SalaryOwnerPanel').then((m) => ({ default: m.SalaryOwnerPanel }))
);
const ReviewOthersPanel = lazy(() =>
  import('./components/ReviewOthersPanel').then((m) => ({ default: m.ReviewOthersPanel }))
);
const SiteOpsPanel = lazy(() =>
  import('./components/SiteOpsPanel').then((m) => ({ default: m.SiteOpsPanel }))
);
const TeamChartPanel = lazy(() =>
  import('./components/TeamChartPanel').then((m) => ({ default: m.TeamChartPanel }))
);

/** The new simple design for supervisors (turned on per person in Manage → "New design") */
const SimpleApp = lazy(() =>
  import('./simple/SimpleApp').then((m) => ({ default: m.SimpleApp }))
);

function SimpleFallback({ lang }: { lang: Lang }) {
  return (
    <div className="min-h-dvh flex items-center justify-center bg-[#F6F1E7] text-[#3C4657] text-lg font-bold">
      {lang === 'hi' ? 'खुल रहा है…' : 'Opening…'}
    </div>
  );
}

/**
 * If the new design breaks, or its code cannot load right after an update, show a way forward
 * instead of a blank screen.
 */
class SimpleUiBoundary extends Component<
  { lang: Lang; onUseClassic: () => void; children: ReactNode },
  { failed: boolean }
> {
  state: { failed: boolean } = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('New design failed', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const hi = this.props.lang === 'hi';
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-4 p-6 bg-[#F6F1E7] text-center">
        <p className="text-2xl font-bold text-[#1B2434]">{hi ? 'स्क्रीन नहीं खुल पाई' : 'The screen could not open'}</p>
        <p className="text-base font-semibold text-[#3C4657] max-w-xs">
          {hi ? 'जो एंट्री सेव हो चुकी हैं, वे सुरक्षित हैं।' : 'Entries that were already saved are safe.'}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="min-h-14 w-full max-w-xs rounded-2xl bg-[#1B2434] text-white text-lg font-bold cursor-pointer"
        >
          {hi ? 'फिर से खोलें' : 'Open again'}
        </button>
        <button
          type="button"
          onClick={this.props.onUseClassic}
          className="min-h-14 w-full max-w-xs rounded-2xl border-2 border-[#1B2434] text-[#1B2434] text-lg font-bold cursor-pointer"
        >
          {hi ? 'पुराना डिज़ाइन खोलें' : 'Use the current design'}
        </button>
      </div>
    );
  }
}

function TabFallback({ lang }: { lang: Lang }) {
  return (
    <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-6 text-center text-sm font-semibold text-slate-600">
      {lang === 'hi' ? 'लोड हो रहा है…' : 'Loading…'}
    </div>
  );
}

type ActiveTab =
  | 'summary'
  | 'ops'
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
  | 'team'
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
  const [drawerOpen, setDrawerOpen] = useState(false);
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

  // Which design to show is decided once per signed-in person, at app start or login. Background
  // refreshes (for example after coming back from the camera) never swap screens under a half-filled form.
  const [uiChoice, setUiChoice] = useState<{ userId: string; simple: boolean } | null>(null);
  const bootUser = bootstrap?.user ?? null;
  if ((uiChoice?.userId ?? null) !== (bootUser?.id ?? null)) {
    setUiChoice(
      bootUser ? { userId: bootUser.id, simple: bootUser.role === 'supervisor' && Boolean(bootUser.newUi) } : null
    );
  }

  const setLangPersist = useCallback((next: Lang) => {
    localStorage.setItem('vk_lang', next);
    setLang(next);
  }, []);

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
      if (!(err instanceof ApiError) || err.status === 503) {
        setServerReachable(false);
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
      if (!(err instanceof ApiError) || err.status === 503) {
        setServerReachable(false);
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
          } else if (outcome.bootstrap.user.hasCashAccess === false && outcome.bootstrap.user.hasOpsAccess !== false) {
            setActiveTab('ops');
          }
          // App start (and fresh login) syncs pending entries for this user
          if (outcome.bootstrap.user.role === 'owner' || outcome.bootstrap.user.hasCashAccess !== false) {
            void runSync(outcome.bootstrap.user.id);
          }
          return outcome.bootstrap;
        }

        if (outcome.action === 'use-cache') {
          setServerReachable(false);
          setBootstrap(outcome.bootstrap);
          if (outcome.bootstrap.user.role === 'owner') {
            setActiveTab((prev) => (prev === 'entry' ? 'summary' : prev));
          } else if (outcome.bootstrap.user.hasCashAccess === false && outcome.bootstrap.user.hasOpsAccess !== false) {
            setActiveTab('ops');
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
    if (bootstrap.user.role !== 'owner' && bootstrap.user.hasCashAccess === false) return;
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
      const nextTab: ActiveTab =
        data.user.role === 'owner'
          ? 'summary'
          : data.user.hasCashAccess === false && data.user.hasOpsAccess !== false
            ? 'ops'
            : 'entry';
      setActiveTab(nextTab);
      if (data.user.role === 'owner' || data.user.hasCashAccess !== false) {
        await runSync(data.user.id);
      }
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

  const switchToClassic = (open?: ClassicScreen) => {
    setUiChoice((prev) => (prev ? { ...prev, simple: false } : prev));
    if (open) setActiveTab(open);
  };

  const switchToSimple = () => {
    setUiChoice((prev) => (prev ? { ...prev, simple: true } : prev));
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

  if (uiChoice?.simple && uiChoice.userId === bootstrap.user.id) {
    const userId = bootstrap.user.id;
    return (
      <SimpleUiBoundary lang={lang} onUseClassic={() => switchToClassic()}>
        <Suspense fallback={<SimpleFallback lang={lang} />}>
          <SimpleApp
            lang={lang}
            setLang={setLangPersist}
            bootstrap={bootstrap}
            online={online}
            serverReachable={serverReachable}
            outbox={visibleOutbox}
            syncing={syncing}
            ledger={ledgerData}
            ledgerLoading={ledgerLoading}
            corrections={correctionRequests}
            handovers={handovers}
            countStatus={supCountStatus}
            courierJobs={courierJobs}
            mySalary={mySalaryData}
            runSync={() => runSync(userId)}
            refreshOutbox={refreshOutbox}
            retryOutbox={handleRetryRejected}
            discardOutbox={handleDiscardOutbox}
            claimOutbox={handleClaimLegacy}
            reloadLedger={() => loadTransactions(filtersRef.current)}
            reloadCorrections={loadCorrectionRequests}
            reloadHandovers={loadHandovers}
            reloadCountStatus={() => loadCashCounts('supervisor')}
            onEntrySaved={async () => {
              await refreshOutbox();
              await loadTransactions(filtersRef.current);
            }}
            onAuthExpired={() => {
              performLogoutCleanup({ clearBootstrapCache });
              setBootstrap(null);
            }}
            onLogout={handleLogout}
            onUseClassic={switchToClassic}
          />
        </Suspense>
      </SimpleUiBoundary>
    );
  }

  const canGoBackToSimple = !isOwner && Boolean(bootstrap.user.newUi) && uiChoice?.simple === false;
  const supervisorCashCountsEnabled =
    isOwner ||
    (supCountStatus ? supCountStatus.enabled !== false : Boolean(bootstrap.user.cashCountStartAt));
  const countBadge = isOwner
    ? (adminCashCounts?.supervisors.filter((s) => s.cashCountsEnabled !== false && (s.isOverdue || (s.lastCount && s.lastCount.differencePaise !== 0) || Boolean(s.pendingSurpriseRequest))).length ?? 0)
    : supervisorCashCountsEnabled &&
        (supCountStatus?.pendingSurpriseRequest || supCountStatus?.isOverdue || supCountStatus?.hasPendingSalaryConfirmation)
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
        cashCountsEnabled: supervisorCashCountsEnabled,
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

  const canUseOps = isOwner || bootstrap.user.hasOpsAccess !== false;
  const canUseCash = isOwner || bootstrap.user.hasCashAccess !== false;
  const showSupervisorHandovers = canUseCash && (isOwner || handovers.length > 0 || activeTab === 'handovers');
  const showSupervisorCounts = canUseCash && (isOwner || supervisorCashCountsEnabled);

  const drawerItems: NavDrawerItem[] = isOwner
    ? [
        { id: 'summary', label: t.tabDailySummary, Icon: LayoutDashboard, badge: dailySummary?.pending.ownerMoneyToCheckCount ?? 0, section: 'main' as const },
        { id: 'audit', label: t.tabOwnerAudit, Icon: ClipboardList, section: 'main' as const },
        { id: 'review', label: t.tabDailyReview, Icon: ClipboardCheck, badge: reviewEntries.length, section: 'main' as const },
        { id: 'handovers', label: t.tabHandovers, Icon: HandCoins, badge: pendingHandoverBadge, section: 'main' as const },
        { id: 'ops', label: lang === 'hi' ? 'साइट काम (मशीन / माल / हाज़िरी)' : 'Daily Work', Icon: Truck, section: 'main' as const },
        { id: 'counts', label: t.tabCashCount, Icon: Calculator, badge: countBadge, section: 'more' as const },
        { id: 'salary', label: t.tabSalary, Icon: Banknote, badge: salaryPendingBadge, section: 'more' as const },
        { id: 'team', label: t.tabTeam, Icon: Users, section: 'more' as const },
        { id: 'admin', label: t.tabAdmin, Icon: Settings, section: 'more' as const },
        { id: 'entry', label: t.tabEntry, Icon: PlusCircle, section: 'more' as const },
      ]
    : [
        ...(bootstrap.user.canReviewOthers
          ? [
              {
                id: 'review-others',
                label: t.tabReviewOthers,
                Icon: Eye,
                accent: 'indigo' as const,
                section: 'main' as const,
              },
            ]
          : []),
        ...(canUseCash
          ? [
              { id: 'entry', label: t.tabEntry, Icon: PlusCircle, section: 'cash' as const },
              { id: 'history', label: t.tabHistory, Icon: ClipboardList, badge: visibleOutbox.length, section: 'cash' as const },
            ]
          : []),
        ...(showSupervisorHandovers
          ? [{ id: 'handovers', label: t.tabHandovers, Icon: HandCoins, badge: pendingHandoverBadge, section: 'cash' as const }]
          : []),
        ...(canUseOps
          ? [
              {
                id: 'ops',
                label: lang === 'hi' ? 'साइट काम (मशीन / माल / हाज़िरी)' : 'Daily Work',
                Icon: Truck,
                section: bootstrap.user.canReviewOthers ? ('main' as const) : ('work' as const),
              },
            ]
          : []),
        ...(showSupervisorCounts
          ? [{ id: 'counts', label: t.tabCashCount, Icon: Calculator, badge: countBadge, section: 'more' as const }]
          : []),
        ...(courierWaitingCount > 0 || activeTab === 'courier-salary'
          ? [
              {
                id: 'courier-salary',
                label: lang === 'hi' ? 'वेतन नकद' : 'Salary Cash',
                Icon: Banknote,
                badge: courierWaitingCount,
                section: 'more' as const,
              },
            ]
          : []),
        ...(mySalaryData?.payee
          ? [{ id: 'my-salary', label: t.tabMySalary, Icon: Banknote, section: 'more' as const }]
          : []),
        ...(bootstrap.user.canReviewOthers
          ? [{ id: 'team', label: t.tabTeam, Icon: Users, section: 'more' as const }]
          : []),
      ];
  const totalMenuBadge = drawerItems.reduce((sum, it) => sum + (it.badge ?? 0), 0);
  const activeItemLabel = drawerItems.find((it) => it.id === activeTab)?.label ?? t.appTitle;

  return (
    <div className="min-h-dvh bg-[#F7F5F0] text-[#111827]">
      {/* Slim Sticky Top Bar with Burger Menu (replaces cramped horizontal tab strip) */}
      <header className="sticky top-0 z-30 bg-[#1E293B] text-white border-b border-slate-700">
        <div className="max-w-5xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={lang === 'hi' ? 'मेनू खोलें' : 'Open menu'}
              className="relative min-h-11 min-w-11 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 flex items-center justify-center cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
              {totalMenuBadge > 0 ? (
                <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {totalMenuBadge}
                </span>
              ) : null}
            </button>

            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
              <HardHat className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={2.4} />
            </div>
            <div className="min-w-0">
              <div className="font-display font-bold text-sm sm:text-base leading-tight truncate">
                {activeItemLabel}
              </div>
              <div className="text-[11px] text-slate-300 truncate">{bootstrap.user.name}</div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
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
          </div>
        </div>
      </header>

      <NavDrawer
        open={drawerOpen}
        lang={lang}
        appTitle={t.appTitle}
        userName={bootstrap.user.name}
        roleLabel={
          isOwner
            ? bootstrap.user.name.toLowerCase().includes('vikram')
              ? (lang === 'hi' ? 'एडमिन' : 'Admin')
              : (lang === 'hi' ? 'विक्रम सर' : 'Vikram sir')
            : (lang === 'hi' ? 'सुपरवाइज़र' : 'Supervisor')
        }
        activeId={activeTab}
        items={drawerItems}
        signOutLabel={t.signOut}
        onSelect={(id) => setActiveTab(id as ActiveTab)}
        onClose={() => setDrawerOpen(false)}
        onSignOut={() => void handleLogout()}
      />

      {!online ? (
        <div className="bg-amber-100 border-b border-amber-300 text-amber-950 text-[11px] font-bold px-3 py-1.5 text-center leading-tight">
          {t.offlineBanner}
        </div>
      ) : !serverReachable ? (
        <div className="bg-amber-100 border-b border-amber-300 text-amber-950 text-[11px] font-bold px-3 py-1.5 text-center leading-tight">
          {t.serverUnreachableBanner}
        </div>
      ) : null}

      {canGoBackToSimple ? (
        <button
          type="button"
          onClick={switchToSimple}
          className="w-full min-h-11 px-3 bg-indigo-50 hover:bg-indigo-100 border-b border-indigo-200 text-indigo-950 text-sm font-bold cursor-pointer"
        >
          {lang === 'hi' ? 'नया आसान डिज़ाइन खोलें →' : 'Open the new simple design →'}
        </button>
      ) : null}

      <main className={`mx-auto px-3 sm:px-5 pt-2.5 ${(isOwner && activeTab !== 'entry') || activeTab === 'review-others' ? 'max-w-5xl' : 'max-w-xl'}`}>
        {!isOwner && canUseCash && activeTab !== 'review-others' ? (
          <SupervisorTodoCard
            lang={lang}
            items={supervisorTodoItems}
            onOpenTarget={(tab) => setActiveTab(tab)}
          />
        ) : null}

        {!isOwner && activeTab === 'review-others' && bootstrap.user.canReviewOthers ? (
          <Suspense fallback={<TabFallback lang={lang} />}>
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
          </Suspense>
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

        {canUseCash ? (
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
        ) : null}

        {!isOwner && canUseCash ? (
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
              void loadTransactions(filtersRef.current);
            }}
            onNavigate={handleSummaryNavigate}
            canCheckOwnerMoney
            onPreviewUrl={(url) => setPreviewReceiptUrl(url)}
          />
        ) : null}

        {isOwner && activeTab === 'audit' ? (
          <div>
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
            <Suspense fallback={<TabFallback lang={lang} />}>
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
            </Suspense>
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

        {activeTab === 'counts' && showSupervisorCounts ? (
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
          <Suspense fallback={<TabFallback lang={lang} />}>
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
          </Suspense>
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

        {activeTab === 'ops' ? (
          <Suspense fallback={<TabFallback lang={lang} />}>
            <SiteOpsPanel
              lang={lang}
              userRole={bootstrap.user.role}
              canReviewOthers={Boolean(bootstrap.user.canReviewOthers)}
              onPreviewUrl={(url) => setPreviewReceiptUrl(url)}
            />
          </Suspense>
        ) : null}

        {(isOwner || bootstrap.user.canReviewOthers) && activeTab === 'team' ? (
          <Suspense fallback={<TabFallback lang={lang} />}>
            <TeamChartPanel
              t={t}
              onAccessRevoked={() => {
                setActiveTab('entry');
                void loadBootstrap(true);
              }}
            />
          </Suspense>
        ) : null}

        {isOwner && activeTab === 'admin' ? (
          <Suspense fallback={<TabFallback lang={lang} />}>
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
          </Suspense>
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
