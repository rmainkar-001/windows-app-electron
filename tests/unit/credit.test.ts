import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { answer } from '../../src/core/analytics/chat';
import { summarise } from '../../src/core/analytics/summary';
import { openDatabase } from '../../src/core/db';
import type { Role, User } from '../../src/core/method';
import { balanceOf, balances, dues } from '../../src/core/modules/credit';
import { billHtml, receiptHtml, returnHtml, statementHtml } from '../../src/main/documents';
import { MIGRATIONS } from '../../src/core/schema';
import { type MethodName, type ParamsOf, PROTOCOL, type ResultOf, Service } from '../../src/core/service';

let s: Service;
let f: string;
let now: Date;
let n = 0;
let boss: User;
let manager: User;
let cashier: User;
let soap: number;
const call = <K extends MethodName>(m: K, p: ParamsOf<K>, who: User = boss): ResultOf<K> => s.call(s.context(who), m, p);
const person = (name: string, role: Role): User => {
  call('staff.save', { id: null, name, phone: '', job: '', role, monthlyPay: 0, active: true, pin: '2222' });
  return { id: s.db.get<{ id: number }>('SELECT id FROM staff WHERE name = ?', name)!.id, name, role };
};
const customer = (name: string, p: Partial<ParamsOf<'customers.save'>> = {}, who = boss) =>
  call('customers.save', { id: null, name, phone: '', email: '', address: '', gstin: '', kind: 'person', grp: '', note: '', active: true, creditLimit: 10_000_00, opening: null, ...p }, who);
type Pay = { method: 'cash' | 'upi' | 'account'; amount: number }[];
/** One soap costs ₹100. */
const bill = (customerId: number | null, rupees: number, payments: Pay, o: { who?: User; due?: string; override?: boolean } = {}) => {
  const id = call('shop.add', { orderId: null, code: null, itemId: soap, qty: rupees / 100, weight: null }, cashier).order!.id;
  if (customerId) call('orders.setCustomer', { orderId: id, customerId }, cashier);
  return call('orders.bill', { orderId: id, payments, terms: { due: o.due ?? null, override: o.override ?? false } }, o.who ?? cashier);
};
const collect = (customerId: number, rupees: number, more: Partial<ParamsOf<'credit.collect'>> = {}, who = cashier) =>
  call('credit.collect', { customerId, amount: Math.round(rupees * 100), method: 'cash', reference: '', note: '', day: null, again: false, ...more }, who);
const back = (b: ResultOf<'orders.get'>, qty: number, method: 'cash' | 'account' = 'cash') =>
  call('returns.save', { orderId: b.id, lines: [{ lineId: b.lines[0]!.id, qty, damaged: false }], reason: 'not wanted', method, drawerId: null }, manager);
const owes = (id: number) => balanceOf(s.context(boss), id) / 100;
const due = (orderId: number) => call('orders.get', { orderId }).due / 100;
const settings = (p: Partial<ParamsOf<'settings.save'>>) => call('settings.save', { ...s.settings, ...p });
const sum = (day = '2026-06-10') => summarise(s.context(boss), day, day);
const method = (day?: string) => Object.fromEntries(sum(day).byMethod.map((m) => [m.method, m.amount / 100]));

beforeEach(() => {
  now = new Date(2026, 5, 10, 12);
  f = join(mkdtempSync(join(tmpdir(), 'credit-')), 'a.db');
  s = new Service(f, undefined, () => now);
  s.handle({ token: null, method: 'setup.create', params: { restaurantName: 'Shop', gstScheme: 'unregistered', gstin: '', ownerName: 'Boss', pin: '1111', tables: [], businessType: 'grocery' }, requestId: String(++n), protocol: PROTOCOL });
  boss = s.db.get<User>('SELECT id, name, role FROM staff')!;
  manager = person('Mina', 'manager');
  cashier = person('Asha', 'cashier');
  soap = call('products.save', { id: null, name: 'Soap', category: 'General', price: 10000, mrp: null, gstBp: 0, hsn: '', sku: '', brand: '', unit: 'pcs', barcodes: [], minStock: 0, shelfDays: null, active: true, openingQty: 100000, unitCost: 6000 });
});

