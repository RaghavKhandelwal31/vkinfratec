import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  initialEntries,
  initialHandovers,
  initialMachines,
  initialNotices,
  initialReviewQueue,
  initialWorkers,
  ME_ID,
  PEOPLE,
  type Entry,
  type EntryKind,
  type Handover,
  type Lang,
  type Machine,
  type Mode,
  type Notice,
  type Person,
  type Worker,
} from './data';

export type Role = 'sup' | 'owner';
export type SupTab = 'home' | 'entries' | 'work' | 'me';
export type OwnerTab = 'o-today' | 'o-check' | 'o-money' | 'o-team' | 'o-more';
export type Tab = SupTab | OwnerTab;

export interface EntryPreset {
  step?: 'amount' | 'what' | 'photo' | 'confirm' | 'done';
  paise?: number;
  headId?: string;
  payer?: string;
  photo?: boolean;
  note?: string;
}

export interface GivePreset {
  step?: 'who' | 'amount' | 'details' | 'confirm' | 'done';
  personId?: string;
  paise?: number;
}

export type Route =
  | { name: Tab }
  | { name: 'entry'; kind: EntryKind; preset?: EntryPreset }
  | { name: 'count'; preset?: { paise?: number; step?: 'count' | 'done' } }
  | { name: 'attendance' }
  | { name: 'machine'; machineId: string }
  | { name: 'notifications' }
  | { name: 'give'; preset?: GivePreset }
  | { name: 'guide' };

export type HelpTopic = 'home' | 'entry' | 'entries' | 'work' | 'count' | 'check' | 'general';

export type Sheet =
  | { kind: 'handover'; id: string; problem?: boolean }
  | { kind: 'reply'; entryId: string }
  | { kind: 'entry'; entryId: string }
  | { kind: 'help'; topic: HelpTopic }
  | { kind: 'ask'; entryId: string }
  | { kind: 'person'; personId: string }
  | { kind: 'demo' };

export interface HeadsUp {
  id: string;
  title: string;
  body: string;
  primary?: { label: string; run: () => void };
  secondary?: { label: string; run: () => void };
  open?: () => void;
}

export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'warn' | 'info';
}

export type Phase = 'onboarding' | 'login' | 'app';

const SUP_HOME: Route = { name: 'home' };
const OWNER_HOME: Route = { name: 'o-today' };

interface Store {
  lang: Lang;
  role: Role;
  online: boolean;
  phase: Phase;
  route: Route;
  canGoBack: boolean;
  sheet: Sheet | null;
  toast: Toast | null;
  headsUp: HeadsUp | null;
  entries: Entry[];
  queue: Entry[];
  handovers: Handover[];
  workers: Worker[];
  labour: number;
  machines: Machine[];
  notices: Notice[];
  people: Person[];
  myCash: number;
  countDue: boolean;
  lastCount: { paise: number; whenHi: string; whenEn: string } | null;
  tr: (hi: string, en: string) => string;
  setLang: (lang: Lang) => void;
  setRole: (role: Role) => void;
  setOnline: (online: boolean) => void;
  setPhase: (phase: Phase) => void;
  push: (route: Route) => void;
  pop: () => void;
  /** Android back button: closes the sheet, goes one step back, or one screen back. Returns false at the home screen. */
  back: () => boolean;
  goTab: (tab: Tab) => void;
  openSheet: (sheet: Sheet) => void;
  closeSheet: () => void;
  showToast: (text: string, tone?: Toast['tone']) => void;
  showHeadsUp: (h: Omit<HeadsUp, 'id'>) => void;
  dismissHeadsUp: () => void;
  addEntry: (e: Omit<Entry, 'id' | 'by' | 'at' | 'day' | 'sync' | 'review'>) => Entry;
  confirmHandover: (id: string) => void;
  reportHandover: (id: string, reason: string) => void;
  submitCount: (paise: number) => void;
  replyToQuestion: (entryId: string, text: string) => void;
  addPhoto: (entryId: string) => void;
  setWorker: (id: string, status: Worker['status']) => void;
  setAllPresent: () => void;
  setLabour: (n: number) => void;
  saveMachine: (id: string) => void;
  readNotices: () => void;
  checkQueued: (id: string) => void;
  askQueued: (id: string, question: string) => void;
  giveMoney: (input: { personId: string; paise: number; mode: Mode; siteId: string; note: string }) => void;
  requestCount: (personId: string) => void;
  updatePerson: (id: string, patch: Partial<Person>) => void;
  triggerDemoNotification: () => void;
  resetDemo: () => void;
}

