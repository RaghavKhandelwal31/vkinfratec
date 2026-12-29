import { Bell, Building2, Calculator, ChevronRight, CirclePlay, LogOut, Phone, Wallet } from 'lucide-react';
import { ME_ID, personById } from '../../data';
import { useApp } from '../../store';
import { Avatar, Card, inr, Seg, TopBar } from '../../ui/kit';
import { siteName } from '../shared';

export function MeScreen() {
  const app = useApp();
  const { tr, lang, lastCount, notices } = app;
  const me = personById(ME_ID);
  const unread = notices.filter((n) => n.unread).length;
  const rows = [
    { Icon: Bell, color: '#1F5FBF', title: tr('सूचनाएं', 'Notifications'), sub: unread ? tr(`${unread} नई`, `${unread} new`) : tr('सब पढ़ ली', 'All read'), go: () => app.push({ name: 'notifications' }) },
    {
      Icon: Calculator,
      color: '#0E7A4B',
      title: tr('कैश गिनती', 'Cash count'),
      sub: lastCount ? `${lang === 'hi' ? lastCount.whenHi : lastCount.whenEn}: ${inr(lastCount.paise)}` : tr('अभी तक नहीं', 'Not yet'),
      go: () => app.push({ name: 'count' }),
    },
    { Icon: Wallet, color: '#0E7490', title: tr('मेरी सैलरी', 'My salary'), sub: tr('दिसंबर: ₹18,000 मिला', 'December: ₹18,000 received'), go: () => app.showToast(tr('सैलरी का पेज अगले चरण में', 'Salary page comes in the next step'), 'info') },
    { Icon: CirclePlay, color: '#B45309', title: tr('ऐप कैसे चलाएं', 'How to use the app'), sub: tr('3 आसान कदम', '3 easy steps'), go: () => app.push({ name: 'guide' }) },
    { Icon: Phone, color: '#6D44D6', title: tr('विक्रम सर को कॉल करें', 'Call Vikram sir'), sub: tr('कोई दिक्कत हो तो', 'If something is wrong'), go: () => app.showToast(tr('फोन पर कॉल खुलेगी', 'This opens a phone call'), 'info') },
  ];
  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      <TopBar title={tr('मैं', 'Me')} />
      <div className="flex-1 scroll-area px-4 pb-6">
        <Card className="p-4 flex items-center gap-4">
          <Avatar name={lang === 'hi' ? me.hi : me.en} id={me.id} size={64} />
          <div className="min-w-0">
            <p className="font-display text-[22px] font-bold leading-tight">{lang === 'hi' ? me.hi : me.en}</p>
            <p className="text-[15px] text-ink-3 font-semibold">
              {lang === 'hi' ? me.roleHi : me.roleEn} • {me.phone}
            </p>
            <p className="flex items-center gap-1 text-[14px] text-ink-2 font-semibold mt-0.5">
              <Building2 className="w-4 h-4" />
              {me.sites.map((s) => siteName(s, lang)).join(', ')}
            </p>
          </div>
        </Card>
        <Card className="p-4 mt-3">
          <p className="text-[15px] font-bold text-ink-3 mb-2">{tr('भाषा', 'Language')}</p>
          <Seg
            value={lang}
            onChange={app.setLang}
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
              <span className="flex-1 min-w-0">
                <span className="block text-[17px] font-bold leading-tight">{r.title}</span>
                <span className="block text-[14px] text-ink-3 font-semibold truncate">{r.sub}</span>
              </span>
              <ChevronRight className="w-6 h-6 text-ink-3" />
            </button>
          ))}
        </Card>
        <button
          type="button"
          onClick={() => {
            if (window.confirm(tr('क्या बाहर निकलना है? फोन में रखी एंट्री सुरक्षित रहेंगी।', 'Log out? Entries saved on the phone stay safe.'))) app.setPhase('login');
          }}
          className="press w-full mt-3 min-h-[60px] rounded-[22px] border-2 border-out/30 bg-white text-out font-display font-bold text-[18px] flex items-center justify-center gap-2"
        >
          <LogOut className="w-6 h-6" />
          {tr('बाहर निकलें', 'Log out')}
        </button>
        <p className="text-center text-[13px] text-ink-3 font-semibold mt-4">VK Infratec • {tr('नया डिज़ाइन, प्रोटोटाइप', 'New design, prototype')}</p>
      </div>
    </div>
  );
}
