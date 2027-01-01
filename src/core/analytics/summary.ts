import { addDays, type Channel, CHANNELS, daysBetween, type PayMethod } from '../../shared/format';
import type { Ctx } from '../method';

export interface Summary {
  from: string; to: string; days: number;
  orders: number; netSales: number; gst: number; collected: number; averageBill: number; discount: number;
  foodCost: number; waste: number; stockDifference: number; commission: number; expenses: number; profit: number;
  /** Goods returned in this period, also for older bills. Already taken off sales, GST, cost and profit. Missing in reports saved by older versions. */
  returns?: { count: number; total: number };
  /** Udhaar given with the bills of this period, and money received for older udhaar. Sales count when sold, not when paid. */
  credit?: { given: number; collected: number };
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
  const r = db.get<{ count: number; sales: number; gst: number; total: number; cost: number }>('SELECT COUNT(*) AS count, COALESCE(SUM(taxable),0) AS sales, COALESCE(SUM(cgst+sgst),0) AS gst, COALESCE(SUM(total),0) AS total, COALESCE(SUM(cost),0) AS cost FROM returns WHERE day BETWEEN ? AND ?', from, to)!;
  const netSales = t.sales - r.sales;
  const foodCost = t.food - r.cost;
  const moved = (kind: string) => Math.round(-db.value('SELECT SUM(value) FROM stock_moves WHERE kind = ? AND day BETWEEN ? AND ?', kind, from, to)) || 0;
  const waste = moved('waste');
  const stockDifference = moved('count');
  const byExpense = db.all<{ category: string; amount: number }>('SELECT category, SUM(amount) AS amount FROM expenses WHERE day BETWEEN ? AND ? GROUP BY category ORDER BY amount DESC', from, to);
  const expenses = byExpense.reduce((s, e) => s + e.amount, 0);
  const group = (extra: string) => db.get<{ count: number; total: number }>(`SELECT COUNT(*) AS count, COALESCE(SUM(total),0) AS total FROM orders WHERE status = '${extra}' AND day BETWEEN ? AND ?`, from, to)!;
  const perDay = new Map(db.all<{ day: string; sales: number; orders: number }>(`SELECT day, SUM(taxable) AS sales, COUNT(*) AS orders FROM orders WHERE ${DONE} GROUP BY day`, from, to).map((d) => [d.day, d]));
  for (const x of db.all<{ day: string; sales: number }>('SELECT day, SUM(taxable) AS sales FROM returns WHERE day BETWEEN ? AND ? GROUP BY day', from, to)) { const d = perDay.get(x.day); perDay.set(x.day, { day: x.day, orders: d?.orders ?? 0, sales: (d?.sales ?? 0) - x.sales }); }
  const channels = new Map(db.all<Summary['byChannel'][number]>(`SELECT channel, COUNT(*) AS orders, SUM(taxable) AS sales, SUM(commission) AS commission FROM orders WHERE ${DONE} GROUP BY channel`, from, to).map((x) => [x.channel, x]));
  for (const x of db.all<{ channel: Channel; sales: number }>('SELECT o.channel, SUM(r.taxable) AS sales FROM returns r JOIN orders o ON o.id = r.order_id WHERE r.day BETWEEN ? AND ? GROUP BY o.channel', from, to)) { const h = channels.get(x.channel); channels.set(x.channel, { channel: x.channel, orders: h?.orders ?? 0, commission: h?.commission ?? 0, sales: (h?.sales ?? 0) - x.sales }); }
  const lines = `SELECT l.item_id, l.qty * COALESCE(l.weight / 1000.0, 1) AS qty, l.taxable AS sales, l.cost FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE ${DONE_O}
    UNION ALL SELECT x.item_id, -x.units, -x.taxable, -x.cost FROM return_lines x JOIN returns r ON r.id = x.return_id WHERE r.day BETWEEN ? AND ?`;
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
    from, to, days, orders: t.orders, netSales, gst: t.gst - r.gst, collected: t.total - r.total, averageBill: t.orders ? Math.round(t.sales / t.orders) : 0, discount: t.discount,
    foodCost, waste, stockDifference, commission: t.commission, expenses, profit: netSales - foodCost - waste - stockDifference - t.commission - expenses,
    returns: { count: r.count, total: r.total },
    credit: { given: db.value(`SELECT SUM(credit) FROM orders WHERE ${DONE}`, from, to), collected: db.value('SELECT SUM(amount) FROM collections WHERE day BETWEEN ? AND ?', from, to) },
    unpaid: group('billed'), cancelled: group('void'),
    salesWithoutRecipe: db.value(`SELECT SUM(l.taxable) FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN items i ON i.id = l.item_id WHERE ${DONE_O}
      AND (NOT EXISTS (SELECT 1 FROM recipes r WHERE r.item_id = l.item_id) OR (i.kind = 'product' AND l.cost = 0))`, from, to),
    byChannel: [...channels.values()].sort((a, b) => Object.keys(CHANNELS).indexOf(a.channel) - Object.keys(CHANNELS).indexOf(b.channel)),
    byMethod: db.all(`SELECT method, SUM(amount) AS amount FROM (SELECT p.method, p.amount FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.status IN ('paid','void') AND p.day BETWEEN ? AND ?
      UNION ALL SELECT method, -amount FROM refunds WHERE method <> 'account' AND day BETWEEN ? AND ?
      UNION ALL SELECT method, amount FROM collections WHERE day BETWEEN ? AND ?) GROUP BY method HAVING SUM(amount) <> 0 ORDER BY amount DESC`, from, to, from, to, from, to),
    byCategory: db.all(`SELECT k.name, SUM(l.sales) AS sales FROM (${lines}) l JOIN items i ON i.id = l.item_id JOIN categories k ON k.id = i.category_id GROUP BY k.id ORDER BY sales DESC`, from, to, from, to),
    byItem: db.all(`SELECT i.id, i.name, SUM(l.qty) AS qty, SUM(l.sales) AS sales, SUM(l.cost) AS cost FROM (${lines}) l JOIN items i ON i.id = l.item_id GROUP BY i.id ORDER BY sales DESC`, from, to, from, to),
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
    /** Credit notes of this period. The accountant takes these off the figures above. */
    returnRates: c.db.all<{ gst_bp: number; notes: number; taxable: number; cgst: number; sgst: number }>(`SELECT x.gst_bp, COUNT(DISTINCT r.id) AS notes, SUM(x.taxable) AS taxable, SUM(x.cgst) AS cgst, SUM(x.sgst) AS sgst
      FROM return_lines x JOIN returns r ON r.id = x.return_id JOIN orders o ON o.id = r.order_id WHERE o.tax_mode = 'regular' AND r.day BETWEEN ? AND ? GROUP BY x.gst_bp ORDER BY x.gst_bp`, from, to),
    notes: c.db.all<{ no: string; day: string; bill_no: string; bill_day: string; customer_gstin: string; taxable: number; cgst: number; sgst: number; round_off: number; total: number }>(
      'SELECT r.no, r.day, o.bill_no, o.day AS bill_day, o.customer_gstin, r.taxable, r.cgst, r.sgst, r.round_off, r.total FROM returns r JOIN orders o ON o.id = r.order_id WHERE r.day BETWEEN ? AND ? ORDER BY r.series, r.fy, r.seq', from, to),
    platform: c.db.all<{ channel: Channel; orders: number; sales: number }>(`SELECT channel, COUNT(*) AS orders, SUM(taxable) AS sales FROM orders WHERE tax_mode = 'platform' AND ${DONE} GROUP BY channel`, from, to),
    bills: c.db.all<{ bill_no: string; day: string; customer_gstin: string; status: string; taxable: number; cgst: number; sgst: number; round_off: number; total: number; channel: Channel }>(
      `SELECT bill_no, day, customer_gstin, status, taxable, cgst, sgst, round_off, total, channel FROM orders WHERE bill_no IS NOT NULL AND day BETWEEN ? AND ? ORDER BY series, fy, bill_seq`, from, to),
  };
}
