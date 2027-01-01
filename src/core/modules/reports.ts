import { addDays, daysBetween } from '../../shared/format';
import { answer } from '../analytics/chat';
import { HORIZON, outlook } from '../analytics/forecast';
import { type Insight, menuPerformance, salesInsights } from '../analytics/insights';
import { type StockRow, stockRows, suggestPurchases, wasteRisks } from '../analytics/planning';
import { gstReport, summarise, type Summary } from '../analytics/summary';
import { type Ctx, read } from '../method';
import { AppError, day, int, none, obj, str } from '../validate';
import { creditReport } from './credit';
import { allItems, netPrice } from './menu';

const range = obj({ from: day, to: day });
const checked = (p: { from: string; to: string }) => {
  const n = daysBetween(p.from, p.to);
  if (n < 0) throw new AppError('INPUT', 'The start date is after the end date.');
  if (n > 366) throw new AppError('INPUT', 'Choose a period of one year or less.');
  return p;
};
const previous = (c: Ctx, p: { from: string; to: string }) => { const n = daysBetween(p.from, p.to) + 1; return summarise(c, addDays(p.from, -n), addDays(p.from, -1)); };

export interface DailyReport { day: string; restaurant: string; summary: Summary; insights: Insight[]; stockValue: number; lowStock: { name: string; stock: number; unit: StockRow['unit'] }[]; buy: { name: string; qty: number; unit: StockRow['unit']; supplier: string | null }[] }
function buildDaily(c: Ctx, d: string): DailyReport {
  const summary = summarise(c, d, d);
  const rows = stockRows(c);
  return {
    day: d, restaurant: c.settings.restaurantName, summary, insights: salesInsights(c, summary, summarise(c, addDays(d, -7), addDays(d, -7))).slice(0, 5),
    stockValue: rows.reduce((s, r) => s + r.value, 0), lowStock: rows.filter((r) => r.state !== 'ok').map((r) => ({ name: r.name, stock: r.stock, unit: r.unit })),
    buy: suggestPurchases(c).filter((x) => x.packQty).map((x) => ({ name: x.name, qty: x.packs * x.packQty!, unit: x.unit, supplier: x.supplier })),
  };
}
/** Saves reports for finished days. Called by a timer, so nobody has to remember it. Returns the new days. */
export function createDueReports(c: Ctx): string[] {
  const first = c.db.get<{ day: string | null }>("SELECT MIN(day) AS day FROM orders WHERE day IS NOT NULL")?.day;
  if (!first) return [];
  const hour = c.now.getHours();
  const start = c.settings.dayStartHour;
  // The report hour counts from the start of the business day, so 1 am comes after 11 pm.
  const closed = (hour - start + 24) % 24 >= (c.settings.reportHour - start + 24) % 24;
  const last = closed ? c.day : addDays(c.day, -1);
  const made: string[] = [];
  for (let d = first > addDays(last, -30) ? first : addDays(last, -30); d <= last; d = addDays(d, 1)) {
    if (c.db.get('SELECT 1 FROM daily_reports WHERE day = ?', d) || !c.db.get("SELECT 1 FROM orders WHERE day = ? AND status IN ('billed','paid') UNION ALL SELECT 1 FROM returns WHERE day = ? UNION ALL SELECT 1 FROM collections WHERE day = ?", d, d, d)) continue;
    c.db.run('INSERT INTO daily_reports (day, data, created_at) VALUES (?,?,?)', d, JSON.stringify(buildDaily(c, d)), c.now.getTime());
    made.push(d);
  }
  return made;
}

