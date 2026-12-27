import type { ReactNode } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Camera,
  Check,
  CheckCheck,
  CirclePlay,
  Clock,
  HandCoins,
  MessageCircleQuestion,
  Phone,
  ToggleRight,
} from 'lucide-react';
import { useApp } from '../store';
import { Btn, Card, Chip, SpeakBtn, TopBar } from '../ui/kit';

/** "How to use the app": three things to remember, and what each mark means. */
export function GuideScreen() {
  const app = useApp();
  const { tr, role } = app;

  const steps: Array<{ art: ReactNode; title: string; body: string }> =
    role === 'owner'
      ? [
          {
            art: <MiniButton tone="in" Icon={Check} label={tr('सही है', 'OK')} />,
            title: tr('"जाँच" में हर एंट्री देखें', 'Look at each entry in "Check"'),
            body: tr('सही है तो हरा बटन। शक हो तो "सवाल पूछें" — सवाल उसी के फोन पर जाएगा।', 'Green button if it is right. If unsure, "Ask" — the question goes to their phone.'),
          },
          {
            art: <MiniButton tone="amber" Icon={HandCoins} label={tr('पैसा दें', 'Give')} />,
            title: tr('पैसा देना हो तो "पैसा दें"', 'To give money, use "Give money"'),
            body: tr('उनके फोन पर "पैसा मिला?" आएगा। "हाँ" दबाते ही हिसाब में जुड़ेगा।', 'Their phone asks "Got the money?". It is added when they press "Yes".'),
          },
          {
            art: <MiniButton tone="ink" Icon={ToggleRight} label={tr('चालू', 'On')} />,
            title: tr('"टीम" में कौन क्या कर सकता है', 'Who can do what, in "Team"'),
            body: tr('नाम दबाएं और बटन से चालू या बंद करें। हर बदलाव रिकॉर्ड में रहता है।', 'Tap a name and switch things on or off. Every change is recorded.'),
          },
        ]
      : [
          {
            art: <MiniButton tone="in" Icon={ArrowDownLeft} label={tr('पैसा आया', 'Money In')} />,
            title: tr('पैसा मिला → हरा बटन', 'Got money → green button'),
            body: tr('किसी से भी पैसा मिले, "पैसा आया" दबाएं।', 'Whenever you receive money, press "Money In".'),
          },
          {
            art: <MiniButton tone="out" Icon={ArrowUpRight} label={tr('पैसा गया', 'Money Out')} />,
            title: tr('खर्च किया → लाल बटन', 'Spent money → red button'),
            body: tr('कोई भी खर्च हो, "पैसा गया" दबाएं।', 'For any expense, press "Money Out".'),
          },
          {
            art: <MiniButton tone="amber" Icon={Camera} label={tr('फोटो', 'Photo')} />,
            title: tr('बिल की फोटो खींचें', 'Take the bill photo'),
            body: tr('हर खर्च का बिल लगाएं। बिल नहीं है तो भी एंट्री कर सकते हैं।', 'Add the bill for every expense. You can still save without one.'),
          },
        ];

  const marks = [
    { chip: <Chip tone="amber" icon={Clock}>{tr('भेजना बाकी', 'Not sent yet')}</Chip>, text: tr('नेटवर्क आते ही अपने आप चली जाएगी', 'Uploads by itself when network returns') },
    { chip: <Chip tone="in" icon={CheckCheck}>{tr('जाँच हो गई', 'Checked')}</Chip>, text: tr('विक्रम सर ने देखकर सही माना', 'Vikram sir looked and marked it OK') },
    { chip: <Chip tone="out" icon={MessageCircleQuestion}>{tr('सवाल है', 'Question')}</Chip>, text: tr('विक्रम सर ने कुछ पूछा है — जवाब दें', 'Vikram sir asked something — reply') },
    { chip: <Chip tone="soft" icon={Camera}>{tr('बिल नहीं', 'No bill')}</Chip>, text: tr('बिल की फोटो अभी लगा सकते हैं', 'You can still add the bill photo') },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <TopBar title={tr('ऐप कैसे चलाएं', 'How to use the app')} onBack={app.pop} />
      <div className="flex-1 scroll-area px-4 pb-6">
        <div className="flex items-center justify-between gap-2 mt-1">
          <p className="font-display text-[22px] font-bold text-ink-2">{tr('बस 3 बातें याद रखें', 'Remember just 3 things')}</p>
          <SpeakBtn text={steps.map((s, n) => `${n + 1}. ${s.title}. ${s.body}`).join(' ')} />
        </div>
        <div className="space-y-3 mt-3">
          {steps.map((s, n) => (
            <Card key={s.title} className="p-4 flex items-center gap-4">
              <div className="relative shrink-0">
                {s.art}
                <span className="absolute -left-2 -top-2 w-8 h-8 rounded-full bg-ink text-white font-display font-extrabold text-[17px] flex items-center justify-center ring-4 ring-white">
                  {n + 1}
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-[18px] font-bold leading-snug">{s.title}</p>
                <p className="text-[15px] text-ink-2 font-semibold leading-snug mt-0.5">{s.body}</p>
              </div>
            </Card>
          ))}
        </div>

        <p className="font-display text-[20px] font-bold text-ink mt-6 mb-2">{tr('निशानों का मतलब', 'What the marks mean')}</p>
        <Card className="divide-y divide-line overflow-hidden">
          {marks.map((m, n) => (
            <div key={n} className="flex items-center gap-3 px-4 py-3 min-h-[60px] bg-white">
              <span className="shrink-0 w-[132px]">{m.chip}</span>
              <span className="text-[15px] font-semibold leading-snug">{m.text}</span>
            </div>
          ))}
        </Card>

        <div className="grid grid-cols-2 gap-2 mt-5">
          <Btn tone="ink" size="md" icon={CirclePlay} onClick={() => app.showToast(tr('छोटा वीडियो चलेगा (हिंदी में)', 'A short video plays (in Hindi)'), 'info')}>
            {tr('वीडियो देखें', 'Watch video')}
          </Btn>
          <Btn tone="white" size="md" icon={Phone} onClick={() => app.showToast(tr('फोन पर कॉल खुलेगी', 'This opens a phone call'), 'info')}>
            {role === 'owner' ? tr('मदद', 'Support') : tr('विक्रम सर', 'Vikram sir')}
          </Btn>
        </div>
      </div>
    </div>
  );
}

function MiniButton({ tone, Icon, label }: { tone: 'in' | 'out' | 'amber' | 'ink'; Icon: typeof Check; label: string }) {
  const style = {
    in: 'bg-in text-white shadow-[0_3px_0_#07432a]',
    out: 'bg-out text-white shadow-[0_3px_0_#7a1f18]',
    amber: 'bg-amber text-ink shadow-[0_3px_0_#b47d00]',
    ink: 'bg-ink text-white shadow-[0_3px_0_#0b111c]',
  }[tone];
  return (
    <span className={`w-[92px] h-[84px] rounded-[20px] flex flex-col items-center justify-center gap-1 ${style}`} aria-hidden>
      <Icon className="w-8 h-8" strokeWidth={2.6} />
      <span className="font-display text-[14px] font-extrabold leading-none text-center px-1">{label}</span>
    </span>
  );
}
