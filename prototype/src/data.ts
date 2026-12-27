import {
  ArrowLeftRight,
  Briefcase,
  Ellipsis,
  Fuel,
  Handshake,
  HardHat,
  House,
  ShoppingBasket,
  Tractor,
  Truck,
  Users,
  UtensilsCrossed,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

export type Lang = 'hi' | 'en';
export type Mode = 'cash' | 'upi' | 'bank';
export type EntryKind = 'in' | 'out';

export interface Head {
  id: string;
  hi: string;
  en: string;
  icon: LucideIcon;
  color: string;
  group: 'vehicle' | 'labour' | 'site' | 'party' | 'office';
}

/** The 15 standard heads, with short everyday names and one colour family per group. */
export const HEADS: Head[] = [
  { id: 'diesel', hi: 'डीज़ल', en: 'Diesel', icon: Truck, color: '#C2410C', group: 'vehicle' },
  { id: 'petrol', hi: 'पेट्रोल', en: 'Petrol', icon: Fuel, color: '#E8590C', group: 'vehicle' },
  { id: 'maintenance', hi: 'मरम्मत', en: 'Repair', icon: Wrench, color: '#B45309', group: 'vehicle' },
  { id: 'machine_rent', hi: 'मशीन किराया', en: 'Machine rent', icon: Tractor, color: '#D97706', group: 'vehicle' },
  { id: 'labour', hi: 'मज़दूरी', en: 'Labour', icon: Users, color: '#1C64C8', group: 'labour' },
  { id: 'peti', hi: 'पेटी ठेकेदार', en: 'Contractor', icon: HardHat, color: '#0B5CAD', group: 'labour' },
  { id: 'salary', hi: 'सैलरी', en: 'Salary', icon: Wallet, color: '#0E7490', group: 'labour' },
  { id: 'food', hi: 'खाना', en: 'Food', icon: UtensilsCrossed, color: '#2F8A3E', group: 'site' },
  { id: 'ration', hi: 'राशन', en: 'Ration', icon: ShoppingBasket, color: '#5C8A0D', group: 'site' },
  { id: 'rent', hi: 'किराया', en: 'Rent', icon: House, color: '#0F7A63', group: 'site' },
  { id: 'electricity', hi: 'बिजली', en: 'Electricity', icon: Zap, color: '#B98900', group: 'site' },
  { id: 'party', hi: 'पार्टी पेमेंट', en: 'Party payment', icon: Handshake, color: '#6D44D6', group: 'party' },
  { id: 'transfer', hi: 'ट्रांसफर', en: 'Transfer', icon: ArrowLeftRight, color: '#8E3BB0', group: 'party' },
  { id: 'office', hi: 'ऑफिस', en: 'Office', icon: Briefcase, color: '#4B5563', group: 'office' },
  { id: 'others', hi: 'अन्य', en: 'Other', icon: Ellipsis, color: '#6B7280', group: 'office' },
];

export const headById = (id: string): Head => HEADS.find((h) => h.id === id) ?? HEADS[HEADS.length - 1]!;

export interface Site {
  id: string;
  hi: string;
  en: string;
}

export const SITES: Site[] = [
  { id: 'rhs', hi: 'रायपुर हाईवे', en: 'Raipur Highway' },
  { id: 'blb', hi: 'बिलासपुर पुल', en: 'Bilaspur Bridge' },
];

export interface Entry {
  id: string;
  by: string;
  kind: EntryKind;
  paise: number;
  headId: string;
  mode: Mode;
  siteId: string;
  note: string;
  payer?: string;
  photo: boolean;
  /** Minutes since midnight */
  at: number;
  day: 0 | 1 | 2;
  sync: 'sent' | 'waiting' | 'sending';
  review: 'none' | 'checked' | 'question' | 'replied';
  question?: string;
  reply?: string;
  big?: boolean;
}

export interface Person {
  id: string;
  hi: string;
  en: string;
  roleHi: string;
  roleEn: string;
  phone: string;
  cashPaise: number;
  sites: string[];
  cash: boolean;
  work: boolean;
  viewer: boolean;
  counts: boolean;
  countOverdue?: boolean;
  lastSeenHi: string;
  lastSeenEn: string;
  active: boolean;
}

export const ME_ID = 'ramesh';

export const PEOPLE: Person[] = [
  { id: 'ramesh', hi: 'रमेश कुमार', en: 'Ramesh Kumar', roleHi: 'सुपरवाइज़र', roleEn: 'Supervisor', phone: '98765 43210', cashPaise: 1_245_000, sites: ['rhs', 'blb'], cash: true, work: true, viewer: false, counts: true, lastSeenHi: 'आज सुबह 10:40', lastSeenEn: 'Today 10:40 am', active: true },
  { id: 'suresh', hi: 'सुरेश यादव', en: 'Suresh Yadav', roleHi: 'सुपरवाइज़र', roleEn: 'Supervisor', phone: '98260 11223', cashPaise: 830_000, sites: ['rhs'], cash: true, work: true, viewer: false, counts: true, countOverdue: true, lastSeenHi: 'आज सुबह 9:12', lastSeenEn: 'Today 9:12 am', active: true },
  { id: 'mahesh', hi: 'महेश साहू', en: 'Mahesh Sahu', roleHi: 'मुंशी', roleEn: 'Munshi', phone: '99071 44556', cashPaise: 0, sites: ['blb'], cash: false, work: true, viewer: false, counts: false, lastSeenHi: 'कल शाम 6:30', lastSeenEn: 'Yesterday 6:30 pm', active: true },
  { id: 'dinesh', hi: 'दिनेश वर्मा', en: 'Dinesh Verma', roleHi: 'स्टोरकीपर', roleEn: 'Storekeeper', phone: '93011 77889', cashPaise: 215_000, sites: ['blb'], cash: true, work: true, viewer: true, counts: false, lastSeenHi: 'आज सुबह 8:05', lastSeenEn: 'Today 8:05 am', active: true },
  { id: 'anil', hi: 'अनिल पटेल', en: 'Anil Patel', roleHi: 'सुपरवाइज़र', roleEn: 'Supervisor', phone: '97520 99001', cashPaise: 1_860_000, sites: ['rhs'], cash: true, work: false, viewer: false, counts: true, lastSeenHi: '3 दिन पहले', lastSeenEn: '3 days ago', active: true },
];

export const personById = (id: string): Person => PEOPLE.find((p) => p.id === id) ?? PEOPLE[0]!;

export const RECENT_PAYERS = [
  { hi: 'शर्मा ट्रेडर्स', en: 'Sharma Traders' },
  { hi: 'गुप्ता बिल्डर्स', en: 'Gupta Builders' },
  { hi: 'पटेल ठेकेदार', en: 'Patel Contractor' },
];

export function initialEntries(): Entry[] {
  return [
    { id: 'e1', by: 'ramesh', kind: 'out', paise: 320_000, headId: 'diesel', mode: 'cash', siteId: 'rhs', note: 'JCB 3DX', photo: true, at: 9 * 60 + 15, day: 0, sync: 'sent', review: 'checked' },
    { id: 'e2', by: 'ramesh', kind: 'out', paise: 45_000, headId: 'food', mode: 'cash', siteId: 'rhs', note: 'मज़दूरों का नाश्ता', photo: false, at: 9 * 60 + 40, day: 0, sync: 'sent', review: 'none' },
    { id: 'e3', by: 'ramesh', kind: 'in', paise: 200_000, headId: 'party', mode: 'upi', siteId: 'rhs', note: '', payer: 'शर्मा ट्रेडर्स', photo: false, at: 10 * 60 + 5, day: 0, sync: 'sent', review: 'none' },
    { id: 'e4', by: 'ramesh', kind: 'out', paise: 280_000, headId: 'labour', mode: 'cash', siteId: 'rhs', note: '7 मज़दूर', photo: true, at: 10 * 60 + 30, day: 0, sync: 'sent', review: 'question', question: 'कल भी 7 मज़दूर थे? हाज़िरी में 5 हैं।' },
    { id: 'e5', by: 'ramesh', kind: 'out', paise: 650_000, headId: 'maintenance', mode: 'cash', siteId: 'blb', note: 'हाइवा टायर', photo: true, at: 16 * 60 + 20, day: 1, sync: 'sent', review: 'checked', big: true },
    { id: 'e6', by: 'ramesh', kind: 'out', paise: 120_000, headId: 'ration', mode: 'upi', siteId: 'rhs', note: '', photo: true, at: 12 * 60 + 10, day: 1, sync: 'sent', review: 'checked' },
    { id: 'e7', by: 'ramesh', kind: 'out', paise: 90_000, headId: 'electricity', mode: 'bank', siteId: 'rhs', note: 'नवंबर बिल', photo: true, at: 11 * 60, day: 2, sync: 'sent', review: 'checked' },
  ];
}

/** Entries from the whole team waiting for Vikram sir's check. */
export function initialReviewQueue(): Entry[] {
  return [
    { id: 'r1', by: 'suresh', kind: 'out', paise: 780_000, headId: 'machine_rent', mode: 'cash', siteId: 'rhs', note: 'पोकलेन 1 दिन', photo: true, at: 8 * 60 + 50, day: 0, sync: 'sent', review: 'none', big: true },
    { id: 'r2', by: 'ramesh', kind: 'out', paise: 45_000, headId: 'food', mode: 'cash', siteId: 'rhs', note: 'मज़दूरों का नाश्ता', photo: false, at: 9 * 60 + 40, day: 0, sync: 'sent', review: 'none' },
    { id: 'r3', by: 'dinesh', kind: 'out', paise: 365_000, headId: 'diesel', mode: 'cash', siteId: 'blb', note: 'जनरेटर', photo: true, at: 9 * 60 + 55, day: 0, sync: 'sent', review: 'none' },
    { id: 'r4', by: 'ramesh', kind: 'in', paise: 200_000, headId: 'party', mode: 'upi', siteId: 'rhs', note: '', payer: 'शर्मा ट्रेडर्स', photo: false, at: 10 * 60 + 5, day: 0, sync: 'sent', review: 'none' },
    { id: 'r5', by: 'anil', kind: 'out', paise: 150_000, headId: 'peti', mode: 'cash', siteId: 'rhs', note: 'नाली का काम', photo: true, at: 10 * 60 + 20, day: 0, sync: 'sent', review: 'replied', question: 'किस ठेकेदार को दिया?', reply: 'बबलू ठेकेदार, नाली का काम' },
  ];
}

export interface Handover {
  id: string;
  to: string;
  paise: number;
  mode: Mode;
  siteId: string;
  note: string;
  status: 'waiting' | 'got' | 'problem';
  whenHi: string;
  whenEn: string;
}

export function initialHandovers(): Handover[] {
  return [
    { id: 'h1', to: 'ramesh', paise: 500_000, mode: 'cash', siteId: 'rhs', note: 'डीज़ल और मज़दूरी के लिए', status: 'waiting', whenHi: 'आज सुबह 8:30', whenEn: 'Today 8:30 am' },
    { id: 'h2', to: 'suresh', paise: 1_000_000, mode: 'cash', siteId: 'rhs', note: '', status: 'got', whenHi: 'कल शाम 5:10', whenEn: 'Yesterday 5:10 pm' },
    { id: 'h3', to: 'dinesh', paise: 300_000, mode: 'upi', siteId: 'blb', note: '', status: 'got', whenHi: 'कल दोपहर 2:00', whenEn: 'Yesterday 2:00 pm' },
  ];
}

export interface Worker {
  id: string;
  hi: string;
  en: string;
  roleHi: string;
  roleEn: string;
  status: 'P' | 'H' | 'A' | null;
}

export function initialWorkers(): Worker[] {
  return [
    { id: 'w1', hi: 'राजू', en: 'Raju', roleHi: 'ऑपरेटर', roleEn: 'Operator', status: 'P' },
    { id: 'w2', hi: 'संतोष', en: 'Santosh', roleHi: 'ड्राइवर', roleEn: 'Driver', status: 'P' },
    { id: 'w3', hi: 'मुकेश', en: 'Mukesh', roleHi: 'हेल्पर', roleEn: 'Helper', status: null },
    { id: 'w4', hi: 'प्रकाश', en: 'Prakash', roleHi: 'मिस्त्री', roleEn: 'Mason', status: null },
    { id: 'w5', hi: 'गोपाल', en: 'Gopal', roleHi: 'चौकीदार', roleEn: 'Guard', status: 'H' },
    { id: 'w6', hi: 'विनोद', en: 'Vinod', roleHi: 'हेल्पर', roleEn: 'Helper', status: null },
  ];
}

export interface Machine {
  id: string;
  hi: string;
  en: string;
  lastMeter: number;
  unit: 'hrs' | 'km';
  done: boolean;
}

export function initialMachines(): Machine[] {
  return [
    { id: 'm1', hi: 'JCB 3DX', en: 'JCB 3DX', lastMeter: 4521.5, unit: 'hrs', done: true },
    { id: 'm2', hi: 'हाइवा टिपर', en: 'Hyva tipper', lastMeter: 88210, unit: 'km', done: false },
    { id: 'm3', hi: 'जनरेटर 62kVA', en: 'Generator 62kVA', lastMeter: 1210, unit: 'hrs', done: false },
  ];
}

export interface Notice {
  id: string;
  kind: 'money' | 'question' | 'count' | 'sync' | 'check';
  hi: string;
  en: string;
  subHi: string;
  subEn: string;
  whenHi: string;
  whenEn: string;
  unread: boolean;
}

export function initialNotices(): Notice[] {
  return [
    { id: 'n1', kind: 'money', hi: 'विक्रम सर ने ₹5,000 भेजे', en: 'Vikram sir sent ₹5,000', subHi: 'मिले हों तो "हाँ" दबाएं', subEn: 'Tap "Yes" if you got it', whenHi: 'सुबह 8:30', whenEn: '8:30 am', unread: true },
    { id: 'n2', kind: 'question', hi: 'मज़दूरी ₹2,800 पर सवाल', en: 'Question on Labour ₹2,800', subHi: 'कल भी 7 मज़दूर थे? हाज़िरी में 5 हैं।', subEn: 'Were there 7 workers? Attendance shows 5.', whenHi: 'सुबह 10:35', whenEn: '10:35 am', unread: true },
    { id: 'n3', kind: 'count', hi: 'आज कैश गिनने का दिन है', en: 'Today is cash count day', subHi: 'हाथ का नकद गिनकर लिखें', subEn: 'Count the cash you have and enter it', whenHi: 'सुबह 7:00', whenEn: '7:00 am', unread: false },
    { id: 'n4', kind: 'check', hi: 'डीज़ल ₹3,200 की जाँच हो गई', en: 'Diesel ₹3,200 was checked', subHi: 'विक्रम सर ने सही माना', subEn: 'Vikram sir marked it OK', whenHi: 'सुबह 9:50', whenEn: '9:50 am', unread: false },
  ];
}
