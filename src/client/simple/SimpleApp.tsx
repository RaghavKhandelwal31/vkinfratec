import { useEffect } from 'react';
import { HardHat, House, ReceiptText, UserRound } from 'lucide-react';
import './simple.css';
import { SimpleProvider, useSimple, type SimpleRoute, type SimpleSession, type SimpleTab } from './context';
import { BottomNav, ToastView, type NavItem } from './kit';
import { MeScreen } from './Me';
import { SheetHost } from './Sheets';
import { CashCountScreen } from './money/CashCount';
import { EntriesScreen } from './money/Entries';
import { EntryFlow } from './money/EntryFlow';
import { SupervisorHome } from './money/Home';
import { hasReplied } from './money/shared';
import { AttendanceScreen } from './site/Attendance';
import { clearSiteWorkCache } from './site/data';
import { MachineFlow } from './site/MachineFlow';
import { SiteHistory } from './site/SiteHistory';
import { SiteHome } from './site/SiteHome';
import { FuelInFlow, MaterialFlow } from './site/StockFlows';

const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Baloo+2:wght@500;600;700;800&display=swap';

/** The new simple supervisor screens. App.tsx still handles login, sync, and data loading. */
export function SimpleApp(session: SimpleSession) {
  // Load the heading font only for the new design, and keep the page language in step
  useEffect(() => {
    if (!document.querySelector(`link[href="${FONT_HREF}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = FONT_HREF;
      document.head.appendChild(link);
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    const before = meta?.getAttribute('content') ?? null;
    meta?.setAttribute('content', '#1b2434');
    return () => {
      if (meta && before) meta.setAttribute('content', before);
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = session.lang;
  }, [session.lang]);

  // Hindi first: someone who never picked a language gets Hindi in the new design
  const { setLang } = session;
  useEffect(() => {
    if (!localStorage.getItem('vk_lang')) setLang('hi');
  }, [setLang]);

  // Logging out, an expired login, or switching to the current design closes these screens:
  // forget this person's site data so the next person on the phone never sees it
  useEffect(() => () => clearSiteWorkCache(), []);

  return (
    <SimpleProvider session={session}>
      <Shell />
    </SimpleProvider>
  );
}

function Shell() {
  const app = useSimple();
  const { tr, route, tabs, session } = app;
  const tabNames: string[] = tabs;
  const isTab = tabNames.includes(route.name);
  const txs = session.ledger?.transactions ?? [];
  const homeBadge =
    session.handovers.filter((h) => h.status === 'pending').length +
    (session.countStatus?.pendingSurpriseRequest || session.countStatus?.isOverdue ? 1 : 0);
  const entriesBadge = txs.filter((t) => t.reviewStatus === 'queried' && !t.cancelledAt && !hasReplied(t)).length + session.outbox.filter((e) => e.status === 'rejected').length;

  const all: Record<SimpleTab, NavItem> = {
    home: { id: 'home', label: tr('होम', 'Home'), Icon: House, badge: homeBadge },
    entries: { id: 'entries', label: tr('मेरा हिसाब', 'My entries'), Icon: ReceiptText, badge: entriesBadge },
    site: { id: 'site', label: tr('साइट काम', 'Site work'), Icon: HardHat },
    me: { id: 'me', label: tr('मैं', 'Me'), Icon: UserRound },
  };

  return (
    <div className="sui-root fixed inset-0 bg-[#dcd3c1] flex justify-center">
      <div className="relative w-full max-w-[520px] h-full flex flex-col paper overflow-hidden shadow-[0_0_40px_rgba(27,36,52,0.18)]">
        {!session.online || !session.serverReachable ? (
          <div className="shrink-0 bg-amber text-ink text-[14px] font-bold px-3 py-1.5 text-center leading-tight" role="status">
            {!session.online
              ? tr('नेटवर्क नहीं है — पैसे की एंट्री फोन में सेव होगी', 'No network — money entries are saved on the phone')
              : tr('सर्वर नहीं मिल रहा — पैसे की एंट्री फोन में सेव होगी', 'Server not reachable — money entries are saved on the phone')}
          </div>
        ) : null}
        <main className="flex-1 min-h-0 flex flex-col" key={routeKey(route)}>
          <RouteView route={route} />
        </main>
        {isTab && tabs.length > 1 ? (
          <BottomNav items={tabs.map((t) => all[t])} active={route.name} onSelect={(id) => app.goTab(id as SimpleTab)} />
        ) : null}
        <SheetHost />
        <ToastView />
      </div>
    </div>
  );
}

function routeKey(route: SimpleRoute): string {
  switch (route.name) {
    case 'entry':
      return `entry-${route.kind}`;
    case 'machine':
      return `machine-${route.machineId}`;
    case 'material':
      return `material-${route.direction}`;
    default:
      return route.name;
  }
}

function RouteView({ route }: { route: SimpleRoute }) {
  switch (route.name) {
    case 'home':
      return <SupervisorHome />;
    case 'entries':
      return <EntriesScreen />;
    case 'site':
      return <SiteHome />;
    case 'me':
      return <MeScreen />;
    case 'entry':
      return <EntryFlow kind={route.kind} />;
    case 'count':
      return <CashCountScreen />;
    case 'attendance':
      return <AttendanceScreen siteId={route.siteId} />;
    case 'machine':
      return <MachineFlow siteId={route.siteId} machineId={route.machineId} />;
    case 'fuel-in':
      return <FuelInFlow siteId={route.siteId} />;
    case 'material':
      return <MaterialFlow siteId={route.siteId} direction={route.direction} />;
    case 'site-history':
      return <SiteHistory siteId={route.siteId} />;
  }
}
