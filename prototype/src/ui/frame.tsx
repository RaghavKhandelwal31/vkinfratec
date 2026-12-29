import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BatteryFull,
  BellRing,
  Briefcase,
  Circle,
  HardHat,
  RotateCcw,
  Signal,
  SlidersHorizontal,
  Sparkles,
  Square,
  Triangle,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useApp, type Role } from '../store';
import { Btn, Seg, useTicker } from './kit';

/** Below this width the prototype runs full screen, as on a real phone. */
const PHONE_MAX_WIDTH = 520;
const BEZEL = 10;
const PHONE_SIZES = {
  common: { w: 412, h: 892 },
  small: { w: 360, h: 780 },
} as const;
type PhoneSize = keyof typeof PHONE_SIZES;

function useViewport() {
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return vp;
}

/** The app icon (same ledger mark as the live app, in the new colours). */
export function AppIcon({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" fill="none" aria-hidden className="shrink-0">
      <rect width="128" height="128" rx="28" fill="#1b2434" />
      <rect x="14" y="14" width="100" height="100" rx="20" stroke="#f2a900" strokeWidth="5" />
      <path d="M36 44h56M36 64h40M36 84h28" stroke="#f6f1e7" strokeWidth="9" strokeLinecap="round" />
      <circle cx="88" cy="84" r="15" fill="#0e7a4b" />
      <path d="M81 84l5 5 9-9" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PhoneFrame({ children }: { children: ReactNode }) {
  const vp = useViewport();
  const [size, setSize] = useState<PhoneSize>(() => (new URLSearchParams(window.location.search).get('phone') === 'small' ? 'small' : 'common'));

  if (vp.w < PHONE_MAX_WIDTH) {
    // On a real phone: full screen, plus a small edge tab for the demo controls
    return (
      <div className="fixed inset-0 overflow-hidden bg-ink">
        <div className="relative w-full h-full overflow-hidden paper">
          {children}
          <HeadsUpView />
          <DemoEdgeTab />
        </div>
      </div>
    );
  }

  const dims = PHONE_SIZES[size];
  const outerW = dims.w + BEZEL * 2;
  const outerH = dims.h + BEZEL * 2;
  const scale = Math.min(1, (vp.h - 40) / outerH);

  return (
    <div className="min-h-full flex flex-wrap items-center justify-center gap-x-12 gap-y-6 p-5">
      <div style={{ width: outerW * scale, height: outerH * scale }} className="shrink-0">
        <div
          style={{ width: outerW, height: outerH, padding: BEZEL, transform: `scale(${scale})`, transformOrigin: 'top left' }}
          className="rounded-[46px] bg-[#10151f] shadow-[0_30px_60px_rgba(27,36,52,0.35),inset_0_0_0_2px_#2a3242]"
        >
          <div className="relative w-full h-full rounded-[36px] overflow-hidden flex flex-col bg-ink">
            <StatusBar />
            <div className="relative flex-1 min-h-0 overflow-hidden paper">
              {children}
              <HeadsUpView />
            </div>
            <NavBar />
          </div>
        </div>
      </div>
      <DesktopPanel size={size} onSize={setSize} />
    </div>
  );
}

function StatusBar() {
  const { online } = useApp();
  useTicker(30_000);
  const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })
    .format(new Date())
    .replace(/\s?[ap]m$/i, '');
  return (
    <div className="shrink-0 h-7 px-5 flex items-center justify-between text-white text-[13px] font-semibold" aria-hidden>
      <span className="num">{time}</span>
      <span className="flex items-center gap-1.5">
        <Signal className="w-3.5 h-3.5" strokeWidth={2.6} />
        {online ? <Wifi className="w-3.5 h-3.5" strokeWidth={2.6} /> : <WifiOff className="w-3.5 h-3.5 text-amber" strokeWidth={2.6} />}
        <BatteryFull className="w-4 h-4" strokeWidth={2.2} />
        <span className="num">78%</span>
      </span>
    </div>
  );
}

