import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CircleDashed, Minus, Plus, X } from 'lucide-react';
import { todayIST } from '@shared/money';
import { apiJson } from '../../lib/api';
import { dayLabel, errorText, shiftYmd, useSimple, vibrate } from '../context';
import { Avatar, Btn, Card, Note, Seg, Spinner, TopBar } from '../kit';
import { cachedSiteWork, type AttendanceDay, type AttendanceStatus } from './data';

const STATUS: Array<{ v: AttendanceStatus; Icon: typeof Check; hi: string; en: string; on: string }> = [
  { v: 'present', Icon: Check, hi: 'हाज़िर', en: 'Present', on: 'bg-in border-in text-white' },
  { v: 'half', Icon: CircleDashed, hi: 'आधा दिन', en: 'Half day', on: 'bg-amber border-amber text-ink' },
  { v: 'absent', Icon: X, hi: 'छुट्टी', en: 'Absent', on: 'bg-out border-out text-white' },
];

export function AttendanceScreen({ siteId }: { siteId: string }) {
  const app = useSimple();
  const { tr, lang, session } = app;
  const today = todayIST();
  const yesterday = shiftYmd(today, -1);
  const [date, setDate] = useState(today);
  const [day, setDay] = useState<AttendanceDay | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const [labour, setLabour] = useState<number>(0);
  const [labourState, setLabourState] = useState<'idle' | 'waiting' | 'saving' | 'saved'>('idle');
  const labourTimer = useRef<number | undefined>(undefined);
  const pendingLabour = useRef<{ date: string; value: number } | null>(null);
  const siteName = cachedSiteWork(siteId)?.boot.sites.find((s) => s.id === siteId)?.name ?? '';

  const load = useCallback(
    async (d: string) => {
      setLoading(true);
      setError('');
      try {
        const res = await apiJson<AttendanceDay>(`/api/ops/attendance?siteId=${encodeURIComponent(siteId)}&date=${d}`);
        setDay(res);
        setLabour(res.labourCount.headcount);
        setLabourState('idle');
      } catch (err) {
        setError(errorText(err, lang));
      } finally {
        setLoading(false);
      }
    },
    [siteId, lang]
  );

  const saveLabour = useCallback(
    async (d: string, value: number) => {
      setLabourState('saving');
      try {
        await apiJson('/api/ops/labour-count', { method: 'PUT', body: JSON.stringify({ siteId, attDate: d, headcount: value }) });
        if (pendingLabour.current?.date === d && pendingLabour.current.value === value) pendingLabour.current = null;
        setLabourState('saved');
      } catch (err) {
        setLabourState('idle');
        setError(errorText(err, lang));
      }
    },
    [siteId, lang]
  );

  const flushLabour = useCallback(() => {
    window.clearTimeout(labourTimer.current);
    const p = pendingLabour.current;
    if (p) void saveLabour(p.date, p.value);
  }, [saveLabour]);

  useEffect(() => {
    void load(date);
  }, [date, load]);

  // Save a waiting labour number when leaving the screen
  useEffect(() => () => flushLabour(), [flushLabour]);

  const workers = (day?.workers ?? []).filter((w) => w.isActive);
  const count = (v: AttendanceStatus | null) => workers.filter((w) => w.todayStatus === v).length;
  const left = count(null);

  const setWorkerStatus = (workerId: string, status: AttendanceStatus | null) =>
    setDay((d) => (d ? { ...d, workers: d.workers.map((w) => (w.id === workerId ? { ...w, todayStatus: status } : w)) } : d));

  const setStatus = async (workerId: string, status: AttendanceStatus) => {
    if (!day) return;
    vibrate(10);
    const before = day.workers.find((w) => w.id === workerId)?.todayStatus ?? null;
    setWorkerStatus(workerId, status);
    setSavingIds((s) => [...s, workerId]);
    setError('');
    try {
      await apiJson('/api/ops/attendance', { method: 'PUT', body: JSON.stringify({ siteId, workerId, attDate: date, status }) });
    } catch (err) {
      setWorkerStatus(workerId, before);
      setError(errorText(err, lang));
    } finally {
      setSavingIds((s) => s.filter((x) => x !== workerId));
    }
  };

  const markRestPresent = async () => {
    vibrate(20);
    for (const w of workers.filter((x) => !x.todayStatus)) {
      await setStatus(w.id, 'present');
    }
  };

  const changeLabour = (next: number) => {
    const value = Math.max(0, Math.min(5000, Math.round(next)));
    setLabour(value);
    pendingLabour.current = { date, value };
    setLabourState('waiting');
    window.clearTimeout(labourTimer.current);
    labourTimer.current = window.setTimeout(flushLabour, 900);
  };

  const switchDate = (d: string) => {
    flushLabour();
    setDate(d);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <TopBar title={tr('हाज़िरी', 'Attendance')} sub={`${siteName}${siteName ? ' • ' : ''}${dayLabel(date, lang)}`} onBack={app.pop} helpTopic="attendance" />
      <div className="flex-1 scroll-area px-4 pb-4">
        <Seg
          value={date}
          onChange={switchDate}
          options={[
            { value: today, label: `${tr('आज', 'Today')} • ${dayLabel(today, lang)}` },
            { value: yesterday, label: `${tr('कल', 'Yesterday')} • ${dayLabel(yesterday, lang)}` },
          ]}
        />
        {error ? (
          <div className="mt-3">
            <Note tone="error">{error}</Note>
          </div>
        ) : null}
        {!session.online ? (
          <div className="mt-3">
            <Note tone="warn">{tr('हाज़िरी लगाने के लिए नेटवर्क चाहिए।', 'You need network to mark attendance.')}</Note>
          </div>
        ) : null}
        {loading && !day ? (
          <Spinner label={tr('ला रहे हैं…', 'Loading…')} />
        ) : (
          <>
            {workers.length > 0 ? (
              <>
                <div className="flex flex-wrap gap-2 mt-3">
                  <span className="min-h-9 px-3 rounded-full bg-in-soft text-in-dark text-[15px] font-bold flex items-center">
                    {tr('हाज़िर', 'Present')} {count('present')}
                  </span>
                  <span className="min-h-9 px-3 rounded-full bg-amber-soft text-amber-ink text-[15px] font-bold flex items-center">
                    {tr('आधा', 'Half')} {count('half')}
                  </span>
                  <span className="min-h-9 px-3 rounded-full bg-out-soft text-out-dark text-[15px] font-bold flex items-center">
                    {tr('छुट्टी', 'Absent')} {count('absent')}
                  </span>
                  {left ? (
                    <span className="min-h-9 px-3 rounded-full bg-ink text-white text-[15px] font-bold flex items-center">
                      {tr('बाकी', 'Left')} {left}
                    </span>
                  ) : null}
                </div>
                {left ? (
                  <Btn tone="white" size="md" icon={Check} className="w-full mt-3" disabled={!session.online || savingIds.length > 0} onClick={() => void markRestPresent()}>
                    {tr(`बाकी ${left} को हाज़िर करें`, `Mark the other ${left} present`)}
                  </Btn>
                ) : null}
                <div className="mt-3 space-y-2.5">
                  {workers.map((w) => (
                    <Card key={w.id} className="p-3">
                      <div className="flex items-center gap-3 mb-2.5">
                        <Avatar name={w.name} id={w.id} size={42} />
                        <div className="min-w-0 flex-1">
                          <p className="text-[18px] font-bold leading-tight">{w.name}</p>
                          {w.roleLabel ? <p className="text-[14px] text-ink-3 font-semibold">{w.roleLabel}</p> : null}
                        </div>
                        {savingIds.includes(w.id) ? <span className="w-5 h-5 rounded-full border-[3px] border-ink/20 border-t-ink animate-spin" aria-hidden /> : null}
                      </div>
                      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={w.name}>
                        {STATUS.map((s) => {
                          const on = w.todayStatus === s.v;
                          return (
                            <button
                              key={s.v}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              disabled={!session.online}
                              onClick={() => !on && void setStatus(w.id, s.v)}
                              className={`press min-h-[52px] rounded-2xl border-2 flex items-center justify-center gap-1.5 font-head font-bold text-[16px] disabled:opacity-50 ${on ? s.on : 'bg-paper border-line text-ink-2'}`}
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
              </>
            ) : (
              <div className="mt-3">
                <Note>{tr('इस साइट पर स्टाफ़ के नाम नहीं जुड़े हैं। विक्रम सर से जुड़वाएं। नीचे मज़दूरों की गिनती लिख सकते हैं।', 'No staff names on this site yet. Ask Vikram sir to add them. You can still count labourers below.')}</Note>
              </div>
            )}

            <Card className="p-4 mt-4">
              <p className="font-head text-[19px] font-bold">{tr('मज़दूर कितने आए?', 'How many labourers came?')}</p>
              <p className="text-[14px] text-ink-3 font-semibold">{tr('बिना नाम वाले दिहाड़ी मज़दूर', 'Daily labourers without names')}</p>
              <div className="flex items-center justify-between gap-3 mt-3">
                <button
                  type="button"
                  aria-label={tr('एक कम', 'One less')}
                  disabled={!session.online || labour <= 0}
                  onClick={() => changeLabour(labour - 1)}
                  className="press w-16 h-16 rounded-2xl bg-paper-2 flex items-center justify-center disabled:opacity-40"
                >
                  <Minus className="w-8 h-8" strokeWidth={3} />
                </button>
                <input
                  aria-label={tr('मज़दूरों की गिनती', 'Labour count')}
                  inputMode="numeric"
                  value={String(labour)}
                  disabled={!session.online}
                  onChange={(e) => changeLabour(Number(e.target.value.replace(/\D/g, '') || '0'))}
                  className="num w-28 text-center text-[44px] font-extrabold bg-transparent outline-none border-b-2 border-dashed border-ink/20 focus:border-amber"
                />
                <button
                  type="button"
                  aria-label={tr('एक ज़्यादा', 'One more')}
                  disabled={!session.online}
                  onClick={() => changeLabour(labour + 1)}
                  className="press w-16 h-16 rounded-2xl bg-ink text-white flex items-center justify-center disabled:opacity-40"
                >
                  <Plus className="w-8 h-8" strokeWidth={3} />
                </button>
              </div>
              <p className="text-center text-[14px] font-semibold mt-2 min-h-[20px]" aria-live="polite">
                {labourState === 'waiting' || labourState === 'saving' ? (
                  <span className="text-ink-3">{tr('सेव हो रहा है…', 'Saving…')}</span>
                ) : labourState === 'saved' ? (
                  <span className="text-in-dark">{tr('सेव हो गया ✓', 'Saved ✓')}</span>
                ) : null}
              </p>
            </Card>
          </>
        )}
      </div>
      <div className="shrink-0 p-4 pt-2">
        <Btn tone="in" className="w-full" icon={Check} onClick={() => { flushLabour(); app.pop(); }}>
          {left > 0 && workers.length > 0 ? tr(`ठीक है (${left} बाकी)`, `Done (${left} left)`) : tr('हो गया', 'Done')}
        </Btn>
      </div>
    </div>
  );
}
