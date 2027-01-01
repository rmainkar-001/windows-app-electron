import { addDays, CHANNELS, count, hourLabel, isPlatform, money, percent, qty, rupees, toDate, type Unit, WEEKDAYS } from '../../shared/format';
import type { Ctx } from '../method';
import { allItems, netPrice } from '../modules/menu';
import { summarise, type Summary } from './summary';

export interface Insight { tone: 'good' | 'bad' | 'info'; title: string; detail: string }
const change = (now: number, before: number) => (before ? (now - before) / before : 0);

/** Compares a period with the one before it and says, in words, what matters. */
export function salesInsights(c: Ctx, s: Summary, before: Summary): Insight[] {
  const out: (Insight & { weight: number })[] = [];
  const add = (weight: number, tone: Insight['tone'], title: string, detail: string) => out.push({ weight, tone, title, detail });
  if (!s.orders) return [{ tone: 'info', title: 'No sales in this period', detail: 'Choose other dates, or start billing.' }];

  if (before.orders >= 5) {
    const d = change(s.netSales, before.netSales);
    const orders = change(s.orders, before.orders);
    const bill = change(s.averageBill, before.averageBill);
    if (Math.abs(d) >= 0.05) {
      const cause = Math.abs(orders) >= Math.abs(bill) ? `mainly ${orders > 0 ? 'more' : 'fewer'} orders (${count(before.orders)} to ${count(s.orders)})` : `mainly a ${bill > 0 ? 'bigger' : 'smaller'} average bill (${rupees(before.averageBill)} to ${rupees(s.averageBill)})`;
      add(100, d > 0 ? 'good' : 'bad', `Sales are ${d > 0 ? 'up' : 'down'} ${percent(Math.abs(d))}`, `The reason is ${cause}, compared with the ${s.days === 1 ? 'day' : `${s.days} days`} before.`);
    } else add(40, 'info', 'Sales are steady', `Within 5% of the ${s.days === 1 ? 'day' : `${s.days} days`} before.`);
    const old = new Map(before.byItem.map((i) => [i.id, i.qty]));
    const movers = s.byItem.map((i) => ({ ...i, old: old.get(i.id) ?? 0 })).filter((i) => i.old >= 10 && Math.abs(change(i.qty, i.old)) >= 0.3).sort((a, b) => Math.abs(b.qty - b.old) - Math.abs(a.qty - a.old));
    for (const m of movers.slice(0, 2)) add(50, m.qty > m.old ? 'good' : 'bad', `${m.name} ${m.qty > m.old ? 'is selling more' : 'is selling less'}`, `${count(m.old)} before, ${count(m.qty)} now.${m.qty < m.old ? ' Check its quality, price and availability.' : ''}`);
  }
  const known = s.netSales - s.salesWithoutRecipe;
  if (known > 0 && s.foodCost > 0) {
    const share = s.foodCost / known;
    if (share > c.settings.foodCostTarget / 100) add(90, 'bad', `Food cost is ${percent(share)} of sales`, `Your target is ${c.settings.foodCostTarget}%. Look at portion sizes, supplier prices and low-margin dishes.`);
    else add(30, 'good', `Food cost is ${percent(share)} of sales`, `Within your target of ${c.settings.foodCostTarget}%.`);
  }
  if (s.salesWithoutRecipe > s.netSales * 0.02) add(85, 'info', 'Profit is not complete', `${rupees(s.salesWithoutRecipe)} of sales came from dishes without a recipe, so their ingredient cost is missing.`);
  if (s.profit < 0) add(95, 'bad', `Loss of ${rupees(-s.profit)}`, 'Ingredients, wastage, commission and expenses together were more than sales.');
  if (s.waste > 0 && s.foodCost > 0 && s.waste / s.foodCost > 0.04) add(70, 'bad', `Wastage cost ${rupees(s.waste)}`, `That is ${percent(s.waste / s.foodCost, 1)} of the ingredients you used. Under 4% is a good aim.`);
  if (s.discount / Math.max(1, s.netSales + s.discount) > 0.05) add(60, 'bad', `Discounts took ${rupees(s.discount)}`, `${percent(s.discount / (s.netSales + s.discount), 1)} of sales. Check who gives them and why.`);
  const platform = s.byChannel.filter((x) => isPlatform(x.channel));
  const platformSales = platform.reduce((a, x) => a + x.sales, 0);
  if (platformSales > s.netSales * 0.1 && s.commission) add(55, 'info', `Swiggy and Zomato commission: about ${rupees(s.commission)}`, `They brought ${percent(platformSales / s.netSales)} of sales. Calculated from the commission rates in Settings.`);
  if (s.days >= 14) {
    const week = WEEKDAYS.map((name, w) => {
      const days = s.byDay.filter((d) => toDate(d.day).getDay() === w && d.orders);
      return { name, average: days.reduce((a, d) => a + d.sales, 0) / Math.max(1, days.length), days: days.length };
    }).filter((w) => w.days >= 2).sort((a, b) => b.average - a.average);
    const best = week[0];
    const worst = week.at(-1);
    if (best && worst && best.average > worst.average * 1.25) add(45, 'info', `${best.name} is your best day, ${worst.name} the quietest`, `${rupees(best.average)} against ${rupees(worst.average)} on average. A ${worst.name} offer could help.`);
  }
  const busy = [...s.byHour].sort((a, b) => b.orders - a.orders)[0];
  if (busy && s.orders >= 20) add(35, 'info', `Busiest hour: ${hourLabel(busy.hour)} to ${hourLabel((busy.hour + 1) % 24)}`, `${percent(busy.orders / s.orders)} of all orders. Have your full team ready before then.`);
  for (const p of priceRises(c, s.from, s.to).slice(0, 2)) add(65, 'bad', `${p.name} costs ${percent(p.rise)} more`, `${p.supplier} charged ${money(p.now)} for ${qty(p.pack, p.unit)}, up from ${money(p.before)}.`);
  if (s.unpaid.count) add(75, 'bad', `${count(s.unpaid.count)} unpaid ${s.unpaid.count === 1 ? 'bill' : 'bills'}`, `${rupees(s.unpaid.total)} is still to be collected.`);
  return out.sort((a, b) => b.weight - a.weight).slice(0, 8).map(({ weight: _w, ...i }) => i);
}