/** Android 3-button navigation, common on the low-cost phones the team uses. Only Back works. */
function NavBar() {
  const app = useApp();
  return (
    <div className="shrink-0 h-12 bg-black flex items-center justify-around px-10 text-white/80">
      <button
        type="button"
        aria-label={app.tr('फोन का वापस बटन', 'Phone back button')}
        title={app.tr('फोन का वापस बटन', 'Phone back button')}
        onClick={() => {
          if (!app.back()) app.showToast(app.tr('यह होम स्क्रीन है', 'This is the home screen'), 'info');
        }}
        className="press w-14 h-10 rounded-full flex items-center justify-center hover:bg-white/10"
      >
        <Triangle className="w-[18px] h-[18px] -rotate-90" strokeWidth={2.4} />
      </button>
      <Circle className="w-[18px] h-[18px]" strokeWidth={2.4} aria-hidden />
      <Square className="w-[16px] h-[16px]" strokeWidth={2.4} aria-hidden />
    </div>
  );
}

/** Small edge tab that opens the demo controls on a real phone. `?clean=1` hides it for screenshots. */
function DemoEdgeTab() {
  const app = useApp();
  const [hidden] = useState(() => new URLSearchParams(window.location.search).get('clean') === '1');
  if (hidden) return null;
  return (
    <button
      type="button"
      onClick={() => app.openSheet({ kind: 'demo' })}
      aria-label={app.tr('डेमो कंट्रोल', 'Demo controls')}
      className="press absolute right-0 top-[50%] z-30 w-7 h-16 rounded-l-xl bg-ink/50 text-white flex items-center justify-center"
    >
      <SlidersHorizontal className="w-4 h-4" />
    </button>
  );
}