const Ctx = createContext<Store | null>(null);

export function useApp(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useApp outside provider');
  return s;
}

/** Minutes since midnight, India time */
export function nowMinutes(): number {
  const d = new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60_000);
  return d.getHours() * 60 + d.getMinutes();
}

export function vibrate(pattern: number | number[] = 12): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // vibration is optional
  }
}

/**
 * Screens with inner steps (entry flow, give money, login) register a handler so the
 * Android back button goes one step back instead of closing the whole screen.
 * A handler returns true when it handled the press.
 */
const backHandlers: Array<() => boolean> = [];
let deepLinkEntryPushed = false;

export function useBackHandler(handler: () => boolean): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const fn = () => ref.current();
    backHandlers.push(fn);
    return () => {
      const i = backHandlers.lastIndexOf(fn);
      if (i >= 0) backHandlers.splice(i, 1);
    };
  }, []);
}

function readParams() {
  const p = new URLSearchParams(window.location.search);
  return p;
}

function initialRoute(role: Role, params: URLSearchParams): Route[] {
  const home = role === 'owner' ? OWNER_HOME : SUP_HOME;
  const screen = params.get('screen');
  if (!screen) return [home];
  const tabs: Tab[] = role === 'owner'
    ? ['o-today', 'o-check', 'o-money', 'o-team', 'o-more']
    : ['home', 'entries', 'work', 'me'];
  if ((tabs as string[]).includes(screen)) return [{ name: screen as Tab }];
  const step = params.get('step') ?? undefined;
  switch (screen) {
    case 'entry': {
      const kind: EntryKind = params.get('kind') === 'in' ? 'in' : 'out';
      const preset: EntryPreset | undefined = step
        ? {
            step: step as EntryPreset['step'],
            paise: kind === 'in' ? 200_000 : 125_000,
            headId: kind === 'in' ? 'party' : 'diesel',
            payer: kind === 'in' ? 'गुप्ता बिल्डर्स' : undefined,
            photo: step !== 'what' && step !== 'amount',
            note: kind === 'in' ? '' : 'JCB 3DX',
          }
        : undefined;
      return [home, { name: 'entry', kind, preset }];
    }
    case 'count':
      return [home, { name: 'count', preset: step ? { step: step as 'count' | 'done', paise: 1_180_000 } : undefined }];
    case 'attendance':
      return [{ name: 'work' }, { name: 'attendance' }];
    case 'machine':
      return [{ name: 'work' }, { name: 'machine', machineId: 'm2' }];
    case 'notifications':
      return [home, { name: 'notifications' }];
    case 'guide':
      return [role === 'owner' ? { name: 'o-more' } : { name: 'me' }, { name: 'guide' }];
    case 'give':
      return [
        { name: 'o-money' },
        { name: 'give', preset: step ? { step: step as GivePreset['step'], personId: 'ramesh', paise: 500_000 } : undefined },
      ];
    default:
      return [home];
  }
}