export const reports = {
  'home.get': read('cashier', none, (c) => {
    const manager = c.user.role !== 'cashier';
    const s = summarise(c, c.day, c.day);
    const o = outlook(c);
    const minutes = c.now.getTime();
    // What the last four same weekdays had sold by this time.
    const usual = [7, 14, 21, 28].map((n) => c.db.value("SELECT SUM(taxable) FROM orders WHERE status IN ('billed','paid') AND day = ? AND billed_at <= ?", addDays(c.day, -n), minutes - n * 86_400_000)).filter((x) => x > 0);
    const rows = stockRows(c);
    const owed = manager ? creditReport(c) : null;
    const risks = manager ? wasteRisks(c) : [];
    return {
      day: c.day, orders: s.orders, sales: manager ? s.netSales : null, averageBill: manager ? s.averageBill : null, unpaid: s.unpaid,
      profitBeforeExpenses: manager ? s.netSales - s.foodCost - s.waste - s.commission : null, withoutRecipe: s.salesWithoutRecipe,
      usualByNow: manager && usual.length ? Math.round(usual.reduce((a, b) => a + b, 0) / usual.length) : null,
      expectedToday: manager && o.historyDays >= 7 ? Math.round(o.sales.values[0]!) : null, expectedTomorrow: manager && o.historyDays >= 7 ? Math.round(o.sales.values[1]!) : null,
      openOrders: c.db.value("SELECT COUNT(*) FROM orders WHERE status = 'open'"),
      week: manager ? summarise(c, addDays(c.day, -13), c.day).byDay : [],
      topDishes: s.byItem.filter((i) => i.qty > 0).sort((a, b) => b.qty - a.qty).slice(0, 5).map((i) => ({ name: i.name, qty: i.qty })),
      lowStock: rows.filter((r) => r.state !== 'ok').map((r) => ({ id: r.id, name: r.name, stock: r.stock, unit: r.unit, state: r.state })),
      waste: { count: risks.length, value: risks.reduce((a, r) => a + r.value, 0) },
      udhaar: owed && { outstanding: owed.outstanding, overdue: owed.overdue, late: owed.rows.filter((r) => r.overdue > 0).length, followUps: owed.followUps.length, over: owed.rows.filter((r) => r.over).length },
      purchasesToSend: manager ? c.db.value("SELECT COUNT(*) FROM purchases WHERE status = 'draft'") : 0,
      working: c.db.value('SELECT COUNT(*) FROM attendance WHERE out_at IS NULL'),
      setup: { dishes: c.db.value('SELECT COUNT(*) FROM items WHERE active = 1'), tables: c.db.value('SELECT COUNT(*) FROM tables WHERE active = 1'), ingredients: rows.length, recipes: c.db.value('SELECT COUNT(DISTINCT item_id) FROM recipes') },
    };
  }),
  'stock.list': read('manager', none, stockRows),
  'purchases.suggest': read('manager', none, suggestPurchases),
  'analysis.sales': read('manager', range, (c, p) => {
    const now = summarise(c, checked(p).from, p.to);
    const before = previous(c, p);
    return { now, before, insights: salesInsights(c, now, before) };
  }),
  'analysis.forecast': read('manager', obj({ days: int(1, HORIZON) }), (c, p) => {
    const o = outlook(c);
    const stock = new Map(stockRows(c).map((r) => [r.id, r]));
    const total = (xs: number[]) => xs.slice(0, p.days).reduce((a, b) => a + b, 0);
    return {
      historyDays: o.historyDays, method: o.sales.method, error: o.sales.error,
      days: Array.from({ length: p.days }, (_, i) => ({ day: addDays(c.day, i), sales: Math.round(o.sales.values[i]!), orders: Math.round(o.orders.values[i]!) })),
      history: summarise(c, addDays(c.day, -21), addDays(c.day, -1)).byDay,
      items: o.items.map((i) => ({ id: i.id, name: i.name, qty: Math.round(total(i.forecast.values)), perDay: i.forecast.values.slice(0, 7).map(Math.round) })).filter((i) => i.qty > 0).sort((a, b) => b.qty - a.qty),
      ingredients: [...o.usage].flatMap(([id, u]) => { const g = stock.get(id); return g ? [{ id, name: g.name, unit: g.unit, need: total(u), stock: g.stock }] : []; }).filter((x) => x.need > 0).sort((a, b) => a.stock / a.need - b.stock / b.need),
    };
  }),
  'analysis.foodCost': read('manager', none, (c) => allItems(c, true).map((i) => {
    const net = netPrice(c, i);
    return { id: i.id, name: i.name, category: i.category, price: i.price, net, cost: i.cost, margin: i.cost === null ? null : net - i.cost, share: i.cost === null || !net ? null : i.cost / net };
  })),
  'analysis.menu': read('manager', obj({ days: int(7, 180) }), (c, p) => menuPerformance(c, p.days)),
  'analysis.waste': read('manager', none, (c) => ({
    risks: wasteRisks(c),
    recorded: c.db.all<{ day: string; value: number }>("SELECT day, CAST(ROUND(-SUM(value)) AS INTEGER) AS value FROM stock_moves WHERE kind = 'waste' AND day > ? GROUP BY day ORDER BY day", addDays(c.day, -30)),
    byIngredient: c.db.all<{ name: string; value: number }>("SELECT g.name, CAST(ROUND(-SUM(m.value)) AS INTEGER) AS value FROM stock_moves m JOIN ingredients g ON g.id = m.ingredient_id WHERE m.kind = 'waste' AND m.day > ? GROUP BY g.id ORDER BY value DESC LIMIT 10", addDays(c.day, -30)),
  })),
  'chat.ask': read('manager', obj({ text: str(300, 1) }), (c, p) => answer(c, p.text)),
  'reports.gst': read('manager', range, (c, p) => gstReport(c, checked(p).from, p.to)),
  'reports.days': read('manager', none, (c) => c.db.all<{ day: string; created_at: number }>('SELECT day, created_at FROM daily_reports ORDER BY day DESC LIMIT 400')),
  'reports.day': read('manager', obj({ day }), (c, p): DailyReport => {
    const saved = c.db.get<{ data: string }>('SELECT data FROM daily_reports WHERE day = ?', p.day);
    return saved ? JSON.parse(saved.data) as DailyReport : buildDaily(c, p.day);
  }),
};
