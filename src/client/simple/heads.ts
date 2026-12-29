import {
  ArrowLeftRight,
  Briefcase,
  Ellipsis,
  Fuel,
  Handshake,
  HardHat,
  House,
  ShoppingBasket,
  Tag,
  Tractor,
  Truck,
  Users,
  UtensilsCrossed,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { Lang } from '@shared/i18n';
import type { HeadItem } from '../lib/api';

interface HeadLook {
  Icon: LucideIcon;
  color: string;
  /** Short everyday names approved in the design prototype */
  hi: string;
  en: string;
  /** The name the database starts with; if Vikram sir renamed the head, his name is shown instead */
  defaultHi: string;
  defaultEn: string;
}

const LOOKS: Record<string, HeadLook> = {
  hd_diesel: { Icon: Truck, color: '#C2410C', hi: 'डीज़ल', en: 'Diesel', defaultHi: 'डीज़ल', defaultEn: 'Diesel' },
  hd_petrol: { Icon: Fuel, color: '#E8590C', hi: 'पेट्रोल', en: 'Petrol', defaultHi: 'पेट्रोल', defaultEn: 'Petrol' },
  hd_maintenance: { Icon: Wrench, color: '#B45309', hi: 'मरम्मत', en: 'Repair', defaultHi: 'मेंटेनेंस / मरम्मत', defaultEn: 'Maintenance' },
  hd_machine_rent: { Icon: Tractor, color: '#D97706', hi: 'मशीन किराया', en: 'Machine rent', defaultHi: 'मशीन किराया', defaultEn: 'Machine Rent' },
  hd_labour: { Icon: Users, color: '#1C64C8', hi: 'मज़दूरी', en: 'Labour', defaultHi: 'लेबर / मजदूरी', defaultEn: 'Labour' },
  hd_peti_contractor: { Icon: HardHat, color: '#0B5CAD', hi: 'पेटी ठेकेदार', en: 'Contractor', defaultHi: 'पेटी ठेकेदार', defaultEn: 'Peti Contractor' },
  hd_salary: { Icon: Wallet, color: '#0E7490', hi: 'सैलरी', en: 'Salary', defaultHi: 'सैलरी / वेतन', defaultEn: 'Salary' },
  hd_food: { Icon: UtensilsCrossed, color: '#2F8A3E', hi: 'खाना', en: 'Food', defaultHi: 'खाना / नाश्ता', defaultEn: 'Food' },
  hd_ration: { Icon: ShoppingBasket, color: '#5C8A0D', hi: 'राशन', en: 'Ration', defaultHi: 'राशन', defaultEn: 'Ration' },
  hd_rent: { Icon: House, color: '#0F7A63', hi: 'किराया', en: 'Rent', defaultHi: 'किराया', defaultEn: 'Rent' },
  hd_electricity: { Icon: Zap, color: '#B98900', hi: 'बिजली', en: 'Electricity', defaultHi: 'बिजली बिल', defaultEn: 'Electricity' },
  hd_party_payment: { Icon: Handshake, color: '#6D44D6', hi: 'पार्टी पेमेंट', en: 'Party payment', defaultHi: 'पार्टी पेमेंट', defaultEn: 'Party Payment' },
  hd_transfer: { Icon: ArrowLeftRight, color: '#8E3BB0', hi: 'ट्रांसफर', en: 'Transfer', defaultHi: 'ट्रांसफर', defaultEn: 'Transfer' },
  hd_office: { Icon: Briefcase, color: '#4B5563', hi: 'ऑफिस', en: 'Office', defaultHi: 'ऑफिस खर्च', defaultEn: 'Office' },
  hd_others: { Icon: Ellipsis, color: '#6B7280', hi: 'अन्य', en: 'Other', defaultHi: 'अन्य खर्च', defaultEn: 'Others' },
};

export const IN_COLOR = '#0E7A4B';

export function headLook(headId: string): { Icon: LucideIcon; color: string } {
  const look = LOOKS[headId];
  return look ? { Icon: look.Icon, color: look.color } : { Icon: Tag, color: '#4B5563' };
}

export function headName(head: Pick<HeadItem, 'id' | 'nameHi' | 'nameEn'>, lang: Lang): string {
  const look = LOOKS[head.id];
  if (lang === 'hi') return look && head.nameHi === look.defaultHi ? look.hi : head.nameHi || head.nameEn;
  return look && head.nameEn === look.defaultEn ? look.en : head.nameEn || head.nameHi;
}

/** Most used heads first in the "what was it for" grid */
export const FREQUENT_HEADS = ['hd_diesel', 'hd_labour', 'hd_food'];

/** Heads offered for money received from a party */
export const RECEIVED_HEADS = ['hd_party_payment', 'hd_transfer', 'hd_others'];
