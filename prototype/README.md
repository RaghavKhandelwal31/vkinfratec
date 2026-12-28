# VK Infratec — new mobile design (clickable prototype)

This folder is a **design prototype only**. It shows how the new app looks and responds on an Android phone.

- It is not connected to the API or the database. All data is made up and lives in memory.
- Nothing is saved. Reloading the page starts again.
- It has its own build and is not part of the live app or the Vercel deploy.

## How to open it

From the repo root:

```bash
npm run proto:dev
```

- **On the PC:** open <http://localhost:5180>. You get a phone frame with a demo panel next to it.
- **On an Android phone (best):** connect the phone to the same Wi-Fi as the PC and open `http://<PC-IP>:5180`. Find the PC's IP with `ipconfig` (IPv4 address). Windows may ask to allow Node through the firewall; allow it for private networks. On the phone the app fills the screen. A small tab on the right edge opens the demo controls.
- **Built version:** `npm run proto:build`, then `npm run proto:preview` (port 5181).

### Demo controls

The side panel on the PC, or the edge tab on a phone, lets you:

- switch between **Ramesh (supervisor)** and **Vikram sir (owner)**,
- switch **Hindi / English**,
- turn the **network off** to see how entries wait on the phone and upload later,
- **send a phone notification** to see what a push notification will look like and how its buttons work,
- start again from the **language screen**, or reset the demo data,
- switch the phone frame between a common phone (412 px wide) and a small, low-cost phone (360 px wide).

On the PC frame, the ◁ button under the screen is the Android back button.

## Design direction: "Bahi-Khata" (the ledger book)

The look borrows from the paper cash book that site staff already know:

- paper-coloured background, dark ink text,
- **green always means money in, red always means money out**,
- safety amber for "needs your attention".

Every money action ends on a **receipt slip (पर्ची)** with a torn edge. The slip shows the amount in big digits and in words, cheque-style, so people can read it back before saving.

Fonts: Baloo 2 for headings and numbers, Noto Sans Devanagari for text. Both have clear Hindi letters.

### Rules the screens follow (for users educated up to 8th grade)

1. **One question per screen.** Money in or out is 4 short steps: how much → what for → bill photo → check the slip. The current app uses one long form.
2. **Pictures and colour before words.** Each expense type has its own icon and colour. The two biggest buttons on Home are the green "पैसा आया" and the red "पैसा गया".
3. **Hindi first, plain words.** Words like "ledger", "head", or "voucher" are not used. Hindi is the default and every label has a Hindi version; English is one tap away. Only everyday terms such as UPI, PIN, and km stay in English.
4. **No typing for numbers.** A large number pad replaces the phone keyboard. The amount is also written out in words ("एक हज़ार दो सौ पचास रुपये").
5. **Nothing is final without a check.** Every money action shows the slip first. After saving, a large tick and a short vibration confirm it.
6. **"सुनें" (Listen) buttons** read the help text aloud using the phone's own Hindi voice.
7. **Mistakes are easy to undo.** Every slip row has a "बदलें" (change) button. Saved entries can only be changed through "गलती ठीक करवाएं", which asks Vikram sir. This matches the backend rule that records are never deleted.

### Android-first choices

- A **bottom tab bar** within thumb reach replaces the burger menu: 4 tabs for supervisors, 5 for the owner.
- The **Android back button goes one step back** inside a flow, so a typed amount is never lost. On a non-Home tab, it goes to Home.
- Touch targets are at least 44–60 px. Main buttons sit at the bottom of the screen.
- Layouts are checked at 360 px width, which is common on low-cost phones.
- **Works without network:** entries are marked "भेजना बाकी" (not sent yet) and upload by themselves later.

### Ready for notifications

