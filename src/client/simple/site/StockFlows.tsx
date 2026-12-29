import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Building, CalendarDays, Camera, Check, Fuel, Hash, Image as ImageIcon, Package, PackageOpen, Pencil, Truck } from 'lucide-react';
import { todayIST } from '@shared/money';
import { apiJson } from '../../lib/api';
import { dayLabel, errorText, newRequestKey, shiftYmd, uploadPhoto, useBackHandler, useSimple, vibrate } from '../context';
import { Btn, Busy, Chip, IconTile, Keypad, Note, PhotoButton, ReceiptSlip, Seg, Spinner, StepBar, SuccessMark, TopBar, scaled, typeNumber } from '../kit';
import { litres, material, MATERIALS, useSiteWork, type MaterialType } from './data';

function DateChoice({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { tr } = useSimple();
  const today = todayIST();
  return (
    <>
      <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('किस दिन?', 'Which day?')}</p>
      <Seg
        value={value}
        onChange={onChange}
        options={[
          { value: today, label: tr('आज', 'Today') },
          { value: shiftYmd(today, -1), label: tr('कल', 'Yesterday') },
          { value: shiftYmd(today, -2), label: tr('परसों', 'Day before') },
        ]}
      />
    </>
  );
}

/** Diesel or petrol delivered into the site's barrel */
export function FuelInFlow({ siteId }: { siteId: string }) {
  const app = useSimple();
  const { tr, lang, session } = app;
  const { data, reload } = useSiteWork(siteId);
  const pumps = (data?.boot.suppliers ?? []).filter((s) => s.isActive);
  const [step, setStep] = useState<'litres' | 'from' | 'confirm' | 'done'>('litres');
  const [fuelType, setFuelType] = useState<'diesel' | 'petrol'>('diesel');
  const [typed, setTyped] = useState('');
  const [pumpId, setPumpId] = useState<string | null>(null);
  const [pumpChosen, setPumpChosen] = useState(false);
  const [note, setNote] = useState('');
  const [entryDate, setEntryDate] = useState(todayIST());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const requestKey = useRef<string | null>(null);
  const qtyMl = scaled(typed, 1000) ?? 0;
  const order = ['litres', 'from', 'confirm'] as const;
  const index = Math.max(0, order.indexOf(step as (typeof order)[number]));
  const stockMl = data?.boot.fuelBalances.find((b) => b.fuelType === fuelType)?.balanceMl ?? 0;
  const pumpName = pumpId ? pumps.find((p) => p.id === pumpId)?.name ?? '' : tr('नकद में लिया / पंप नहीं', 'Bought for cash / no pump');

  const go = (s: typeof step) => {
    if (s !== 'confirm') requestKey.current = null;
    setError('');
    setStep(s);
  };
  const backStep = () => {
    if (step === 'litres' || step === 'done') return false;
    go(order[Math.max(0, index - 1)]!);
    return true;
  };
  useBackHandler(backStep);

  const save = async () => {
    setSaving(true);
    setError('');
    requestKey.current ??= newRequestKey();
    try {
      await apiJson('/api/ops/fuel', {
        method: 'POST',
        headers: { 'Idempotency-Key': requestKey.current },
        body: JSON.stringify({ siteId, supplierId: pumpId, entryDate, fuelType, entryKind: 'inward', qtyMl, note: note.trim().slice(0, 250) }),
      });
      vibrate(30);
      setStep('done');
      void reload();
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setSaving(false);
    }
  };

  const fuelName = fuelType === 'diesel' ? tr('डीज़ल', 'Diesel') : tr('पेट्रोल', 'Petrol');

  if (step === 'done') {
    return (
      <Done
        title={tr('सेव हो गया!', 'Saved!')}
        line={`${fuelName} ${litres(qtyMl)} ${tr('लीटर आया', 'litres received')}`}
        sub={tr('बैरल का स्टॉक बढ़ गया', 'The barrel stock went up')}
      />
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <div className="h-1.5 shrink-0 bg-amber" />
      <TopBar title={tr('डीज़ल आया', 'Diesel arrived')} sub={tr(`कदम ${index + 1} / 3`, `Step ${index + 1} of 3`)} onBack={() => (backStep() ? undefined : app.pop())} />
      <StepBar count={3} index={index} tone="amber" />
      {step === 'litres' ? (
        <>
          <div className="flex-1 scroll-area px-4">
            <Seg
              value={fuelType}
              onChange={setFuelType}
              options={[
                { value: 'diesel', label: tr('डीज़ल', 'Diesel'), Icon: Fuel },
                { value: 'petrol', label: tr('पेट्रोल', 'Petrol'), Icon: Fuel },
              ]}
            />
            <p className="font-head text-[22px] font-bold text-ink-2 mt-4">{tr('कितने लीटर आए?', 'How many litres came?')}</p>
            <div className="bg-white rounded-[22px] border border-line mt-2 px-4 py-3" aria-live="polite">
              <p className={`num text-[48px] font-extrabold leading-tight ${typed ? 'text-ink' : 'text-ink/25'}`}>
                {typed || '0'} <span className="text-[20px] text-ink-3">{tr('लीटर', 'L')}</span>
              </p>
              <p className="text-[14px] font-semibold text-ink-3">{tr(`बैरल में अभी: ${litres(stockMl)} लीटर`, `In the barrel now: ${litres(stockMl)} L`)}</p>
            </div>
            <div className="h-3" />
          </div>
          <div className="shrink-0">
            <Keypad extra="." onDigit={(d) => setTyped((v) => typeNumber(v, d, { decimals: 2, maxLength: 5 }))} onDelete={() => setTyped((v) => v.slice(0, -1))} />
            <div className="px-3 pb-3 bg-paper-2">
              <Btn tone="ink" className="w-full" icon={ArrowRight} disabled={!qtyMl} onClick={() => go('from')}>
                {tr('आगे', 'Next')}
              </Btn>
            </div>
          </div>
        </>
      ) : null}
      {step === 'from' ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('कहाँ से आया?', 'Where did it come from?')}</p>
            {!data ? (
              <Spinner />
            ) : (
              <div className="grid gap-2" role="radiogroup">
                {[...pumps.map((p) => ({ id: p.id as string | null, name: p.name })), { id: null, name: tr('नकद में लिया / पंप नहीं', 'Bought for cash / no pump') }].map((p) => {
                  const on = pumpChosen && pumpId === p.id;
                  return (
                    <button
                      key={p.id ?? 'cash'}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => {
                        setPumpId(p.id);
                        setPumpChosen(true);
                      }}
                      className={`press min-h-[60px] rounded-2xl border-2 px-4 text-left text-[18px] font-bold flex items-center gap-3 ${on ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}
                    >
                      <Fuel className="w-6 h-6 shrink-0" />
                      {p.name}
                    </button>
                  );
                })}
              </div>
            )}
            <label className="block mt-4">
              <span className="text-[15px] font-bold text-ink-3">{tr('बिल नंबर / गाड़ी नंबर (ज़रूरी नहीं)', 'Bill or vehicle number (optional)')}</span>
              <input
                value={note}
                maxLength={250}
                onChange={(e) => setNote(e.target.value)}
                className="mt-2 w-full min-h-[56px] bg-white border-2 border-line focus:border-amber rounded-2xl px-4 text-[17px] font-semibold outline-none"
              />
            </label>
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone="ink" className="w-full" icon={ArrowRight} disabled={!pumpChosen} onClick={() => go('confirm')}>
              {tr('आगे', 'Next')}
            </Btn>
          </div>
        </>
      ) : null}
      {step === 'confirm' ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('एक बार देख लें', 'Please check once')}</p>
            <ReceiptSlip
              tone="amber"
              label={tr(`${fuelName} आया`, `${fuelName} received`)}
              big={`${litres(qtyMl)} ${tr('लीटर', 'L')}`}
              rows={[
                { k: tr('कहाँ से', 'From'), v: pumpName, Icon: Fuel, onEdit: () => go('from') },
                { k: tr('तारीख', 'Date'), v: dayLabel(entryDate, lang), Icon: CalendarDays },
                ...(note.trim() ? [{ k: tr('नोट', 'Note'), v: note.trim(), Icon: Pencil, onEdit: () => go('from') }] : []),
              ]}
            />
            <DateChoice
              value={entryDate}
              onChange={(d) => {
                // A different day is a different entry: never let a retry key reuse the old one
                requestKey.current = null;
                setEntryDate(d);
              }}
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

/** Cement or metal that arrived ("in") or was used ("out") */
export function MaterialFlow({ siteId, direction }: { siteId: string; direction: 'in' | 'out' }) {
  const app = useSimple();
  const { tr, lang, session } = app;
  const { data, reload } = useSiteWork(siteId);
  const isIn = direction === 'in';
  const [step, setStep] = useState<'what' | 'qty' | 'details' | 'confirm' | 'done'>('what');
  const [type, setType] = useState<MaterialType | null>(null);
  const [typed, setTyped] = useState('');
  const [usage, setUsage] = useState<'concrete' | 'repair'>('concrete');
  const [challan, setChallan] = useState('');
  const [party, setParty] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [remark, setRemark] = useState('');
  const [photo, setPhoto] = useState<{ blob: Blob; contentType: string; previewUrl: string } | null>(null);
  const [entryDate, setEntryDate] = useState(todayIST());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ duplicateChallan: boolean; photoFailed: boolean } | null>(null);
  const requestKey = useRef<string | null>(null);
  const autoNext = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(autoNext.current), []);
  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.previewUrl) : undefined), [photo]);

  const order = ['what', 'qty', 'details', 'confirm'] as const;
  const index = Math.max(0, order.indexOf(step as (typeof order)[number]));
  const m = type ? material(type) : null;
  const qty = Number(typed || '0');
  const unit = m ? (lang === 'hi' ? m.unitHi : m.unitEn) : '';
  const balance = type ? (data?.boot.materialBalances.find((b) => b.materialType === type)?.balanceQty ?? 0) : 0;
  const title = isIn ? tr('माल आया', 'Material arrived') : tr('माल लगा', 'Material used');

  const go = (s: typeof step) => {
    if (s !== 'confirm') requestKey.current = null;
    setError('');
    setStep(s);
  };
  const backStep = () => {
    if (step === 'what' || step === 'done') return false;
    go(order[Math.max(0, index - 1)]!);
    return true;
  };
  useBackHandler(backStep);

  const save = async () => {
    if (!type) return;
    setSaving(true);
    setError('');
    requestKey.current ??= newRequestKey();
    try {
      const res = await apiJson<{ entry: { id: string }; duplicateChallan?: boolean }>('/api/ops/materials', {
        method: 'POST',
        headers: { 'Idempotency-Key': requestKey.current },
        body: JSON.stringify({
          siteId,
          entryDate,
          materialType: type,
          direction,
          qtyNum: qty,
          usageKind: !isIn && type === 'cement' ? usage : null,
          challanNo: isIn ? challan.trim().slice(0, 60) : '',
          partyName: isIn ? party.trim().slice(0, 100) : '',
          vehicleNo: isIn ? vehicle.trim().slice(0, 40) : '',
          remark: remark.trim().slice(0, 250),
        }),
      });
      let photoFailed = false;
      if (photo && res.entry?.id) {
        try {
          await uploadPhoto(`/api/ops/materials/${res.entry.id}/photo`, photo.blob, photo.contentType);
        } catch {
          photoFailed = true;
        }
      }
      vibrate(30);
      setResult({ duplicateChallan: Boolean(res.duplicateChallan), photoFailed });
      setStep('done');
      void reload();
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setSaving(false);
    }
  };

  if (step === 'done' && m) {
    return (
      <Done
        title={tr('सेव हो गया!', 'Saved!')}
        line={`${lang === 'hi' ? m.hi : m.en} ${qty.toLocaleString('en-IN')} ${unit} ${isIn ? tr('आया', 'arrived') : tr('लगा', 'used')}`}
        notes={[
          ...(result?.duplicateChallan ? [tr('यह पर्ची नंबर पहले भी लिखा जा चुका है। विक्रम सर देख लेंगे।', 'This slip number was written before. Vikram sir will check.')] : []),
          ...(result?.photoFailed ? [tr('एंट्री सेव हो गई, पर फोटो नहीं गई। "पिछला काम" में जाकर फोटो फिर से लगा सकते हैं।', 'The entry was saved but the photo did not go. You can add it again from "See past work".')] : []),
        ]}
      />
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <div className={`h-1.5 shrink-0 ${isIn ? 'bg-in' : 'bg-out'}`} />
      <TopBar title={title} sub={tr(`कदम ${index + 1} / 4`, `Step ${index + 1} of 4`)} onBack={() => (backStep() ? undefined : app.pop())} helpTopic="material" />
      <StepBar count={4} index={index} tone={isIn ? 'in' : 'out'} />
      {step === 'what' ? (
        <div className="flex-1 scroll-area px-4 pb-4">
          <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{isIn ? tr('क्या आया?', 'What arrived?') : tr('क्या लगा?', 'What was used?')}</p>
          <div className="grid grid-cols-2 gap-3">
            {MATERIALS.map((x) => {
              const on = type === x.id;
              const bal = data?.boot.materialBalances.find((b) => b.materialType === x.id)?.balanceQty ?? 0;
              return (
                <button
                  key={x.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    vibrate(10);
                    // A number typed for another material (bags vs CFT) must not carry over
                    if (type !== x.id) setTyped('');
                    setType(x.id);
                    window.clearTimeout(autoNext.current);
                    autoNext.current = window.setTimeout(() => go('qty'), 220);
                  }}
                  className={`press min-h-[124px] rounded-[22px] border-2 bg-white flex flex-col items-center justify-center gap-2 px-2 py-3 ${on ? 'border-amber ring-4 ring-amber/30' : 'border-line'}`}
                >
                  <IconTile Icon={isIn ? Package : PackageOpen} color={x.color} size={52} />
                  <span className="font-head text-[18px] font-bold leading-tight text-center">{lang === 'hi' ? x.hi : x.en}</span>
                  <span className="text-[13px] font-semibold text-ink-3">
                    {tr('बचा', 'Left')}: {bal.toLocaleString('en-IN')} {lang === 'hi' ? x.unitHi : x.unitEn}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {step === 'qty' && m ? (
        <>
          <div className="flex-1 scroll-area px-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1">{tr(`कितना ${lang === 'hi' ? m.hi : m.en}?`, `How much ${m.en}?`)}</p>
            <div className="bg-white rounded-[22px] border border-line mt-2 px-4 py-3" aria-live="polite">
              <p className={`num text-[48px] font-extrabold leading-tight ${typed ? 'text-ink' : 'text-ink/25'}`}>
                {typed ? qty.toLocaleString('en-IN') : '0'} <span className="text-[20px] text-ink-3">{unit}</span>
              </p>
              <p className="text-[14px] font-semibold text-ink-3">{tr(`साइट पर अभी: ${balance.toLocaleString('en-IN')} ${unit}`, `On site now: ${balance.toLocaleString('en-IN')} ${unit}`)}</p>
            </div>
            {!isIn && qty > balance ? (
              <div className="mt-2">
                <Note tone="warn">{tr('जितना बचा है उससे ज़्यादा लिखा है। कुछ आया हुआ माल लिखना छूट गया हो तो पहले "माल आया" में लिखें।', 'This is more than what is left. If a delivery was not written, add it in "Material arrived" first.')}</Note>
              </div>
            ) : null}
            <div className="h-3" />
          </div>
          <div className="shrink-0">
            <Keypad extra="" onDigit={(d) => setTyped((v) => typeNumber(v, d, { decimals: 0, maxLength: 6 }))} onDelete={() => setTyped((v) => v.slice(0, -1))} />
            <div className="px-3 pb-3 bg-paper-2">
              <Btn tone="ink" className="w-full" icon={ArrowRight} disabled={qty <= 0} onClick={() => go('details')}>
                {tr('आगे', 'Next')}
              </Btn>
            </div>
          </div>
        </>
      ) : null}
      {step === 'details' && m ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            {isIn ? (
              <>
                <p className="font-head text-[22px] font-bold text-ink-2 mt-1">{tr('पर्ची / चालान की फोटो', 'Photo of the slip / challan')}</p>
                <div className="bg-white rounded-[22px] border border-line mt-3 p-5 flex flex-col items-center text-center">
                  {photo ? (
                    <div className="flex items-center gap-4 w-full anim-pop">
                      <img src={photo.previewUrl} alt={tr('पर्ची की फोटो', 'Slip photo')} className="w-[84px] h-[104px] object-cover rounded-xl shadow-md" />
                      <div className="text-left flex-1">
                        <p className="flex items-center gap-1.5 text-[18px] font-bold text-in">
                          <Check className="w-6 h-6" strokeWidth={3} />
                          {tr('फोटो लग गई', 'Photo added')}
                        </p>
                        <div className="mt-2">
                          <PhotoButton tone="white" label={tr('दोबारा खींचें', 'Take again')} onPhoto={setPhoto} />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <PhotoButton big label={tr('फोटो खींचें', 'Take photo')} onPhoto={setPhoto} />
                  )}
                </div>
                <div className="grid gap-3 mt-4">
                  <TextField label={tr('पर्ची / चालान नंबर', 'Slip / challan no.')} value={challan} onChange={setChallan} max={60} />
                  <TextField label={tr('किसने भेजा (पार्टी)', 'Sent by (party)')} value={party} onChange={setParty} max={100} />
                  <TextField label={tr('गाड़ी नंबर', 'Vehicle no.')} value={vehicle} onChange={setVehicle} max={40} />
                </div>
                <p className="text-[13px] text-ink-3 font-semibold mt-2">{tr('ये सब ज़रूरी नहीं, पर फोटो से विक्रम सर को मिलान में आसानी होती है।', 'These are optional, but the photo helps Vikram sir check.')}</p>
              </>
            ) : (
              <>
                {type === 'cement' ? (
                  <>
                    <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('किस काम में लगा?', 'Used for what?')}</p>
                    <Seg
                      value={usage}
                      onChange={setUsage}
                      options={[
                        { value: 'concrete', label: tr('ढलाई / काम', 'Concrete / work') },
                        { value: 'repair', label: tr('रिपेयरिंग', 'Repair') },
                      ]}
                    />
                  </>
                ) : (
                  <p className="font-head text-[22px] font-bold text-ink-2 mt-1">{tr('कुछ लिखना है?', 'Anything to note?')}</p>
                )}
              </>
            )}
            <div className="mt-4">
              <TextField label={tr('नोट (ज़रूरी नहीं)', 'Note (optional)')} value={remark} onChange={setRemark} max={250} />
            </div>
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone="ink" className="w-full" icon={ArrowRight} onClick={() => go('confirm')}>
              {isIn && !photo ? tr('फोटो के बिना आगे', 'Next without photo') : tr('आगे', 'Next')}
            </Btn>
          </div>
        </>
      ) : null}
      {step === 'confirm' && m ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('एक बार देख लें', 'Please check once')}</p>
            <ReceiptSlip
              tone={isIn ? 'in' : 'out'}
              label={`${lang === 'hi' ? m.hi : m.en} ${isIn ? tr('आया', 'arrived') : tr('लगा', 'used')}`}
              big={`${qty.toLocaleString('en-IN')} ${unit}`}
              rows={[
                ...(isIn
                  ? [
                      { k: tr('फोटो', 'Photo'), v: photo ? <Chip tone="in" icon={Check}>{tr('लगी है', 'Added')}</Chip> : <Chip tone="amber" icon={ImageIcon}>{tr('नहीं लगी', 'Not added')}</Chip>, Icon: Camera, onEdit: () => go('details') },
                      ...(challan.trim() ? [{ k: tr('पर्ची नं.', 'Slip no.'), v: challan.trim(), Icon: Hash, onEdit: () => go('details') }] : []),
                      ...(party.trim() ? [{ k: tr('पार्टी', 'Party'), v: party.trim(), Icon: Building, onEdit: () => go('details') }] : []),
                      ...(vehicle.trim() ? [{ k: tr('गाड़ी', 'Vehicle'), v: vehicle.trim(), Icon: Truck, onEdit: () => go('details') }] : []),
                    ]
                  : type === 'cement'
                    ? [{ k: tr('काम', 'Use'), v: usage === 'concrete' ? tr('ढलाई / काम', 'Concrete / work') : tr('रिपेयरिंग', 'Repair'), Icon: Package, onEdit: () => go('details') }]
                    : []),
                { k: tr('तारीख', 'Date'), v: dayLabel(entryDate, lang), Icon: CalendarDays },
                ...(remark.trim() ? [{ k: tr('नोट', 'Note'), v: remark.trim(), Icon: Pencil, onEdit: () => go('details') }] : []),
              ]}
            />
            <DateChoice
              value={entryDate}
              onChange={(d) => {
                // A different day is a different entry: never let a retry key reuse the old one
                requestKey.current = null;
                setEntryDate(d);
              }}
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

function TextField({ label, value, onChange, max }: { label: string; value: string; onChange: (v: string) => void; max: number }) {
  return (
    <label className="block">
      <span className="text-[15px] font-bold text-ink-3">{label}</span>
      <input
        value={value}
        maxLength={max}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 w-full min-h-[56px] bg-white border-2 border-line focus:border-amber rounded-2xl px-4 text-[17px] font-semibold outline-none"
      />
    </label>
  );
}

function Done({ title, line, sub, notes = [] }: { title: string; line: string; sub?: string; notes?: string[] }) {
  const app = useSimple();
  const { tr } = app;
  return (
    <div className="flex-1 flex flex-col paper anim-screen">
      <div className="flex-1 scroll-area flex flex-col items-center justify-center px-6 text-center">
        <SuccessMark />
        <h1 className="font-head text-[30px] font-extrabold mt-6 leading-tight">{title}</h1>
        <p className="text-[19px] font-bold mt-1">{line}</p>
        {sub ? <p className="text-[15px] text-ink-3 font-semibold mt-1">{sub}</p> : null}
        <div className="mt-4 w-full max-w-sm space-y-2 text-left">
          {notes.map((n) => (
            <Note key={n} tone="warn">
              {n}
            </Note>
          ))}
        </div>
      </div>
      <div className="p-4 shrink-0">
        <Btn tone="white" className="w-full" onClick={app.pop}>
          {tr('साइट काम पर जाएं', 'Back to site work')}
        </Btn>
      </div>
    </div>
  );
}