describe('sales', () => {
  it('1. a cash sale needs no customer', () => {
    expect(bill(null, 500, [{ method: 'cash', amount: 50000 }])).toMatchObject({ status: 'paid', customer_id: null, credit: 0, due: 0 });
    expect(() => bill(null, 500, [{ method: 'account', amount: 50000 }])).toThrow(/saved customer/);
  });
  it('2. full udhaar: a sale today, but no money', () => {
    const ram = customer('Ram');
    const b = bill(ram, 500, [{ method: 'account', amount: 50000 }]);
    expect(b).toMatchObject({ status: 'paid', customer_name: 'Ram', credit: 50000, due: 50000, due_day: '2026-07-10', payments: [] });
    expect(owes(ram)).toBe(500);
    expect(sum()).toMatchObject({ netSales: 50000, profit: 20000, byMethod: [], credit: { given: 50000, collected: 0 }, unpaid: { count: 0 } });
  });
  it('3. ₹5,000 with ₹2,000 paid leaves ₹3,000, kept apart', () => {
    const ram = customer('Ram');
    const b = bill(ram, 5000, [{ method: 'cash', amount: 200000 }, { method: 'account', amount: 300000 }]);
    expect(b).toMatchObject({ payments: [{ method: 'cash', amount: 200000 }], credit: 300000, due: 300000 });
    expect(owes(ram)).toBe(3000);
    expect(method()).toEqual({ cash: 2000 });
    expect(() => bill(ram, 500, [{ method: 'cash', amount: 100 }, { method: 'account', amount: 100 }])).toThrow(/does not match/);
  });
  it('a special price counts for this customer only, also when chosen later', () => {
    const ram = customer('Ram');
    call('customers.setPrice', { customerId: ram, itemId: soap, price: 9000 });
    const id = call('shop.add', { orderId: null, code: null, itemId: soap, qty: 2, weight: null }).order!.id;
    expect(call('orders.setCustomer', { orderId: id, customerId: ram }).total).toBe(18000);
    expect(call('shop.add', { orderId: id, code: null, itemId: soap, qty: 1, weight: null }).order).toMatchObject({ total: 27000, lines: [{ qty: 3 }] });
    expect(call('orders.setCustomer', { orderId: id, customerId: null })).toMatchObject({ total: 30000, customer_name: '' });
  });
});

it('a restaurant bill that was printed first can go on udhaar later', () => {
  settings({ modules: ['restaurant', 'shop'] });
  const ram = customer('Ram');
  const orderId = call('orders.open', { channel: 'takeaway', tableId: null }, cashier);
  call('orders.addItem', { orderId, itemId: soap, qty: 3 }, cashier);
  expect(call('orders.bill', { orderId, payments: null, terms: null }, cashier)).toMatchObject({ status: 'billed', due: 0 });
  expect(sum().unpaid).toEqual({ count: 1, total: 30000 });
  expect(() => call('orders.pay', { orderId, payments: [{ method: 'account', amount: 30000 }], terms: null }, cashier)).toThrow(/saved customer/);
  call('orders.setCustomer', { orderId, customerId: ram }, cashier);
  expect(call('orders.pay', { orderId, payments: [{ method: 'upi', amount: 10000 }, { method: 'account', amount: 20000 }], terms: { due: '2026-06-30', override: false } }, cashier)).toMatchObject({ status: 'paid', credit: 20000, due: 20000, due_day: '2026-06-30' });
  expect(call('orders.board', {})).toEqual([]); // not waiting on the billing screen any more
  expect([owes(ram), sum().unpaid.count, method()]).toEqual([200, 0, { upi: 100 }]);
  const app = call('orders.open', { channel: 'swiggy', tableId: null });
  expect(() => call('orders.setCustomer', { orderId: app, customerId: ram })).toThrow(/Swiggy/);
});