- Everything that needs a person shows up on Home under **"ज़रूरी काम"** (to do). This covers money sent by Vikram sir, his questions, and cash count requests.
- Each future push notification maps to one of these items and opens that exact task.
- The notification banner in the demo shows what Android will display. The app controls the title, text, colour, and up to 3 buttons. The buttons work: "हाँ, मिल गए" confirms received money without opening the app.
- The **सूचनाएं** (notifications) screen keeps a list of past notifications.

## Screens

Add these to `http://localhost:5180/`. Add `&lang=en` for English, or `&clean=1` to hide the demo tab on a phone.

| Screen | URL | Screenshot |
|---|---|---|
| Language and intro | `?phase=onboarding` | `30–33` |
| Login (mobile number, 4-digit PIN) | `?phase=login` | `34–35` |
| Supervisor home | `?role=sup&screen=home` | `01` |
| Money out: amount | `?role=sup&screen=entry&kind=out` | `02` |
| Money out: what for | `?role=sup&screen=entry&kind=out&step=what` | `03` |
| Money out: bill photo | (tap through) | `04` |
| Receipt slip (confirm) | `?role=sup&screen=entry&kind=out&step=confirm` | `05` |
| Saved | `?role=sup&screen=entry&kind=out&step=done` | `06`, `06b` (offline) |
| Money in: who gave it | `?role=sup&screen=entry&kind=in&step=what` | `07` |
| My entries | `?role=sup&screen=entries` | `08` |
| Money from Vikram sir (confirm / report a problem) | `?role=sup&sheet=handover` (`&problem=1`) | `09` |
| Reply to Vikram sir's question | `?role=sup&sheet=reply` | `10` |
| Cash count (blind count) | `?role=sup&screen=count&count=1` | `11` |
| Site work, attendance, machine meter | `?role=sup&screen=work` / `attendance` / `machine` | `12–14` |
| Notifications list | `?role=sup&screen=notifications` | `15` |
| Offline, entries waiting | `?role=sup&screen=home&offline=1` | `16` |
| Me (language, salary, help, log out) | `?role=sup&screen=me` | `17` |
| How to use the app | `?role=sup&screen=guide` | `18` |
| Owner: today | `?role=owner&screen=o-today` | `20` |
| Owner: check entries | `?role=owner&screen=o-check` | `21` |
| Owner: ask a question | `?role=owner&screen=o-check&sheet=ask` | `22` |
| Owner: money and handovers | `?role=owner&screen=o-money` | `23` |
| Owner: give money (4 steps) | `?role=owner&screen=give` (`&step=confirm`) | `24–26` |
| Owner: team and permissions | `?role=owner&screen=o-team` (`&sheet=person&person=mahesh`) | `27–28` |
| Owner: more | `?role=owner&screen=o-more` | `29` |
| Phone notification (PC frame) | demo panel → "फोन पर सूचना भेजें" | `41`, `43` |
| Small phone (360 px) | `?phone=small` on PC | `50`, `52`, `55` |
| English | `&lang=en` | `60–61` |

Screenshots are in [`screenshots/`](screenshots/).

## What is mocked or not designed yet

- **Mocked:** login (any number and PIN works), camera (shows a sample bill), phone calls, the video, and all saving.
- **Not designed yet:** the owner's add-person form, reports and Excel export, salary screens, the sites list and expense-type settings, the change history, the material entry form, and a large photo zoom with pinch.
- The permission rules shown in the person sheet copy the server rules on branch `fix/backend-hardening`. Turning "money" off also turns off "see everyone" and cash counts.

## Decisions (answered by the owner)

1. **Language:** Hindi stays the default for everyone; English is one tap away.
2. **Phones:** mostly recent Android phones (current version or 2–3 years old), with mixed models. Layouts are designed for 412 px and checked down to 360 px.
3. **Notifications:** phone push notifications are enough. No WhatsApp or SMS for now.
4. **Expense names and icons:** the short names and icons are OK.
5. **Phone or computer for owner tasks:** no fixed answer. Every owner task is designed phone-first; reports, salary, and settings will also get a wider layout for a computer.
6. **Notification name:** keep "VK Ledger".
