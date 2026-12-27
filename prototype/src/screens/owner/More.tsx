import { ArrowLeftRight, Building2, ChevronRight, CirclePlay, FileSpreadsheet, History, LogOut, Tags, Wallet } from 'lucide-react';
import { useApp } from '../../store';
import { Card, Seg, TopBar } from '../../ui/kit';

export function OwnerMore() {
  const app = useApp();
  const { tr, lang } = app;
  const later = () => app.showToast(tr('यह पेज अगले चरण में बनेगा', 'This page comes in the next step'), 'info');
  const groups = [
    [
      { Icon: FileSpreadsheet, color: '#0E7A4B', title: tr('रिपोर्ट', 'Reports'), sub: tr('महीने का हिसाब, Excel फ़ाइल', 'Monthly accounts, Excel file'), go: later },
      { Icon: Wallet, color: '#0E7490', title: tr('सैलरी', 'Salary'), sub: tr('दिसंबर: 3 लोगों की बाकी', 'December: 3 people pending'), go: later },
      { Icon: Building2, color: '#1F5FBF', title: tr('साइटें', 'Sites'), sub: tr('2 साइट चालू', '2 active sites'), go: later },
      { Icon: Tags, color: '#B45309', title: tr('खर्च के नाम', 'Expense names'), sub: tr('डीज़ल, मज़दूरी, खाना… (15)', 'Diesel, labour, food… (15)'), go: later },
      { Icon: History, color: '#6D44D6', title: tr('बदलाव का रिकॉर्ड', 'Change history'), sub: tr('किसने, कब, क्या बदला', 'Who changed what, and when'), go: later },
    ],
    [
      { Icon: CirclePlay, color: '#B45309', title: tr('ऐप कैसे चलाएं', 'How to use the app'), sub: tr('आसान कदम', 'Easy steps'), go: () => app.push({ name: 'guide' }) },
      { Icon: ArrowLeftRight, color: '#3C4657', title: tr('सुपरवाइज़र का ऐप देखें', 'See the supervisor app'), sub: tr('डेमो: रमेश की तरह खोलें', 'Demo: open as Ramesh'), go: () => app.setRole('sup') },
    ],
  ];
  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      <TopBar title={tr('और', 'More')} />
      <div className="flex-1 scroll-area px-4 pb-6">
        {groups.map((rows, gi) => (
          <Card key={gi} className={`overflow-hidden divide-y divide-line ${gi ? 'mt-3' : ''}`}>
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
        ))}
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
        <button
          type="button"
          onClick={() => {
            if (window.confirm(tr('क्या बाहर निकलना है?', 'Log out?'))) app.setPhase('login');
          }}
          className="press w-full mt-3 min-h-[60px] rounded-[22px] border-2 border-out/30 bg-white text-out font-display font-bold text-[18px] flex items-center justify-center gap-2"
        >
          <LogOut className="w-6 h-6" />
          {tr('बाहर निकलें', 'Log out')}
        </button>
      </div>
    </div>
  );
}
