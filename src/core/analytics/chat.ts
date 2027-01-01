import { addDays, bigUnit, CHANNELS, type Channel, count, dayLabel, hourLabel, METHODS, money, percent, qty, rupees, toDate, WEEKDAYS } from '../../shared/format';
import type { Ctx } from '../method';
import { allItems, netPrice } from '../modules/menu';
import { creditReport } from '../modules/credit';
import { rates } from '../modules/purchasing';
import { outlook } from './forecast';
import { menuPerformance, salesInsights } from './insights';
import { stockRows, suggestPurchases, wasteRisks } from './planning';
import { summarise } from './summary';

export interface Answer { text: string; table?: { head: string[]; rows: string[][] }; understood: boolean }
interface Period { from: string; to: string; name: string }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const clean = (s: string) => ` ${s.toLowerCase().normalize('NFC').replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[^\p{L}\p{M}\p{N}%]+/gu, ' ').trim()} `;
const has = (t: string, ...words: string[]) => words.some((w) => t.includes(` ${w} `) || (w.endsWith('*') && t.includes(` ${w.slice(0, -1)}`)));
const monthEnd = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(new Date(y, m + 1, 0).getDate()).padStart(2, '0')}`;

/** Finds the time period in a question. Understands common Hindi and Marathi words too. */
export function findPeriod(t: string, today: string, fallback: 'today' | 'month'): Period {
  const d = toDate(today);
  const monday = addDays(today, -((d.getDay() + 6) % 7));
  const month = `${today.slice(0, 7)}-01`;
  const lastN = / (\d{1,3}) ?(day|din|divas|दिन|दिवस|week|month)/.exec(t);
  if (lastN && Number(lastN[1]) > 0) {
    const n = Math.min(Number(lastN[1]) * (lastN[2] === 'week' ? 7 : lastN[2] === 'month' ? 30 : 1), 366);
    return { from: addDays(today, -n + 1), to: today, name: `in the last ${n} days` };
  }
  if (t.includes(' day before yesterday ')) return { from: addDays(today, -2), to: addDays(today, -2), name: `on ${dayLabel(addDays(today, -2))}` };
  if (has(t, 'yesterday', 'kal', 'kaal', 'काल', 'कल')) return { from: addDays(today, -1), to: addDays(today, -1), name: 'yesterday' };
  if (has(t, 'today', 'aaj', 'आज')) return { from: today, to: today, name: 'today' };
  if (t.includes(' last week ')) return { from: addDays(monday, -7), to: addDays(monday, -1), name: 'last week' };
  if (has(t, 'week', 'hafta', 'आठवडा', 'हफ्ता', 'हफ्ते')) return { from: monday, to: today, name: 'this week' };
  if (t.includes(' last month ')) { const end = addDays(month, -1); return { from: `${end.slice(0, 7)}-01`, to: end, name: 'last month' }; }
  if (has(t, 'month', 'mahina', 'महिना', 'महीना', 'महीने')) return { from: month, to: today, name: 'this month' };
  const date = /(?:^| )(\d{1,2})(?:st|nd|rd|th)? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.exec(t);
  if (date) {
    const m = MONTHS.indexOf(date[2]!);
    const make = (y: number) => `${y}-${String(m + 1).padStart(2, '0')}-${date[1]!.padStart(2, '0')}`;
    const day = make(d.getFullYear()) > today ? make(d.getFullYear() - 1) : make(d.getFullYear());
    if (Number(date[1]) >= 1 && day <= monthEnd(Number(day.slice(0, 4)), m)) return { from: day, to: day, name: `on ${dayLabel(day)}` };
  }
  const m = MONTHS.findIndex((x, i) => new RegExp(` ${x}${i === 4 ? '' : '[a-z]*'} `).test(t));
  if (m >= 0 && m !== 4 || t.includes(' in may ')) {
    const y = m > d.getMonth() ? d.getFullYear() - 1 : d.getFullYear();
    const end = monthEnd(y, m);
    return { from: `${end.slice(0, 7)}-01`, to: end < today ? end : today, name: `in ${toDate(end).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}` };
  }
  const w = WEEKDAYS.findIndex((x) => t.includes(` ${x.toLowerCase()} `));
  if (w >= 0) { const back = ((d.getDay() - w + 7) % 7) || 7; const day = addDays(today, -back); return { from: day, to: day, name: `last ${WEEKDAYS[w]}` }; }
  return fallback === 'today' ? { from: today, to: today, name: 'today' } : { from: addDays(today, -29), to: today, name: 'in the last 30 days' };
}

const stem = (w: string) => w.replace(/oes$/, 'o').replace(/s$/, '');
/** The longest name whose words all appear in the question. */
function findName<T extends { name: string }>(t: string, things: T[]): T | undefined {
  const words = new Set(t.trim().split(' ').flatMap((w) => [w, stem(w)]));
  return things.map((x) => ({ x, parts: clean(x.name).trim().split(' ') }))
    .filter(({ parts }) => parts.every((p) => words.has(p) || words.has(stem(p))))
    .sort((a, b) => b.parts.length - a.parts.length)[0]?.x;
}
/** Falls back to a single distinctive word, such as "biryani", when it points to exactly one thing. */
function findLoose<T extends { name: string }>(t: string, things: T[]): T | undefined {
  const exact = findName(t, things);
  if (exact) return exact;
  const words = t.trim().split(' ').filter((w) => w.length >= 4).map((w) => stem(w));
  const hits = things.filter((x) => clean(x.name).trim().split(' ').some((p) => words.includes(stem(p))));
  return hits.length === 1 ? hits[0] : undefined;
}


/** Answers a fixed range of questions from the restaurant's own data. Nothing leaves the PC. */
export function answer(c: Ctx, question: string): Answer {
  const t = clean(question);
  const say = (text: string, table?: Answer['table']): Answer => ({ text, understood: true, ...(table && { table }) });
  const items = allItems(c, true);
  const item = findLoose(t, items);
  const stock = stockRows(c);
  const ingredient = findName(t, stock) ?? (item ? undefined : findLoose(t, stock));

  if (has(t, 'udhar*', 'udhaar*', 'owe*', 'outstanding', 'credit', 'khata', 'overdue', 'उधार', 'उधारी', 'बाकी')) {
    const r = creditReport(c);
    if (!r.rows.length) return say('No customer owes you money.');
    return say(`${r.rows.length} ${r.rows.length === 1 ? 'customer owes' : 'customers owe'} you ${money(r.outstanding)}.${r.overdue ? ` ${money(r.overdue)} of it is past the due date.` : ''}`, { head: ['Customer', 'Owes', 'Overdue'], rows: r.rows.slice(0, 15).map((x) => [x.name, money(x.balance), x.overdue ? money(x.overdue) : '']) });
  }
  if (has(t, 'supplier*', 'cheapest', 'vendor*') && ingredient) {
    const offers = rates(c).filter((r) => r.ingredient_id === ingredient.id);
    if (!offers.length) return say(`No supplier price is saved for ${ingredient.name}. Add one under Suppliers.`);
    const u = bigUnit(ingredient.unit);
    return say(`${offers[0]!.supplier} is the cheapest for ${ingredient.name}.`, { head: ['Supplier', `Price per ${u.label}`], rows: offers.map((o) => [o.supplier, money(Math.round((o.price / o.pack_qty) * u.factor))]) });
  }
  if (has(t, 'buy', 'purchase', 'order from', 'reorder', 'kharedi', 'खरेदी', 'खरीदना') && !has(t, 'spent', 'purchased', 'bought')) {
    const list = suggestPurchases(c);
    if (!list.length) return say('Nothing needs buying right now. Your stock covers the expected use.');
    const total = list.reduce((s, x) => s + x.cost, 0);
    return say(`${list.length} ${list.length === 1 ? 'thing needs' : 'things need'} buying, about ${rupees(total)} in total. You can create the orders under Purchases.`,
      { head: ['Ingredient', 'Buy', 'Supplier', 'Cost'], rows: list.slice(0, 15).map((x) => [x.name, x.packQty ? qty(x.packs * x.packQty, x.unit) : 'No price saved', x.supplier ?? '', x.packQty ? rupees(x.cost) : '']) });
  }
  if (has(t, 'tomorrow', 'forecast*', 'predict*', 'expect*', 'will', 'next', 'udya', 'उद्या')) {
    const o = outlook(c);
    if (o.historyDays < 7) return say(`I need at least 7 full days of sales to look ahead. You have ${o.historyDays} so far.`);
    const days = has(t, 'week') || /next \d+ day/.test(t) ? Math.min(Number(/next (\d+) day/.exec(t)?.[1] ?? 7), 14) : 1;
    const start = has(t, 'today') ? 0 : 1;
    if (item) {
      const f = o.items.find((x) => x.id === item.id)!.forecast;
      return say(`About ${count(Math.round(f.values.slice(start, start + days).reduce((a, b) => a + b, 0)))} portions of ${item.name} ${days === 1 ? (start ? 'tomorrow' : 'today') : `in the next ${days} days`}.`);
    }
    const values = o.sales.values.slice(start, start + days);
    const note = o.sales.error === null ? ' There is little history, so treat this as a rough guess.' : ` On past days this method was off by about ${rupees(o.sales.error)} a day.`;
    return say(`About ${rupees(values.reduce((a, b) => a + b, 0))} ${days === 1 ? (start ? 'tomorrow' : 'today') : `in the next ${days} days`}, without GST.${note}`,
      { head: ['Day', 'Sales', 'Orders'], rows: values.map((v, i) => [dayLabel(addDays(c.day, i + start)), rupees(v), count(Math.round(o.orders.values[i + start]!))]) });
  }
  if (has(t, 'waste', 'wastage', 'wasted', 'expir*', 'spoil*', 'excess', 'overstock*') && !has(t, 'cost', 'last', 'yesterday', 'month')) {
    const list = wasteRisks(c);
    if (!list.length) return say('Nothing in stock looks likely to go to waste.');
    return say(`${rupees(list.reduce((s, x) => s + x.value, 0))} of stock is at risk or more than you need.`, { head: ['Ingredient', 'Amount', 'Why', 'Value'], rows: list.slice(0, 12).map((x) => [x.name, qty(x.qty, x.unit), x.kind === 'excess' ? 'Too much stock' : x.kind === 'expired' ? 'Past its date' : `Expires in ${x.daysLeft} days`, rupees(x.value)]) });
  }
  if (ingredient && !item || has(t, 'stock', 'inventory', 'left', 'remaining', 'स्टॉक', 'साठा', 'low', 'running out')) {
    if (ingredient) {
      return say(`${ingredient.name}: ${qty(ingredient.stock, ingredient.unit)} in stock, worth ${rupees(ingredient.value)}.${ingredient.lasts !== null ? ` That lasts about ${ingredient.lasts} days.` : ''}`);
    }
    const low = stock.filter((g) => g.state !== 'ok');
    const total = stock.reduce((s, g) => s + g.value, 0);
    return say(low.length ? `${low.length} ${low.length === 1 ? 'ingredient is' : 'ingredients are'} low or finished. All stock is worth ${rupees(total)}.` : `No ingredient is low. All stock is worth ${rupees(total)}.`,
      low.length ? { head: ['Ingredient', 'In stock', 'Lasts'], rows: low.map((g) => [g.name, qty(g.stock, g.unit), g.lasts === null ? 'Not used' : `${g.lasts} days`]) } : undefined);
  }
  if (has(t, 'who', 'staff', 'attendance', 'present', 'absent', 'working')) {
    const p = findPeriod(t, c.day, 'today');
    const rows = c.db.all<{ name: string; job: string; here: number }>('SELECT s.name, s.job, EXISTS (SELECT 1 FROM attendance a WHERE a.staff_id = s.id AND a.day = ?) AS here FROM staff s WHERE s.active = 1 ORDER BY here DESC, s.name', p.from);
    return say(`${rows.filter((r) => r.here).length} of ${rows.length} people clocked in ${p.name}.`, { head: ['Name', 'Job', 'Clocked in'], rows: rows.map((r) => [r.name, r.job, r.here ? 'Yes' : 'No']) });
  }

  const p = findPeriod(t, c.day, item || has(t, 'best', 'top', 'worst', 'popular', 'least', 'profitable') ? 'month' : 'today');
  const s = summarise(c, p.from, p.to);
  if (item) {
    if (has(t, 'cost', 'margin', 'profit', 'earn*', 'price')) {
      const net = netPrice(c, item);
      if (item.cost === null) return say(`${item.name} sells for ${money(item.price)}, but it has no recipe, so its cost is unknown.`);
      return say(`${item.name} sells for ${money(item.price)}. Ingredients cost ${money(item.cost)}, so it earns ${money(net - item.cost)} per portion (food cost ${percent(item.cost / Math.max(net, 1))}).`);
    }
    const x = s.byItem.find((i) => i.id === item.id);
    return say(x ? `${count(x.qty)} portions of ${item.name} sold ${p.name}, for ${rupees(x.sales)}.` : `No ${item.name} was sold ${p.name}.`);
  }
  if (has(t, 'worst', 'least', 'slow*', 'poor*', 'remove', 'unpopular')) {
    const rows = menuPerformance(c, 30).rows.filter((r) => r.group === 'weak').sort((a, b) => (a.profit ?? 0) - (b.profit ?? 0));
    if (!rows.length) return say('No dish stands out as weak in the last 30 days.');
    return say('These dishes sold little and earned little in the last 30 days.', { head: ['Dish', 'Sold', 'Earned'], rows: rows.slice(0, 10).map((r) => [r.name, count(r.qty), rupees(r.profit ?? 0)]) });
  }
  if (has(t, 'best', 'top', 'popular', 'most', 'favourite', 'favorite', 'profitable') || (has(t, 'dish', 'dishes', 'item', 'items', 'menu') && !has(t, 'how many'))) {
    if (!s.byItem.length) return say(`No sales ${p.name}.`);
    const byProfit = has(t, 'profit*', 'earn*', 'money');
    const rows = [...s.byItem].sort((a, b) => (byProfit ? b.sales - b.cost - (a.sales - a.cost) : b.qty - a.qty)).slice(0, 10);
    return say(`${rows[0]!.name} ${byProfit ? 'earned the most' : 'sold the most'} ${p.name}.`, { head: ['Dish', 'Sold', 'Sales', 'After ingredients'], rows: rows.map((r) => [r.name, count(r.qty), rupees(r.sales), rupees(r.sales - r.cost)]) });
  }
  if (has(t, 'branch*')) return say('This chat knows only this branch. Open Branches in the menu to compare all of them.');
  const channel = (Object.keys(CHANNELS) as Channel[]).find((k) => has(t, k, CHANNELS[k].toLowerCase(), k === 'dinein' ? 'dine in' : k));
  if (channel) {
    const x = s.byChannel.find((y) => y.channel === channel);
    if (!x) return say(`No ${CHANNELS[channel]} orders ${p.name}.`);
    return say(`${CHANNELS[channel]} brought ${rupees(x.sales)} from ${count(x.orders)} orders ${p.name}, ${percent(x.sales / s.netSales)} of sales.${x.commission ? ` Commission is about ${rupees(x.commission)}.` : ''}`);
  }
  if (has(t, 'cash', 'upi', 'card', 'payment*')) return say(s.byMethod.length ? `Money received ${p.name}, with GST:` : `No payments ${p.name}.`, s.byMethod.length ? { head: ['Paid by', 'Amount'], rows: s.byMethod.map((m) => [METHODS[m.method], money(m.amount)]) } : undefined);
  if (has(t, 'gst', 'tax')) return say(`GST collected ${p.name}: ${money(s.gst)}, on sales of ${money(s.netSales)}. Swiggy and Zomato pay the GST on their orders themselves.`);
  if (has(t, 'waste', 'wastage', 'wasted')) return say(`Wastage recorded ${p.name}: ${rupees(s.waste)}.`);
  if (has(t, 'expense*', 'spent', 'spend', 'kharch', 'खर्च')) return say(`Expenses ${p.name}: ${rupees(s.expenses)}, without ingredients.`, s.byExpense.length ? { head: ['Expense', 'Amount'], rows: s.byExpense.map((e) => [e.category, rupees(e.amount)]) } : undefined);
  if (has(t, 'profit*', 'loss', 'nafa', 'munafa', 'नफा', 'मुनाफा', 'earn*')) {
    const missing = s.salesWithoutRecipe > 0 ? ` ${rupees(s.salesWithoutRecipe)} of sales have no recipe, so the real profit is lower.` : '';
    return say(`${s.profit >= 0 ? 'Profit' : 'Loss'} ${p.name}: ${rupees(Math.abs(s.profit))}.${missing} It includes only expenses you have entered.`, { head: ['', 'Amount'], rows: [['Sales without GST', rupees(s.netSales)], ['Ingredients', rupees(-s.foodCost)], ['Wastage', rupees(-s.waste)], ['Stock count difference', rupees(-s.stockDifference)], ['Platform commission', rupees(-s.commission)], ['Expenses', rupees(-s.expenses)], ['Profit', rupees(s.profit)]] });
  }
  if (has(t, 'busy', 'busiest', 'peak', 'rush', 'hour', 'hours')) {
    const h = [...s.byHour].sort((a, b) => b.orders - a.orders).slice(0, 5);
    return h.length ? say(`Busiest ${p.name}: ${hourLabel(h[0]!.hour)} to ${hourLabel((h[0]!.hour + 1) % 24)}.`, { head: ['Hour', 'Orders', 'Sales'], rows: h.map((x) => [hourLabel(x.hour), count(x.orders), rupees(x.sales)]) }) : say(`No sales ${p.name}.`);
  }
  if (has(t, 'average', 'avg')) return say(`The average bill ${p.name} was ${rupees(s.averageBill)}, without GST, over ${count(s.orders)} orders.`);
  if (has(t, 'how are we', 'doing', 'compare*', 'why', 'summary', 'analy*', 'business')) {
    const len = s.days;
    const list = salesInsights(c, s, summarise(c, addDays(p.from, -len), addDays(p.from, -1)));
    return say(`${rupees(s.netSales)} from ${count(s.orders)} orders ${p.name}.`, { head: ['What stands out', 'Detail'], rows: list.slice(0, 5).map((i) => [i.title, i.detail]) });
  }
  if (has(t, 'order', 'orders', 'bill', 'bills', 'customer*', 'guest*')) return say(`${count(s.orders)} orders ${p.name}, worth ${rupees(s.netSales)} without GST.`);
  // "Show 30 days data" or only "last month": a period without a subject means sales.
  const period = findPeriod(t, c.day, 'today').name === findPeriod(t, c.day, 'month').name;
  const rest = t.replace(/\d+/g, ' ').split(' ').filter((w) => w && !/^(show|give|see|want|me|i|the|of|for|in|on|my|our|all|full|data|report|reports|detail|details|last|past|previous|this|days?|weeks?|months?|today|yesterday|din|divas|दिन|दिवस|aaj|kal|आज|काल|कल|ka|ki|ke|cha|chi|che)$/.test(w));
  if (has(t, 'sale', 'sales', 'sell', 'sold', 'revenue', 'turnover', 'income', 'vikri', 'bikri', 'विक्री', 'बिक्री') || (period && !rest.length)) {
    return say(`Sales ${p.name}: ${rupees(s.netSales)} from ${count(s.orders)} orders, without GST. The average bill was ${rupees(s.averageBill)}.`,
      s.days > 31 ? { head: ['Week from', 'Orders', 'Sales'], rows: Array.from({ length: Math.ceil(s.byDay.length / 7) }, (_, i) => s.byDay.slice(i * 7, i * 7 + 7)).map((w) => [dayLabel(w[0]!.day), count(w.reduce((a, d) => a + d.orders, 0)), rupees(w.reduce((a, d) => a + d.sales, 0))]) }
        : s.days > 1 ? { head: ['Day', 'Orders', 'Sales'], rows: s.byDay.filter((d) => d.day <= c.day).map((d) => [dayLabel(d.day), count(d.orders), rupees(d.sales)]) } : undefined);
  }
  return { understood: false, text: 'I cannot answer that yet. I can tell you about sales, profit, dishes, stock, purchases, wastage, staff, payments and forecasts. Try one of these:' };
}
