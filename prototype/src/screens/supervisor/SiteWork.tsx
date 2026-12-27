import { useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  CircleDashed,
  Fuel,
  Gauge,
  Minus,
  Package,
  Pause,
  Play,
  Plus,
  Save,
  Tractor,
  Users,
  X,
} from 'lucide-react';
import { ME_ID, personById, type Worker } from '../../data';
import { useApp } from '../../store';
import { Avatar, Btn, Card, Seg, TopBar } from '../../ui/kit';
import { siteName } from '../shared';

function useTodayLabel() {
  const { lang } = useApp();
  return useMemo(
    () => new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date()),
    [lang]
  );
}

export function SiteWorkHome() {
  const app = useApp();
  const { tr, lang, workers, machines } = app;
  const me = personById(ME_ID);
  const marked = workers.filter((w) => w.status).length;
  const machinesDone = machines.filter((m) => m.done).length;
  const today = useTodayLabel();
  const tiles = [
    { key: 'att', Icon: Users, color: '#1C64C8', title: tr('हाज़िरी', 'Attendance'), sub: tr(`${marked}/${workers.length} लगी`, `${marked}/${workers.length} marked`), done: marked === workers.length, go: () => app.push({ name: 'attendance' }) },
    { key: 'mch', Icon: Tractor, color: '#C2410C', title: tr('मशीन', 'Machines'), sub: tr(`${machinesDone}/${machines.length} भरी`, `${machinesDone}/${machines.length} filled`), done: machinesDone === machines.length, go: () => app.push({ name: 'machine', machineId: machines.find((m) => !m.done)?.id ?? machines[0]!.id }) },
    { key: 'dsl', Icon: Fuel, color: '#B45309', title: tr('डीज़ल', 'Diesel'), sub: tr('बचा 120 लीटर', '120 litres left'), done: false, go: () => app.showToast(tr('डीज़ल का पेज अगले चरण में', 'Diesel page comes in the next step'), 'info') },
    { key: 'mat', Icon: Package, color: '#5C8A0D', title: tr('सीमेंट / गिट्टी', 'Cement / Metal'), sub: tr('सीमेंट 45 बोरी', 'Cement 45 bags'), done: false, go: () => app.showToast(tr('माल का पेज अगले चरण में', 'Material page comes in the next step'), 'info') },
  ];
  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      <TopBar title={tr('साइट का काम', 'Site work')} sub={`${siteName(me.sites[0]!, lang)} • ${today}`} helpTopic="work" />
      <div className="flex-1 scroll-area px-4 pb-5">
        <div className="grid grid-cols-2 gap-3">
          {tiles.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={t.go}
              className="press relative h-[148px] rounded-[24px] bg-white border border-line shadow-[0_2px_0_rgba(27,36,52,0.06)] p-4 text-left flex flex-col justify-between"
            >
              <span className="w-14 h-14 rounded-2xl flex items-center justify-center" style={{ background: `${t.color}1c`, color: t.color }}>
                <t.Icon className="w-8 h-8" strokeWidth={2.2} />
              </span>
              {t.done ? (
                <span className="absolute top-3 right-3 w-8 h-8 rounded-full bg-in text-white flex items-center justify-center">
                  <Check className="w-5 h-5" strokeWidth={3} />
                </span>
              ) : null}
              <span>
                <span className="block font-display text-[22px] font-bold leading-tight">{t.title}</span>
                <span className="block text-[14px] font-semibold text-ink-3">{t.sub}</span>
              </span>
            </button>
          ))}
        </div>
        <h2 className="font-display text-[19px] font-bold mt-6 mb-2 px-1">{tr('आज करना है', 'Do today')}</h2>
        <Card className="divide-y divide-line overflow-hidden">
          {[
            { done: marked === workers.length, text: tr('सबकी हाज़िरी लगाएं', 'Mark everyone’s attendance'), go: () => app.push({ name: 'attendance' }) },
            { done: machinesDone === machines.length, text: tr('हर मशीन का मीटर लिखें', 'Write each machine’s meter'), go: () => app.push({ name: 'machine', machineId: machines.find((m) => !m.done)?.id ?? 'm1' }) },
            { done: false, text: tr('शाम को डीज़ल का हिसाब', 'Diesel stock in the evening'), go: () => app.showToast(tr('अगले चरण में', 'Next step'), 'info') },
          ].map((row) => (
            <button key={row.text} type="button" onClick={row.go} className="press w-full flex items-center gap-3 px-4 min-h-[60px] text-left bg-white">
              {row.done ? (
                <span className="w-8 h-8 rounded-full bg-in text-white flex items-center justify-center shrink-0">
                  <Check className="w-5 h-5" strokeWidth={3} />
                </span>
              ) : (
                <CircleDashed className="w-8 h-8 text-ink-3 shrink-0" />
              )}
              <span className={`flex-1 text-[17px] font-semibold ${row.done ? 'text-ink-3 line-through' : 'text-ink'}`}>{row.text}</span>
              <ChevronRight className="w-5 h-5 text-ink-3" />
            </button>
          ))}
        </Card>
      </div>
    </div>
  );
}

