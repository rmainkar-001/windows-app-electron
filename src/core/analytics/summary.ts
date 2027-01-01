import { addDays, type Channel, CHANNELS, daysBetween, type PayMethod } from '../../shared/format';
import type { Ctx } from '../method';

export interface Summary {
  from: string; to: string; days: number;
  orders: number; netSales: number; gst: number; collected: number; averageBill: number; discount: number;
  foodCost: number; waste: number; stockDifference: number; commission: number; expenses: number; profit: number;
  unpaid: { count: number; total: number }; cancelled: { count: number; total: number };
  /** Sales of dishes without a recipe. Their ingredient cost is unknown, so profit looks too high. */
  salesWithoutRecipe: number;
  byChannel: { channel: Channel; orders: number; sales: number; commission: number }[];
  byMethod: { method: PayMethod; amount: number }[];
  byCategory: { name: string; sales: number }[];
  byItem: { id: number; name: string; qty: number; sales: number; cost: number }[];
  byDay: { day: string; sales: number; orders: number }[];
  byHour: { hour: number; sales: number; orders: number }[];
  byExpense: { category: string; amount: number }[];
}
const DONE = "status IN ('billed','paid') AND day BETWEEN ? AND ?";
const DONE_O = "o.status IN ('billed','paid') AND o.day BETWEEN ? AND ?";

/** All sales figures are without GST. */
export function summarise(c: Ctx, from: string, to: string): Summary {
  const { db } = c;
  const t = db.get<{ orders: number; sales: number; gst: number; total: number; discount: number; food: number; commission: number }>(`
    SELECT COUNT(*) AS orders, COALESCE(SUM(taxable),0) AS sales, COALESCE(SUM(cgst+sgst),0) AS gst, COALESCE(SUM(total),0) AS total, COALESCE(SUM(discount),0) AS discount,
      COALESCE(SUM(food_cost),0) AS food, COALESCE(SUM(commission),0) AS commission FROM orders WHERE ${DONE}`, from, to)!;
  const moved = (kind: string) => Math.round(-db.value('SELECT SUM(value) FROM stock_moves WHERE kind = ? AND day BETWEEN ? AND ?', kind, from, to)) || 0;
  const waste = moved('waste');
  const stockDifference = moved('count');
  const byExpense = db.all<{ category: string; amount: number }>('SELECT category, SUM(amount) AS amount FROM expenses WHERE day BETWEEN ? AND ? GROUP BY category ORDER BY amount DESC', from, to);
  const expenses = byExpense.reduce((s, e) => s + e.amount, 0);
  const group = (extra: string) => db.get<{ count: number; total: number }>(`SELECT COUNT(*) AS count, COALESCE(SUM(total),0) AS total FROM orders WHERE status = '${extra}' AND day BETWEEN ? AND ?`, from, to)!;
  const perDay = new Map(db.all<{ day: string; sales: number; orders: number }>(`SELECT day, SUM(taxable) AS sales, COUNT(*) AS orders FROM orders WHERE ${DONE} GROUP BY day`, from, to).map((d) => [d.day, d]));
  const hours = new Map<number, { hour: number; sales: number; orders: number }>();
  for (const o of db.all<{ billed_at: number; taxable: number }>(`SELECT billed_at, taxable FROM orders WHERE ${DONE}`, from, to)) {
    const hour = new Date(o.billed_at).getHours();
    const h = hours.get(hour) ?? { hour, sales: 0, orders: 0 };
    h.sales += o.taxable; h.orders++;
    hours.set(hour, h);
  }
  const order = (h: number) => (h - c.settings.dayStartHour + 24) % 24;
  const days = daysBetween(from, to) + 1;
  return {
    from, to, days, orders: t.orders, netSales: t.sales, gst: t.gst, collected: t.total, averageBill: t.orders ? Math.round(t.sales / t.orders) : 0, discount: t.discount,
    foodCost: t.food, waste, stockDifference, commission: t.commission, expenses, profit: t.sales - t.food - waste - stockDifference - t.commission - expenses,
    unpaid: group('billed'), cancelled: group('void'),
    salesWithoutRecipe: db.value(`SELECT SUM(l.taxable) FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN items i ON i.id = l.item_id WHERE ${DONE_O}
      AND (NOT EXISTS (SELECT 1 FROM recipes r WHERE r.item_id = l.item_id) OR (i.kind = 'product' AND l.cost = 0))`, from, to),
    byChannel: db.all<Summary['byChannel'][number]>(`SELECT channel, COUNT(*) AS orders, SUM(taxable) AS sales, SUM(commission) AS commission FROM orders WHERE ${DONE} GROUP BY channel`, from, to)
      .sort((a, b) => Object.keys(CHANNELS).indexOf(a.channel) - Object.keys(CHANNELS).indexOf(b.channel)),
    byMethod: db.all(`SELECT p.method, SUM(p.amount) AS amount FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.status = 'paid' AND p.day BETWEEN ? AND ? GROUP BY p.method ORDER BY amount DESC`, from, to),
    byCategory: db.all(`SELECT k.name, SUM(l.taxable) AS sales FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN items i ON i.id = l.item_id JOIN categories k ON k.id = i.category_id WHERE ${DONE_O} GROUP BY k.id ORDER BY sales DESC`, from, to),
    byItem: db.all(`SELECT i.id, i.name, SUM(l.qty * COALESCE(l.weight / 1000.0, 1)) AS qty, SUM(l.taxable) AS sales, SUM(l.cost) AS cost FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN items i ON i.id = l.item_id WHERE ${DONE_O} GROUP BY i.id ORDER BY sales DESC`, from, to),
    byDay: Array.from({ length: Math.min(days, 400) }, (_, i) => perDay.get(addDays(from, i)) ?? { day: addDays(from, i), sales: 0, orders: 0 }),
    byHour: [...hours.values()].sort((a, b) => order(a.hour) - order(b.hour)),
    byExpense,
  };
}

/** For the accountant. Platform sales are listed apart, because the platform pays that GST. */
export function gstReport(c: Ctx, from: string, to: string) {
  return {
    rates: c.db.all<{ gst_bp: number; bills: number; taxable: number; cgst: number; sgst: number }>(`SELECT x.gst_bp, COUNT(*) AS bills, SUM(x.taxable) AS taxable, SUM(x.cgst) AS cgst, SUM(x.sgst) AS sgst
      FROM order_taxes x JOIN orders o ON o.id = x.order_id WHERE ${DONE_O} GROUP BY x.gst_bp ORDER BY x.gst_bp`, from, to),
    platform: c.db.all<{ channel: Channel; orders: number; sales: number }>(`SELECT channel, COUNT(*) AS orders, SUM(taxable) AS sales FROM orders WHERE tax_mode = 'platform' AND ${DONE} GROUP BY channel`, from, to),
    bills: c.db.all<{ bill_no: string; day: string; customer_gstin: string; status: string; taxable: number; cgst: number; sgst: number; round_off: number; total: number; channel: Channel }>(
      `SELECT bill_no, day, customer_gstin, status, taxable, cgst, sgst, round_off, total, channel FROM orders WHERE bill_no IS NOT NULL AND day BETWEEN ? AND ? ORDER BY series, fy, bill_seq`, from, to),
  };
}
