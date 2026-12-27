import { useState } from 'react';
import {
  Calculator,
  Camera,
  Check,
  CirclePlay,
  HandCoins,
  KeyRound,
  MessageCircleQuestion,
  Phone,
  Send,
  UserX,
  Wrench,
  X,
} from 'lucide-react';
import { headById, personById, type Person } from '../data';
import { useApp, type HelpTopic, type Sheet } from '../store';
import { Avatar, BillThumb, Btn, Chip, HeadIcon, inr, SheetFrame, SpeakBtn, Switch, timeLabel, words } from '../ui/kit';
import { EntryStatus, siteName } from './shared';
import { DemoControls } from '../ui/frame';

export function SheetHost() {
  const { sheet } = useApp();
  if (!sheet) return null;
  return <SheetSwitch sheet={sheet} />;
}

function SheetSwitch({ sheet }: { sheet: Sheet }) {
  switch (sheet.kind) {
    case 'handover':
      return <HandoverSheet id={sheet.id} startWithProblem={sheet.problem} />;
    case 'reply':
      return <ReplySheet entryId={sheet.entryId} />;
    case 'entry':
      return <EntryDetailSheet entryId={sheet.entryId} />;
    case 'help':
      return <HelpSheet topic={sheet.topic} />;
    case 'ask':
      return <AskSheet entryId={sheet.entryId} />;
    case 'person':
      return <PersonSheet personId={sheet.personId} />;
    case 'demo':
      return <DemoSheet />;
  }
}