/** Android-style notification banner. The real one is drawn by the phone; we control the text, buttons, and tint. */
export function HeadsUpView() {
  const { headsUp, dismissHeadsUp, tr } = useApp();
  const [dragY, setDragY] = useState(0);
  const startY = useRef<number | null>(null);
  const moved = useRef(false);

  useEffect(() => {
    if (!headsUp) return;
    setDragY(0);
    const t = window.setTimeout(dismissHeadsUp, 9000);
    return () => window.clearTimeout(t);
  }, [headsUp, dismissHeadsUp]);

  if (!headsUp) return null;

  const run = (fn?: () => void) => {
    if (moved.current) return;
    dismissHeadsUp();
    fn?.();
  };

  return (
    <div
      className="absolute top-2 left-2 right-2 z-[60] touch-none"
      style={dragY < 0 ? { transform: `translateY(${dragY}px)`, opacity: 1 + dragY / 160 } : undefined}
      onPointerDown={(e) => {
        startY.current = e.clientY;
        moved.current = false;
      }}
      onPointerMove={(e) => {
        if (startY.current === null) return;
        const dy = e.clientY - startY.current;
        if (Math.abs(dy) > 8) moved.current = true;
        setDragY(Math.min(0, dy));
      }}
      onPointerUp={() => {
        if (dragY < -40) dismissHeadsUp();
        else setDragY(0);
        startY.current = null;
        window.setTimeout(() => {
          moved.current = false;
        }, 0);
      }}
    >
      <div key={headsUp.id} role="alert" className="anim-heads-up bg-white rounded-[26px] shadow-[0_12px_32px_rgba(0,0,0,0.32)] overflow-hidden">
        <button type="button" onClick={() => run(headsUp.open)} className="w-full text-left flex gap-3 px-4 pt-3.5 pb-2">
          <AppIcon size={38} />
          <span className="flex-1 min-w-0">
            <span className="flex items-center gap-1.5 text-[12.5px] text-ink-3 font-semibold leading-none mb-1">
              <span>VK Ledger</span>
              <span aria-hidden>•</span>
              <span>{tr('अभी', 'now')}</span>
            </span>
            <span className="block text-[16.5px] font-bold leading-snug text-ink">{headsUp.title}</span>
            <span className="block text-[15px] leading-snug text-ink-2">{headsUp.body}</span>
          </span>
        </button>
        {headsUp.primary || headsUp.secondary ? (
          <div className="flex gap-1 pl-[58px] pr-3 pb-2.5">
            {headsUp.primary ? (
              <button type="button" onClick={() => run(headsUp.primary?.run)} className="press min-h-[44px] px-3 rounded-xl text-[15px] font-bold text-in-dark hover:bg-in-soft">
                {headsUp.primary.label}
              </button>
            ) : null}
            {headsUp.secondary ? (
              <button type="button" onClick={() => run(headsUp.secondary?.run)} className="press min-h-[44px] px-3 rounded-xl text-[15px] font-bold text-ink-2 hover:bg-paper">
                {headsUp.secondary.label}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Role, language, network, and a test notification. Used in the side panel and in the phone's demo sheet. */
export function DemoControls({ compact = false }: { compact?: boolean }) {
  const app = useApp();
  const { tr, lang, role, online } = app;
  return (
    <div className="space-y-4">
      <div>
        <p className="text-[14px] font-bold text-ink-3 mb-1.5">{tr('कौन चला रहा है?', 'Who is using it?')}</p>
        <Seg<Role>
          value={role}
          onChange={app.setRole}
          options={[
            { value: 'sup', label: tr('रमेश', 'Ramesh'), Icon: HardHat },
            { value: 'owner', label: tr('विक्रम सर', 'Vikram sir'), Icon: Briefcase },
          ]}
        />
        <p className="text-[13px] text-ink-3 font-semibold mt-1">
          {role === 'sup' ? tr('सुपरवाइज़र का ऐप', 'Supervisor app') : tr('मालिक का ऐप', 'Owner app')}
        </p>
      </div>
      <div>
        <p className="text-[14px] font-bold text-ink-3 mb-1.5">{tr('भाषा', 'Language')}</p>
        <Seg
          value={lang}
          onChange={app.setLang}
          options={[
            { value: 'hi', label: 'हिंदी' },
            { value: 'en', label: 'English' },
          ]}
        />
      </div>
      <div>
        <p className="text-[14px] font-bold text-ink-3 mb-1.5">{tr('नेटवर्क', 'Network')}</p>
        <Seg
          value={online ? 'on' : 'off'}
          onChange={(v) => {
            app.setOnline(v === 'on');
            if (v === 'off') app.showToast(tr('अब एंट्री फोन में रुकेंगी', 'Entries now wait on the phone'), 'warn');
          }}
          options={[
            { value: 'on', label: tr('है', 'Online'), Icon: Wifi },
            { value: 'off', label: tr('नहीं है', 'Offline'), Icon: WifiOff },
          ]}
        />
      </div>
      <Btn
        tone="amber"
        size="md"
        icon={BellRing}
        className="w-full"
        onClick={() => {
          app.closeSheet();
          app.setPhase('app');
          // Let the sheet close first so the banner is seen arriving
          window.setTimeout(app.triggerDemoNotification, compact ? 300 : 0);
        }}
      >
        {tr('फोन पर सूचना भेजें', 'Send a phone notification')}
      </Btn>
      <div className="grid grid-cols-2 gap-2">
        <Btn
          tone="white"
          size="sm"
          icon={Sparkles}
          onClick={() => {
            app.closeSheet();
            app.setPhase('onboarding');
          }}
        >
          {tr('शुरुआत से', 'From the start')}
        </Btn>
        <Btn
          tone="white"
          size="sm"
          icon={RotateCcw}
          onClick={() => {
            app.resetDemo();
            app.showToast(tr('डेमो फिर से शुरू', 'Demo data reset'), 'info');
          }}
        >
          {tr('डेमो रीसेट', 'Reset demo')}
        </Btn>
      </div>
    </div>
  );
}

const LINKS: Array<{ groupHi: string; groupEn: string; items: Array<{ hi: string; en: string; q: string }> }> = [
  {
    groupHi: 'सुपरवाइज़र (रमेश)',
    groupEn: 'Supervisor (Ramesh)',
    items: [
      { hi: 'होम', en: 'Home', q: 'role=sup&screen=home' },
      { hi: 'पैसा गया: रकम', en: 'Money out: amount', q: 'role=sup&screen=entry&kind=out' },
      { hi: 'पैसा गया: किस पर', en: 'Money out: what for', q: 'role=sup&screen=entry&kind=out&step=what' },
      { hi: 'पर्ची: पक्का करें', en: 'Receipt: confirm', q: 'role=sup&screen=entry&kind=out&step=confirm' },
      { hi: 'सेव हो गया', en: 'Saved', q: 'role=sup&screen=entry&kind=out&step=done' },
      { hi: 'पैसा आया', en: 'Money in', q: 'role=sup&screen=entry&kind=in&step=what' },
      { hi: 'मेरा हिसाब', en: 'My entries', q: 'role=sup&screen=entries' },
      { hi: 'कैश गिनती', en: 'Cash count', q: 'role=sup&screen=count&count=1' },
      { hi: 'साइट काम', en: 'Site work', q: 'role=sup&screen=work' },
      { hi: 'हाज़िरी', en: 'Attendance', q: 'role=sup&screen=attendance' },
      { hi: 'मशीन मीटर', en: 'Machine meter', q: 'role=sup&screen=machine' },
      { hi: 'सूचनाएं', en: 'Notifications', q: 'role=sup&screen=notifications' },
      { hi: 'विक्रम सर से पैसा', en: 'Money from Vikram sir', q: 'role=sup&sheet=handover' },
      { hi: 'पैसा नहीं मिला', en: 'Money not received', q: 'role=sup&sheet=handover&problem=1' },
      { hi: 'सवाल का जवाब', en: 'Reply to question', q: 'role=sup&sheet=reply' },
      { hi: 'बिना नेटवर्क', en: 'No network', q: 'role=sup&screen=home&offline=1' },
      { hi: 'ऐप कैसे चलाएं', en: 'How to use', q: 'role=sup&screen=guide' },
    ],
  },
  {
    groupHi: 'मालिक (विक्रम सर)',
    groupEn: 'Owner (Vikram sir)',
    items: [
      { hi: 'आज', en: 'Today', q: 'role=owner&screen=o-today' },
      { hi: 'जाँच', en: 'Check entries', q: 'role=owner&screen=o-check' },
      { hi: 'सवाल पूछें', en: 'Ask a question', q: 'role=owner&screen=o-check&sheet=ask' },
      { hi: 'पैसा', en: 'Money', q: 'role=owner&screen=o-money' },
      { hi: 'पैसा दें', en: 'Give money', q: 'role=owner&screen=give' },
      { hi: 'पैसा दें: पर्ची', en: 'Give money: receipt', q: 'role=owner&screen=give&step=confirm' },
      { hi: 'टीम', en: 'Team', q: 'role=owner&screen=o-team' },
      { hi: 'व्यक्ति की सेटिंग', en: 'Person settings', q: 'role=owner&screen=o-team&sheet=person&person=mahesh' },
      { hi: 'और', en: 'More', q: 'role=owner&screen=o-more' },
    ],
  },
  {
    groupHi: 'शुरुआत',
    groupEn: 'First use',
    items: [
      { hi: 'भाषा और परिचय', en: 'Language and intro', q: 'phase=onboarding' },
      { hi: 'लॉगिन', en: 'Login', q: 'phase=login' },
    ],
  },
];

function DesktopPanel({ size, onSize }: { size: PhoneSize; onSize: (s: PhoneSize) => void }) {
  const { tr, lang } = useApp();
  return (
    <aside className="w-[380px] max-w-full max-h-[calc(100dvh-40px)] overflow-y-auto self-center bg-paper rounded-[28px] border border-line shadow-[0_10px_30px_rgba(27,36,52,0.12)] p-5">
      <div className="flex items-center gap-3">
        <AppIcon size={44} />
        <div>
          <h2 className="font-display text-[22px] font-extrabold leading-tight">VK Infratec</h2>
          <p className="text-[14px] text-ink-3 font-semibold leading-snug">
            {tr('नया डिज़ाइन — सिर्फ़ देखने के लिए। कोई असली डेटा नहीं।', 'New design — for viewing only. No real data.')}
          </p>
        </div>
      </div>
      <div className="h-px bg-line my-4" />
      <DemoControls />
      <div className="mt-4">
        <p className="text-[14px] font-bold text-ink-3 mb-1.5">{tr('फोन का साइज़', 'Phone size')}</p>
        <Seg<PhoneSize>
          value={size}
          onChange={onSize}
          options={[
            { value: 'common', label: tr('आम (412)', 'Common (412)') },
            { value: 'small', label: tr('छोटा (360)', 'Small (360)') },
          ]}
        />
      </div>
      <div className="h-px bg-line my-4" />
      <p className="text-[14px] font-bold text-ink-3 mb-2">{tr('सीधे किसी स्क्रीन पर जाएं', 'Jump to a screen')}</p>
      <div className="space-y-3">
        {LINKS.map((g) => (
          <div key={g.groupEn}>
            <p className="text-[13px] font-bold text-ink-2 mb-1">{lang === 'hi' ? g.groupHi : g.groupEn}</p>
            <div className="flex flex-wrap gap-1.5">
              {g.items.map((it) => (
                <a
                  key={it.q}
                  href={`?${it.q}&lang=${lang}${size === 'small' ? '&phone=small' : ''}`}
                  className="press inline-flex items-center min-h-[34px] px-3 rounded-full bg-white border border-line text-[13.5px] font-semibold text-ink hover:border-ink/40"
                >
                  {lang === 'hi' ? it.hi : it.en}
                </a>
              ))}
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
