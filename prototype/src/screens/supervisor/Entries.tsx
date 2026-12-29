import { useState } from 'react';
import { useApp } from '../../store';
import { Card, inr, Seg, TopBar } from '../../ui/kit';
import { EntryRow } from '../shared';

type Range = 'today' | 'yesterday' | 'week';

export function EntriesScreen() {
  const app = useApp();
  const { tr, entries } = app;
  const [range, setRange] = useState<Range>('today');
  const shown = entries.filter((e) => (range === 'today' ? e.day === 0 : range === 'yesterday' ? e.day === 1 : true));
  const inSum = shown.filter((e) => e.kind === 'in').reduce((s, e) => s + e.paise, 0);
  const outSum = shown.filter((e) => e.kind === 'out').reduce((s, e) => s + e.paise, 0);
  const groups: Array<{ day: 0 | 1 | 2; label: string }> = [
    { day: 0, label: tr('आज', 'Today') },
    { day: 1, label: tr('कल', 'Yesterday') },
    { day: 2, label: tr('परसों', '2 days ago') },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      <TopBar title={tr('मेरा हिसाब', 'My Entries')} helpTopic="entries" />
      <div className="px-4 shrink-0">
        <Seg<Range>
          value={range}
          onChange={setRange}
          options={[
            { value: 'today', label: tr('आज', 'Today') },
            { value: 'yesterday', label: tr('कल', 'Yesterday') },
            { value: 'week', label: tr('7 दिन', '7 days') },
          ]}
        />
        <div className="grid grid-cols-2 gap-2 mt-3">
          <div className="rounded-2xl bg-in-soft px-4 py-2.5">
            <p className="text-[14px] font-bold text-in-dark">{tr('आया', 'In')}</p>
            <p className="num text-[24px] font-extrabold text-in leading-tight">+{inr(inSum)}</p>
          </div>
          <div className="rounded-2xl bg-out-soft px-4 py-2.5">
            <p className="text-[14px] font-bold text-out-dark">{tr('गया', 'Out')}</p>
            <p className="num text-[24px] font-extrabold text-out leading-tight">−{inr(outSum)}</p>
          </div>
        </div>
      </div>
      <div className="flex-1 scroll-area px-4 pt-3 pb-4 space-y-4">
        {groups.map((g) => {
          const list = shown.filter((e) => e.day === g.day);
          if (!list.length) return null;
          return (
            <section key={g.day}>
              {range === 'week' ? <h2 className="font-display text-[17px] font-bold text-ink-3 px-1 mb-1.5">{g.label}</h2> : null}
              <Card className="overflow-hidden divide-y divide-line">
                {list.map((e) => (
                  <EntryRow key={e.id} e={e} onClick={() => app.openSheet({ kind: 'entry', entryId: e.id })} />
                ))}
              </Card>
            </section>
          );
        })}
        {!shown.length ? (
          <Card className="p-6 text-center">
            <p className="text-[17px] font-bold text-ink-3">{tr('इस दिन कोई एंट्री नहीं', 'No entries for this day')}</p>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
