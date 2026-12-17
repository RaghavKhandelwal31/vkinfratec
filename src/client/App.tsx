import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ClipboardList,
  HardHat,
  Languages,
  LogOut,
  PlusCircle,
  Settings,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { STRINGS, type Lang } from '@shared/i18n';
import {
  apiJson,
  type AdminOverview,
  type ApiUser,
  type BootstrapPayload,
  type TransactionsResponse,
} from './lib/api';
import {
  clearBootstrapCache,
  flushOutbox,
  listOutbox,
  loadBootstrapCache,
  saveBootstrapCache,
  type OutboxEntry,
} from './lib/offlineQueue';
import { PinLogin } from './components/PinLogin';
import { SupervisorEntry } from './components/SupervisorEntry';
import { SupervisorHistory } from './components/SupervisorHistory';
import { ReceiptModal } from './components/ReceiptModal';
import { OwnerDashboard, type FilterState } from './components/OwnerDashboard';
import { OwnerAdmin } from './components/OwnerAdmin';

type ActiveTab = 'entry' | 'history' | 'audit' | 'admin';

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
  const [activeTab, setActiveTab] = useState<ActiveTab>('entry');
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [ledgerData, setLedgerData] = useState<TransactionsResponse | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const [adminOverview, setAdminOverview] = useState<AdminOverview | null>(null);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [previewReceiptId, setPreviewReceiptId] = useState<string | null>(null);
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

  const loadBootstrap = useCallback(async (skipSessionCheck = false) => {
    try {
      if (!skipSessionCheck) {
        const sess = await apiJson<{ user: ApiUser | null }>('/api/auth/session');
        if (!sess.user) {
          clearBootstrapCache();
          setBootstrap(null);
          return null;
        }
      }
      const data = await apiJson<BootstrapPayload>('/api/ledger/bootstrap');
      setBootstrap(data);
      saveBootstrapCache(data);
      if (data.user.role === 'owner') {
        setActiveTab((prev) => (prev === 'entry' ? 'audit' : prev));
      }
      return data;
    } catch {
      const cached = loadBootstrapCache();
      if (!navigator.onLine && cached) {
        setBootstrap(cached);
        return cached;
      }
      setBootstrap(null);
      return null;
    } finally {
      setCheckingAuth(false);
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
        setLedgerData(res);
      }
    } catch (err) {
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
      setAdminError(err instanceof Error ? err.message : 'Failed to load admin overview');
    } finally {
      setAdminLoading(false);
    }
  }, []);

  const runSync = useCallback(async () => {
    if (!navigator.onLine || syncing) return;
    setSyncing(true);
    try {
      const res = await flushOutbox();
      await refreshOutbox();
      if (res.synced > 0) {
        await loadTransactions(filters);
      }
    } finally {
      setSyncing(false);
    }
  }, [filters, loadTransactions, refreshOutbox, syncing]);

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
      return;
    }

    const timer = window.setTimeout(() => {
      void loadTransactions(filters);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [bootstrap?.user, filters, loadTransactions]);

  useEffect(() => {
    if (bootstrap?.user.role === 'owner') {
      void loadAdminOverview();
    }
  }, [bootstrap?.user.role, loadAdminOverview]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void runSync();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [runSync]);

  const handleLoginSuccess = async (_user: ApiUser) => {
    const data = await loadBootstrap(true);
    if (data) {
      setActiveTab(data.user.role === 'owner' ? 'audit' : 'entry');
      await runSync();
    }
  };

  const handleLogout = async () => {
    try {
      await apiJson('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore offline logout error
    }
    clearBootstrapCache();
    setBootstrap(null);
    setLedgerData(null);
    setAdminOverview(null);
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
        <div className="max-w-5xl mx-auto px-3 sm:px-5 h-15 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
              <HardHat className="w-5 h-5" strokeWidth={2.4} />
            </div>
            <div className="min-w-0">
              <div className="font-display font-bold text-base leading-tight truncate">
                {t.appTitle}
              </div>
              <div className="text-[11px] text-slate-300 truncate">{bootstrap.user.name}</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span
              className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 ${
                online ? 'bg-emerald-900/60 text-emerald-200' : 'bg-amber-600 text-slate-950'
              }`}
            >
              {online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{online ? t.onlineReady : 'Offline'}</span>
            </span>

            <button
              type="button"
              onClick={toggleLang}
              className="min-h-10 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold flex items-center gap-1 cursor-pointer"
              aria-label="Switch language"
            >
              <Languages className="w-4 h-4 text-amber-400" />
              <span>{lang === 'en' ? 'हिंदी' : 'EN'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              aria-label={t.signOut}
              className="min-h-10 min-w-10 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="max-w-5xl mx-auto px-3 sm:px-5 flex gap-1.5 pb-2 overflow-x-auto">
          {isOwner ? (
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`min-h-10 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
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
            onClick={() => setActiveTab('entry')}
            className={`min-h-10 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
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
              onClick={() => setActiveTab('history')}
              className={`min-h-10 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              {t.tabHistory}
              {outbox.length > 0 ? (
                <span className="ml-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px]">
                  {outbox.length}
                </span>
              ) : null}
            </button>
          ) : null}

          {isOwner ? (
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className={`min-h-10 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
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
        <div className="bg-amber-100 border-b border-amber-300 text-amber-950 text-xs font-bold px-4 py-2 text-center">
          {t.offlineBanner}
        </div>
      ) : null}

      <main className={`mx-auto px-3 sm:px-5 pt-4 ${isOwner && activeTab !== 'entry' ? 'max-w-5xl' : 'max-w-xl'}`}>
        <div className={activeTab === 'entry' ? '' : 'hidden'}>
          <SupervisorEntry
            lang={lang}
            t={t}
            sites={bootstrap.sites}
            categories={bootstrap.categories}
            heads={bootstrap.heads}
            onSaved={(mode) => {
              void refreshOutbox();
              if (mode === 'online') {
                void loadTransactions(filters);
                if (isOwner) void loadAdminOverview();
              }
            }}
          />
        </div>

        {!isOwner ? (
          <div className={activeTab === 'history' ? '' : 'hidden'}>
            <SupervisorHistory
              lang={lang}
              t={t}
              outbox={outbox}
              syncing={syncing}
              onSyncNow={() => void runSync()}
              data={ledgerData}
              sites={bootstrap.sites}
              categories={bootstrap.categories}
              heads={bootstrap.heads}
              onPreviewReceipt={(id) => setPreviewReceiptId(id)}
              onUpdated={() => void loadTransactions(filters)}
            />
          </div>
        ) : null}

        {isOwner ? (
          <div className={activeTab === 'audit' ? '' : 'hidden'}>
            <OwnerDashboard
              lang={lang}
              t={t}
              data={ledgerData}
              loading={ledgerLoading}
              error={ledgerError}
              sites={bootstrap.sites}
              categories={bootstrap.categories}
              heads={bootstrap.heads}
              supervisors={supervisorsForFilter}
              filters={filters}
              onFiltersChange={setFilters}
              onRefresh={() => {
                void loadTransactions(filters);
                void loadAdminOverview();
              }}
              onPreviewReceipt={(id) => setPreviewReceiptId(id)}
            />
          </div>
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
        transactionId={previewReceiptId}
        onClose={() => setPreviewReceiptId(null)}
      />
    </div>
  );
}