function HandoverSheet({ id, startWithProblem }: { id: string; startWithProblem?: boolean }) {
  const app = useApp();
  const { tr, lang, handovers } = app;
  const h = handovers.find((x) => x.id === id);
  const [problem, setProblem] = useState(Boolean(startWithProblem));
  const [reason, setReason] = useState<string | null>(null);
  if (!h) return null;
  return (
    <SheetFrame title={tr('विक्रम सर से पैसा', 'Money from Vikram sir')} onClose={app.closeSheet}>
      <div className="bg-white rounded-[22px] border border-line p-4 text-center">
        <span className="w-14 h-14 rounded-2xl bg-amber-soft text-amber-ink inline-flex items-center justify-center">
          <HandCoins className="w-8 h-8" />
        </span>
        <p className="num text-[44px] font-extrabold leading-tight mt-1">{inr(h.paise)}</p>
        <p className="cheque-line text-[15px] font-semibold text-ink-2 mx-3">{words(h.paise, lang)}</p>
        <p className="text-[15px] text-ink-3 font-semibold mt-2">
          {lang === 'hi' ? h.whenHi : h.whenEn} • {h.mode === 'cash' ? tr('नकद', 'Cash') : 'UPI'} • {siteName(h.siteId, lang)}
        </p>
        {h.note ? <p className="text-[16px] font-semibold mt-1">"{h.note}"</p> : null}
      </div>
      {!problem ? (
        <>
          <p className="font-display text-[20px] font-bold text-center mt-4">{tr('क्या आपको पूरे पैसे मिल गए?', 'Did you get the full amount?')}</p>
          <div className="grid gap-2 mt-3">
            <Btn
              tone="in"
              icon={Check}
              onClick={() => {
                app.confirmHandover(h.id);
                app.closeSheet();
                app.showToast(tr('पैसा मिल गया — हिसाब में जुड़ गया', 'Got it — added to your cash'));
              }}
            >
              {tr('हाँ, पूरे मिल गए', 'Yes, got the full amount')}
            </Btn>
            <Btn tone="white" icon={X} onClick={() => setProblem(true)}>
              {tr('नहीं / कम मिले', 'No / got less')}
            </Btn>
          </div>
        </>
      ) : (
        <>
          <p className="font-display text-[20px] font-bold mt-4">{tr('क्या हुआ?', 'What happened?')}</p>
          <div className="grid gap-2 mt-2">
            {[tr('कम पैसे मिले', 'Got less money'), tr('बिल्कुल नहीं मिले', 'Did not get any'), tr('कुछ और बात है', 'Something else')].map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={reason === r}
                onClick={() => setReason(r)}
                className={`press min-h-[56px] rounded-2xl border-2 px-4 text-left text-[17px] font-bold ${reason === r ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}
              >
                {r}
              </button>
            ))}
          </div>
          <Btn
            tone="out"
            icon={Send}
            className="w-full mt-3"
            disabled={!reason}
            onClick={() => {
              app.reportHandover(h.id, reason ?? '');
              app.closeSheet();
              app.showToast(tr('विक्रम सर को बता दिया', 'Vikram sir has been told'), 'warn');
            }}
          >
            {tr('विक्रम सर को बताएं', 'Tell Vikram sir')}
          </Btn>
        </>
      )}
    </SheetFrame>
  );
}

function ReplySheet({ entryId }: { entryId: string }) {
  const app = useApp();
  const { tr, lang, entries } = app;
  const e = entries.find((x) => x.id === entryId);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState(false);
  if (!e) return null;
  const head = headById(e.headId);
  const quick = [tr('बिल की फोटो भेज रहा हूँ', 'Sending the bill photo'), tr('हाँ, यह सही है', 'Yes, this is correct'), tr('गलती हो गई, ठीक करवा दें', 'My mistake, please fix it')];
  return (
    <SheetFrame
      title={tr('विक्रम सर का सवाल', "Vikram sir's question")}
      onClose={app.closeSheet}
      footer={
        <Btn
          tone="ink"
          icon={Send}
          className="w-full"
          disabled={text.trim().length < 2}
          onClick={() => {
            app.replyToQuestion(e.id, text.trim());
            if (photo) app.addPhoto(e.id);
            app.closeSheet();
            app.showToast(tr('जवाब भेज दिया ✓', 'Reply sent ✓'));
          }}
        >
          {tr('जवाब भेजें', 'Send reply')}
        </Btn>
      }
    >
      <div className="flex items-center gap-3 bg-white rounded-2xl border border-line p-3">
        <HeadIcon head={head} size={44} />
        <div className="flex-1 min-w-0">
          <p className="text-[17px] font-bold">{lang === 'hi' ? head.hi : head.en}</p>
          <p className="text-[14px] text-ink-3 font-semibold">
            {timeLabel(e.at, lang)} • {e.note}
          </p>
        </div>
        <p className="num text-[20px] font-bold text-out">−{inr(e.paise)}</p>
      </div>
      <div className="mt-4 flex gap-2 items-end">
        <Avatar name={tr('विक्रम', 'Vikram')} id="owner" size={36} />
        <div className="bg-white border border-line rounded-[18px] rounded-bl-md px-4 py-3 text-[17px] font-semibold leading-snug max-w-[85%]">{e.question}</div>
      </div>
      <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('जल्दी जवाब', 'Quick replies')}</p>
      <div className="grid gap-2">
        {quick.map((q) => (
          <button key={q} type="button" onClick={() => setText(q)} className={`press min-h-[52px] rounded-2xl border-2 px-4 text-left text-[16px] font-bold ${text === q ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}>
            {q}
          </button>
        ))}
      </div>
      <label className="block mt-3">
        <span className="sr-only">{tr('अपना जवाब', 'Your reply')}</span>
        <textarea
          value={text}
          onChange={(ev) => setText(ev.target.value)}
          rows={2}
          placeholder={tr('या अपने शब्दों में लिखें…', 'Or write in your own words…')}
          className="w-full bg-white border-2 border-line focus:border-amber rounded-2xl px-4 py-3 text-[17px] font-semibold outline-none resize-none"
        />
      </label>
      <button type="button" onClick={() => setPhoto(true)} className="press mt-2 min-h-[52px] w-full rounded-2xl border-2 border-dashed border-ink/30 flex items-center justify-center gap-2 text-[16px] font-bold">
        {photo ? <Check className="w-5 h-5 text-in" strokeWidth={3} /> : <Camera className="w-5 h-5" />}
        {photo ? tr('फोटो लग गई', 'Photo added') : tr('फोटो भी लगाएं (ज़रूरी नहीं)', 'Add a photo (optional)')}
      </button>
    </SheetFrame>
  );
}

function EntryDetailSheet({ entryId }: { entryId: string }) {
  const app = useApp();
  const { tr, lang, entries } = app;
  const e = entries.find((x) => x.id === entryId);
  const [fixing, setFixing] = useState(false);
  if (!e) return null;
  const head = headById(e.headId);
  const isIn = e.kind === 'in';
  return (
    <SheetFrame title={isIn ? tr('पैसा आया', 'Money in') : lang === 'hi' ? head.hi : head.en} onClose={app.closeSheet}>
      <div className="bg-white rounded-[22px] border border-line p-4">
        <div className="flex items-center gap-3">
          <HeadIcon head={isIn ? { ...head, color: '#0E7A4B' } : head} size={52} />
          <div className="flex-1 min-w-0">
            <p className={`num text-[34px] font-extrabold leading-tight ${isIn ? 'text-in' : 'text-out'}`}>
              {isIn ? '+' : '−'}
              {inr(e.paise)}
            </p>
            <p className="text-[14px] text-ink-3 font-semibold">
              {timeLabel(e.at, lang)} • {siteName(e.siteId, lang)} • {e.mode === 'cash' ? tr('नकद', 'Cash') : e.mode === 'upi' ? 'UPI' : tr('बैंक', 'Bank')}
            </p>
          </div>
        </div>
        {e.payer ? <p className="text-[16px] font-semibold mt-3">{tr('किससे:', 'From:')} {e.payer}</p> : null}
        {e.note ? <p className="text-[16px] font-semibold mt-2 bg-paper rounded-xl px-3 py-2">{e.note}</p> : null}
        <EntryStatus e={e} />
      </div>
      <div className="mt-3 bg-white rounded-[22px] border border-line p-4 flex items-center gap-4">
        {e.photo ? (
          <>
            <BillThumb size={64} />
            <div>
              <p className="text-[17px] font-bold">{tr('बिल की फोटो', 'Bill photo')}</p>
              <p className="text-[14px] text-info font-bold">{tr('बड़ा करके देखें', 'Tap to zoom')}</p>
            </div>
          </>
        ) : (
          <Btn
            tone="amber"
            size="md"
            icon={Camera}
            className="w-full"
            onClick={() => {
              app.addPhoto(e.id);
              app.showToast(tr('फोटो लग गई ✓', 'Photo added ✓'));
            }}
          >
            {tr('बिल की फोटो लगाएं', 'Add bill photo')}
          </Btn>
        )}
      </div>
      {e.review === 'question' ? (
        <Btn tone="out" icon={MessageCircleQuestion} className="w-full mt-3" onClick={() => app.openSheet({ kind: 'reply', entryId: e.id })}>
          {tr('सवाल का जवाब दें', 'Reply to the question')}
        </Btn>
      ) : null}
      {e.reply ? (
        <div className="mt-3 bg-info-soft text-info rounded-2xl px-4 py-3 text-[16px] font-semibold">
          {tr('आपका जवाब:', 'Your reply:')} {e.reply}
        </div>
      ) : null}
      {!fixing ? (
        <Btn tone="white" icon={Wrench} className="w-full mt-3" onClick={() => setFixing(true)}>
          {tr('गलती ठीक करवाएं', 'Ask to fix a mistake')}
        </Btn>
      ) : (
        <div className="mt-3 bg-white rounded-[22px] border border-line p-4">
          <p className="text-[16px] font-bold mb-2">{tr('क्या गलत है?', 'What is wrong?')}</p>
          <div className="grid grid-cols-2 gap-2">
            {[tr('रकम', 'Amount'), tr('साइट', 'Site'), tr('नकद / UPI', 'Cash / UPI'), tr('आया / गया', 'In / Out')].map((x) => (
              <button
                key={x}
                type="button"
                onClick={() => {
                  app.closeSheet();
                  app.showToast(tr('विक्रम सर को बदलाव का अनुरोध भेजा', 'Change request sent to Vikram sir'), 'info');
                }}
                className="press min-h-[52px] rounded-2xl border-2 border-line bg-paper text-[16px] font-bold"
              >
                {x}
              </button>
            ))}
          </div>
          <p className="text-[13px] text-ink-3 font-semibold mt-2">{tr('विक्रम सर मंज़ूर करेंगे, फिर बदल जाएगा', 'Vikram sir approves, then it changes')}</p>
        </div>
      )}
    </SheetFrame>
  );
}

const HELP: Record<HelpTopic, { hi: string[]; en: string[] }> = {
  home: {
    hi: ['पैसा मिला तो हरा बटन "पैसा आया" दबाएं।', 'खर्च किया तो लाल बटन "पैसा गया" दबाएं।', '"ज़रूरी काम" में जो लिखा है, वो पहले करें।'],
    en: ['Got money? Press the green "Money In" button.', 'Spent money? Press the red "Money Out" button.', 'Do what is listed under "To do" first.'],
  },
  entry: {
    hi: ['रकम लिखें और "आगे" दबाएं।', 'किस पर खर्च हुआ, उसकी फोटो वाला बटन दबाएं।', 'बिल की फोटो खींचें, फिर "सेव करें"।'],
    en: ['Type the amount and press "Next".', 'Tap the picture of what it was for.', 'Take the bill photo, then press "Save".'],
  },
  entries: {
    hi: ['यहाँ आपकी सारी एंट्री हैं।', 'किसी भी एंट्री को दबाकर फोटो लगाएं या सवाल का जवाब दें।', 'घड़ी वाला निशान मतलब नेटवर्क आते ही जाएगी।'],
    en: ['All your entries are here.', 'Tap any entry to add a photo or reply to a question.', 'A clock mark means it uploads when network returns.'],
  },
  work: {
    hi: ['हर दिन सबकी हाज़िरी लगाएं।', 'हर मशीन का शाम का मीटर लिखें।', 'डीज़ल डाला तो लीटर लिखें।'],
    en: ['Mark everyone’s attendance every day.', 'Write each machine’s evening meter.', 'Write the litres when you fill diesel.'],
  },
  count: {
    hi: ['हाथ के सारे नोट और सिक्के गिनें।', 'जितना है उतना लिखें — अंदाज़ा नहीं।', 'सेव करने के बाद बदल नहीं सकते।'],
    en: ['Count all notes and coins you have.', 'Write the exact amount — no guessing.', 'You cannot change it after saving.'],
  },
  check: {
    hi: ['हर एंट्री देखें — फोटो, रकम, काम।', 'सही है तो हरा बटन दबाएं।', 'शक हो तो "सवाल" दबाकर पूछें।'],
    en: ['Look at each entry — photo, amount, purpose.', 'If it is right, press the green button.', 'If unsure, press "Ask" to send a question.'],
  },
  general: {
    hi: ['कोई भी बटन दबाने से कुछ खराब नहीं होगा।', 'हर पैसे वाले काम से पहले एक बार पक्का करना होता है।', 'दिक्कत हो तो विक्रम सर को कॉल करें।'],
    en: ['Pressing buttons will not break anything.', 'Every money action asks you to confirm once.', 'If stuck, call Vikram sir.'],
  },
};

function HelpSheet({ topic }: { topic: HelpTopic }) {
  const app = useApp();
  const { tr, lang } = app;
  const steps = HELP[topic][lang];
  return (
    <SheetFrame title={tr('कैसे करें', 'How to do it')} onClose={app.closeSheet}>
      <SpeakBtn text={steps.map((s, i) => `${i + 1}. ${s}`).join(' ')} className="mb-3" />
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={s} className="flex items-start gap-3 bg-white rounded-2xl border border-line p-3.5">
            <span className="w-10 h-10 rounded-full bg-amber text-ink font-display font-extrabold text-[20px] flex items-center justify-center shrink-0">{i + 1}</span>
            <span className="text-[18px] font-semibold leading-snug pt-1">{s}</span>
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-2 mt-4">
        <Btn tone="ink" size="md" icon={CirclePlay} onClick={() => app.showToast(tr('छोटा वीडियो चलेगा (हिंदी में)', 'A short video plays (in Hindi)'), 'info')}>
          {tr('वीडियो', 'Video')}
        </Btn>
        <Btn tone="white" size="md" icon={Phone} onClick={() => app.showToast(tr('फोन पर कॉल खुलेगी', 'This opens a phone call'), 'info')}>
          {tr('कॉल करें', 'Call')}
        </Btn>
      </div>
    </SheetFrame>
  );
}

function AskSheet({ entryId }: { entryId: string }) {
  const app = useApp();
  const { tr, lang, queue } = app;
  const e = queue.find((x) => x.id === entryId);
  const [text, setText] = useState('');
  if (!e) return null;
  const head = headById(e.headId);
  const who = personById(e.by);
  const quick = [tr('बिल की फोटो भेजें', 'Please send the bill photo'), tr('यह किसके लिए था?', 'Who was this for?'), tr('रकम सही है?', 'Is the amount right?')];
  return (
    <SheetFrame
      title={tr('सवाल पूछें', 'Ask a question')}
      onClose={app.closeSheet}
      footer={
        <Btn
          tone="amber"
          icon={Send}
          className="w-full"
          disabled={text.trim().length < 2}
          onClick={() => {
            app.askQueued(e.id, text.trim());
            app.closeSheet();
            app.showToast(tr(`${lang === 'hi' ? who.hi : who.en} को सवाल भेजा`, `Question sent to ${who.en}`), 'info');
          }}
        >
          {tr('सवाल भेजें', 'Send question')}
        </Btn>
      }
    >
      <div className="flex items-center gap-3 bg-white rounded-2xl border border-line p-3">
        <HeadIcon head={head} size={44} />
        <div className="flex-1 min-w-0">
          <p className="text-[17px] font-bold">{lang === 'hi' ? head.hi : head.en}</p>
          <p className="text-[14px] text-ink-3 font-semibold">{lang === 'hi' ? who.hi : who.en}</p>
        </div>
        <p className="num text-[20px] font-bold text-out">{inr(e.paise)}</p>
      </div>
      <div className="grid gap-2 mt-4">
        {quick.map((q) => (
          <button key={q} type="button" onClick={() => setText(q)} className={`press min-h-[52px] rounded-2xl border-2 px-4 text-left text-[16px] font-bold ${text === q ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}>
            {q}
          </button>
        ))}
      </div>
      <textarea
        aria-label={tr('सवाल', 'Question')}
        value={text}
        onChange={(ev) => setText(ev.target.value)}
        rows={2}
        placeholder={tr('या अपना सवाल लिखें…', 'Or write your question…')}
        className="mt-3 w-full bg-white border-2 border-line focus:border-amber rounded-2xl px-4 py-3 text-[17px] font-semibold outline-none resize-none"
      />
    </SheetFrame>
  );
}

function PersonSheet({ personId }: { personId: string }) {
  const app = useApp();
  const { tr, lang, people } = app;
  const p = people.find((x) => x.id === personId);
  if (!p) return null;
  const rows: Array<{ key: 'cash' | 'work' | 'viewer' | 'counts'; title: string; sub: string; disabled?: boolean }> = [
    { key: 'cash', title: tr('पैसे का हिसाब रख सकते हैं', 'Can record money'), sub: tr('पैसा आया / पैसा गया', 'Money in / Money out') },
    { key: 'work', title: tr('साइट का काम भर सकते हैं', 'Can fill site work'), sub: tr('हाज़िरी, मशीन, डीज़ल, माल', 'Attendance, machines, diesel, material') },
    { key: 'viewer', title: tr('सबका हिसाब देख सकते हैं', "Can see everyone's entries"), sub: p.cash ? tr('सिर्फ़ देखना, बदलना नहीं', 'View only, cannot change') : tr('पहले "पैसे का हिसाब" चालू करें', 'Turn on "Can record money" first'), disabled: !p.cash },
    { key: 'counts', title: tr('हर हफ़्ते कैश गिनती', 'Weekly cash count'), sub: p.cash ? tr('7 दिन में एक बार गिनती माँगेंगे', 'Asks for a count every 7 days') : tr('पहले "पैसे का हिसाब" चालू करें', 'Turn on "Can record money" first'), disabled: !p.cash },
  ];
  return (
    <SheetFrame title={lang === 'hi' ? p.hi : p.en} onClose={app.closeSheet}>
      <div className="flex items-center gap-3">
        <Avatar name={lang === 'hi' ? p.hi : p.en} id={p.id} size={56} />
        <div>
          <p className="text-[16px] font-bold">
            {lang === 'hi' ? p.roleHi : p.roleEn} • {p.phone}
          </p>
          <p className="text-[14px] text-ink-3 font-semibold">
            {tr('आखिरी बार ऐप खोला:', 'Last opened the app:')} {lang === 'hi' ? p.lastSeenHi : p.lastSeenEn}
          </p>
          <p className="text-[14px] text-ink-2 font-semibold">{p.sites.map((s) => siteName(s, lang)).join(', ')}</p>
        </div>
      </div>
      <div className="mt-4 bg-white rounded-[22px] border border-line divide-y divide-line overflow-hidden">
        {rows.map((r) => (
          <div key={r.key} className={`flex items-center gap-3 px-4 py-3 min-h-[72px] ${r.disabled ? 'opacity-60' : ''}`}>
            <div className="flex-1 min-w-0">
              <p className="text-[17px] font-bold leading-snug">{r.title}</p>
              <p className="text-[14px] text-ink-3 font-semibold leading-snug">{r.sub}</p>
            </div>
            <Switch
              label={r.title}
              checked={Boolean(p[r.key]) && !r.disabled}
              disabled={r.disabled}
              onChange={(v) => {
                // Same rule as the server: turning money off also turns off "see everyone" and cash counts
                const patch: Partial<Person> = r.key === 'cash' && !v ? { cash: false, viewer: false, counts: false } : { [r.key]: v };
                app.updatePerson(p.id, patch);
                app.showToast(v ? tr('चालू किया ✓', 'Turned on ✓') : tr('बंद किया', 'Turned off'), 'info');
              }}
            />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 mt-3">
        <Btn tone="white" size="md" icon={Calculator} disabled={!p.cash || !p.counts} onClick={() => { app.requestCount(p.id); app.closeSheet(); app.showToast(tr('कैश गिनती माँगी', 'Cash count requested'), 'info'); }}>
          {tr('गिनती माँगें', 'Ask count')}
        </Btn>
        <Btn tone="white" size="md" icon={KeyRound} onClick={() => app.showToast(tr('नया PIN बनेगा', 'A new PIN will be set'), 'info')}>
          {tr('PIN बदलें', 'Reset PIN')}
        </Btn>
      </div>
      <Btn tone="danger" size="md" icon={UserX} className="w-full mt-2" onClick={() => app.showToast(tr('खाता बंद होगा, पुराना हिसाब रहेगा', 'Account turns off; old records stay'), 'warn')}>
        {tr('खाता बंद करें', 'Turn off account')}
      </Btn>
      <p className="mt-3 flex items-center gap-2 text-[13px] text-ink-3 font-semibold">
        <Chip tone="soft">{tr('ध्यान दें', 'Note')}</Chip>
        {tr('हर बदलाव रिकॉर्ड में लिखा जाता है', 'Every change is recorded')}
      </p>
    </SheetFrame>
  );
}

function DemoSheet() {
  const app = useApp();
  return (
    <SheetFrame title={app.tr('डेमो कंट्रोल', 'Demo controls')} onClose={app.closeSheet}>
      <DemoControls compact />
    </SheetFrame>
  );
}