function priceRises(c: Ctx, from: string, to: string) {
  return c.db.all<{ name: string; unit: Unit; supplier: string; pack: number; now: number; before: number }>(`
    WITH got AS (SELECT l.ingredient_id, p.supplier_id, l.pack_qty, l.received_price AS price, p.received_day AS day, p.id,
      ROW_NUMBER() OVER (PARTITION BY l.ingredient_id, p.supplier_id, l.pack_qty ORDER BY p.received_day DESC, p.id DESC) AS n
      FROM purchase_lines l JOIN purchases p ON p.id = l.purchase_id WHERE p.status = 'received' AND l.received_packs > 0 AND p.received_day <= ?2)
    SELECT g.name, g.unit, s.name AS supplier, a.pack_qty AS pack, a.price AS now, b.price AS before
    FROM got a JOIN got b ON b.ingredient_id = a.ingredient_id AND b.supplier_id = a.supplier_id AND b.pack_qty = a.pack_qty AND b.n = 2
    JOIN ingredients g ON g.id = a.ingredient_id JOIN suppliers s ON s.id = a.supplier_id
    WHERE a.n = 1 AND a.day >= ?1 AND b.price > 0 AND a.price > b.price * 1.08`, from, to).map((r) => ({ ...r, rise: change(r.now, r.before) })).sort((a, b) => b.rise - a.rise);
}

export type MenuClass = 'star' | 'popular' | 'hidden' | 'weak' | 'unknown';
export interface MenuRow {
  id: number; name: string; category: string; price: number; cost: number | null; margin: number | null; foodCost: number | null;
  qty: number; sales: number; profit: number | null; group: MenuClass; advice: string; targetPrice: number | null;
}
/** Menu engineering: is a dish popular, and does it earn more than the average dish of its category? */
export function menuPerformance(c: Ctx, days: number): { rows: MenuRow[]; days: number } {
  const from = addDays(c.day, -days);
  const s = summarise(c, from, addDays(c.day, -1));
  const sold = new Map(s.byItem.map((i) => [i.id, i]));
  const target = c.settings.foodCostTarget / 100;
  const items = allItems(c, true).map((i) => {
    const net = netPrice(c, i);
    const x = sold.get(i.id);
    return { i, net, qty: x?.qty ?? 0, sales: x?.sales ?? 0, margin: i.cost === null ? null : net - i.cost };
  });
  // Dishes compete with others in their category: a roti should not be judged against a biryani.
  const level = (group: typeof items) => {
    const costed = group.filter((x) => x.margin !== null);
    const sold = costed.reduce((a, x) => a + x.qty, 0);
    return {
      popularFrom: group.length ? (group.reduce((a, x) => a + x.qty, 0) / group.length) * 0.7 : 0,
      margin: sold ? costed.reduce((a, x) => a + x.margin! * x.qty, 0) / sold : 0,
    };
  };
  const all = level(items);
  const levels = new Map<string, typeof all>();
  for (const name of new Set(items.map((x) => x.i.category))) {
    const group = items.filter((x) => x.i.category === name);
    levels.set(name, group.length >= 3 ? level(group) : all);
  }
  const rows = items.map(({ i, net, qty: q, sales, margin }): MenuRow => {
    const mark = levels.get(i.category)!;
    const popular = q > 0 && q >= mark.popularFrom;
    const rich = margin !== null && margin >= mark.margin;
    const group: MenuClass = margin === null ? 'unknown' : popular ? (rich ? 'star' : 'popular') : rich ? 'hidden' : 'weak';
    const foodCost = i.cost !== null && net ? i.cost / net : null;
    let targetPrice: number | null = null;
    if (i.cost !== null && foodCost !== null && foodCost > target) {
      const wanted = (i.cost / target) * (net ? i.price / net : 1);
      targetPrice = Math.ceil(wanted / 500) * 500;
    }
    const advice = {
      star: 'Keep the quality and the price. Show it first on the menu.',
      popular: targetPrice ? `Guests love it, but it earns little. Try ${rupees(targetPrice)}, or a slightly smaller portion.` : 'Guests love it, but it earns less than similar dishes. A small price rise is worth testing.',
      hidden: 'It earns well but few people order it. Have staff recommend it, or place it higher on the menu.',
      weak: q === 0 ? 'Nobody ordered it in this period. Consider removing it.' : 'Few orders and little profit. Improve it or remove it.',
      unknown: 'Add a recipe to see what this dish earns.',
    }[group];
    return { id: i.id, name: i.name, category: i.category, price: i.price, cost: i.cost, margin, foodCost, qty: q, sales, profit: margin === null ? null : margin * q, group, advice, targetPrice };
  });
  return { rows: rows.sort((a, b) => b.sales - a.sales), days };
}
export const channelName = (k: keyof typeof CHANNELS): string => CHANNELS[k];
