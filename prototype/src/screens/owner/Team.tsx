import { Calculator, ChevronRight, Eye, HardHat, IndianRupee, UserPlus } from 'lucide-react';
import { ME_ID } from '../../data';
import { useApp } from '../../store';
import { Avatar, Btn, Card, Chip, inr, TopBar } from '../../ui/kit';
import { siteName } from '../shared';

export function OwnerTeam() {
  const app = useApp();
  const { tr, lang, people, myCash } = app;
  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      <TopBar title={tr('टीम', 'Team')} sub={tr(`${people.length} लोग`, `${people.length} people`)} />
      <div className="flex-1 scroll-area px-4 pb-6">
        <Btn tone="ink" size="md" icon={UserPlus} className="w-full" onClick={() => app.showToast(tr('नया व्यक्ति जोड़ने का पेज अगले चरण में', 'Add person page comes in the next step'), 'info')}>
          {tr('नया व्यक्ति जोड़ें', 'Add a person')}
        </Btn>
        <div className="space-y-3 mt-4">
          {people.map((p) => {
            const name = lang === 'hi' ? p.hi : p.en;
            const cash = p.id === ME_ID ? myCash : p.cashPaise;
            return (
              <Card key={p.id} onClick={() => app.openSheet({ kind: 'person', personId: p.id })} className="p-4">
                <div className="flex items-center gap-3">
                  <Avatar name={name} id={p.id} size={52} />
                  <div className="flex-1 min-w-0">
                    <p className="text-[18px] font-bold leading-tight truncate">{name}</p>
                    <p className="text-[14px] text-ink-3 font-semibold truncate">
                      {lang === 'hi' ? p.roleHi : p.roleEn} • {p.sites.map((s) => siteName(s, lang)).join(', ')}
                    </p>
                  </div>
                  {p.cash ? <span className="num text-[19px] font-bold whitespace-nowrap">{inr(cash)}</span> : null}
                  <ChevronRight className="w-6 h-6 text-ink-3 shrink-0" />
                </div>
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {p.cash ? (
                    <Chip tone="in" icon={IndianRupee}>
                      {tr('पैसे का हिसाब', 'Money')}
                    </Chip>
                  ) : (
                    <Chip tone="soft">{tr('पैसा बंद', 'Money off')}</Chip>
                  )}
                  {p.work ? (
                    <Chip tone="info" icon={HardHat}>
                      {tr('साइट काम', 'Site work')}
                    </Chip>
                  ) : null}
                  {p.viewer ? (
                    <Chip tone="ink" icon={Eye}>
                      {tr('सबका देखें', 'Sees all')}
                    </Chip>
                  ) : null}
                  {p.countOverdue && p.cash ? (
                    <Chip tone="amber" icon={Calculator}>
                      {tr('गिनती बाकी', 'Count pending')}
                    </Chip>
                  ) : null}
                </div>
                <p className="text-[13px] text-ink-3 font-semibold mt-2">
                  {tr('आखिरी बार ऐप खोला:', 'Last opened the app:')} {lang === 'hi' ? p.lastSeenHi : p.lastSeenEn}
                </p>
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
}