const STATUS: Array<{ v: Exclude<Worker['status'], null>; Icon: typeof Check; hi: string; en: string; on: string }> = [
  { v: 'P', Icon: Check, hi: 'हाज़िर', en: 'Present', on: 'bg-in border-in text-white' },
  { v: 'H', Icon: CircleDashed, hi: 'आधा', en: 'Half', on: 'bg-amber border-amber text-ink' },
  { v: 'A', Icon: X, hi: 'छुट्टी', en: 'Absent', on: 'bg-out border-out text-white' },
];

export function AttendanceScreen() {
  const app = useApp();
  const { tr, lang, workers, labour } = app;
  const me = personById(ME_ID);
  const today = useTodayLabel();
  const count = (v: Worker['status']) => workers.filter((w) => w.status === v).length;
  const left = count(null);
  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <TopBar title={tr('आज की हाज़िरी', "Today's attendance")} sub={`${siteName(me.sites[0]!, lang)} • ${today}`} onBack={app.pop} helpTopic="work" />
      <div className="flex-1 scroll-area px-4 pb-4">
        <div className="flex flex-wrap gap-2">
          <span className="h-9 px-3 rounded-full bg-in-soft text-in-dark text-[15px] font-bold flex items-center">{tr('हाज़िर', 'Present')} {count('P')}</span>
          <span className="h-9 px-3 rounded-full bg-amber-soft text-amber-ink text-[15px] font-bold flex items-center">{tr('आधा', 'Half')} {count('H')}</span>
          <span className="h-9 px-3 rounded-full bg-out-soft text-out-dark text-[15px] font-bold flex items-center">{tr('छुट्टी', 'Absent')} {count('A')}</span>
          {left ? <span className="h-9 px-3 rounded-full bg-ink text-white text-[15px] font-bold flex items-center">{tr('बाकी', 'Left')} {left}</span> : null}
        </div>
        {left ? (
          <Btn tone="white" size="md" icon={Check} className="w-full mt-3" onClick={app.setAllPresent}>
            {tr(`बाकी ${left} को हाज़िर करें`, `Mark remaining ${left} present`)}
          </Btn>
        ) : null}
        <div className="mt-3 space-y-2.5">
          {workers.map((w) => (
            <Card key={w.id} className="p-3">
              <div className="flex items-center gap-3 mb-2.5">
                <Avatar name={lang === 'hi' ? w.hi : w.en} id={w.id} size={42} />
                <div className="min-w-0">
                  <p className="text-[18px] font-bold leading-tight">{lang === 'hi' ? w.hi : w.en}</p>
                  <p className="text-[14px] text-ink-3 font-semibold">{lang === 'hi' ? w.roleHi : w.roleEn}</p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={lang === 'hi' ? w.hi : w.en}>
                {STATUS.map((s) => {
                  const on = w.status === s.v;
                  return (
                    <button
                      key={s.v}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => app.setWorker(w.id, on ? null : s.v)}
                      className={`press min-h-[52px] rounded-2xl border-2 flex items-center justify-center gap-1.5 font-display font-bold text-[16px] ${on ? s.on : 'bg-paper border-line text-ink-2'}`}
                    >
                      <s.Icon className="w-5 h-5" strokeWidth={3} />
                      {lang === 'hi' ? s.hi : s.en}
                    </button>
                  );
                })}
              </div>
            </Card>
          ))}
        </div>
        <Card className="p-4 mt-4">
          <p className="font-display text-[19px] font-bold">{tr('मज़दूर कितने आए?', 'How many labourers came?')}</p>
          <p className="text-[14px] text-ink-3 font-semibold">{tr('बिना नाम वाले दिहाड़ी मज़दूर', 'Daily labour without names')}</p>
          <div className="flex items-center justify-between gap-3 mt-3">
            <button type="button" aria-label={tr('एक कम', 'One less')} onClick={() => app.setLabour(labour - 1)} className="press w-16 h-16 rounded-2xl bg-paper-2 flex items-center justify-center">
              <Minus className="w-8 h-8" strokeWidth={3} />
            </button>
            <span className="num text-[48px] font-extrabold" aria-live="polite">{labour}</span>
            <button type="button" aria-label={tr('एक ज़्यादा', 'One more')} onClick={() => app.setLabour(labour + 1)} className="press w-16 h-16 rounded-2xl bg-ink text-white flex items-center justify-center">
              <Plus className="w-8 h-8" strokeWidth={3} />
            </button>
          </div>
        </Card>
      </div>
      <div className="shrink-0 p-4 pt-2">
        <Btn
          tone="in"
          className="w-full"
          icon={Save}
          disabled={left > 0}
          onClick={() => {
            app.showToast(tr('हाज़िरी सेव हो गई ✓', 'Attendance saved ✓'));
            app.pop();
          }}
        >
          {left > 0 ? tr(`पहले ${left} की हाज़िरी लगाएं`, `Mark ${left} more first`) : tr('हाज़िरी सेव करें', 'Save attendance')}
        </Btn>
      </div>
    </div>
  );
}