describe('limits', () => {
  it('5. nobody goes above the limit unseen', () => {
    const ram = customer('Ram', { creditLimit: 100000 });
    bill(ram, 800, [{ method: 'account', amount: 80000 }]);
    expect(call('credit.info', { customerId: ram }, cashier)).toMatchObject({ balance: 80000, limit: 100000, available: 20000, near: true });
    const more = (o: Parameters<typeof bill>[3]) => bill(ram, 300, [{ method: 'account', amount: 30000 }], o);
    expect(() => more({})).toThrow(/Only the owner/);
    expect(() => more({ override: true })).toThrow(/Only the owner/); // a cashier
    expect(() => more({ override: true, who: manager })).toThrow(/Only the owner/);
    expect(owes(ram)).toBe(800);
    more({ override: true, who: boss });
    expect(owes(ram)).toBe(1100);
    expect(call('audit.list', {}).some((a) => a.action === 'udhaar above the limit')).toBe(true);
    settings({ creditMode: 'warn' });
    expect(() => more({})).toThrow(/Tick/);
    more({ override: true });
    settings({ creditMode: 'allow' });
    more({});
    expect(call('audit.list', {}).filter((a) => a.action === 'udhaar above the limit')).toHaveLength(3);
  });
  it('a refused bill leaves no trace', () => {
    const ram = customer('Ram', { creditLimit: 0 });
    const before = [s.db.value('SELECT COUNT(*) FROM payments'), s.db.value('SELECT stock FROM ingredients')];
    expect(() => bill(ram, 300, [{ method: 'cash', amount: 10000 }, { method: 'account', amount: 20000 }])).toThrow(/limit/);
    expect([s.db.value('SELECT COUNT(*) FROM payments'), s.db.value('SELECT stock FROM ingredients')]).toEqual(before);
    expect(s.db.value("SELECT COUNT(*) FROM orders WHERE bill_no IS NOT NULL")).toBe(0);
  });
});

describe('collecting', () => {
  it('4 and 6. several payments, oldest bill first, in all payment reports', () => {
    const ram = customer('Ram');
    const a = bill(ram, 1000, [{ method: 'account', amount: 100000 }]);
    now = new Date(2026, 5, 11, 12);
    const b = bill(ram, 500, [{ method: 'account', amount: 50000 }]);
    call('cash.open', { opening: 0 }, cashier);
    const r = collect(ram, 700);
    expect(r).toMatchObject({ no: 'RC2627/00001', amount: 70000, balance: 80000, customer: 'Ram' });
    expect([due(a.id), due(b.id)]).toEqual([300, 500]);
    collect(ram, 400, { method: 'bank', reference: 'UTR123' });
    expect([due(a.id), due(b.id)]).toEqual([0, 400]);
    expect(() => collect(ram, 401)).toThrow(/owes only 400/);
    collect(ram, 400, { method: 'upi' });
    expect(owes(ram)).toBe(0);
    expect(() => collect(ram, 1)).toThrow(/owes nothing/);
    expect(method('2026-06-11')).toEqual({ cash: 700, bank: 400, upi: 400 });
    expect(sum('2026-06-11')).toMatchObject({ netSales: 50000, credit: { given: 50000, collected: 150000 } });
    expect(call('cash.close', { drawerId: null, counted: 70000, note: '' }, cashier).difference).toBe(0);
    expect(call('credit.collections', { from: '2026-06-01', to: '2026-06-30' })).toMatchObject({ total: 150000, byMonth: [{ month: '2026-06', amount: 150000 }] });
  });
  it('7. the same payment is not saved twice by accident', () => {
    const ram = customer('Ram');
    bill(ram, 1000, [{ method: 'account', amount: 100000 }]);
    const request = { token: s.startSession(cashier.id), method: 'credit.collect', params: { customerId: ram, amount: 20000, method: 'cash', reference: '', note: '', day: null, again: false }, requestId: 'once', protocol: PROTOCOL };
    expect(s.handle(request)).toEqual(s.handle(request)); // the network repeats the same request
    expect(owes(ram)).toBe(800);
    expect(() => collect(ram, 200)).toThrow(/few minutes ago/); // a person clicks again
    collect(ram, 200, { again: true });
    expect(owes(ram)).toBe(600);
  });
  it('a wrong receipt is cancelled by an entry against it, never deleted', () => {
    const ram = customer('Ram');
    bill(ram, 1000, [{ method: 'account', amount: 100000 }]);
    call('cash.open', { opening: 0 }, cashier);
    const r = collect(ram, 300);
    call('credit.reverse', { receiptId: r.id, reason: 'wrong customer' }, manager);
    expect(owes(ram)).toBe(1000);
    expect(method()).toEqual({});
    expect(() => call('credit.reverse', { receiptId: r.id, reason: 'again' })).toThrow(/already cancelled/);
    expect(s.db.value('SELECT COUNT(*) FROM collections')).toBe(2);
    expect(call('cash.close', { drawerId: null, counted: 0, note: '' }, cashier).difference).toBe(0);
  });
  it('an earlier payment date needs a manager, a future one is refused', () => {
    const ram = customer('Ram', { opening: 50000 });
    expect(() => collect(ram, 100, { day: '2026-06-09' })).toThrow(/Only a manager/);
    expect(() => collect(ram, 100, { day: '2026-06-11' }, boss)).toThrow(/future/);
    expect(collect(ram, 100, { day: '2026-06-09' }, manager).day).toBe('2026-06-09');
  });
});

