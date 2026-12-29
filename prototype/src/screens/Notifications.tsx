import { BellRing, Calculator, CheckCheck, CloudUpload, HandCoins, MessageCircleQuestion } from 'lucide-react';
import type { Notice } from '../data';
import { useApp } from '../store';
import { Card, TopBar } from '../ui/kit';

const KIND: Record<Notice['kind'], { Icon: typeof BellRing; ring: string }> = {
  money: { Icon: HandCoins, ring: 'bg-amber-soft text-amber-ink' },
  question: { Icon: MessageCircleQuestion, ring: 'bg-out-soft text-out' },
  count: { Icon: Calculator, ring: 'bg-in-soft text-in' },
  sync: { Icon: CloudUpload, ring: 'bg-info-soft text-info' },
  check: { Icon: CheckCheck, ring: 'bg-in-soft text-in' },
};

export function NotificationsScreen() {
  const app = useApp();
  const { tr, lang, notices, handovers } = app;
  const open = (n: Notice) => {
    if (n.kind === 'money') {
      const h = handovers.find((x) => x.to === 'ramesh' && x.status === 'waiting');
      if (h) app.openSheet({ kind: 'handover', id: h.id });
      else app.showToast(tr('यह पैसा पहले ही मिल चुका है', 'This money was already confirmed'), 'info');
    } else if (n.kind === 'question') app.openSheet({ kind: 'reply', entryId: 'e4' });
    else if (n.kind === 'count') app.push({ name: 'count' });
    else app.goTab('entries');
  };
  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <TopBar
        title={tr('सूचनाएं', 'Notifications')}
        onBack={app.pop}
        right={
          <button type="button" onClick={app.readNotices} className="press min-h-[44px] px-3 text-[15px] font-bold text-info">
            {tr('सब पढ़ लीं', 'Mark all read')}
          </button>
        }
      />
      <div className="flex-1 scroll-area px-4 pb-5">
        <div className="flex items-start gap-3 rounded-2xl bg-info-soft text-info p-3.5 mb-3">
          <BellRing className="w-6 h-6 shrink-0" />
          <p className="text-[15px] font-semibold leading-snug">
            {tr('आगे चलकर ये सूचनाएं फोन पर भी आएंगी — ऐप खोले बिना। सूचना दबाते ही सीधे वही काम खुलेगा।', 'Later these will also arrive as phone notifications — without opening the app. Tapping one opens that exact task.')}
          </p>
        </div>
        <Card className="overflow-hidden divide-y divide-line">
          {notices.map((n) => {
            const k = KIND[n.kind];
            return (
              <button key={n.id} type="button" onClick={() => open(n)} className={`press w-full flex items-start gap-3 px-4 py-3.5 text-left ${n.unread ? 'bg-amber-soft/40' : 'bg-white'}`}>
                <span className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${k.ring}`}>
                  <k.Icon className="w-6 h-6" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="flex items-start justify-between gap-2">
                    <span className={`text-[17px] leading-snug ${n.unread ? 'font-extrabold' : 'font-bold'}`}>{lang === 'hi' ? n.hi : n.en}</span>
                    <span className="text-[13px] text-ink-3 font-semibold whitespace-nowrap pt-0.5">{lang === 'hi' ? n.whenHi : n.whenEn}</span>
                  </span>
                  <span className="block text-[14px] text-ink-3 font-semibold leading-snug">{lang === 'hi' ? n.subHi : n.subEn}</span>
                </span>
                {n.unread ? <span className="w-3 h-3 rounded-full bg-out mt-2 shrink-0" aria-label={tr('नई', 'New')} /> : null}
              </button>
            );
          })}
        </Card>
      </div>
    </div>
  );
}
