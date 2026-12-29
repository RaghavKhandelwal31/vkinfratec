import { useCallback, useEffect, useState } from 'react';
import { Fuel, Image as ImageIcon, Package, PackageOpen, RefreshCw } from 'lucide-react';
import { todayIST } from '@shared/money';
import { apiJson } from '../../lib/api';
import { dayLabel, errorText, shiftYmd, uploadPhoto, useSimple } from '../context';
import { Btn, Card, Chip, IconTile, Note, PhotoButton, Spinner, TopBar } from '../kit';
import { cachedSiteWork, litres, machineIcon, material, meter, meterUnitLabel, type FuelEntry, type MachineLog, type MaterialEntry } from './data';

type Item =
  | { kind: 'machine'; date: string; at: number; log: MachineLog; machineType: string }
  | { kind: 'material'; date: string; at: number; entry: MaterialEntry }
  | { kind: 'fuel'; date: string; at: number; entry: FuelEntry };

const DAYS = 7;

export function SiteHistory({ siteId }: { siteId: string }) {
  const app = useSimple();
  const { tr, lang } = app;
  const [items, setItems] = useState<Item[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState<string | null>(null);
  const boot = cachedSiteWork(siteId)?.boot;
  const siteName = boot?.sites.find((s) => s.id === siteId)?.name ?? '';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const today = todayIST();
      const from = shiftYmd(today, -(DAYS - 1));
      const months = [...new Set([from.slice(0, 7), today.slice(0, 7)])];
      const q = (path: string, month: string) => `/api/ops/${path}?siteId=${encodeURIComponent(siteId)}&month=${month}`;
      const results = await Promise.all(
        months.flatMap((mo) => [
          apiJson<{ logs: MachineLog[] }>(q('machine-logs', mo)),
          apiJson<{ entries: MaterialEntry[] }>(q('materials', mo)),
          apiJson<{ entries: FuelEntry[] }>(q('fuel', mo)),
        ])
      );
      const typeOf = new Map((boot?.machines ?? []).map((m) => [m.id, m.machineType]));
      const out: Item[] = [];
      for (const r of results) {
        if ('logs' in r) {
          for (const log of r.logs) out.push({ kind: 'machine', date: log.logDate, at: log.createdAt, log, machineType: typeOf.get(log.machineId) ?? 'other' });
        } else {
          for (const e of r.entries) {
            if ('materialType' in e) out.push({ kind: 'material', date: e.entryDate, at: e.createdAt, entry: e });
            else if (e.entryKind === 'inward') out.push({ kind: 'fuel', date: e.entryDate, at: e.createdAt, entry: e });
          }
        }
      }
      setItems(out.filter((i) => i.date >= from).sort((a, b) => (a.date === b.date ? b.at - a.at : b.date.localeCompare(a.date))));
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [siteId, lang, boot?.machines]);

  useEffect(() => {
    void load();
  }, [load]);

  const addPhoto = async (entryId: string, photo: { blob: Blob; contentType: string; previewUrl: string }) => {
    setUploading(entryId);
    try {
      await uploadPhoto(`/api/ops/materials/${entryId}/photo`, photo.blob, photo.contentType);
      app.showToast(tr('फोटो लग गई ✓', 'Photo added ✓'));
      await load();
    } catch (err) {
      app.showToast(errorText(err, lang), 'warn');
    } finally {
      URL.revokeObjectURL(photo.previewUrl);
      setUploading(null);
    }
  };

  const days = items ? [...new Set(items.map((i) => i.date))] : [];

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <TopBar
        title={tr('पिछला काम', 'Past work')}
        sub={`${siteName}${siteName ? ' • ' : ''}${tr(`पिछले ${DAYS} दिन`, `Last ${DAYS} days`)}`}
        onBack={app.pop}
        right={
          <button type="button" aria-label={tr('ताज़ा करें', 'Refresh')} onClick={() => void load()} className="press w-12 h-12 rounded-full flex items-center justify-center text-ink-2">
            <RefreshCw className={`w-6 h-6 ${loading ? 'animate-spin' : ''}`} />
          </button>
        }
      />
      <div className="flex-1 scroll-area px-4 pb-6">
        {error ? <Note tone="error">{error}</Note> : null}
        {!items && loading ? <Spinner label={tr('ला रहे हैं…', 'Loading…')} /> : null}
        {items && items.length === 0 ? <Note>{tr('पिछले 7 दिन में कुछ नहीं लिखा गया।', 'Nothing was written in the last 7 days.')}</Note> : null}
        {days.map((d) => (
          <section key={d} className="mt-4">
            <h2 className="font-head text-[19px] font-bold px-1 mb-2">
              {d === todayIST() ? tr('आज', 'Today') : d === shiftYmd(todayIST(), -1) ? tr('कल', 'Yesterday') : ''} {dayLabel(d, lang)}
            </h2>
            <Card className="overflow-hidden divide-y divide-line">
              {items!
                .filter((i) => i.date === d)
                .map((i) => (
                  <HistoryRow key={`${i.kind}-${i.kind === 'machine' ? i.log.id : i.entry.id}`} item={i} uploading={uploading} onAddPhoto={addPhoto} />
                ))}
            </Card>
          </section>
        ))}
        <p className="text-center text-[13px] text-ink-3 font-semibold mt-5">{tr('गलत एंट्री सिर्फ़ विक्रम सर रद्द कर सकते हैं।', 'Only Vikram sir can cancel a wrong entry.')}</p>
      </div>
    </div>
  );
}

