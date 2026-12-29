import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Lang } from '@shared/i18n';
import {
  ApiError,
  type BootstrapPayload,
  type CashCountStatusResponse,
  type CashHandoverItem,
  type CorrectionRequestItem,
  type CourierSalaryJobItem,
  type PayeeMySalaryResponse,
  type TransactionsResponse,
} from '../lib/api';
import type { OutboxEntry } from '../lib/offlineQueue';

/** Everything the new screens get from App.tsx, which still owns login, sync, and data loading. */
export interface SimpleSession {
  lang: Lang;
  setLang: (lang: Lang) => void;
  bootstrap: BootstrapPayload;
  online: boolean;
  serverReachable: boolean;
  outbox: OutboxEntry[];
  syncing: boolean;
  ledger: TransactionsResponse | null;
  ledgerLoading: boolean;
  corrections: CorrectionRequestItem[];
  handovers: CashHandoverItem[];
  countStatus: CashCountStatusResponse | null;
  courierJobs: CourierSalaryJobItem[];
  mySalary: PayeeMySalaryResponse | null;
  runSync: () => Promise<void>;
  refreshOutbox: () => Promise<void>;
  retryOutbox: (clientMutationId: string) => Promise<void>;
  discardOutbox: (clientMutationId: string) => Promise<void>;
  claimOutbox: (clientMutationId: string) => Promise<void>;
  reloadLedger: () => Promise<void>;
  reloadCorrections: () => Promise<void>;
  reloadHandovers: () => Promise<void>;
  reloadCountStatus: () => Promise<void>;
  /** After a new money entry is queued or sent */
  onEntrySaved: () => Promise<void>;
  onAuthExpired: () => void;
  onLogout: () => Promise<void>;
  /** Show the current design for the rest of this session, optionally opened on one screen */
  onUseClassic: (open?: ClassicScreen) => void;
}

/** Screens that still live only in the current design */
export type ClassicScreen = 'my-salary' | 'courier-salary' | 'review-others';

export type SimpleTab = 'home' | 'entries' | 'site' | 'me';

export type SimpleRoute =
  | { name: SimpleTab }
  | { name: 'entry'; kind: 'in' | 'out' }
  | { name: 'count' }
  | { name: 'attendance'; siteId: string }
  | { name: 'machine'; siteId: string; machineId: string }
  | { name: 'fuel-in'; siteId: string }
  | { name: 'material'; siteId: string; direction: 'in' | 'out' }
  | { name: 'site-history'; siteId: string };

export type HelpTopic = 'home' | 'entry' | 'entries' | 'site' | 'attendance' | 'machine' | 'material' | 'count';

export type SimpleSheet =
  | { kind: 'handover'; id: string; problem?: boolean }
  | { kind: 'entry'; id: string }
  | { kind: 'help'; topic: HelpTopic }
  | { kind: 'photo'; url: string; title: string };

export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'warn' | 'info';
}

interface SimpleState {
  session: SimpleSession;
  lang: Lang;
  tr: (hi: string, en: string) => string;
  tabs: SimpleTab[];
  route: SimpleRoute;
  canGoBack: boolean;
  push: (route: SimpleRoute) => void;
  pop: () => void;
  /** Android back: closes a sheet, goes one step back, one screen back, or to the first tab */
  back: () => boolean;
  goTab: (tab: SimpleTab) => void;
  sheet: SimpleSheet | null;
  openSheet: (sheet: SimpleSheet) => void;
  closeSheet: () => void;
  toast: Toast | null;
  showToast: (text: string, tone?: Toast['tone']) => void;
}

const Ctx = createContext<SimpleState | null>(null);

export function useSimple(): SimpleState {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSimple outside SimpleProvider');
  return s;
}

export function vibrate(pattern: number | number[] = 12): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // vibration is optional
  }
}

/**
 * Screens with inner steps register a handler so the Android back button goes one step back
 * instead of leaving the screen. A handler returns true when it handled the press.
 */
const backHandlers: Array<() => boolean> = [];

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

/** Tabs this person can use, in bottom-bar order. */
export function tabsFor(user: BootstrapPayload['user']): SimpleTab[] {
  const cash = user.hasCashAccess !== false;
  const ops = user.hasOpsAccess !== false;
  return [...(cash ? (['home', 'entries'] as const) : []), ...(ops ? (['site'] as const) : []), 'me'];
}