export function MachineScreen({ machineId }: { machineId: string }) {
  const app = useApp();
  const { tr, lang, machines } = app;
  const m = machines.find((x) => x.id === machineId) ?? machines[0]!;
  const [ran, setRan] = useState<'ran' | 'stopped'>('ran');
  const [end, setEnd] = useState('');
  const [diesel, setDiesel] = useState('');
  const [stopReason, setStopReason] = useState<string | null>(null);
  const endNum = Number(end || '0');
  const worked = end ? Math.max(0, endNum - m.lastMeter) : 0;
  const unit = m.unit === 'hrs' ? tr('घंटे', 'hours') : 'km';
  const tooLow = Boolean(end) && endNum < m.lastMeter;
  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <TopBar title={lang === 'hi' ? m.hi : m.en} sub={tr('मशीन का आज का काम', "Machine's work today")} onBack={app.pop} helpTopic="work" />
      <div className="flex-1 scroll-area px-4 pb-4">
        <p className="font-display text-[20px] font-bold mb-2">{tr('आज मशीन चली?', 'Did the machine run today?')}</p>
        <Seg
          value={ran}
          onChange={setRan}
          options={[
            { value: 'ran', label: tr('हाँ, चली', 'Yes, ran'), Icon: Play },
            { value: 'stopped', label: tr('बंद रही', 'Stopped'), Icon: Pause },
          ]}
        />
        {ran === 'ran' ? (
          <>
            <Card className="p-4 mt-4">
              <div className="flex items-center gap-2 text-ink-3 text-[15px] font-bold">
                <Gauge className="w-5 h-5" />
                {tr('सुबह का मीटर (पिछली बार से)', 'Morning meter (from last time)')}
              </div>
              <p className="num text-[30px] font-extrabold mt-1">
                {m.lastMeter.toLocaleString('en-IN')} <span className="text-[18px] text-ink-3">{unit}</span>
              </p>
              <label className="block mt-3">
                <span className="text-[15px] font-bold text-ink-2">{tr('शाम का मीटर लिखें', 'Write the evening meter')}</span>
                <input
                  inputMode="decimal"
                  value={end}
                  onChange={(e) => setEnd(e.target.value.replace(/[^0-9.]/g, ''))}
                  placeholder={tr('मीटर देखकर लिखें', 'Read the meter')}
                  className={`num mt-1.5 w-full min-h-[64px] px-4 rounded-2xl border-2 bg-white text-[30px] font-extrabold outline-none placeholder:text-[18px] placeholder:font-semibold placeholder:text-ink-3/70 ${tooLow ? 'border-out' : 'border-line focus:border-amber'}`}
                />
              </label>
              {tooLow ? (
                <p className="mt-2 text-[15px] font-bold text-out">{tr('शाम का मीटर सुबह से कम नहीं हो सकता', 'Evening meter cannot be less than morning')}</p>
              ) : end ? (
                <p className="mt-2 text-[17px] font-bold text-in">
                  {tr('आज चली:', 'Ran today:')} <span className="num">{worked.toLocaleString('en-IN')}</span> {unit}
                </p>
              ) : null}
            </Card>
            <Card className="p-4 mt-3">
              <label className="block">
                <span className="flex items-center gap-2 text-[15px] font-bold text-ink-2">
                  <Fuel className="w-5 h-5 text-amber-ink" />
                  {tr('डीज़ल डाला (लीटर) — नहीं डाला तो खाली छोड़ें', 'Diesel filled (litres) — leave empty if none')}
                </span>
                <input
                  inputMode="decimal"
                  value={diesel}
                  onChange={(e) => setDiesel(e.target.value.replace(/[^0-9.]/g, ''))}
                  placeholder="0"
                  className="num mt-1.5 w-full min-h-[60px] px-4 rounded-2xl border-2 border-line bg-white text-[26px] font-extrabold outline-none focus:border-amber"
                />
              </label>
            </Card>
          </>
        ) : (
          <Card className="p-4 mt-4">
            <p className="text-[16px] font-bold mb-2">{tr('क्यों बंद रही?', 'Why was it stopped?')}</p>
            <div className="flex flex-wrap gap-2">
              {[tr('खराब है', 'Broken'), tr('ऑपरेटर नहीं', 'No operator'), tr('काम नहीं था', 'No work'), tr('बारिश', 'Rain')].map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={stopReason === r}
                  onClick={() => setStopReason(r)}
                  className={`press min-h-[48px] px-4 rounded-2xl border-2 text-[16px] font-bold flex items-center ${stopReason === r ? 'bg-ink border-ink text-white' : 'bg-white border-line'}`}
                >
                  {r}
                </button>
              ))}
            </div>
          </Card>
        )}
      </div>
      <div className="shrink-0 p-4 pt-2">
        <Btn
          tone="in"
          className="w-full"
          icon={Save}
          disabled={ran === 'ran' && (!end || tooLow)}
          onClick={() => {
            app.saveMachine(m.id);
            app.showToast(tr('मशीन का काम सेव हो गया ✓', 'Machine work saved ✓'));
            app.pop();
          }}
        >
          {tr('सेव करें', 'Save')}
        </Btn>
      </div>
    </div>
  );
}
