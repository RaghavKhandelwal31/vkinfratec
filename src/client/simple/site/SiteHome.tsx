import { useEffect, useRef, useState } from 'react';
import { Building2, Check, ChevronRight, CircleDashed, Fuel, History, Package, PackageOpen, RefreshCw, Users } from 'lucide-react';
import { todayIST } from '@shared/money';
import { dayLabel, errorText, useSimple } from '../context';
import { Btn, Card, Chip, IconTile, NetPill, Note, SectionTitle, Spinner, TopBar } from '../kit';
import { litres, machineIcon, MATERIALS, meter, meterUnitLabel, rememberSite, rememberedSite, useSiteWork } from './data';

export function SiteHome() {
  const app = useSimple();
  const { tr, lang, session } = app;
  const userId = session.bootstrap.user.id;
  const [siteId, setSiteId] = useState<string | null>(() => rememberedSite(userId));
  const { data, loading, error, reload } = useSiteWork(siteId);
  // Fresh numbers as soon as the network comes back
  const wasOnline = useRef(session.online);
  useEffect(() => {
    if (session.online && !wasOnline.current) void reload();
    wasOnline.current = session.online;
  }, [session.online, reload]);
  const boot = data?.boot;
  const currentSiteId = boot?.activeSiteId ?? siteId ?? '';
  const sites = (boot?.sites ?? []).filter((s) => s.isActive || s.id === currentSiteId);
  const site = sites.find((s) => s.id === currentSiteId);
  const today = todayIST();

  const pickSite = (id: string) => {
    rememberSite(userId, id);
    setSiteId(id);
  };

  const header = (
    <TopBar
      title={tr('साइट का काम', 'Site work')}
      sub={`${site?.name ?? ''}${site ? ' • ' : ''}${tr('आज', 'Today')}, ${dayLabel(today, lang)}`}
      helpTopic="site"
      right={
        <span className="flex items-center gap-1">
          <NetPill />
          <button type="button" aria-label={tr('ताज़ा करें', 'Refresh')} onClick={() => void reload()} className="press w-12 h-12 rounded-full flex items-center justify-center text-ink-2">
            <RefreshCw className={`w-6 h-6 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </span>
      }
    />
  );

  if (!data) {
    return (
      <div className="flex-1 flex flex-col min-h-0 paper">
        {header}
        <div className="px-4">
          {error ? (
            <div className="space-y-3">
              <Note tone="error">{errorText(error, lang)}</Note>
              <Btn tone="ink" size="md" icon={RefreshCw} className="w-full" onClick={() => void reload()}>
                {tr('फिर से कोशिश करें', 'Try again')}
              </Btn>
            </div>
          ) : (
            <Spinner label={tr('ला रहे हैं…', 'Loading…')} />
          )}
        </div>
      </div>
    );
  }

  if (!site) {
    return (
      <div className="flex-1 flex flex-col min-h-0 paper">
        {header}
        <div className="px-4">
          <Note tone="warn">{tr('आपके नाम पर कोई साइट नहीं है। विक्रम सर से साइट जुड़वाएं।', 'No site is assigned to you. Ask Vikram sir to add one.')}</Note>
        </div>
      </div>
    );
  }

  const workers = (data.attendance?.workers ?? []).filter((w) => w.isActive);
  const marked = workers.filter((w) => w.todayStatus).length;
  const labour = data.attendance?.labourCount.headcount ?? 0;
  const machines = (boot?.machines ?? []).filter((m) => m.isActive);
  const logFor = (machineId: string) => data.todayLogs.find((l) => l.machineId === machineId);
  const diesel = boot?.fuelBalances.find((b) => b.fuelType === 'diesel');
  const petrol = boot?.fuelBalances.find((b) => b.fuelType === 'petrol');
  const stock = MATERIALS.map((m) => ({ m, bal: boot?.materialBalances.find((b) => b.materialType === m.id) })).filter(
    ({ m, bal }) => m.id === 'cement' || (bal && (bal.inQty > 0 || bal.outQty > 0))
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      {header}
      <div className="flex-1 scroll-area px-4 pb-6">
        {!session.online ? (
          <div className="mb-3">
            <Note tone="warn">{tr('साइट का काम लिखने के लिए नेटवर्क चाहिए। नीचे पिछली बार की जानकारी है।', 'Site work needs the network. Below is what was loaded last time.')}</Note>
          </div>
        ) : error ? (
          <div className="mb-3">
            <Note tone="warn">{errorText(error, lang)}</Note>
          </div>
        ) : null}
        {sites.length > 1 ? (
          <div className="flex gap-2 overflow-x-auto scroll-area pb-1 -mx-1 px-1" role="radiogroup" aria-label={tr('साइट चुनें', 'Choose site')}>
            {sites.map((s) => {
              const on = s.id === currentSiteId;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => pickSite(s.id)}
                  className={`press shrink-0 min-h-[48px] px-4 rounded-2xl border-2 flex items-center gap-2 font-head font-bold text-[16px] ${on ? 'bg-ink border-ink text-white' : 'bg-white border-line text-ink-2'}`}
                >
                  <Building2 className="w-5 h-5" />
                  {s.name}
                </button>
              );
            })}
          </div>
        ) : null}

        <SectionTitle>{tr('आज का काम', "Today's work")}</SectionTitle>
        <Card className="overflow-hidden divide-y divide-line">
          <TaskRow
            Icon={Users}
            color="#1C64C8"
            title={tr('हाज़िरी', 'Attendance')}
            sub={
              workers.length === 0
                ? tr(`स्टाफ़ नहीं जुड़ा • मज़दूर: ${labour}`, `No staff added • Labour: ${labour}`)
                : marked === workers.length
                  ? tr(`सबकी लग गई • मज़दूर: ${labour}`, `All marked • Labour: ${labour}`)
                  : tr(`${workers.length} में से ${marked} लगी • मज़दूर: ${labour}`, `${marked} of ${workers.length} marked • Labour: ${labour}`)
            }
            done={workers.length > 0 && marked === workers.length}
            action={tr('लगाएं', 'Mark')}
            onClick={() => app.push({ name: 'attendance', siteId: currentSiteId })}
          />
          {machines.map((m) => {
            const log = logFor(m.id);
            const unit = meterUnitLabel(m.meterUnit, lang);
            const sub = !log
              ? tr('आज का काम अभी नहीं लिखा', 'Not written yet today')
              : log.isStopped
                ? tr(`बंद रही${log.stopReason ? `: ${log.stopReason}` : ''}`, `Stopped${log.stopReason ? `: ${log.stopReason}` : ''}`)
                : [
                    m.hasMeter ? tr(`चली ${meter(log.workingTenths)} ${unit}`, `Ran ${meter(log.workingTenths)} ${unit}`) : tr('चली', 'Ran'),
                    log.dieselMl ? tr(`डीज़ल ${litres(log.dieselMl)} ली.`, `Diesel ${litres(log.dieselMl)} L`) : '',
                  ]
                    .filter(Boolean)
                    .join(' • ');
            return (
              <TaskRow
                key={m.id}
                Icon={machineIcon(m.machineType)}
                color="#C2410C"
                title={m.name}
                badge={m.ownership === 'rented' ? tr('किराए की', 'Rented') : undefined}
                sub={sub}
                done={Boolean(log)}
                action={tr('लिखें', 'Write')}
                onClick={() => app.push({ name: 'machine', siteId: currentSiteId, machineId: m.id })}
              />
            );
          })}
        </Card>
        {machines.length === 0 ? (
          <p className="text-[14px] text-ink-3 font-semibold mt-2 px-1">{tr('इस साइट पर कोई मशीन नहीं जुड़ी है।', 'No machines are added to this site.')}</p>
        ) : null}

        <SectionTitle>{tr('कुछ आया या लगा?', 'Something arrived or used?')}</SectionTitle>
        <div className="grid grid-cols-3 gap-2.5">
          <ActionTile Icon={Fuel} color="#B45309" label={tr('डीज़ल आया', 'Diesel came')} onClick={() => app.push({ name: 'fuel-in', siteId: currentSiteId })} />
          <ActionTile Icon={Package} color="#0E7A4B" label={tr('माल आया', 'Material came')} onClick={() => app.push({ name: 'material', siteId: currentSiteId, direction: 'in' })} />
          <ActionTile Icon={PackageOpen} color="#C8362B" label={tr('माल लगा', 'Material used')} onClick={() => app.push({ name: 'material', siteId: currentSiteId, direction: 'out' })} />
        </div>

        <SectionTitle>{tr('साइट पर कितना बचा है', 'Left on site')}</SectionTitle>
        <Card className="overflow-hidden divide-y divide-line">
          <StockRow
            Icon={Fuel}
            color="#B45309"
            label={tr('डीज़ल (बैरल में)', 'Diesel (in barrel)')}
            value={`${litres(diesel?.balanceMl ?? 0)} ${tr('लीटर', 'L')}`}
            warn={(diesel?.balanceMl ?? 0) < 0}
          />
          {petrol && petrol.inwardMl > 0 ? (
            <StockRow Icon={Fuel} color="#E8590C" label={tr('पेट्रोल', 'Petrol')} value={`${litres(petrol.balanceMl)} ${tr('लीटर', 'L')}`} warn={petrol.balanceMl < 0} />
          ) : null}
          {stock.map(({ m, bal }) => (
            <StockRow
              key={m.id}
              Icon={Package}
              color={m.color}
              label={lang === 'hi' ? m.hi : m.en}
              value={`${(bal?.balanceQty ?? 0).toLocaleString('en-IN')} ${lang === 'hi' ? m.unitHi : m.unitEn}`}
              warn={(bal?.balanceQty ?? 0) < 0}
            />
          ))}
        </Card>
        {(diesel?.balanceMl ?? 0) < 0 || stock.some(({ bal }) => (bal?.balanceQty ?? 0) < 0) ? (
          <p className="text-[14px] text-out-dark font-semibold mt-2 px-1">
            {tr('माइनस मतलब: कुछ आया हुआ माल लिखना छूट गया है।', 'Minus means some delivery was not written down.')}
          </p>
        ) : null}

        <Btn tone="white" size="md" icon={History} className="w-full mt-5" onClick={() => app.push({ name: 'site-history', siteId: currentSiteId })}>
          {tr('पिछला काम देखें', 'See past work')}
        </Btn>
      </div>
    </div>
  );
}

function TaskRow({
  Icon,
  color,
  title,
  badge,
  sub,
  done,
  action,
  onClick,
}: {
  Icon: typeof Users;
  color: string;
  title: string;
  badge?: string;
  sub: string;
  done: boolean;
  action: string;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="press w-full flex items-center gap-3 px-4 py-3.5 text-left bg-white min-h-[76px]">
      <IconTile Icon={Icon} color={color} size={48} />
      <span className="flex-1 min-w-0">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-[17px] font-bold leading-snug">{title}</span>
          {badge ? <Chip tone="amber">{badge}</Chip> : null}
        </span>
        <span className={`block text-[14px] font-semibold leading-snug ${done ? 'text-in-dark' : 'text-ink-3'}`}>{sub}</span>
      </span>
      {done ? (
        <span className="w-9 h-9 rounded-full bg-in text-white flex items-center justify-center shrink-0" aria-label="✓">
          <Check className="w-5 h-5" strokeWidth={3} />
        </span>
      ) : (
        <span className="shrink-0 inline-flex items-center gap-0.5 min-h-10 pl-3 pr-2 rounded-xl bg-amber text-ink text-[15px] font-bold font-head">
          <CircleDashed className="w-4 h-4 mr-0.5" aria-hidden />
          {action}
          <ChevronRight className="w-4 h-4" />
        </span>
      )}
    </button>
  );
}

function ActionTile({ Icon, color, label, onClick }: { Icon: typeof Users; color: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="press min-h-[112px] rounded-[22px] bg-white border border-line shadow-[0_2px_0_rgba(27,36,52,0.06)] flex flex-col items-center justify-center gap-2 px-1 py-3"
    >
      <IconTile Icon={Icon} color={color} size={50} />
      <span className="font-head text-[16px] font-bold leading-tight text-center">{label}</span>
    </button>
  );
}

function StockRow({ Icon, color, label, value, warn }: { Icon: typeof Users; color: string; label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3 bg-white min-h-[60px]">
      <IconTile Icon={Icon} color={color} size={40} />
      <span className="flex-1 text-[16px] font-bold">{label}</span>
      <span className={`num text-[20px] font-extrabold whitespace-nowrap ${warn ? 'text-out' : 'text-ink'}`}>{value}</span>
    </div>
  );
}