describe('ledger and statement', () => {
  it('8 and 9. every entry with its running balance, and a statement that starts in the middle', () => {
    const ram = customer('Ram', { opening: 20000 });
    now = new Date(2026, 5, 11, 12);
    const b = bill(ram, 5000, [{ method: 'cash', amount: 200000 }, { method: 'account', amount: 300000 }]);
    now = new Date(2026, 5, 12, 12);
    back(b, 10);
    collect(ram, 500);
    call('credit.adjust', { customerId: ram, kind: 'credit', amount: 5000, note: 'goodwill' });
    const l = call('credit.ledger', { customerId: ram, from: '2026-06-01', to: '2026-06-30' });
    expect(l.rows.map((r) => [r.kind, r.debit / 100, r.credit / 100, r.balance / 100])).toEqual([
      ['opening', 200, 0, 200], ['sale', 5000, 0, 5200], ['payment', 0, 2000, 3200], ['credit', 0, 50, 3150], ['return', 0, 1000, 2150], ['collection', 0, 500, 1650]]);
    expect(l).toMatchObject({ opening: 0, closing: 165000, now: 165000 });
    const part = call('credit.ledger', { customerId: ram, from: '2026-06-12', to: '2026-06-12' });
    expect(part).toMatchObject({ opening: 320000, closing: 165000 });
    expect(part.rows).toHaveLength(3);
    expect(call('customers.get', { customerId: ram })).toMatchObject({ balance: 165000, bought: 500000, returned: 100000, paid: 250000, bills: [{ left: 165000 }] }); // 550 paid the older opening balance of 200 first
  });
  it('due dates, overdue, age and reminders', () => {
    const ram = customer('Ram', { creditLimit: 100000 });
    bill(ram, 900, [{ method: 'account', amount: 90000 }], { due: '2026-06-15' });
    expect(() => bill(ram, 100, [{ method: 'account', amount: 10000 }], { due: '2026-06-09' })).toThrow(/past/);
    call('customers.followUp', { customerId: ram, note: 'Will pay on Monday', nextDay: '2026-06-20' });
    now = new Date(2026, 5, 25, 12);
    expect(call('credit.report', {})).toMatchObject({ outstanding: 90000, overdue: 90000, age: { to30: 90000 }, rows: [{ name: 'Ram', days: 10, near: true, over: false }], followUps: [{ name: 'Ram' }] });
    expect(call('home.get', {}).udhaar).toMatchObject({ outstanding: 90000, overdue: 90000, late: 1, followUps: 1 });
    expect(call('home.get', {}, cashier).udhaar).toBeNull();
    expect(answer(s.context(boss), 'who owes me money?').text).toMatch(/1 customer owes you ₹900.00/);
  });
});

