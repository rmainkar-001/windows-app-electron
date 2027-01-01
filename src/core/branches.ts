import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { addDays } from '../shared/format';
import { stockRows } from './analytics/planning';
import type { Ctx } from './method';
import { day, int, list, num, obj, str } from './validate';

/**
 * Branches keep their own data, so each works without internet. Every branch writes one small file
 * with daily totals to a folder they share (Google Drive, OneDrive or a network drive).
 * No customer, staff or bill details are in it.
 */
const signed = int(-1e12, 1e12);
const shape = obj({
  version: int(1, 1), id: str(40, 1), restaurant: str(80), branch: str(60), updatedAt: num(0, 1e14), lowStock: int(0, 1e6),
  days: list(obj({ day, sales: signed, orders: int(0, 1e7), foodCost: signed, waste: signed, stockDifference: signed, commission: signed, expenses: signed, profit: signed }), 400),
});
export type BranchSummary = ReturnType<typeof shape>;
export const BRANCH_DAYS = 370;
const MAX_FILE = 1024 * 1024;

export const branchFile = (id: string): string => `branch-${id}.json`;

export function branchSummary(c: Ctx, id: string): BranchSummary {
  const from = addDays(c.day, -BRANCH_DAYS);
  const days = new Map<string, BranchSummary['days'][number]>();
  const at = (d: string) => {
    let x = days.get(d);
    if (!x) { x = { day: d, sales: 0, orders: 0, foodCost: 0, waste: 0, stockDifference: 0, commission: 0, expenses: 0, profit: 0 }; days.set(d, x); }
    return x;
  };
  for (const r of c.db.all<{ day: string; orders: number; sales: number; food: number; commission: number }>(`SELECT day, COUNT(*) AS orders, SUM(taxable) AS sales, SUM(food_cost) AS food, SUM(commission) AS commission
    FROM orders WHERE status IN ('billed','paid') AND day BETWEEN ? AND ? GROUP BY day`, from, c.day)) Object.assign(at(r.day), { orders: r.orders, sales: r.sales, foodCost: r.food, commission: r.commission });
  for (const r of c.db.all<{ day: string; sales: number; cost: number }>('SELECT day, SUM(taxable) AS sales, SUM(cost) AS cost FROM returns WHERE day BETWEEN ? AND ? GROUP BY day', from, c.day)) { const x = at(r.day); x.sales -= r.sales; x.foodCost -= r.cost; }
  for (const r of c.db.all<{ day: string; kind: string; value: number }>("SELECT day, kind, SUM(value) AS value FROM stock_moves WHERE kind IN ('waste','count') AND day BETWEEN ? AND ? GROUP BY day, kind", from, c.day)) {
    at(r.day)[r.kind === 'waste' ? 'waste' : 'stockDifference'] = Math.round(-r.value) || 0;
  }
  for (const r of c.db.all<{ day: string; amount: number }>('SELECT day, SUM(amount) AS amount FROM expenses WHERE day BETWEEN ? AND ? GROUP BY day', from, c.day)) at(r.day).expenses = r.amount;
  for (const d of days.values()) d.profit = d.sales - d.foodCost - d.waste - d.stockDifference - d.commission - d.expenses;
  return {
    version: 1, id, restaurant: c.settings.restaurantName, branch: c.settings.branchName, updatedAt: c.now.getTime(),
    lowStock: stockRows(c).filter((r) => r.state !== 'ok').length, days: [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
  };
}

/** Other branches' files are checked like any other input. Damaged or foreign files are skipped. */
export function readBranch(folder: string, name: string): BranchSummary | null {
  if (!/^branch-[0-9a-f-]{36}\.json$/.test(name)) return null;
  try {
    const file = join(folder, name);
    if (statSync(file).size > MAX_FILE) return null;
    const b = shape(JSON.parse(readFileSync(file, 'utf8')), 'branch');
    return branchFile(b.id) === name ? b : null;
  } catch {
    return null;
  }
}
