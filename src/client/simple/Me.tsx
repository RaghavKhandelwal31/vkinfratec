import { ArrowLeftRight, Building2, Calculator, ChevronRight, CircleHelp, Eye, LogOut, Wallet } from 'lucide-react';
import { useSimple } from './context';
import { Avatar, Card, Seg, TopBar } from './kit';

export function MeScreen() {
  const app = useSimple();
  const { tr, lang, session } = app;
  const user = session.bootstrap.user;
  const countsOn = user.hasCashAccess !== false && (session.countStatus ? session.countStatus.enabled !== false : Boolean(user.cashCountStartAt));
  const hasSalary = Boolean(session.mySalary?.payee) || session.courierJobs.length > 0;
  const rows = [
    ...(user.canReviewOthers
      ? [{ Icon: Eye, color: '#4338CA', title: tr('सबका हिसाब देखें', "Check everyone's entries"), sub: tr('अभी पुराने डिज़ाइन में खुलेगा', 'Opens in the current design for now'), go: () => session.onUseClassic('review-others') }]
      : []),
    ...(countsOn
      ? [{ Icon: Calculator, color: '#0E7A4B', title: tr('कैश गिनती', 'Cash count'), sub: tr('हाथ का नकद गिनकर लिखें', 'Count the cash you have'), go: () => app.push({ name: 'count' }) }]
      : []),
    ...(hasSalary
      ? [{ Icon: Wallet, color: '#0E7490', title: tr('मेरी सैलरी', 'My salary'), sub: tr('अभी पुराने डिज़ाइन में खुलेगी', 'Opens in the current design for now'), go: () => session.onUseClassic('my-salary') }]
      : []),
    { Icon: CircleHelp, color: '#B45309', title: tr('ऐप कैसे चलाएं', 'How to use the app'), sub: tr('आसान कदम, सुनकर भी', 'Easy steps, you can also listen'), go: () => app.openSheet({ kind: 'help', topic: app.tabs.includes('home') ? 'home' : 'site' }) },
    { Icon: ArrowLeftRight, color: '#3C4657', title: tr('पुराना डिज़ाइन देखें', 'Use the current design'), sub: tr('ऐप दोबारा खोलने पर नया डिज़ाइन फिर दिखेगा', 'The new design comes back when you reopen the app'), go: () => session.onUseClassic() },
  ];
  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      <TopBar title={tr('मैं', 'Me')} />
      <div className="flex-1 scroll-area px-4 pb-6">
        <Card className="p-4 flex items-center gap-4">
          <Avatar name={user.name} id={user.id} size={64} />
          <div className="min-w-0">
            <p className="font-head text-[22px] font-bold leading-tight">{user.name}</p>
            <p className="text-[15px] text-ink-3 font-semibold">
              {user.workRole || tr('सुपरवाइज़र', 'Supervisor')} • {user.phone}
            </p>
            {session.bootstrap.sites.length ? (
              <p className="flex items-center gap-1 text-[14px] text-ink-2 font-semibold mt-0.5">
                <Building2 className="w-4 h-4 shrink-0" />
                <span className="truncate">{session.bootstrap.sites.map((s) => s.name).join(', ')}</span>
              </p>
            ) : null}
          </div>
        </Card>
        <Card className="p-4 mt-3">
          <p className="text-[15px] font-bold text-ink-3 mb-2">{tr('भाषा', 'Language')}</p>
          <Seg
            value={lang}
            onChange={session.setLang}
            options={[
              { value: 'hi', label: 'हिंदी' },
              { value: 'en', label: 'English' },
            ]}
          />
        </Card>
        <Card className="mt-3 overflow-hidden divide-y divide-line">
          {rows.map((r) => (
            <button key={r.title} type="button" onClick={r.go} className="press w-full flex items-center gap-3 px-4 min-h-[72px] text-left bg-white">
              <span className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0" style={{ background: `${r.color}1c`, color: r.color }}>
                <r.Icon className="w-6 h-6" strokeWidth={2.3} />
              </span>
              <span className="flex-1 min-w-0 py-2">
                <span className="block text-[17px] font-bold leading-tight">{r.title}</span>
                <span className="block text-[14px] text-ink-3 font-semibold">{r.sub}</span>
              </span>
              <ChevronRight className="w-6 h-6 text-ink-3" />
            </button>
          ))}
        </Card>
        <button
          type="button"
          onClick={() => {
            const pending = session.outbox.length;
            const msg = pending
              ? tr(`फोन में ${pending} एंट्री भेजनी बाकी हैं। बाहर निकलने पर भी वे फोन में सुरक्षित रहेंगी। निकलें?`, `${pending} entries are not sent yet. They stay safe on the phone. Log out?`)
              : tr('क्या बाहर निकलना है?', 'Log out?');
            if (window.confirm(msg)) void session.onLogout();
          }}
          className="press w-full mt-3 min-h-[60px] rounded-[22px] border-2 border-out/30 bg-white text-out font-head font-bold text-[18px] flex items-center justify-center gap-2"
        >
          <LogOut className="w-6 h-6" />
          {tr('बाहर निकलें', 'Log out')}
        </button>
        <p className="text-center text-[13px] text-ink-3 font-semibold mt-4">VK Infratec • {tr('नया डिज़ाइन', 'New design')}</p>
      </div>
    </div>
  );
}