describe('returns of udhaar bills', () => {
  it('10 and 12. ₹5,000, ₹2,000 paid, ₹1,000 returned: ₹2,000 is left and nothing is paid out', () => {
    const ram = customer('Ram');
    const b = bill(ram, 5000, [{ method: 'cash', amount: 200000 }, { method: 'account', amount: 300000 }]);
    expect(call('returns.preview', { orderId: b.id, lines: [{ lineId: b.lines[0]!.id, qty: 10, damaged: false }] })).toEqual({ total: 100000, account: 100000, customer: true });
    expect(back(b, 10).refunds).toEqual([{ method: 'account', amount: 100000 }]);
    expect(owes(ram)).toBe(2000);
    expect(due(b.id)).toBe(2000);
    expect(call('orders.get', { orderId: b.id })).toMatchObject({ payments: [{ method: 'cash', amount: 200000 }], credit: 300000 });
    expect(method()).toEqual({ cash: 2000 });
    expect(call('products.get', { id: soap }).stock).toBe(100000 - 40);
  });
  it('prints bill, credit note, receipt and statement with the right words, and escapes names', () => {
    const ram = customer('Ram <b>', { opening: 20000 });
    const b = bill(ram, 1000, [{ method: 'cash', amount: 30000 }, { method: 'account', amount: 70000 }]);
    const r = back(b, 2);
    const html = billHtml(call('orders.get', { orderId: b.id }), s.settings, 80);
    expect(html).toMatch(/Udhaar, to be paid.*700\.00.*Still open today.*500\.00/s);
    expect(returnHtml(r, s.settings, 80)).toMatch(/Taken off the account.*200\.00/s);
    expect(returnHtml(r, s.settings, 80)).not.toMatch(/Given back/);
    expect(receiptHtml(collect(ram, 100), s.settings, 58)).toMatch(/Payment receipt.*100\.00.*Still to be paid.*600\.00/s);
    const page = statementHtml(call('credit.ledger', { customerId: ram, from: '2026-06-01', to: '2026-06-30' }), s.settings);
    expect(page).toMatch(/To be paid today: ₹600\.00/);
    expect(page + html).not.toContain('<b>');
  });
  it('11. a return above what is owed pays back only the part that was paid', () => {
    const ram = customer('Ram');
    const b = bill(ram, 5000, [{ method: 'cash', amount: 200000 }, { method: 'account', amount: 300000 }]);
    expect(back(b, 40).refunds).toEqual([{ method: 'account', amount: 300000 }, { method: 'cash', amount: 100000 }]);
    expect(owes(ram)).toBe(0);
    expect(back(b, 10).refunds).toEqual([{ method: 'cash', amount: 100000 }]);
    expect([owes(ram), method()]).toEqual([0, {}]);
  });
  it('an unpaid bill gives no money back, one paid later does', () => {
    const ram = customer('Ram');
    const a = bill(ram, 1000, [{ method: 'account', amount: 100000 }]);
    expect(back(a, 10).refunds).toEqual([{ method: 'account', amount: 100000 }]);
    const b = bill(ram, 1000, [{ method: 'account', amount: 100000 }]);
    collect(ram, 1000);
    expect(back(b, 4).refunds).toEqual([{ method: 'cash', amount: 40000 }]);
    expect(owes(ram)).toBe(0);
  });
  it('money can stay on the account, and is paid out or used later', () => {
    const ram = customer('Ram');
    const b = bill(ram, 1000, [{ method: 'cash', amount: 100000 }]);
    back(b, 6, 'account');
    expect(owes(ram)).toBe(-600);
    bill(ram, 200, [{ method: 'account', amount: 20000 }]);
    expect(dues(s.context(boss), ram).size).toBe(0);
    expect(() => call('credit.payOut', { customerId: ram, amount: 50000, method: 'cash', note: 'all' })).toThrow(/only 400/);
    call('credit.payOut', { customerId: ram, amount: 40000, method: 'cash', note: 'paid out' });
    expect(owes(ram)).toBe(0);
    expect(method()).toEqual({ cash: 600 });
  });
  it('a cancelled udhaar bill clears the debt and returns only the money paid', () => {
    const ram = customer('Ram');
    const b = bill(ram, 1000, [{ method: 'cash', amount: 30000 }, { method: 'account', amount: 70000 }]);
    call('orders.void', { orderId: b.id, reason: 'wrong bill', foodWasMade: false });
    expect([owes(ram), method()]).toEqual([0, {}]);
    expect(call('credit.ledger', { customerId: ram, from: '2026-06-10', to: '2026-06-10' }).rows.map((r) => r.kind)).toEqual(['sale', 'payment', 'cancelled', 'refund']);
  });
});

