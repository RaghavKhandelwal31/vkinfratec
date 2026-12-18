/**
 * Parse a user-entered rupee string/number into integer paise.
 * Returns null if invalid, <= 0, or more than 2 decimal places.
 */
export function rupeesToPaise(raw: string | number): number | null {
  const normalized = String(raw).replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;

  const [wholePart = '0', fracPart = ''] = normalized.split('.');
  const whole = Number.parseInt(wholePart, 10);
  const paise = Number.parseInt(fracPart.padEnd(2, '0'), 10);
  const total = whole * 100 + paise;

  if (!Number.isSafeInteger(total) || total <= 0) return null;
  return total;
}

export function paiseToRupeesInput(paise: number): string {
  const whole = Math.floor(paise / 100);
  const rem = paise % 100;
  return rem === 0 ? String(whole) : `${whole}.${String(rem).padStart(2, '0')}`;
}

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const inrExactFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(paise: number, signed = false): string {
  const abs = Math.abs(paise);
  const formatted =
    abs % 100 === 0 ? inrWholeFormatter.format(abs / 100) : inrExactFormatter.format(abs / 100);
  if (paise < 0) return `-${formatted}`;
  if (signed && paise > 0) return `+${formatted}`;
  return formatted;
}

/** Return current calendar date in IST (Asia/Kolkata) as YYYY-MM-DD. */
export function todayIST(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function parseYmdUtcMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

/**
 * Offline supervisor entries keep their saved India date if within the last 3 days
 * and not in the future; otherwise fall back to today's IST date and audit claimed date.
 */
export function resolveSupervisorTxnDate(
  claimedYmd: string,
  todayYmd: string = todayIST()
): { txnDate: string; adjusted: boolean; claimedTxnDate?: string } {
  const diffDays = Math.round((parseYmdUtcMs(todayYmd) - parseYmdUtcMs(claimedYmd)) / 86_400_000);
  if (Number.isFinite(diffDays) && diffDays >= 0 && diffDays <= 3) {
    return { txnDate: claimedYmd, adjusted: false };
  }
  return { txnDate: todayYmd, adjusted: true, claimedTxnDate: claimedYmd };
}

const EN_ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const EN_TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

const HI_0_TO_99 = [
  'शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ',
  'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस',
  'बीस', 'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस', 'उनतीस',
  'तीस', 'इकतीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस',
  'चालीस', 'इकतालीस', 'बयालीस', 'तैंतालीस', 'चौवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास',
  'पचास', 'इक्यावन', 'बावन', 'तिरेपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ',
  'साठ', 'इकसठ', 'बासठ', 'तिरेसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ', 'अड़सठ', 'उनहत्तर',
  'सत्तर', 'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छिहत्तर', 'सतहत्तर', 'अठहत्तर', 'उनासी',
  'अस्सी', 'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सतासी', 'अठासी', 'नवासी',
  'नब्बे', 'इक्यानवे', 'बानवे', 'तिरानवे', 'चौरानवे', 'पचानवे', 'छियानवे', 'सत्तानवे', 'अट्ठानवे', 'निन्यानवे',
];

function twoDigitsEn(n: number): string {
  if (n < 20) return EN_ONES[n] ?? '';
  const tens = EN_TENS[Math.floor(n / 10)] ?? '';
  const ones = EN_ONES[n % 10] ?? '';
  return ones ? `${tens}-${ones}` : tens;
}

function intToIndianWords(num: number, lang: 'en' | 'hi'): string {
  if (num === 0) return lang === 'hi' ? 'शून्य' : 'Zero';

  const crore = Math.floor(num / 10_000_000);
  const lakh = Math.floor((num % 10_000_000) / 100_000);
  const thousand = Math.floor((num % 100_000) / 1_000);
  const hundred = Math.floor((num % 1_000) / 100);
  const rest = num % 100;

  if (lang === 'hi') {
    const parts: string[] = [];
    if (crore > 0) parts.push(`${crore >= 100 ? intToIndianWords(crore, 'hi') : HI_0_TO_99[crore]} करोड़`);
    if (lakh > 0) parts.push(`${HI_0_TO_99[lakh]} लाख`);
    if (thousand > 0) parts.push(`${HI_0_TO_99[thousand]} हज़ार`);
    if (hundred > 0) parts.push(`${HI_0_TO_99[hundred]} सौ`);
    if (rest > 0) parts.push(HI_0_TO_99[rest]!);
    return parts.join(' ');
  }

  const parts: string[] = [];
  if (crore > 0) parts.push(`${crore >= 100 ? intToIndianWords(crore, 'en') : twoDigitsEn(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsEn(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsEn(thousand)} Thousand`);
  if (hundred > 0) parts.push(`${EN_ONES[hundred]} Hundred`);
  if (rest > 0) parts.push(twoDigitsEn(rest));
  return parts.join(' ');
}

/** Convert an integer paise amount to Indian numbering words (Rupees / रुपये + Paise if present). */
export function amountToWords(paise: number, lang: 'en' | 'hi'): string {
  const safe = Math.max(0, Math.round(paise));
  const rupees = Math.floor(safe / 100);
  const remPaise = safe % 100;
  const rupeesWords = intToIndianWords(rupees, lang);

  if (lang === 'hi') {
    if (remPaise === 0) return `${rupeesWords} रुपये`;
    return `${rupeesWords} रुपये और ${HI_0_TO_99[remPaise]} पैसे`;
  }
  const rupeeUnit = rupees === 1 ? 'Rupee' : 'Rupees';
  if (remPaise === 0) return `${rupeesWords} ${rupeeUnit}`;
  const paiseUnit = remPaise === 1 ? 'Paisa' : 'Paise';
  return `${rupeesWords} ${rupeeUnit} and ${twoDigitsEn(remPaise)} ${paiseUnit}`;
}
