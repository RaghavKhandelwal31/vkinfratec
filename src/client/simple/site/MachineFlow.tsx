import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CalendarDays, Check, Fuel, Gauge, Pause, Pencil, Play, RotateCcw, Tractor } from 'lucide-react';
import { todayIST } from '@shared/money';
import { apiJson } from '../../lib/api';
import { dayLabel, errorText, newRequestKey, shiftYmd, useBackHandler, useSimple, vibrate } from '../context';
import { Btn, Busy, Chip, IconTile, Keypad, Note, ReceiptSlip, Seg, Spinner, StepBar, SuccessMark, TopBar, typeNumber, scaled } from '../kit';
import { litres, machineIcon, meter, meterUnitLabel, useSiteWork, type MachineLog } from './data';

type Step = 'ran' | 'reason' | 'meter' | 'diesel' | 'work' | 'confirm' | 'done';

const WORK_HINTS: Record<string, Array<[string, string]>> = {
  jcb: [['खुदाई', 'Digging'], ['लोडिंग', 'Loading'], ['लेवलिंग', 'Levelling'], ['नाली खुदाई', 'Drain digging']],
  excavator: [['खुदाई', 'Digging'], ['लोडिंग', 'Loading'], ['तोड़ाई', 'Breaking']],
  hyva: [['मुरुम ढुलाई', 'Murum trips'], ['मिट्टी ढुलाई', 'Soil trips'], ['गिट्टी ढुलाई', 'Metal trips']],
  tractor: [['पानी', 'Water'], ['ढुलाई', 'Carrying'], ['मिट्टी ढुलाई', 'Soil trips']],
  generator: [['लाइट', 'Lights'], ['मशीन चलाई', 'Ran machines']],
  ajax: [['ढलाई', 'Concrete pour'], ['मसाला बनाया', 'Mixed mortar']],
  vibrator: [['ढलाई', 'Concrete pour']],
};

const STOP_REASONS: Array<[string, string]> = [
  ['खराब है', 'Broken'],
  ['ऑपरेटर नहीं आया', 'No operator'],
  ['काम नहीं था', 'No work'],
  ['बारिश', 'Rain'],
  ['डीज़ल नहीं था', 'No diesel'],
];