it('1,500 random steps: ledger, open bills, money and account always agree', () => {
  let seed = 11;
  const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * k); };
  settings({ creditMode: 'allow' });
  const people = ['A', 'B', 'C', 'D'].map((x, i) => customer(x, { opening: i % 2 ? 12345 * i : null }));
  const model = new Map(people.map((id, i) => [id, i % 2 ? 12345 * i : 0])); // what each should owe, kept by hand
  const add = (id: number, x: number) => model.set(id, model.get(id)! + x);
  const sold: { b: ResultOf<'orders.get'>; id: number; left: number }[] = [];
  const receipts: { id: number; who: number; amount: number }[] = [];
  let money = 0;
  for (let k = 0; k < 1500; k++) {
    now = new Date(now.getTime() + 7 * 3_600_000);
    const id = people[rnd(4)]!;
    const step = rnd(10);
    if (step < 4) {
      const total = (1 + rnd(9)) * 10000;
      const paid = Math.min(total, rnd(3) * rnd(total));
      const b = bill(id, total / 100, [...(paid ? [{ method: 'cash' as const, amount: paid }] : []), ...(total > paid ? [{ method: 'account' as const, amount: total - paid }] : [])]);
      add(id, total - paid); money += paid;
      sold.push({ b, id, left: total / 10000 });
    } else if (step < 7) {
      const max = model.get(id)!;
      if (max <= 0) continue;
      const amount = 1 + rnd(max);
      receipts.push({ id: collect(id, amount / 100, { again: true }).id, who: id, amount });
      add(id, -amount); money += amount;
    } else if (step < 9 && sold.length) {
      const i = rnd(sold.length);
      const x = sold[i]!;
      const qty = 1 + rnd(x.left);
      const r = back(x.b, qty, rnd(2) ? 'account' : 'cash');
      const cash = r.refunds.filter((y) => y.method === 'cash').reduce((a, y) => a + y.amount, 0);
      expect(r.refunds.reduce((a, y) => a + y.amount, 0)).toBe(r.total);
      add(x.id, -r.total + cash); money -= cash;
      x.left -= qty;
      if (!x.left) sold.splice(i, 1);
    } else if (receipts.length) {
      const [r] = receipts.splice(rnd(receipts.length), 1);
      call('credit.reverse', { receiptId: r!.id, reason: 'mistake' });
      add(r!.who, r!.amount); money -= r!.amount;
    }
    const c = s.context(boss);
    const all = balances(c);
    const open = dues(c);
    for (const p of people) {
      const should = model.get(p)!;
      expect(balanceOf(c, p)).toBe(should);
      expect(all.get(p) ?? 0).toBe(should);
      const sumOpen = (open.get(p) ?? []).reduce((a, d) => a + d.left, 0);
      expect(sumOpen).toBeGreaterThanOrEqual(Math.max(should, 0));
      if (should >= 0) expect(sumOpen).toBe(should);
    }
  }
  const last = s.context(boss).day;
  expect(summarise(s.context(boss), '2026-06-10', last).byMethod.reduce((a, m) => a + m.amount, 0)).toBe(money);
  for (const p of people) expect(call('credit.ledger', { customerId: p, from: '2026-06-01', to: last }).closing).toBe(model.get(p));
}, 120_000);

