/** Small input checks. Every value that reaches the database passes through one of these. */
export type Parser<T> = (value: unknown, name: string) => T;

/** `message` is shown to the person using the app. */
export class AppError extends Error {
  constructor(readonly code: 'INPUT' | 'NOT_FOUND' | 'FORBIDDEN' | 'LOGIN' | 'CONFLICT' | 'OFFLINE', message: string) {
    super(message);
    this.name = 'AppError';
  }
}
const bad = (message: string) => new AppError('INPUT', message);
const label = (name: string) => name.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase());

export const str = (max = 200, min = 0): Parser<string> => (v, n) => {
  if (typeof v !== 'string') throw bad(`${label(n)} is missing.`);
  const s = v.trim();
  if (s.length < min) throw bad(min === 1 ? `${label(n)} is required.` : `${label(n)} needs at least ${min} characters.`);
  if (s.length > max) throw bad(`${label(n)} is too long.`);
  return s;
};
export const num = (min = 0, max = 1e9): Parser<number> => (v, n) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw bad(`${label(n)} must be a number.`);
  if (v < min) throw bad(min === 0 ? `${label(n)} cannot be negative.` : `${label(n)} must be at least ${min}.`);
  if (v > max) throw bad(`${label(n)} is too large.`);
  return v;
};
export const int = (min = 0, max = 1e10): Parser<number> => (v, n) => {
  const x = num(min, max)(v, n);
  if (!Number.isInteger(x)) throw bad(`${label(n)} must be a whole number.`);
  return x;
};
export const bool: Parser<boolean> = (v, n) => { if (typeof v !== 'boolean') throw bad(`${label(n)} must be yes or no.`); return v; };
export const oneOf = <const T extends string>(...options: T[]): Parser<T> => (v, n) => {
  if (!options.includes(v as T)) throw bad(`${label(n)} is not valid.`);
  return v as T;
};
export const opt = <T>(p: Parser<T>): Parser<T | null> => (v, n) => (v === undefined || v === null || v === '' ? null : p(v, n));
export const list = <T>(p: Parser<T>, max = 1000, min = 0): Parser<T[]> => (v, n) => {
  if (!Array.isArray(v)) throw bad(`${label(n)} is missing.`);
  if (v.length < min) throw bad(`Add at least one entry to ${label(n).toLowerCase()}.`);
  if (v.length > max) throw bad(`${label(n)} has too many entries.`);
  return v.map((x) => p(x, n));
};
export const obj = <S extends Record<string, Parser<unknown>>>(shape: S): Parser<{ [K in keyof S]: ReturnType<S[K]> }> => (v, n) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw bad(`${label(n)} is missing.`);
  return Object.fromEntries(Object.entries(shape).map(([k, p]) => [k, p((v as Record<string, unknown>)[k], k)])) as { [K in keyof S]: ReturnType<S[K]> };
};
export const day: Parser<string> = (v, n) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`${label(n)} must be a date.`);
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw bad(`${label(n)} is not a real date.`);
  return v;
};
export const id = int(1);
export const none: Parser<Record<string, never>> = () => ({});