function HistoryRow({
  item,
  uploading,
  onAddPhoto,
}: {
  item: Item;
  uploading: string | null;
  onAddPhoto: (entryId: string, photo: { blob: Blob; contentType: string; previewUrl: string }) => void;
}) {
  const app = useSimple();
  const { tr, lang } = app;
  const cancelled = item.kind === 'machine' ? item.log.cancelledAt : item.entry.cancelledAt;
  let Icon = Fuel;
  let color = '#B45309';
  let title = '';
  let detail = '';
  let extra: string[] = [];
  let by = '';
  if (item.kind === 'machine') {
    const l = item.log;
    Icon = machineIcon(item.machineType);
    color = '#C2410C';
    title = l.machineName;
    const unit = meterUnitLabel(l.meterUnit, lang);
    detail = l.isStopped
      ? tr(`बंद रही${l.stopReason ? `: ${l.stopReason}` : ''}`, `Stopped${l.stopReason ? `: ${l.stopReason}` : ''}`)
      : l.hasMeter && l.openingTenths !== null && l.closingTenths !== null
        ? tr(`चली ${meter(l.workingTenths)} ${unit} (${meter(l.openingTenths)} → ${meter(l.closingTenths)})`, `Ran ${meter(l.workingTenths)} ${unit} (${meter(l.openingTenths)} → ${meter(l.closingTenths)})`)
        : tr('चली', 'Ran');
    if (l.dieselMl) extra.push(`${tr('डीज़ल', 'Diesel')} ${litres(l.dieselMl)} ${tr('ली.', 'L')} • ${l.fuelSupplierId ? tr('पंप पर', 'at pump') : tr('बैरल से', 'from barrel')}`);
    if (l.workNote) extra.push(l.workNote);
    by = l.supervisorName;
  } else if (item.kind === 'material') {
    const e = item.entry;
    const m = material(e.materialType);
    Icon = e.direction === 'in' ? Package : PackageOpen;
    color = m.color;
    title = `${lang === 'hi' ? m.hi : m.en} ${e.direction === 'in' ? tr('आया', 'arrived') : tr('लगा', 'used')}`;
    detail = `${e.qtyNum.toLocaleString('en-IN')} ${lang === 'hi' ? m.unitHi : m.unitEn}${e.usageKind ? ` • ${e.usageKind === 'concrete' ? tr('ढलाई', 'concrete') : tr('रिपेयरिंग', 'repair')}` : ''}`;
    extra = [e.challanNo ? `${tr('पर्ची', 'Slip')} ${e.challanNo}` : '', e.partyName, e.vehicleNo, e.remark].filter(Boolean);
    by = e.supervisorName;
  } else {
    const e = item.entry;
    title = e.fuelType === 'diesel' ? tr('डीज़ल आया', 'Diesel arrived') : tr('पेट्रोल आया', 'Petrol arrived');
    detail = `${litres(e.qtyMl)} ${tr('लीटर', 'L')} • ${e.supplierName ?? tr('नकद / पंप नहीं', 'cash / no pump')}`;
    extra = [e.note].filter(Boolean);
    by = e.supervisorName;
  }

  return (
    <div className="flex items-start gap-3 px-4 py-3.5 bg-white">
      <IconTile Icon={Icon} color={color} size={44} />
      <div className="flex-1 min-w-0">
        <p className={`text-[17px] font-bold leading-snug ${cancelled ? 'line-through text-ink-3' : ''}`}>{title}</p>
        <p className="text-[15px] font-semibold text-ink-2 leading-snug">{detail}</p>
        {extra.map((x) => (
          <p key={x} className="text-[14px] text-ink-3 font-semibold leading-snug">
            {x}
          </p>
        ))}
        <p className="text-[13px] text-ink-3 font-semibold mt-0.5">{by}</p>
        {cancelled ? (
          <span className="inline-block mt-1.5">
            <Chip tone="out">{tr('रद्द', 'Cancelled')}</Chip>
          </span>
        ) : null}
        {item.kind === 'material' && !cancelled ? (
          item.entry.photoKey ? (
            <button
              type="button"
              onClick={() => app.openSheet({ kind: 'photo', url: `/api/ops/materials/${item.entry.id}/photo`, title: tr('पर्ची की फोटो', 'Slip photo') })}
              className="press mt-2 inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl bg-info-soft text-info text-[15px] font-bold"
            >
              <ImageIcon className="w-5 h-5" />
              {tr('फोटो देखें', 'See photo')}
            </button>
          ) : item.entry.direction === 'in' ? (
            <div className="mt-2 max-w-[240px]">
              {uploading === item.entry.id ? (
                <Btn tone="amber" size="sm" busy>
                  {tr('फोटो जा रही है…', 'Sending photo…')}
                </Btn>
              ) : (
                <PhotoButton tone="white" label={tr('पर्ची की फोटो लगाएं', 'Add slip photo')} onPhoto={(p) => onAddPhoto(item.entry.id, p)} />
              )}
            </div>
          ) : null
        ) : null}
      </div>
    </div>
  );
}