export function SimpleProvider({ session, children }: { session: SimpleSession; children: ReactNode }) {
  const lang = session.lang;
  const tabs = useMemo(() => tabsFor(session.bootstrap.user), [session.bootstrap.user]);
  const firstTab = tabs[0]!;
  const [stack, setStack] = useState<SimpleRoute[]>(() => [{ name: firstTab }]);
  const [sheet, setSheet] = useState<SimpleSheet | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const tr = useCallback((hi: string, en: string) => (lang === 'hi' ? hi : en), [lang]);

  const showToast = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const stackRef = useRef(stack);
  stackRef.current = stack;
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const firstTabRef = useRef(firstTab);
  firstTabRef.current = firstTab;

  /** One back step. Returns what it did, or null when already on the first tab with nothing open. */
  const runBack = useCallback((): 'sheet' | 'step' | 'screen' | null => {
    if (sheetRef.current) {
      setSheet(null);
      return 'sheet';
    }
    const handler = backHandlers[backHandlers.length - 1];
    if (handler && handler()) return 'step';
    if (stackRef.current.length > 1) {
      setStack((s) => s.slice(0, -1));
      return 'screen';
    }
    if (stackRef.current[0]?.name !== firstTabRef.current) {
      setStack([{ name: firstTabRef.current }]);
      return 'screen';
    }
    return null;
  }, []);

  // Android back button. Each open sheet, each screen above a tab, and being on a tab other than the
  // first one owns exactly one browser history entry. The back key then walks back through them, and
  // on the first tab it leaves the app as usual. In-app buttons drop the entries they no longer need.
  const historyDepth = useRef(0);
  const ignorePops = useRef(0);
  useEffect(() => {
    const wanted = stack.length - 1 + (stack[0]?.name !== firstTab ? 1 : 0) + (sheet ? 1 : 0);
    if (wanted > historyDepth.current) {
      for (; historyDepth.current < wanted; historyDepth.current++) window.history.pushState({ vkSimple: true }, '');
    } else if (wanted < historyDepth.current) {
      const extra = historyDepth.current - wanted;
      historyDepth.current = wanted;
      ignorePops.current += 1;
      window.history.go(-extra);
    }
  }, [stack, sheet, firstTab]);

  useEffect(() => {
    const onPop = () => {
      if (ignorePops.current > 0) {
        ignorePops.current -= 1;
        return;
      }
      historyDepth.current = Math.max(0, historyDepth.current - 1);
      if (runBack() === 'step') {
        // Only the step changed and the screen stays open: it keeps its history entry
        window.history.pushState({ vkSimple: true }, '');
        historyDepth.current += 1;
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [runBack]);

  const push = useCallback((r: SimpleRoute) => {
    vibrate(8);
    setStack((s) => [...s, r]);
  }, []);
  const pop = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);
  const goTab = useCallback((tab: SimpleTab) => {
    vibrate(8);
    setStack([{ name: tab }]);
  }, []);
  const openSheet = useCallback((s: SimpleSheet) => setSheet(s), []);
  const closeSheet = useCallback(() => setSheet(null), []);
  const back = useCallback(() => runBack() !== null, [runBack]);

  const value: SimpleState = {
    session,
    lang,
    tr,
    tabs,
    route: stack[stack.length - 1]!,
    canGoBack: stack.length > 1,
    push,
    pop,
    back,
    goTab,
    sheet,
    openSheet,
    closeSheet,
    toast,
    showToast,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Server messages that have a plain-language version */
const KNOWN_ERRORS: Array<[RegExp, string, string]> = [
  [/already recorded this money/i, 'विक्रम सर ने यह पैसा पहले ही लिख दिया है। दोबारा न लिखें — होम पर "हाँ, मिल गए" दबाएं।', 'Vikram sir already recorded this money. Do not write it again — tap "Yes, got it" on Home.'],
  [/locked this day/i, 'विक्रम सर ने यह दिन बंद कर दिया है। बदलना हो तो उन्हें बताएं।', 'Vikram sir has locked this day. Ask him to change it.'],
  [/older than yesterday/i, 'सिर्फ़ आज और कल का ही बदल सकते हैं।', 'You can change only today and yesterday.'],
  [/not assigned to (this|the requested) site/i, 'यह साइट आपके नाम पर नहीं है। विक्रम सर से बात करें।', 'This site is not assigned to you. Talk to Vikram sir.'],
  [/machine is disabled/i, 'यह मशीन बंद कर दी गई है।', 'This machine has been turned off.'],
  [/Closing reading cannot be less/i, 'शाम का मीटर सुबह के मीटर से कम है। मीटर दोबारा देखें।', 'The evening reading is lower than the morning reading. Check the meter again.'],
  [/Opening and closing readings are required/i, 'मीटर की रीडिंग लिखें।', 'Enter the meter reading.'],
  [/Daily Work access is not enabled/i, 'आपके लिए साइट का काम चालू नहीं है। विक्रम सर से बात करें।', 'Site work is not turned on for you. Talk to Vikram sir.'],
  [/Cash ledger access is not enabled/i, 'आपके लिए पैसे का हिसाब चालू नहीं है। विक्रम सर से बात करें।', 'Money entries are not turned on for you. Talk to Vikram sir.'],
  [/Authentication required|Signed-in user does not match/i, 'फिर से लॉगिन करें।', 'Please log in again.'],
  [/pending offline entries/i, 'पहले फोन में रखी सारी एंट्री भेजें, फिर गिनती करें।', 'Send the entries saved on the phone first, then count.'],
  [/pending cash handovers/i, 'पहले विक्रम सर से आया पैसा "मिला / नहीं मिला" करें, फिर गिनती करें।', 'First confirm the money from Vikram sir, then count.'],
  [/pending salary cash/i, 'पहले सैलरी का पैसा मिलने की बात पक्की करें, फिर गिनती करें।', 'First confirm the salary cash, then count.'],
  [/Cash counts are turned off/i, 'आपके लिए कैश गिनती चालू नहीं है।', 'Cash counts are not turned on for you.'],
  [/open correction request already exists/i, 'इस एंट्री को ठीक करने की बात पहले ही भेजी जा चुकी है।', 'A fix for this entry was already requested.'],
  [/Receipt photo already exists|Photo already uploaded/i, 'फोटो पहले से लगी है। बदलनी हो तो विक्रम सर को बताएं।', 'A photo is already there. Ask Vikram sir to change it.'],
  [/Handover was already updated|already confirmed|Cancelled handover|Disputed handover/i, 'यह पैसा पहले ही पक्का हो चुका है या रद्द है।', 'This money was already handled or cancelled.'],
  [/inactive or missing|site not found/i, 'यह साइट बंद है।', 'This site is closed.'],
  [/Only images|JPEG|PNG|WebP|too large|2 MB/i, 'यह फोटो नहीं चल रही। दोबारा फोटो खींचें।', 'This photo did not work. Please take it again.'],
];

/** Plain-language message for an error from the server or the network. */
export function errorText(err: unknown, lang: Lang): string {
  const hi = lang === 'hi';
  const status = err instanceof ApiError ? err.status : undefined;
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (!status) {
    return hi
      ? 'नेटवर्क नहीं मिला। नेटवर्क आने पर फिर से दबाएं।'
      : 'No network. Please press again when the network is back.';
  }
  for (const [re, h, e] of KNOWN_ERRORS) {
    if (re.test(message)) return hi ? h : e;
  }
  if (status >= 500) {
    return hi ? 'सर्वर में दिक्कत है। थोड़ी देर बाद फिर से कोशिश करें।' : 'Server problem. Please try again in a while.';
  }
  return hi ? `दिक्कत: ${message}` : `Problem: ${message}`;
}

/** Plain-language text for a known server message (for entries the server turned down), else the message itself */
export function plainServerMessage(message: string, lang: Lang): string {
  for (const [re, h, e] of KNOWN_ERRORS) {
    if (re.test(message)) return lang === 'hi' ? h : e;
  }
  return message;
}

/** PUT a photo (raw image body). Throws ApiError with the server's status on failure. */
export async function uploadPhoto<T>(url: string, blob: Blob, contentType: string): Promise<T> {
  const res = await fetch(url, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': contentType || 'image/jpeg' },
    body: blob,
    signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(45_000) : undefined,
  });
  const text = await res.text();
  let parsed: ({ error?: string; code?: string } & T) | null = null;
  try {
    parsed = text ? (JSON.parse(text) as { error?: string; code?: string } & T) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) throw new ApiError(parsed?.error ?? `Upload failed (${res.status})`, res.status, parsed?.code);
  return (parsed ?? ({} as T)) as T;
}

export function shiftYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "28 दिसंबर" / "28 December" for a YYYY-MM-DD date */
export function dayLabel(ymd: string, lang: Lang): string {
  const d = new Date(`${ymd}T12:00:00+05:30`);
  return new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(d);
}

/** Time of day from a timestamp, in everyday words: सुबह / दोपहर / शाम / रात */
export function timeLabel(epochMs: number, lang: Lang): string {
  const parts = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })
    .formatToParts(new Date(epochMs));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const h12 = ((h + 11) % 12) + 1;
  if (lang === 'hi') {
    const part = h < 4 ? 'रात' : h < 12 ? 'सुबह' : h < 16 ? 'दोपहर' : h < 19 ? 'शाम' : 'रात';
    return `${part} ${h12}:${m}`;
  }
  return `${h12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

/**
 * A random v4 UUID. crypto.randomUUID only exists on HTTPS pages, so this also works when a phone
 * opens the test server over plain http on Wi-Fi.
 */
export function newRequestKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