export function MachineFlow({ siteId, machineId }: { siteId: string; machineId: string }) {
  const app = useSimple();
  const { tr, lang, session } = app;
  const { data, reload } = useSiteWork(siteId);
  const machine = data?.boot.machines.find((m) => m.id === machineId) ?? null;
  const pumps = (data?.boot.suppliers ?? []).filter((s) => s.isActive);
  const today = todayIST();

  const [step, setStep] = useState<Step>('ran');
  const [ran, setRan] = useState<boolean | null>(null);
  const [reason, setReason] = useState('');
  const [reasonOther, setReasonOther] = useState('');
  const [editOpening, setEditOpening] = useState(false);
  const [meterReset, setMeterReset] = useState(false);
  const [opening, setOpening] = useState('');
  const [closing, setClosing] = useState('');
  const [field, setField] = useState<'opening' | 'closing'>('closing');
  const [dieselOn, setDieselOn] = useState<boolean | null>(null);
  const [litresTyped, setLitresTyped] = useState('');
  const [source, setSource] = useState<'barrel' | 'pump'>('barrel');
  const [pumpId, setPumpId] = useState<string | null>(null);
  const [workNote, setWorkNote] = useState('');
  const [logDate, setLogDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<MachineLog | null>(null);
  const requestKey = useRef<string | null>(null);

  useEffect(() => {
    if (!pumpId && pumps.length) setPumpId(pumps[0]!.id);
  }, [pumps, pumpId]);

  const hasMeter = Boolean(machine?.hasMeter);
  const last = machine?.lastClosingTenths ?? null;
  const needOpening = last === null || editOpening || meterReset;
  const openingTenths = needOpening ? scaled(opening, 10) : last;
  const closingTenths = scaled(closing, 10);
  const lowerThanOpening = openingTenths !== null && closingTenths !== null && closingTenths < openingTenths;
  const workedTenths = openingTenths !== null && closingTenths !== null && closingTenths >= openingTenths ? closingTenths - openingTenths : null;
  const dieselMl = dieselOn ? scaled(litresTyped, 1000) : 0;
  const unit = machine ? meterUnitLabel(machine.meterUnit, lang) : '';

  const path: Step[] = useMemo(
    () => (ran === false ? ['ran', 'reason', 'confirm'] : ['ran', ...(hasMeter ? (['meter'] as Step[]) : []), 'diesel', 'work', 'confirm']),
    [ran, hasMeter]
  );
  const stepIndex = Math.max(0, path.indexOf(step));

  const go = (next: Step) => {
    if (next !== 'confirm') requestKey.current = null;
    setError('');
    setStep(next);
  };
  const backStep = () => {
    if (step === 'ran' || step === 'done') return false;
    go(path[Math.max(0, stepIndex - 1)]!);
    return true;
  };
  useBackHandler(backStep);

  if (!machine) {
    return (
      <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
        <TopBar title={tr('मशीन', 'Machine')} onBack={app.pop} />
        <div className="px-4">{data ? <Note tone="warn">{tr('यह मशीन नहीं मिली।', 'This machine was not found.')}</Note> : <Spinner />}</div>
      </div>
    );
  }

  const todayLog = data?.todayLogs.find((l) => l.machineId === machine.id) ?? null;
  const todayLogText = (log: MachineLog) =>
    log.isStopped
      ? tr('बंद रही', 'stayed off')
      : [
          log.hasMeter ? `${tr('चली', 'ran')} ${meter(log.workingTenths)} ${meterUnitLabel(log.meterUnit, lang)}` : tr('चली', 'ran'),
          log.dieselMl ? `${tr('डीज़ल', 'diesel')} ${litres(log.dieselMl)} ${tr('ली.', 'L')}` : '',
        ]
          .filter(Boolean)
          .join(', ');
  const meterOk = closingTenths !== null && openingTenths !== null && (meterReset || !lowerThanOpening);
  const reasonText = (reason === 'other' ? reasonOther.trim() : reason).slice(0, 200);
  const Icon = machineIcon(machine.machineType);
  const hints = WORK_HINTS[machine.machineType] ?? [['काम किया', 'Worked']];

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    requestKey.current ??= newRequestKey();
    const body = {
      siteId,
      machineId,
      logDate,
      isStopped: ran === false,
      stopReason: ran === false ? reasonText : '',
      ...(ran && hasMeter
        ? { openingTenths: needOpening ? openingTenths : null, closingTenths, meterOverride: meterReset }
        : {}),
      dieselMl: ran && dieselOn ? (dieselMl ?? 0) : 0,
      fuelSupplierId: ran && dieselOn && source === 'pump' ? pumpId : null,
      workNote: ran ? workNote.trim().slice(0, 250) : '',
    };
    try {
      const res = await apiJson<{ log: MachineLog }>('/api/ops/machine-logs', {
        method: 'POST',
        headers: { 'Idempotency-Key': requestKey.current },
        body: JSON.stringify(body),
      });
      setSaved(res.log);
      setStep('done');
      vibrate(30);
      void reload();
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setSaving(false);
    }
  };

  if (step === 'done') {
    const others = (data?.boot.machines ?? []).filter((m) => m.isActive && m.id !== machine.id && !data?.todayLogs.some((l) => l.machineId === m.id));
    const next = logDate === today ? others[0] : undefined;
    return (
      <div className="flex-1 flex flex-col paper anim-screen">
        <div className="flex-1 scroll-area flex flex-col items-center justify-center px-6 text-center">
          <SuccessMark />
          <h1 className="font-head text-[30px] font-extrabold mt-6 leading-tight">{tr('सेव हो गया!', 'Saved!')}</h1>
          <p className="text-[19px] font-bold mt-1">{machine.name}</p>
          <p className="text-[16px] font-semibold text-ink-2 mt-1">
            {ran === false
              ? tr(`बंद रही${reasonText ? `: ${reasonText}` : ''}`, `Stopped${reasonText ? `: ${reasonText}` : ''}`)
              : hasMeter && saved
                ? tr(`चली ${meter(saved.workingTenths ?? workedTenths ?? 0)} ${unit}`, `Ran ${meter(saved.workingTenths ?? workedTenths ?? 0)} ${unit}`)
                : tr('चली', 'Ran')}
            {ran && dieselMl ? ` • ${tr('डीज़ल', 'Diesel')} ${litres(dieselMl)} ${tr('लीटर', 'L')}` : ''}
          </p>
        </div>
        <div className="p-4 grid gap-3 shrink-0">
          {next ? (
            <Btn
              tone="amber"
              icon={ArrowRight}
              onClick={() => {
                app.pop();
                app.push({ name: 'machine', siteId, machineId: next.id });
              }}
            >
              {tr(`अगली मशीन: ${next.name}`, `Next machine: ${next.name}`)}
            </Btn>
          ) : null}
          <Btn tone="white" onClick={app.pop}>
            {tr('साइट काम पर जाएं', 'Back to site work')}
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <TopBar
        title={machine.name}
        sub={tr(`कदम ${stepIndex + 1} / ${path.length}`, `Step ${stepIndex + 1} of ${path.length}`)}
        onBack={() => (backStep() ? undefined : app.pop())}
        helpTopic="machine"
      />
      <StepBar count={path.length} index={stepIndex} tone="amber" />

      {step === 'ran' ? (
        <div className="flex-1 scroll-area px-4 pb-4">
          <div className="flex items-center gap-3 mt-1">
            <IconTile Icon={Icon} color="#C2410C" size={52} />
            <div className="min-w-0">
              <p className="font-head text-[22px] font-bold leading-tight">{tr('आज मशीन चली?', 'Did it run today?')}</p>
              {machine.ownership === 'rented' ? <Chip tone="amber">{tr('किराए की मशीन', 'Rented machine')}</Chip> : null}
            </div>
          </div>
          {todayLog ? (
            <div className="mt-4">
              <Note tone="warn">
                {tr(
                  `आज की एंट्री पहले से लिखी है (${todayLogText(todayLog)})। फिर से लिखेंगे तो दो एंट्री बनेंगी। गलती हो तो विक्रम सर को बताएं।`,
                  `Today's entry is already written (${todayLogText(todayLog)}). Writing again makes a second entry. If it was a mistake, tell Vikram sir.`
                )}
              </Note>
            </div>
          ) : null}
          <div className="grid gap-3 mt-5">
            <button
              type="button"
              onClick={() => {
                vibrate(10);
                setRan(true);
                setField(last === null ? 'opening' : 'closing');
                go(hasMeter ? 'meter' : 'diesel');
              }}
              className="press min-h-[96px] rounded-[24px] bg-in text-white shadow-[0_4px_0_#07432a] flex items-center gap-4 px-5"
            >
              <span className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center">
                <Play className="w-8 h-8" strokeWidth={2.6} />
              </span>
              <span className="font-head text-[26px] font-extrabold">{tr('हाँ, चली', 'Yes, it ran')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                vibrate(10);
                setRan(false);
                go('reason');
              }}
              className="press min-h-[96px] rounded-[24px] bg-white border-2 border-line flex items-center gap-4 px-5"
            >
              <span className="w-14 h-14 rounded-2xl bg-paper-2 flex items-center justify-center">
                <Pause className="w-8 h-8" strokeWidth={2.6} />
              </span>
              <span className="font-head text-[26px] font-extrabold">{tr('नहीं, बंद रही', 'No, it stayed off')}</span>
            </button>
          </div>
        </div>
      ) : null}

      {step === 'reason' ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('क्यों बंद रही?', 'Why was it off?')}</p>
            <div className="grid gap-2" role="radiogroup">
              {[...STOP_REASONS, ['other', 'other'] as [string, string]].map(([hi, en]) => {
                const value = hi === 'other' ? 'other' : tr(hi, en);
                const on = reason === value;
                return (
                  <button
                    key={hi}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setReason(value)}
                    className={`press min-h-[56px] rounded-2xl border-2 px-4 text-left text-[17px] font-bold ${on ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}
                  >
                    {hi === 'other' ? tr('कुछ और', 'Something else') : tr(hi, en)}
                  </button>
                );
              })}
            </div>
            {reason === 'other' ? (
              <textarea
                aria-label={tr('कारण लिखें', 'Write the reason')}
                value={reasonOther}
                maxLength={200}
                onChange={(e) => setReasonOther(e.target.value)}
                rows={2}
                placeholder={tr('कारण लिखें', 'Write the reason')}
                className="mt-3 w-full bg-white border-2 border-line focus:border-amber rounded-2xl px-4 py-3 text-[17px] font-semibold outline-none resize-none"
              />
            ) : null}
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone="ink" className="w-full" icon={ArrowRight} disabled={!reasonText} onClick={() => go('confirm')}>
              {tr('आगे', 'Next')}
            </Btn>
          </div>
        </>
      ) : null}

      {step === 'meter' ? (
        <>
          <div className="flex-1 scroll-area px-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1">{tr('मीटर में कितना लिखा है?', 'What does the meter show?')}</p>
            {!needOpening ? (
              <div className="bg-white rounded-[22px] border border-line mt-2 px-4 py-3">
                <p className="flex items-center gap-2 text-[15px] font-bold text-ink-3">
                  <Gauge className="w-5 h-5" />
                  {tr('सुबह का मीटर (पिछली बार से)', 'Morning reading (from last time)')}
                </p>
                <p className="num text-[30px] font-extrabold mt-0.5">
                  {meter(last!)} <span className="text-[17px] text-ink-3">{unit}</span>
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setEditOpening(true);
                    setOpening(String(last! / 10));
                    setField('opening');
                  }}
                  className="press min-h-[44px] text-[15px] font-bold text-info"
                >
                  {tr('सुबह का मीटर अलग था?', 'Was the morning reading different?')}
                </button>
              </div>
            ) : (
              <MeterBox
                label={meterReset ? tr('नया मीटर सुबह कितने पर था?', 'New meter reading in the morning') : tr('सुबह का मीटर', 'Morning reading')}
                value={opening}
                unit={unit}
                active={field === 'opening'}
                onSelect={() => setField('opening')}
              />
            )}
            <MeterBox
              label={tr('शाम का मीटर (अभी)', 'Evening reading (now)')}
              value={closing}
              unit={unit}
              active={field === 'closing'}
              error={lowerThanOpening && !meterReset}
              onSelect={() => setField('closing')}
            />
            <div className="min-h-[52px] mt-2" aria-live="polite">
              {lowerThanOpening && !meterReset ? (
                <div className="space-y-1">
                  <p className="text-[15px] font-bold text-out">{tr('शाम का मीटर सुबह से कम नहीं हो सकता। मीटर दोबारा देखें।', 'The evening reading cannot be lower than the morning one. Check the meter again.')}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setMeterReset(true);
                      setOpening('');
                      setField('opening');
                    }}
                    className="press min-h-[44px] inline-flex items-center gap-1.5 text-[15px] font-bold text-info"
                  >
                    <RotateCcw className="w-4 h-4" />
                    {tr('मीटर बदला गया / रीसेट हुआ', 'The meter was replaced / reset')}
                  </button>
                </div>
              ) : workedTenths !== null ? (
                <p className="text-[18px] font-bold text-in">
                  {tr('आज चली:', 'Ran today:')} <span className="num">{meter(workedTenths)}</span> {unit}
                </p>
              ) : null}
            </div>
          </div>
          <div className="shrink-0">
            <Keypad
              extra="."
              onDigit={(d) => (field === 'opening' ? setOpening((v) => typeNumber(v, d, { decimals: 1, maxLength: 7 })) : setClosing((v) => typeNumber(v, d, { decimals: 1, maxLength: 7 })))}
              onDelete={() => (field === 'opening' ? setOpening((v) => v.slice(0, -1)) : setClosing((v) => v.slice(0, -1)))}
            />
            <div className="px-3 pb-3 bg-paper-2">
              <Btn tone="ink" className="w-full" icon={ArrowRight} disabled={!meterOk} onClick={() => go('diesel')}>
                {tr('आगे', 'Next')}
              </Btn>
            </div>
          </div>
        </>
      ) : null}

      {step === 'diesel' ? (
        <>
          <div className="flex-1 scroll-area px-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1">{tr('आज डीज़ल डाला?', 'Diesel filled today?')}</p>
            <div className="mt-3">
              <Seg
                value={dieselOn === null ? '' : dieselOn ? 'yes' : 'no'}
                onChange={(v) => setDieselOn(v === 'yes')}
                options={[
                  { value: 'no', label: tr('नहीं डाला', 'No') },
                  { value: 'yes', label: tr('हाँ, डाला', 'Yes'), Icon: Fuel },
                ]}
              />
            </div>
            {dieselOn ? (
              <>
                <div className="bg-white rounded-[22px] border border-line mt-3 px-4 py-3" aria-live="polite">
                  <p className="text-[15px] font-bold text-ink-3">{tr('कितने लीटर?', 'How many litres?')}</p>
                  <p className={`num text-[44px] font-extrabold leading-tight ${litresTyped ? 'text-ink' : 'text-ink/25'}`}>
                    {litresTyped || '0'} <span className="text-[20px] text-ink-3">{tr('लीटर', 'L')}</span>
                  </p>
                </div>
                {pumps.length ? (
                  <>
                    <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('कहाँ से डाला?', 'Where did it come from?')}</p>
                    <Seg
                      value={source}
                      onChange={setSource}
                      options={[
                        { value: 'barrel', label: tr('साइट के बैरल से', 'From site barrel') },
                        { value: 'pump', label: tr('पंप पर सीधे', 'Straight at pump') },
                      ]}
                    />
                    {source === 'pump' && pumps.length > 1 ? (
                      <div className="flex flex-wrap gap-2 mt-3">
                        {pumps.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setPumpId(p.id)}
                            className={`press min-h-[48px] px-4 rounded-2xl border-2 text-[16px] font-bold ${pumpId === p.id ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}
                          >
                            {p.name}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
            <div className="h-3" />
          </div>
          <div className="shrink-0">
            {dieselOn ? <Keypad extra="." onDigit={(d) => setLitresTyped((v) => typeNumber(v, d, { decimals: 2, maxLength: 4 }))} onDelete={() => setLitresTyped((v) => v.slice(0, -1))} /> : null}
            <div className={`px-3 pb-3 ${dieselOn ? 'bg-paper-2' : 'pt-2'}`}>
              <Btn tone="ink" className="w-full" icon={ArrowRight} disabled={dieselOn === null || (dieselOn && !dieselMl) || (dieselOn && source === 'pump' && !pumpId)} onClick={() => go('work')}>
                {tr('आगे', 'Next')}
              </Btn>
            </div>
          </div>
        </>
      ) : null}

      {step === 'work' ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1">{tr('क्या काम हुआ?', 'What work was done?')}</p>
            <p className="text-[14px] text-ink-3 font-semibold">{tr('ज़रूरी नहीं — जैसे: 6 लोड, 10 ट्रिप मुरुम', 'Optional — e.g. 6 loads, 10 trips of murum')}</p>
            <div className="flex flex-wrap gap-2 mt-3">
              {hints.map(([hi, en]) => {
                const v = tr(hi, en);
                return (
                  <button
                    key={hi}
                    type="button"
                    onClick={() => setWorkNote((n) => (n.includes(v) ? n : `${n ? `${n}, ` : ''}${v}`))}
                    className="press min-h-[48px] px-4 rounded-2xl border-2 border-line bg-white text-[16px] font-bold"
                  >
                    + {v}
                  </button>
                );
              })}
            </div>
            <label className="block mt-3">
              <span className="sr-only">{tr('काम', 'Work')}</span>
              <span className="flex items-start gap-2 bg-white border-2 border-line focus-within:border-amber rounded-2xl px-4 py-3">
                <Pencil className="w-5 h-5 text-ink-3 mt-1" aria-hidden />
                <textarea
                  value={workNote}
                  maxLength={250}
                  onChange={(e) => setWorkNote(e.target.value)}
                  rows={3}
                  className="flex-1 bg-transparent text-[17px] font-semibold outline-none resize-none"
                />
              </span>
            </label>
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone="ink" className="w-full" icon={ArrowRight} onClick={() => go('confirm')}>
              {workNote.trim() ? tr('आगे', 'Next') : tr('छोड़ें, आगे', 'Skip, next')}
            </Btn>
          </div>
        </>
      ) : null}

      {step === 'confirm' ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('एक बार देख लें', 'Please check once')}</p>
            <ReceiptSlip
              tone={ran === false ? 'ink' : 'amber'}
              label={machine.name}
              big={
                ran === false
                  ? tr('बंद रही', 'Stayed off')
                  : hasMeter && workedTenths !== null
                    ? `${meter(workedTenths)} ${unit}`
                    : tr('चली', 'Ran')
              }
              bigSub={ran === false ? reasonText : hasMeter ? tr('आज कितनी चली', 'Worked today') : undefined}
              rows={[
                { k: tr('तारीख', 'Date'), v: dayLabel(logDate, lang), Icon: CalendarDays },
                ...(ran && hasMeter && openingTenths !== null && closingTenths !== null
                  ? [{ k: tr('मीटर', 'Meter'), v: `${meter(openingTenths)} → ${meter(closingTenths)}${meterReset ? ` (${tr('नया मीटर', 'new meter')})` : ''}`, Icon: Gauge, onEdit: () => go('meter') }]
                  : []),
                ...(ran
                  ? [
                      {
                        k: tr('डीज़ल', 'Diesel'),
                        v: dieselOn && dieselMl
                          ? `${litres(dieselMl)} ${tr('लीटर', 'L')} • ${source === 'pump' ? `${tr('पंप', 'Pump')}: ${pumps.find((p) => p.id === pumpId)?.name ?? ''}` : tr('बैरल से', 'From barrel')}`
                          : tr('नहीं डाला', 'None'),
                        Icon: Fuel,
                        onEdit: () => go('diesel'),
                      },
                      { k: tr('काम', 'Work'), v: workNote.trim() || '—', Icon: Tractor, onEdit: () => go('work') },
                    ]
                  : [{ k: tr('कारण', 'Reason'), v: reasonText, Icon: Pause, onEdit: () => go('reason') }]),
              ]}
            />
            <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('किस दिन का काम है?', 'Which day is this for?')}</p>
            <Seg
              value={logDate}
              onChange={(d) => {
                // A different day is a different entry: never let a retry key reuse the old one
                requestKey.current = null;
                setLogDate(d);
              }}
              options={[
                { value: today, label: tr('आज', 'Today') },
                { value: shiftYmd(today, -1), label: tr('कल', 'Yesterday') },
                { value: shiftYmd(today, -2), label: tr('परसों', 'Day before') },
              ]}
            />
            {error ? (
              <div className="mt-3">
                <Note tone="error">{error}</Note>
              </div>
            ) : null}
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone="in" className="w-full" icon={saving ? undefined : Check} disabled={saving || !session.online} onClick={() => void save()}>
              {saving ? <Busy text={tr('सेव हो रहा है…', 'Saving…')} /> : session.online ? tr('हाँ, सही है — सेव करें', 'Yes, correct — Save') : tr('नेटवर्क आने पर सेव करें', 'Save when online')}
            </Btn>
          </div>
        </>
      ) : null}
    </div>
  );
}

function MeterBox({ label, value, unit, active, error, onSelect }: { label: string; value: string; unit: string; active: boolean; error?: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={`press w-full text-left bg-white rounded-[22px] border-2 mt-2 px-4 py-3 ${error ? 'border-out' : active ? 'border-amber ring-4 ring-amber/25' : 'border-line'}`}
    >
      <span className="block text-[15px] font-bold text-ink-3">{label}</span>
      <span className={`num block text-[38px] font-extrabold leading-tight ${value ? 'text-ink' : 'text-ink/25'}`}>
        {value || '0'} <span className="text-[18px] text-ink-3">{unit}</span>
        {active ? <span className="inline-block w-[3px] h-[30px] bg-ink/60 ml-1 align-middle animate-pulse" aria-hidden /> : null}
      </span>
    </button>
  );
}
