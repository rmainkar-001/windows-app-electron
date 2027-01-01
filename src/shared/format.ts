/** Money is always whole paise. Stock is always in g, ml or pcs. Days are 'YYYY-MM-DD' in shop time. */
export type Unit = 'g' | 'ml' | 'pcs';

const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const upTo3 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });

export const money = (paise: number): string => `${paise < 0 ? '-' : ''}₹${inr.format(Math.abs(paise) / 100)}`;
/** For headlines and charts, where paise are noise. */
export const rupees = (paise: number): string => `${paise <= -50 ? '-' : ''}₹${whole.format(Math.abs(paise) / 100)}`;
export const count = (n: number): string => whole.format(n);
export const percent = (ratio: number, digits = 0): string => `${(ratio * 100).toFixed(digits)}%`;

export function qty(n: number, unit: Unit): string {
  if (unit === 'pcs') return `${upTo3.format(Math.round(n * 100) / 100)} pcs`;
  const big = unit === 'g' ? 'kg' : 'l';
  return Math.abs(n) >= 1000 ? `${upTo3.format(Math.round(n / 10) / 100)} ${big}` : `${upTo3.format(Math.round(n * 10) / 10)} ${unit}`;
}
/** People buy and price in kg, l and pcs. */
export const bigUnit = (unit: Unit): { label: string; factor: number } =>
  unit === 'g' ? { label: 'kg', factor: 1000 } : unit === 'ml' ? { label: 'l', factor: 1000 } : { label: 'pcs', factor: 1 };

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toDate = (day: string): Date => { const [y, m, d] = day.split('-').map(Number); return new Date(y!, m! - 1, d!); };
export const addDays = (day: string, n: number): string => { const d = toDate(day); d.setDate(d.getDate() + n); return isoDay(d); };
export const daysBetween = (from: string, to: string): number => Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000);
export const dayLabel = (day: string): string => toDate(day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
export const longDay = (day: string): string => toDate(day).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const time = (at: number): string => new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
export const clock = (minutes: number): string => {
  const h = Math.floor(minutes / 60) % 24;
  return `${h % 12 || 12}:${pad(minutes % 60)} ${h < 12 ? 'am' : 'pm'}`;
};
export const hourLabel = (h: number): string => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const CHANNELS = { dinein: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery', swiggy: 'Swiggy', zomato: 'Zomato' } as const;
export type Channel = keyof typeof CHANNELS;
export const isPlatform = (c: Channel): boolean => c === 'swiggy' || c === 'zomato';
export const METHODS = { cash: 'Cash', upi: 'UPI', card: 'Card', platform: 'Swiggy/Zomato', bank: 'Bank transfer', account: 'Udhaar account' } as const;
export type PayMethod = keyof typeof METHODS;

export const EXPENSE_CATEGORIES = ['Rent', 'Salaries', 'Electricity', 'Gas', 'Water', 'Repairs', 'Packaging', 'Marketing', 'Licences and fees', 'Other'] as const;
export const WASTE_REASONS = ['Spoiled', 'Expired', 'Spilled or burnt', 'Returned by guest', 'Other'] as const;
/** Questions the chat can answer, offered as a starting point. */
export const EXAMPLES = ['How much did we sell yesterday?', 'Show the last 30 days', 'What was our profit last month?', 'Which dishes sell best?', 'What should I buy today?', 'How much will we sell tomorrow?', 'Which dishes make the least money?', 'What might go to waste?', 'How much came from Swiggy this month?', 'How are we doing this week?'];