describe('safety', () => {
  it('13 and 14. everything is there after a restart, without any network', () => {
    const ram = customer('Ram', { phone: '+91 98220 12345' });
    bill(ram, 500, [{ method: 'account', amount: 50000 }]);
    collect(ram, 100);
    s.db.close();
    s = new Service(f, undefined, () => now);
    expect(owes(ram)).toBe(400);
    expect(call('customers.search', { text: '9822012345', inactive: false, owing: true, offset: 0 }).rows).toMatchObject([{ name: 'Ram', balance: 40000 }]);
  });
  it('15. who may do what', () => {
    const ram = customer('Ram', {}, boss);
    const as = (u: User, m: string) => { const r = s.handle({ token: s.startSession(u.id), method: m, params: {}, requestId: String(++n), protocol: PROTOCOL }); return r.ok ? 'ok' : r.code; };
    for (const m of ['customers.get', 'credit.ledger', 'credit.report', 'credit.collections', 'credit.adjust', 'credit.reverse', 'credit.payOut', 'customers.remove', 'customers.setPrice', 'customers.followUp']) expect([m, as(cashier, m)]).toEqual([m, 'FORBIDDEN']);
    expect(() => customer('Sita', { creditLimit: 5000 }, cashier)).toThrow(/Only the owner/);
    expect(() => customer('Sita', { creditLimit: null, opening: 5000 }, cashier)).toThrow(/manager/);
    expect(() => customer('Sita', { creditLimit: 5000 }, manager)).toThrow(/Only the owner/);
    customer('Sita', { creditLimit: null }, cashier);
    settings({ cashierCredit: false });
    expect(() => bill(ram, 100, [{ method: 'account', amount: 10000 }])).toThrow(/Cashiers cannot/);
  });
  it('one phone number, one customer. Used customers are hidden, unused ones deleted', () => {
    const ram = customer('Ram', { phone: '98220 12345' });
    expect(() => customer('Shyam', { phone: '09822012345' })).toThrow(/Ram is already saved/);
    bill(ram, 100, [{ method: 'account', amount: 10000 }]);
    expect(() => call('customers.remove', { customerId: ram })).toThrow(/still has a balance/);
    collect(ram, 100);
    expect(call('customers.remove', { customerId: ram })).toEqual({ deleted: false });
    expect(call('customers.remove', { customerId: customer('New') })).toEqual({ deleted: true });
    expect(() => bill(ram, 100, [{ method: 'cash', amount: 10000 }])).toThrow(/switched off/);
  });
});

it('data of the version before is kept: bills, returns and drawers, with no accounts', () => {
  const g = join(mkdtempSync(join(tmpdir(), 'credit-')), 'old.db');
  const old = openDatabase(g, MIGRATIONS.slice(0, 3));
  old.raw.exec(`INSERT INTO staff (id, name, role, created_at) VALUES (1, 'Boss', 'owner', 0);
    INSERT INTO orders (id, channel, status, bill_no, series, fy, bill_seq, day, customer_name, taxable, total, opened_at, billed_at) VALUES (1, 'takeaway', 'paid', '2627/00001', '', '2627', 1, '2026-06-09', 'Ram', 100, 100, 0, 0);
    INSERT INTO payments (order_id, method, amount, at, day) VALUES (1, 'cash', 100, 0, '2026-06-09');`);
  old.close();
  s = new Service(g, undefined, () => now);
  expect(s.db.get('SELECT customer_name, customer_id, credit FROM orders')).toEqual({ customer_name: 'Ram', customer_id: null, credit: 0 });
  expect(sum('2026-06-09')).toMatchObject({ netSales: 100, byMethod: [{ method: 'cash', amount: 100 }] });
  expect(call('credit.report', {})).toMatchObject({ outstanding: 0, rows: [] });
});

it('stays fast with 2,000 customers and 20,000 bills', () => {
  s.db.tx(() => {
    for (let i = 1; i <= 2000; i++) s.db.run('INSERT INTO customers (id, name, phone, credit_limit, created_at) VALUES (?,?,?,?,0)', i, `C${i}`, String(9_000_000_000 + i), 1e9);
    for (let i = 1; i <= 20000; i++) s.db.run("INSERT INTO orders (channel, status, bill_no, series, fy, bill_seq, day, customer_id, credit, due_day, taxable, total, opened_at, billed_at) VALUES ('takeaway','paid',?,'X','2627',?,'2026-06-01',?,500,'2026-06-05',1000,1000,0,0)", `X${i}`, i, 1 + (i % 2000));
    s.db.raw.exec("INSERT INTO payments (order_id, method, amount, at, day) SELECT id, 'cash', 500, 0, day FROM orders WHERE series = 'X'");
  });
  const t = (action: () => unknown) => { const a = performance.now(); action(); return performance.now() - a; };
  const ms = { report: t(() => call('credit.report', {})), search: t(() => call('customers.search', { text: 'c19', inactive: false, owing: false, offset: 0 })), info: t(() => call('credit.info', { customerId: 7 })), ledger: t(() => call('credit.ledger', { customerId: 7, from: '2026-01-01', to: '2026-12-31' })), home: t(() => call('home.get', {})) };
  console.log(JSON.stringify(ms));
  expect(call('credit.report', {}).outstanding).toBe(500 * 20000);
  expect(ms.info + ms.search).toBeLessThan(1000);
  expect(ms.report).toBeLessThan(3000);
});
