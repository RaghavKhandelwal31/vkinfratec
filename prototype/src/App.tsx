import { ClipboardCheck, HandCoins, HardHat, House, LayoutGrid, ReceiptText, UserRound, Users } from 'lucide-react';
import { ME_ID } from './data';
import { AppProvider, useApp, type Route, type Tab } from './store';
import { PhoneFrame } from './ui/frame';
import { BottomNav, ToastView, type NavItem } from './ui/kit';
import { GuideScreen } from './screens/Guide';
import { Login } from './screens/Login';
import { NotificationsScreen } from './screens/Notifications';
import { Onboarding } from './screens/Onboarding';
import { SheetHost } from './screens/Sheets';
import { OwnerCheck } from './screens/owner/Check';
import { GiveFlow } from './screens/owner/GiveFlow';
import { OwnerMoney } from './screens/owner/Money';
import { OwnerMore } from './screens/owner/More';
import { OwnerTeam } from './screens/owner/Team';
import { OwnerToday } from './screens/owner/Today';
import { CashCountScreen } from './screens/supervisor/CashCount';
import { EntriesScreen } from './screens/supervisor/Entries';
import { EntryFlow } from './screens/supervisor/EntryFlow';
import { SupervisorHome } from './screens/supervisor/Home';
import { MeScreen } from './screens/supervisor/Me';
import { AttendanceScreen, MachineScreen, SiteWorkHome } from './screens/supervisor/SiteWork';

export function App() {
  return (
    <AppProvider>
      <PhoneFrame>
        <Shell />
      </PhoneFrame>
    </AppProvider>
  );
}

function Shell() {
  const { phase } = useApp();
  return (
    <div className="absolute inset-0 flex flex-col">
      {phase === 'onboarding' ? <Onboarding /> : phase === 'login' ? <Login /> : <AppScreens />}
      <SheetHost />
      <ToastView />
    </div>
  );
}

const TAB_NAMES: ReadonlyArray<string> = ['home', 'entries', 'work', 'me', 'o-today', 'o-check', 'o-money', 'o-team', 'o-more'];

function AppScreens() {
  const app = useApp();
  const { route, role, tr, entries, handovers, queue, countDue } = app;
  const isTab = TAB_NAMES.includes(route.name);

  const items: NavItem[] =
    role === 'owner'
      ? [
          { id: 'o-today', label: tr('आज', 'Today'), Icon: House },
          { id: 'o-check', label: tr('जाँच', 'Check'), Icon: ClipboardCheck, badge: queue.length },
          { id: 'o-money', label: tr('पैसा', 'Money'), Icon: HandCoins, badge: handovers.filter((h) => h.status === 'problem').length },
          { id: 'o-team', label: tr('टीम', 'Team'), Icon: Users },
          { id: 'o-more', label: tr('और', 'More'), Icon: LayoutGrid },
        ]
      : [
          {
            id: 'home',
            label: tr('होम', 'Home'),
            Icon: House,
            badge: handovers.filter((h) => h.to === ME_ID && h.status === 'waiting').length + (countDue ? 1 : 0),
          },
          { id: 'entries', label: tr('मेरा हिसाब', 'My entries'), Icon: ReceiptText, badge: entries.filter((e) => e.review === 'question').length },
          { id: 'work', label: tr('साइट काम', 'Site work'), Icon: HardHat },
          { id: 'me', label: tr('मैं', 'Me'), Icon: UserRound },
        ];

  return (
    <>
      <main className="flex-1 min-h-0 flex flex-col" key={route.name === 'entry' ? `entry-${route.kind}` : route.name}>
        <RouteView route={route} />
      </main>
      {isTab ? <BottomNav items={items} active={route.name} onSelect={(id) => app.goTab(id as Tab)} /> : null}
    </>
  );
}

function RouteView({ route }: { route: Route }) {
  switch (route.name) {
    case 'home':
      return <SupervisorHome />;
    case 'entries':
      return <EntriesScreen />;
    case 'work':
      return <SiteWorkHome />;
    case 'me':
      return <MeScreen />;
    case 'o-today':
      return <OwnerToday />;
    case 'o-check':
      return <OwnerCheck />;
    case 'o-money':
      return <OwnerMoney />;
    case 'o-team':
      return <OwnerTeam />;
    case 'o-more':
      return <OwnerMore />;
    case 'entry':
      return <EntryFlow kind={route.kind} preset={route.preset} />;
    case 'count':
      return <CashCountScreen preset={route.preset} />;
    case 'attendance':
      return <AttendanceScreen />;
    case 'machine':
      return <MachineScreen machineId={route.machineId} />;
    case 'notifications':
      return <NotificationsScreen />;
    case 'give':
      return <GiveFlow preset={route.preset} />;
    case 'guide':
      return <GuideScreen />;
  }
}
