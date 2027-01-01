import { addDays, daysBetween, toDate } from '../../shared/format';
import type { Ctx } from '../method';
import type { Db } from '../db';

/** One value per day, oldest first. null = the restaurant was unexpectedly closed, so the day says nothing. */
export type Series = (number | null)[];
type Model = (history: Series, ahead: number) => number;

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const known = (xs: Series): number[] => xs.filter((x): x is number => x !== null);
/** Days with the same weekday as the day `ahead` days after the end (ahead starts at 0), newest last. */
const sameWeekday = (h: Series, ahead: number): number[] => {
  const out: number[] = [];
  for (let i = h.length + ahead - 7; i >= 0; i -= 7) if (i < h.length && h[i] !== null) out.unshift(h[i]!);
  return out;
};
const MODELS: Record<string, Model> = {
  'last 7 days': (h) => mean(known(h.slice(-7))),
  'last 4 weeks': (h) => mean(known(h.slice(-28))),
  'same weekday': (h, a) => mean(sameWeekday(h, a).slice(-4)),
  /** Recent level multiplied by how strong that weekday usually is. */
  'weekday pattern': (h, a) => {
    const all = mean(known(h.slice(-56)));
    if (!all) return 0;
    const week = sameWeekday(h.slice(-56), a);
    const index = (mean(week) / all) * (week.length / (week.length + 1)) + 1 / (week.length + 1);
    const recent = known(h.slice(-21));
    const weights = recent.map((_, i) => 0.92 ** (recent.length - 1 - i));
    return (recent.reduce((s, x, i) => s + x * weights[i]!, 0) / weights.reduce((x, y) => x + y, 0)) * index;
  },
};

export interface Forecast {
  values: number[];
  /** Typical error of one day, measured on past days that the method had not seen. null = too little history. */
  error: number | null;
  method: string;
}

/** Tries every method on the recent past and uses the one that would have been closest. */
export function forecastSeries(history: Series, days: number): Forecast {
  const first = history.findIndex((x) => x !== null && x > 0);
  const h = first < 0 ? [] : history.slice(first);
  const predict = (m: Model, from: Series) => Array.from({ length: days }, (_, a) => Math.max(0, m(from, a)));
  if (h.length < 14) return { values: predict(MODELS['last 7 days']!, h), error: null, method: 'last 7 days' };

  let best = { error: Infinity, method: 'last 7 days' };
  for (const [method, model] of Object.entries(MODELS)) {
    const misses: number[] = [];
    for (const back of [7, 14, 21]) {
      const past = h.slice(0, h.length - back);
      if (past.length < 7) continue;
      for (let a = 0; a < 7; a++) {
        const actual = h[past.length + a];
        if (actual !== null && actual !== undefined) misses.push(Math.abs(actual - Math.max(0, model(past, a))));
      }
    }
    const error = misses.length ? mean(misses) : Infinity;
    if (error < best.error * 0.99) best = { error, method };
  }
  return { values: predict(MODELS[best.method]!, h), error: Number.isFinite(best.error) ? best.error : null, method: best.method };
}

const WINDOW = 84;
interface Outlook {
  /** Number of past days with data. */
  historyDays: number;
  sales: Forecast;
  orders: Forecast;
  items: { id: number; name: string; forecast: Forecast }[];
  /** Expected use per ingredient for each day. The first is what is still to come today. */
  usage: Map<number, number[]>;
}
const cache = new WeakMap<Db, { key: string; value: Outlook }>();
/** Forecasts per item use only finished days, so a new bill today does not make them out of date. */
const itemCache = new WeakMap<Db, { key: string; value: Map<number, Forecast> }>();
export const HORIZON = 45;

