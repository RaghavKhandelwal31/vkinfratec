import { useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Camera, Pointer } from 'lucide-react';
import type { Lang } from '../data';
import { useApp, useBackHandler, vibrate } from '../store';
import { AppIcon } from '../ui/frame';
import { BillThumb, Btn, SpeakBtn } from '../ui/kit';

/** First launch: pick a language, then three pictures that explain the whole app. */
export function Onboarding() {
  const app = useApp();
  const { tr } = app;
  const [i, setI] = useState(0);

  useBackHandler(() => {
    if (i === 0) return false;
    setI(i - 1);
    return true;
  });

  const finish = () => app.setPhase('login');

  if (i === 0) {
    return (
      <LanguageStep
        onPick={(l) => {
          app.setLang(l);
          setI(1);
        }}
      />
    );
  }

  const slides: Array<{ tone: 'in' | 'out' | 'amber'; bg: string; art: ReactNode; title: string; body: string }> = [
    {
      tone: 'in',
      bg: '#ddf3e6',
      art: <BigButtonArt kind="in" label={tr('पैसा आया', 'Money In')} />,
      title: tr('पैसा मिला? हरा बटन', 'Got money? Green button'),
      body: tr('किसी से भी पैसा मिले — हरा बटन "पैसा आया" दबाएं।', 'Whenever someone gives you money, press the green "Money In" button.'),
    },
    {
      tone: 'out',
      bg: '#fbe3df',
      art: <BigButtonArt kind="out" label={tr('पैसा गया', 'Money Out')} />,
      title: tr('खर्च किया? लाल बटन', 'Spent money? Red button'),
      body: tr('डीज़ल, मज़दूरी, खाना — जो भी खर्च हो, लाल बटन "पैसा गया" दबाएं।', 'Diesel, labour, food — for any expense, press the red "Money Out" button.'),
    },
    {
      tone: 'amber',
      bg: '#fff1cc',
      art: <PhotoArt />,
      title: tr('बिल की फोटो खींचें', 'Take a photo of the bill'),
      body: tr('बस इतना ही! बाकी सब ऐप खुद करेगा। नेटवर्क न हो तो भी चलेगा।', 'That is all! The app does the rest. It works even without network.'),
    },
  ];
  const s = slides[i - 1]!;
  const last = i === slides.length;

  return (
    <div className="absolute inset-0 flex flex-col paper">
      <div className="shrink-0 flex items-center justify-between px-3 h-16">
        <SpeakBtn text={`${s.title}. ${s.body}`} />
        <button type="button" onClick={finish} className="press min-h-[48px] px-4 text-[17px] font-bold text-ink-3">
          {tr('छोड़ें', 'Skip')}
        </button>
      </div>
      <div key={i} className="flex-1 min-h-0 flex flex-col items-center justify-center px-6 text-center anim-screen">
        <div className="w-full max-w-[300px] aspect-square rounded-[40px] flex items-center justify-center" style={{ background: s.bg }}>
          {s.art}
        </div>
        <h1 className="font-display text-[29px] font-extrabold mt-7 leading-tight">{s.title}</h1>
        <p className="text-[18px] font-semibold text-ink-2 mt-2 leading-snug max-w-[330px]">{s.body}</p>
      </div>
      <div className="shrink-0 px-5 pb-5">
        <div className="flex justify-center gap-2 mb-4" aria-hidden>
          {slides.map((_, n) => (
            <span key={n} className={`h-2.5 rounded-full transition-all ${n === i - 1 ? 'w-8 bg-ink' : 'w-2.5 bg-ink/20'}`} />
          ))}
        </div>
        <Btn
          tone={s.tone}
          className="w-full"
          icon={ArrowRight}
          onClick={() => {
            vibrate(10);
            if (last) finish();
            else setI(i + 1);
          }}
        >
          {last ? tr('शुरू करें', 'Start') : tr('आगे', 'Next')}
        </Btn>
      </div>
    </div>
  );
}

function LanguageStep({ onPick }: { onPick: (l: Lang) => void }) {
  return (
    <div className="absolute inset-0 flex flex-col bg-ink text-white">
      <div className="flex-1 flex flex-col items-center justify-center px-6 text-center anim-fade">
        <AppIcon size={88} />
        <h1 className="font-display text-[32px] font-extrabold mt-5 leading-tight">VK Infratec</h1>
        <p className="text-white/70 text-[17px] font-semibold">साइट का हिसाब • Site accounts</p>
      </div>
      <div className="px-5 pb-6">
        <p className="text-center text-[19px] font-bold mb-3">
          भाषा चुनें <span className="text-white/50">•</span> Choose language
        </p>
        <button
          type="button"
          lang="hi"
          onClick={() => onPick('hi')}
          className="press w-full min-h-[84px] rounded-[24px] bg-amber text-ink flex items-center gap-4 px-5 mb-3 shadow-[0_4px_0_#b47d00]"
        >
          <span className="w-14 h-14 rounded-2xl bg-white/50 font-display text-[34px] font-extrabold flex items-center justify-center">अ</span>
          <span className="font-display text-[30px] font-extrabold">हिंदी</span>
        </button>
        <button
          type="button"
          lang="en"
          onClick={() => onPick('en')}
          className="press w-full min-h-[84px] rounded-[24px] bg-white text-ink flex items-center gap-4 px-5 shadow-[0_4px_0_#9aa3b2]"
        >
          <span className="w-14 h-14 rounded-2xl bg-paper-2 font-display text-[34px] font-extrabold flex items-center justify-center">A</span>
          <span className="font-display text-[30px] font-extrabold">English</span>
        </button>
      </div>
    </div>
  );
}

/** A copy of the real home-screen button, with a finger pressing it. */
function BigButtonArt({ kind, label }: { kind: 'in' | 'out'; label: string }) {
  const Icon = kind === 'in' ? ArrowDownLeft : ArrowUpRight;
  return (
    <div className="relative">
      <div
        className={`w-[176px] h-[150px] rounded-[26px] text-white text-left p-4 flex flex-col justify-between -rotate-3 ${
          kind === 'in' ? 'bg-in shadow-[0_5px_0_#07432a]' : 'bg-out shadow-[0_5px_0_#7a1f18]'
        }`}
      >
        <span className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center">
          <Icon className="w-9 h-9" strokeWidth={2.8} />
        </span>
        <span className="font-display text-[26px] font-extrabold leading-none">{label}</span>
      </div>
      <span className="absolute -right-5 -bottom-7 w-16 h-16 rounded-full bg-white/70 anim-pulse flex items-center justify-center">
        <Pointer className="w-10 h-10 text-ink" strokeWidth={2} />
      </span>
    </div>
  );
}

function PhotoArt() {
  return (
    <div className="relative w-[170px] h-[220px] rounded-[28px] bg-ink flex flex-col items-center justify-center gap-4 shadow-xl rotate-2">
      <div className="relative p-3">
        <span className="absolute left-0 top-0 w-5 h-5 border-l-4 border-t-4 border-amber rounded-tl-md" />
        <span className="absolute right-0 top-0 w-5 h-5 border-r-4 border-t-4 border-amber rounded-tr-md" />
        <span className="absolute left-0 bottom-0 w-5 h-5 border-l-4 border-b-4 border-amber rounded-bl-md" />
        <span className="absolute right-0 bottom-0 w-5 h-5 border-r-4 border-b-4 border-amber rounded-br-md" />
        <BillThumb size={86} />
      </div>
      <span className="w-14 h-14 rounded-full bg-amber flex items-center justify-center anim-pulse">
        <Camera className="w-7 h-7 text-ink" />
      </span>
    </div>
  );
}