function initialSheet(params: URLSearchParams): Sheet | null {
  switch (params.get('sheet')) {
    case 'handover':
      return { kind: 'handover', id: 'h1', problem: params.get('problem') === '1' };
    case 'reply':
      return { kind: 'reply', entryId: 'e4' };
    case 'entry':
      return { kind: 'entry', entryId: params.get('entry') ?? 'e1' };
    case 'help':
      return { kind: 'help', topic: (params.get('topic') as HelpTopic) ?? 'home' };
    case 'ask':
      return { kind: 'ask', entryId: 'r2' };
    case 'person':
      return { kind: 'person', personId: params.get('person') ?? 'ramesh' };
    case 'demo':
      return { kind: 'demo' };
    default:
      return null;
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const params = useMemo(readParams, []);
  const [lang, setLangState] = useState<Lang>(() => {
    const q = params.get('lang');
    if (q === 'hi' || q === 'en') return q;
    return localStorage.getItem('vkp_lang') === 'en' ? 'en' : 'hi';
  });
  const [role, setRoleState] = useState<Role>(() => {
    const q = params.get('role');
    if (q === 'owner' || q === 'sup') return q;
    return localStorage.getItem('vkp_role') === 'owner' ? 'owner' : 'sup';
  });
  const [online, setOnlineState] = useState(() => params.get('offline') !== '1');
  const [phase, setPhaseState] = useState<Phase>(() => {
    const q = params.get('phase');
    if (q === 'onboarding' || q === 'login' || q === 'app') return q;
    if (params.get('screen') || params.get('sheet')) return 'app';
    return localStorage.getItem('vkp_seen') === '1' ? 'app' : 'onboarding';
  });
  const [stack, setStack] = useState<Route[]>(() => initialRoute(role, params));
  const [sheet, setSheet] = useState<Sheet | null>(() => initialSheet(params));
  const [toast, setToast] = useState<Toast | null>(null);
  const [headsUp, setHeadsUp] = useState<HeadsUp | null>(null);
  const [entries, setEntries] = useState<Entry[]>(initialEntries);
  const [queue, setQueue] = useState<Entry[]>(initialReviewQueue);
  const [handovers, setHandovers] = useState<Handover[]>(initialHandovers);
  const [workers, setWorkers] = useState<Worker[]>(initialWorkers);
  const [labour, setLabourState] = useState(14);
  const [machines, setMachines] = useState<Machine[]>(initialMachines);
  const [notices, setNotices] = useState<Notice[]>(initialNotices);
  const [people, setPeople] = useState<Person[]>(() => PEOPLE.map((p) => ({ ...p })));
  const [myCash, setMyCash] = useState(PEOPLE[0]!.cashPaise);
  const [countDue, setCountDue] = useState(() => params.get('count') === '1');
  const [lastCount, setLastCount] = useState<Store['lastCount']>({ paise: 1_120_000, whenHi: '6 दिन पहले', whenEn: '6 days ago' });
  const toastTimer = useRef<number | undefined>(undefined);
  const idSeq = useRef(100);

  const tr = useCallback((hi: string, en: string) => (lang === 'hi' ? hi : en), [lang]);

  const showToast = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    localStorage.setItem('vkp_lang', next);
    document.documentElement.lang = next;
  }, []);

  const setRole = useCallback((next: Role) => {
    setRoleState(next);
    localStorage.setItem('vkp_role', next);
    setStack([next === 'owner' ? OWNER_HOME : SUP_HOME]);
    setSheet(null);
    setHeadsUp(null);
  }, []);

  const setPhase = useCallback((next: Phase) => {
    setPhaseState(next);
    if (next === 'app') localStorage.setItem('vkp_seen', '1');
  }, []);

  const setOnline = useCallback(
    (next: boolean) => {
      setOnlineState(next);
      if (next) {
        setEntries((prev) => {
          const waiting = prev.some((e) => e.sync === 'waiting');
          if (!waiting) return prev;
          window.setTimeout(() => {
            setEntries((p2) => p2.map((e) => (e.sync === 'sending' ? { ...e, sync: 'sent' } : e)));
            showToast(lang === 'hi' ? 'सारी एंट्री भेज दी ✓' : 'All entries uploaded ✓');
          }, 1600);
          return prev.map((e) => (e.sync === 'waiting' ? { ...e, sync: 'sending' } : e));
        });
      }
    },
    [lang, showToast]
  );

  // Android back button (browser history): close the sheet, go one step back, one screen back, or to the home tab
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const roleRef = useRef(role);
  roleRef.current = role;

  const runBack = useCallback((fromHistory: boolean): boolean => {
    if (sheetRef.current) {
      setSheet(null);
      return true;
    }
    const handler = backHandlers[backHandlers.length - 1];
    if (handler && handler()) {
      // Only the step changed and the screen stays open, so keep a history entry for the next press
      if (fromHistory) window.history.pushState({ vk: true }, '');
      return true;
    }
    if (stackRef.current.length > 1) {
      setStack((s) => s.slice(0, -1));
      return true;
    }
    const home = roleRef.current === 'owner' ? OWNER_HOME : SUP_HOME;
    if (stackRef.current[0]?.name !== home.name) {
      setStack([home]);
      if (fromHistory) window.history.pushState({ vk: true }, '');
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    // A deep link (?screen=… or ?sheet=…) opens above home, so give the back button one entry to use
    if (!deepLinkEntryPushed && (stackRef.current.length > 1 || sheetRef.current)) {
      deepLinkEntryPushed = true;
      window.history.pushState({ vk: true }, '');
    }
    const onPop = () => {
      runBack(true);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [runBack]);

  const back = useCallback(() => runBack(false), [runBack]);

  const push = useCallback((r: Route) => {
    vibrate(8);
    window.history.pushState({ vk: true }, '');
    setStack((s) => [...s, r]);
  }, []);
  const pop = useCallback(() => {
    setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
  }, []);
  const goTab = useCallback((tab: Tab) => {
    vibrate(8);
    setStack([{ name: tab }]);
  }, []);
  const openSheet = useCallback((s: Sheet) => {
    window.history.pushState({ vk: true }, '');
    setSheet(s);
  }, []);
  const closeSheet = useCallback(() => setSheet(null), []);

  const showHeadsUp = useCallback((h: Omit<HeadsUp, 'id'>) => {
    vibrate([40, 60, 40]);
    setHeadsUp({ ...h, id: String(Date.now()) });
  }, []);
  const dismissHeadsUp = useCallback(() => setHeadsUp(null), []);

  const addEntry = useCallback<Store['addEntry']>(
    (e) => {
      idSeq.current += 1;
      const entry: Entry = {
        ...e,
        id: `new${idSeq.current}`,
        by: ME_ID,
        at: nowMinutes(),
        day: 0,
        sync: online ? 'sent' : 'waiting',
        review: 'none',
      };
      setEntries((prev) => [entry, ...prev]);
      if (e.mode === 'cash') {
        setMyCash((c) => c + (e.kind === 'in' ? e.paise : -e.paise));
      }
      if (online) {
        setQueue((q) => [{ ...entry, id: `q${entry.id}` }, ...q]);
      }
      return entry;
    },
    [online]
  );

  const confirmHandover = useCallback(
    (id: string) => {
      const h = handovers.find((x) => x.id === id);
      if (!h) return;
      setHandovers((prev) => prev.map((x) => (x.id === id ? { ...x, status: 'got' } : x)));
      if (h.to === ME_ID) {
        if (h.mode === 'cash') setMyCash((c) => c + h.paise);
        idSeq.current += 1;
        setEntries((prev) => [
          {
            id: `hnd${idSeq.current}`,
            by: ME_ID,
            kind: 'in',
            paise: h.paise,
            headId: 'transfer',
            mode: h.mode,
            siteId: h.siteId,
            note: h.note,
            payer: 'विक्रम सर',
            photo: false,
            at: nowMinutes(),
            day: 0,
            sync: 'sent',
            review: 'checked',
          },
          ...prev,
        ]);
      }
      setNotices((prev) => prev.map((n) => (n.kind === 'money' ? { ...n, unread: false } : n)));
    },
    [handovers]
  );

  const reportHandover = useCallback((id: string, _reason: string) => {
    setHandovers((prev) => prev.map((x) => (x.id === id ? { ...x, status: 'problem' } : x)));
    setNotices((prev) => prev.map((n) => (n.kind === 'money' ? { ...n, unread: false } : n)));
  }, []);

  const submitCount = useCallback((paise: number) => {
    setCountDue(false);
    setLastCount({ paise, whenHi: 'अभी', whenEn: 'Just now' });
    setMyCash(paise);
    setPeople((prev) => prev.map((p) => (p.id === ME_ID ? { ...p, countOverdue: false } : p)));
    setNotices((prev) => prev.map((n) => (n.kind === 'count' ? { ...n, unread: false } : n)));
  }, []);

  const replyToQuestion = useCallback((entryId: string, text: string) => {
    setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, review: 'replied', reply: text } : e)));
    setNotices((prev) => prev.map((n) => (n.kind === 'question' ? { ...n, unread: false } : n)));
  }, []);

  const addPhoto = useCallback((entryId: string) => {
    setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, photo: true } : e)));
  }, []);

  const setWorker = useCallback((id: string, status: Worker['status']) => {
    vibrate(10);
    setWorkers((prev) => prev.map((w) => (w.id === id ? { ...w, status } : w)));
  }, []);
  const setAllPresent = useCallback(() => {
    vibrate(20);
    setWorkers((prev) => prev.map((w) => ({ ...w, status: w.status ?? 'P' })));
  }, []);
  const setLabour = useCallback((n: number) => setLabourState(Math.max(0, Math.min(999, n))), []);
  const saveMachine = useCallback((id: string) => {
    setMachines((prev) => prev.map((m) => (m.id === id ? { ...m, done: true } : m)));
  }, []);
  const readNotices = useCallback(() => setNotices((prev) => prev.map((n) => ({ ...n, unread: false }))), []);

  const checkQueued = useCallback((id: string) => setQueue((prev) => prev.filter((e) => e.id !== id)), []);
  const askQueued = useCallback((id: string, question: string) => {
    setQueue((prev) => prev.filter((e) => e.id !== id));
    // Asking about one of Ramesh's entries reaches his phone (shown when switching role)
    setEntries((prev) =>
      prev.map((e) => (`q${e.id}` === id || (id === 'r2' && e.id === 'e2') ? { ...e, review: 'question', question } : e))
    );
  }, []);

  const giveMoney = useCallback<Store['giveMoney']>((input) => {
    idSeq.current += 1;
    const h: Handover = {
      id: `h${idSeq.current}`,
      to: input.personId,
      paise: input.paise,
      mode: input.mode,
      siteId: input.siteId,
      note: input.note,
      status: 'waiting',
      whenHi: 'अभी',
      whenEn: 'Just now',
    };
    setHandovers((prev) => [h, ...prev]);
    if (input.personId === ME_ID) {
      setNotices((prev) => [
        {
          id: `n${idSeq.current}`,
          kind: 'money',
          hi: `विक्रम सर ने ₹${(input.paise / 100).toLocaleString('en-IN')} भेजे`,
          en: `Vikram sir sent ₹${(input.paise / 100).toLocaleString('en-IN')}`,
          subHi: 'मिले हों तो "हाँ" दबाएं',
          subEn: 'Tap "Yes" if you got it',
          whenHi: 'अभी',
          whenEn: 'Just now',
          unread: true,
        },
        ...prev,
      ]);
    }
  }, []);

  const requestCount = useCallback((personId: string) => {
    if (personId === ME_ID) {
      setCountDue(true);
      setNotices((prev) => [
        { id: `nc${Date.now()}`, kind: 'count', hi: 'विक्रम सर ने कैश गिनती माँगी', en: 'Vikram sir asked for a cash count', subHi: 'अभी हाथ का नकद गिनें', subEn: 'Count your cash now', whenHi: 'अभी', whenEn: 'Just now', unread: true },
        ...prev,
      ]);
    }
    setPeople((prev) => prev.map((p) => (p.id === personId ? { ...p, countOverdue: true } : p)));
  }, []);

  const updatePerson = useCallback((id: string, patch: Partial<Person>) => {
    setPeople((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  const triggerDemoNotification = useCallback(() => {
    const waiting = handovers.find((h) => h.to === ME_ID && h.status === 'waiting');
    if (role === 'sup' && waiting) {
      const rupees = `₹${(waiting.paise / 100).toLocaleString('en-IN')}`;
      showHeadsUp({
        title: tr(`विक्रम सर ने ${rupees} भेजे`, `Vikram sir sent ${rupees}`),
        body: tr('क्या आपको पैसा मिल गया?', 'Did you get the money?'),
        primary: { label: tr('हाँ, मिल गए', 'Yes, got it'), run: () => { confirmHandover(waiting.id); showToast(tr('पैसा मिल गया — हिसाब में जुड़ गया', 'Got it — added to your cash')); } },
        secondary: { label: tr('नहीं मिले', 'No'), run: () => setSheet({ kind: 'handover', id: waiting.id, problem: true }) },
        open: () => setSheet({ kind: 'handover', id: waiting.id }),
      });
      return;
    }
    if (role === 'owner') {
      showHeadsUp({
        title: tr('बड़ा खर्च: ₹7,800 मशीन किराया', 'Big expense: ₹7,800 Machine rent'),
        body: tr('सुरेश यादव • रायपुर हाईवे • बिल लगा है', 'Suresh Yadav • Raipur Highway • bill attached'),
        primary: { label: tr('देखें', 'View'), run: () => setStack([{ name: 'o-check' }]) },
        open: () => setStack([{ name: 'o-check' }]),
      });
      return;
    }
    showHeadsUp({
      title: tr('मज़दूरी ₹2,800 पर सवाल', 'Question on Labour ₹2,800'),
      body: tr('कल भी 7 मज़दूर थे? हाज़िरी में 5 हैं।', 'Were there 7 workers? Attendance shows 5.'),
      primary: { label: tr('जवाब दें', 'Reply'), run: () => setSheet({ kind: 'reply', entryId: 'e4' }) },
      open: () => setSheet({ kind: 'reply', entryId: 'e4' }),
    });
  }, [handovers, role, tr, showHeadsUp, confirmHandover, showToast]);

  const resetDemo = useCallback(() => {
    setEntries(initialEntries());
    setQueue(initialReviewQueue());
    setHandovers(initialHandovers());
    setWorkers(initialWorkers());
    setLabourState(14);
    setMachines(initialMachines());
    setNotices(initialNotices());
    setPeople(PEOPLE.map((p) => ({ ...p })));
    setMyCash(PEOPLE[0]!.cashPaise);
    setCountDue(false);
    setLastCount({ paise: 1_120_000, whenHi: '6 दिन पहले', whenEn: '6 days ago' });
    setOnlineState(true);
    setSheet(null);
    setHeadsUp(null);
    setStack([role === 'owner' ? OWNER_HOME : SUP_HOME]);
  }, [role]);

  const value: Store = {
    lang,
    role,
    online,
    phase,
    route: stack[stack.length - 1]!,
    canGoBack: stack.length > 1,
    sheet,
    toast,
    headsUp,
    entries,
    queue,
    handovers,
    workers,
    labour,
    machines,
    notices,
    people,
    myCash,
    countDue,
    lastCount,
    tr,
    setLang,
    setRole,
    setOnline,
    setPhase,
    push,
    pop,
    back,
    goTab,
    openSheet,
    closeSheet,
    showToast,
    showHeadsUp,
    dismissHeadsUp,
    addEntry,
    confirmHandover,
    reportHandover,
    submitCount,
    replyToQuestion,
    addPhoto,
    setWorker,
    setAllPresent,
    setLabour,
    saveMachine,
    readNotices,
    checkQueued,
    askQueued,
    giveMoney,
    requestCount,
    updatePerson,
    triggerDemoNotification,
    resetDemo,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