/** Forecast for today and the following days, built only from complete past days. */
export function outlook(c: Ctx): Outlook {
  const key = `${c.db.revision}:${c.day}`;
  const hit = cache.get(c.db);
  if (hit?.key === key) return hit.value;

  const from = addDays(c.day, -WINDOW);
  const DONE = "o.status IN ('billed','paid') AND o.day >= ? AND o.day < ?";
  const totals = c.db.all<{ day: string; sales: number; orders: number }>(`SELECT o.day, SUM(o.taxable) AS sales, COUNT(*) AS orders FROM orders o WHERE ${DONE} GROUP BY o.day`, from, c.day);
  const start = totals.length ? totals.map((t) => t.day).sort()[0]! : c.day;
  const length = daysBetween(start, c.day);
  const at = (d: string) => daysBetween(start, d);
  const open = new Set(totals.map((t) => t.day));
  const weekdayOpen = Array.from({ length: 7 }, () => ({ open: 0, all: 0 }));
  const dayList = Array.from({ length }, (_, i) => addDays(start, i));
  for (const d of dayList) { const w = weekdayOpen[toDate(d).getDay()]!; w.all++; if (open.has(d)) w.open++; }
  const blank = (): Series => dayList.map((d) => {
    const w = weekdayOpen[toDate(d).getDay()]!;
    return open.has(d) || w.open / w.all < 0.5 ? 0 : null;
  });

  const sales = blank();
  const orders = blank();
  for (const t of totals) { sales[at(t.day)] = t.sales; orders[at(t.day)] = t.orders; }
  const past = JSON.stringify([c.day, start, c.db.get(`SELECT COUNT(*) AS n, SUM(o.total) AS t, SUM(o.id) AS i FROM orders o WHERE ${DONE}`, from, c.day), c.db.get('SELECT COUNT(*) AS n, SUM(id) AS i FROM items WHERE active = 1')]);
  let known = itemCache.get(c.db);
  if (known?.key !== past) { known = { key: past, value: new Map() }; itemCache.set(c.db, known); }
  const forecasts = known.value;
  const perItem = new Map<number, Series>();
  if (!forecasts.size) for (const r of c.db.all<{ item_id: number; day: string; qty: number }>(`SELECT l.item_id, o.day, SUM(l.qty * COALESCE(l.weight / 1000.0, 1)) AS qty FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE ${DONE} GROUP BY l.item_id, o.day`, from, c.day)) {
    let s = perItem.get(r.item_id);
    if (!s) { s = blank(); perItem.set(r.item_id, s); }
    s[at(r.day)] = r.qty;
  }
  const items = c.db.all<{ id: number; name: string }>('SELECT id, name FROM items WHERE active = 1 ORDER BY name')
    .map((i) => {
      let forecast = forecasts.get(i.id);
      if (!forecast) { forecast = forecastSeries(perItem.get(i.id) ?? [], HORIZON); forecasts.set(i.id, forecast); }
      return { ...i, forecast };
    });
  const usage = new Map<number, number[]>();
  const byItem = new Map(items.map((i) => [i.id, i.forecast.values]));
  for (const r of c.db.all<{ item_id: number; ingredient_id: number; qty: number }>('SELECT item_id, ingredient_id, qty FROM recipes')) {
    const values = byItem.get(r.item_id);
    if (!values) continue;
    const u = usage.get(r.ingredient_id) ?? Array<number>(HORIZON).fill(0);
    values.forEach((v, i) => { u[i]! += v * r.qty; });
    usage.set(r.ingredient_id, u);
  }
  // Part of today's use has already happened and is out of stock.
  for (const m of c.db.all<{ ingredient_id: number; used: number }>("SELECT ingredient_id, -SUM(qty) AS used FROM stock_moves WHERE day = ? AND kind IN ('sale','return') GROUP BY ingredient_id", c.day)) {
    const u = usage.get(m.ingredient_id);
    if (u) u[0] = Math.max(0, u[0]! - m.used);
  }
  const value = { historyDays: length, sales: forecastSeries(sales, HORIZON), orders: forecastSeries(orders, HORIZON), items, usage };
  cache.set(c.db, { key, value });
  return value;
}

/** How many days the stock lasts. Infinity when nothing is expected to use it within the horizon. */
export function daysOfStock(stock: number, usage: number[] | undefined): number {
  if (!usage) return Infinity;
  let left = Math.max(stock, 0);
  for (let i = 0; i < usage.length; i++) {
    if (usage[i]! > 0 && left < usage[i]!) return i + left / usage[i]!;
    left -= usage[i]!;
  }
  return Infinity;
}
