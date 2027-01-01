import { addDays, daysBetween, qty, type Unit } from '../../shared/format';
import type { Ctx } from '../method';
import { rates } from '../modules/purchasing';
import { ingredients } from '../modules/stock';
import { daysOfStock, outlook } from './forecast';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export type StockState = 'out' | 'low' | 'ok';
export interface StockRow {
  id: number; name: string; unit: Unit; stock: number; avg_cost: number; min_stock: number; shelf_days: number | null; value: number;
  perDay: number; lasts: number | null; state: StockState;
}
export function stockRows(c: Ctx): StockRow[] {
  const o = outlook(c);
  return ingredients(c).map(({ active: _a, ...g }) => {
    const use = o.usage.get(g.id);
    const lasts = daysOfStock(g.stock, use);
    const state: StockState = g.stock <= 0 ? 'out' : g.stock < g.min_stock || lasts < 1.5 ? 'low' : 'ok';
    return { ...g, value: Math.round(Math.max(g.stock, 0) * g.avg_cost), perDay: use ? sum(use.slice(0, 7)) / 7 : 0, lasts: Number.isFinite(lasts) ? Math.round(lasts * 10) / 10 : null, state };
  });
}

export interface Suggestion {
  ingredientId: number; name: string; unit: Unit; stock: number; onOrder: number; need: number; days: number; lasts: number | null; urgent: boolean; reason: string;
  supplierId: number | null; supplier: string | null; packQty: number | null; packs: number; price: number | null; cost: number;
  alternatives: { supplierId: number; supplier: string; packQty: number; price: number }[];
}
/** What to buy so that stock lasts until the delivery after next, without buying more than will keep. */
export function suggestPurchases(c: Ctx): Suggestion[] {
  const o = outlook(c);
  const known = rates(c);
  const onOrder = new Map(c.db.all<{ id: number; qty: number }>(`SELECT l.ingredient_id AS id, SUM(l.packs * l.pack_qty) AS qty FROM purchase_lines l JOIN purchases p ON p.id = l.purchase_id
    WHERE p.status IN ('draft','ordered') GROUP BY l.ingredient_id`).map((r) => [r.id, r.qty]));
  return stockRows(c).flatMap((g): Suggestion[] => {
    const offers = known.filter((r) => r.ingredient_id === g.id);
    const best = offers[0];
    const lead = best?.lead_days ?? 1;
    const days = Math.min(lead + c.settings.purchaseDays, 40);
    const use = o.usage.get(g.id) ?? [];
    const need = sum(use.slice(0, days));
    let target = Math.max(need * 1.2, g.min_stock); // 20% spare for busy days
    if (g.shelf_days) target = Math.min(target, Math.max(sum(use.slice(0, g.shelf_days)), g.min_stock));
    const coming = onOrder.get(g.id) ?? 0;
    const missing = target - Math.max(g.stock, 0) - coming;
    if (missing <= Math.max(target * 0.02, 0.001)) return [];
    const packs = best ? Math.max(1, Math.ceil(missing / best.pack_qty - 0.05)) : 0;
    const lasts = g.lasts;
    const reason = need > 0
      ? `${lasts === null ? 'Stock is below your minimum' : lasts < 0.1 ? 'Nothing left' : `Stock lasts about ${lasts} days`}. Expected use in ${days} days: ${qty(g.unit === 'pcs' ? Math.ceil(need) : need, g.unit)}.`
      : `Below your minimum of ${qty(g.min_stock, g.unit)}.`;
    return [{
      ingredientId: g.id, name: g.name, unit: g.unit, stock: g.stock, onOrder: coming, need, days, lasts, urgent: lasts !== null && lasts <= lead + 0.5 && coming === 0, reason,
      supplierId: best?.supplier_id ?? null, supplier: best?.supplier ?? null, packQty: best?.pack_qty ?? null, packs, price: best?.price ?? null, cost: best ? packs * best.price : 0,
      alternatives: offers.map((r) => ({ supplierId: r.supplier_id, supplier: r.supplier, packQty: r.pack_qty, price: r.price })),
    }];
  }).sort((a, b) => Number(b.urgent) - Number(a.urgent) || (a.lasts ?? 99) - (b.lasts ?? 99));
}

export interface WasteRisk { ingredientId: number; name: string; unit: Unit; qty: number; value: number; expiry: string | null; daysLeft: number | null; kind: 'expired' | 'expiring' | 'excess'; advice: string }
/** Compares what is in stock, oldest first, with what the kitchen is expected to use before it expires. */
export function wasteRisks(c: Ctx): WasteRisk[] {
  const o = outlook(c);
  const risks: WasteRisk[] = [];
  for (const g of stockRows(c)) {
    if (g.stock <= 0) continue;
    const use = o.usage.get(g.id) ?? [];
    // Oldest stock is used first, so what is left must come from the newest deliveries.
    let left = g.stock;
    const batches: { qty: number; expiry: string | null }[] = [];
    for (const m of c.db.all<{ qty: number; day: string; expiry: string | null }>("SELECT qty, day, expiry FROM stock_moves WHERE ingredient_id = ? AND kind IN ('purchase','opening') ORDER BY id DESC LIMIT 60", g.id)) {
      if (left <= 0) break;
      const take = Math.min(left, m.qty);
      const expiry = m.expiry ?? (g.shelf_days ? addDays(m.day, g.shelf_days) : null);
      const same = batches.find((b) => b.expiry === expiry);
      if (same) same.qty += take; else batches.push({ qty: take, expiry });
      left -= take;
    }
    let consumedBefore = 0;
    let risky = false;
    for (const b of batches.filter((x) => x.expiry).sort((x, y) => (x.expiry! < y.expiry! ? -1 : 1))) {
      const daysLeft = daysBetween(c.day, b.expiry!);
      const canUse = Math.max(0, sum(use.slice(0, Math.max(0, daysLeft + 1))) - consumedBefore);
      const over = daysLeft < 0 ? b.qty : Math.max(0, b.qty - canUse);
      consumedBefore += b.qty - over;
      if (over < Math.max(b.qty * 0.05, 0.001) || daysLeft > 10) continue;
      risky = true;
      risks.push({
        ingredientId: g.id, name: g.name, unit: g.unit, qty: over, value: Math.round(over * g.avg_cost), expiry: b.expiry, daysLeft, kind: daysLeft < 0 ? 'expired' : 'expiring',
        advice: daysLeft < 0 ? 'Check it. If it is spoiled, record it as wastage.' : `About ${qty(over, g.unit)} will not be used in time. Plan a special with it, and buy less next time.`,
      });
    }
    const lasts = daysOfStock(g.stock, use);
    const month = sum(use.slice(0, 30));
    if (!risky && o.historyDays >= 14 && lasts > 30 && g.stock > g.min_stock * 2 && g.value > 5000) {
      const over = g.stock - Math.max(month, g.min_stock);
      if (over > 0) risks.push({ ingredientId: g.id, name: g.name, unit: g.unit, qty: over, value: Math.round(over * g.avg_cost), expiry: null, daysLeft: null, kind: 'excess',
        advice: month > 0 ? 'More than a month of stock. Do not buy more for now.' : 'No dish on the menu uses this. Check the recipes, or use it up.' });
    }
  }
  return risks.sort((a, b) => ['expired', 'expiring', 'excess'].indexOf(a.kind) - ['expired', 'expiring', 'excess'].indexOf(b.kind) || b.value - a.value);
}
