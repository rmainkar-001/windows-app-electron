import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { branchSummary } from '../../src/core/branches';
import { gstReport, summarise } from '../../src/core/analytics/summary';
import { openDatabase } from '../../src/core/db';
import type { Role, User } from '../../src/core/method';
import { MIGRATIONS } from '../../src/core/schema';
import { type MethodName, type ParamsOf, PROTOCOL, type ResultOf, Service } from '../../src/core/service';
import { returnHtml } from '../../src/main/documents';

let s: Service;
let now: Date;
let n = 0;
let cashier: User;
let boss: User;
const file = () => join(mkdtempSync(join(tmpdir(), 'returns-')), 'a.db');
const call = <K extends MethodName>(m: K, p: ParamsOf<K>, who: User = boss): ResultOf<K> => s.call(s.context(who), m, p);
const start = (gstScheme: 'regular' | 'unregistered' = 'regular', businessType: 'grocery' | 'cafe' = 'grocery') => {
  now = new Date(2026, 5, 10, 12);
  s = new Service(file(), undefined, () => now);
  expect(s.handle({ token: null, method: 'setup.create', params: { restaurantName: 'Shop', gstScheme, gstin: gstScheme === 'regular' ? '27ABCDE1234F1Z5' : '', ownerName: 'Boss', pin: '1111', tables: [], businessType }, requestId: String(++n), protocol: PROTOCOL }).ok).toBe(true);
  boss = s.db.get<User>('SELECT id, name, role FROM staff')!;
  call('staff.save', { id: null, name: 'Asha', phone: '', job: '', role: 'cashier', monthlyPay: 0, active: true, pin: '2222' });
  cashier = { id: s.db.get<{ id: number }>("SELECT id FROM staff WHERE name = 'Asha'")!.id, name: 'Asha', role: 'cashier' as Role };
};
const product = (name: string, p: Partial<ParamsOf<'products.save'>> = {}) => call('products.save', { id: null, name, category: 'General', price: 11800, mrp: null, gstBp: 1800, hsn: '', sku: '', brand: '', unit: 'pcs', barcodes: [], minStock: 0, shelfDays: null, active: true, openingQty: 10, unitCost: 6000, ...p });
/** Sells [item, qty, weight] and returns the bill. */
const sell = (items: [number, number, number?][], o: { method?: 'cash' | 'upi'; discount?: number; who?: User } = {}) => {
  let orderId: number | null = null;
  for (const [itemId, qty, weight] of items) orderId = call('shop.add', { orderId, code: null, itemId, qty, weight: weight ?? null }, cashier).order!.id;
  if (o.discount) call('orders.update', { orderId: orderId!, customerName: '', customerPhone: '', customerAddress: '', customerGstin: '', platformRef: '', discountType: 'amount', discountValue: o.discount, tableId: null });
  return call('orders.bill', { orderId: orderId!, payments: [{ method: o.method ?? 'cash', amount: call('orders.get', { orderId: orderId! }).total }] }, o.who ?? cashier);
};
const back = (bill: ResultOf<'orders.get'>, lines: [number, number, boolean?][], who = boss, more: Partial<ParamsOf<'returns.save'>> = {}) =>
  call('returns.save', { orderId: bill.id, lines: lines.map(([i, qty, damaged]) => ({ lineId: bill.lines[i]!.id, qty, damaged: damaged ?? false })), reason: 'not wanted', method: 'cash', drawerId: null, ...more }, who);
const stock = (id: number) => call('products.get', { id }).stock;
const day = () => summarise(s.context(boss), '2026-06-10', '2026-06-10');

beforeEach(() => start());

describe('returns', () => {
  it('gives back the price, GST and stock of one piece, and leaves the bill as it was', () => {
    const towel = product('Towel');
    const bill = sell([[towel, 3]]);
    const r = back(bill, [[0, 1]]);
    expect(r).toMatchObject({ no: 'CN2627/00001', taxable: 10000, cgst: 900, sgst: 900, total: 11800, bill_no: bill.bill_no, refunds: [{ method: 'cash', amount: 11800 }] });
    expect(stock(towel)).toBe(8);
    const after = call('orders.get', { orderId: bill.id });
    expect(after).toMatchObject({ total: 35400, status: 'paid', returns: [{ no: 'CN2627/00001' }] });
    expect(after.lines[0]).toMatchObject({ qty: 3, returned: 1 });
    expect(day()).toMatchObject({ netSales: 20000, gst: 3600, collected: 23600, foodCost: 12000, waste: 0, profit: 8000, orders: 1, returns: { count: 1, total: 11800 }, byMethod: [{ method: 'cash', amount: 23600 }] });
    expect(day().byItem[0]).toMatchObject({ qty: 2, sales: 20000, cost: 12000 });
    expect(returnHtml(r, s.settings, 80)).toMatch(/Credit note/);
  });

  it('never gives back more than was sold, however it is split', () => {
    const towel = product('Towel');
    const bill = sell([[towel, 2]]);
    expect(() => back(bill, [[0, 3]])).toThrow(/only 2/);
    back(bill, [[0, 1]]);
    expect(() => back(bill, [[0, 2]])).toThrow(/only 1/);
    back(bill, [[0, 1]]);
    expect(() => back(bill, [[0, 1]])).toThrow(/only 0/);
    expect(() => call('returns.save', { orderId: bill.id, lines: [{ lineId: bill.lines[0]!.id, qty: 1, damaged: false }, { lineId: bill.lines[0]!.id, qty: 1, damaged: false }], reason: 'twice', method: 'cash', drawerId: null })).toThrow(/twice/);
    expect(stock(towel)).toBe(10);
  });

  it('all returns together give back exactly the bill, for 300 random bills', () => {
    let seed = 7;
    const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; };
    const items = [500, 1200, 0, 1800, 500].map((gstBp, i) => product(`P${i}`, { gstBp, price: 101 + rnd(9000), openingQty: 1e6, unitCost: 37.5 + i }));
    const loose = product('Loose', { unit: 'g', gstBp: 500, price: 4633, openingQty: 1e8, unitCost: 3.3 });
    for (let k = 0; k < 300; k++) {
      if (k === 150) call('settings.save', { ...s.settings, pricesIncludeTax: false, roundToRupee: false });
      const before = [...items, loose].map(stock);
      const lines = Array.from({ length: 1 + rnd(4) }, (_, i): [number, number, number?] => (rnd(4) ? [items[i]!, 1 + rnd(6)] : [loose, 1, 100 + rnd(3000)]));
      const bill = sell(lines, { discount: rnd(2) ? rnd(150) : 0, method: 'upi' });
      const sum = { taxable: 0, cgst: 0, round_off: 0, total: 0 };
      for (let left = bill.lines.map((l) => l.qty); left.some(Boolean);) {
        const pick = left.map((q) => rnd(q + 1));
        if (!pick.some(Boolean)) continue;
        const r = back(bill, pick.flatMap((q, i): [number, number][] => (q ? [[i, q]] : [])), boss, { method: 'upi' });
        expect(r.total).toBeGreaterThanOrEqual(0);
        expect(r.taxable + r.cgst + r.sgst + r.round_off).toBe(r.total);
        for (const key of ['taxable', 'cgst', 'round_off', 'total'] as const) sum[key] += r[key];
        left = left.map((q, i) => q - pick[i]!);
      }
      expect(sum).toEqual({ taxable: bill.taxable, cgst: bill.cgst, round_off: bill.round_off, total: bill.total });
      [...items, loose].forEach((id, i) => expect(stock(id)).toBeCloseTo(before[i]!, 2));
    }
    expect(day()).toMatchObject({ netSales: 0, gst: 0, collected: 0, foodCost: 0, byMethod: [] });
    expect(Math.abs(day().profit)).toBeLessThanOrEqual(1);
  }, 60_000);

  it('a discount is taken off the refund too', () => {
    const towel = product('Towel');
    expect(back(sell([[towel, 2]], { discount: 2360 }), [[0, 1]]).total).toBe(10600); // 236 - 23.60 = 212.40, rounded to 212. Half is 106
  });

  it('damaged goods become wastage and are not sold again', () => {
    const towel = product('Towel');
    back(sell([[towel, 1]]), [[0, 1, true]]);
    expect(stock(towel)).toBe(9);
    expect(day()).toMatchObject({ netSales: 0, foodCost: 0, waste: 6000, profit: -6000 });
  });

  it('a later return counts on its own day, in profit, GST report, branches and daily report', () => {
    const towel = product('Towel');
    const bill = sell([[towel, 2]]);
    now = new Date(2026, 5, 12, 12);
    back(bill, [[0, 1]]);
    expect(day()).toMatchObject({ netSales: 20000, returns: { count: 0 } });
    const later = summarise(s.context(boss), '2026-06-12', '2026-06-12');
    expect(later).toMatchObject({ netSales: -10000, gst: -1800, foodCost: -6000, profit: -4000, orders: 0, byMethod: [{ method: 'cash', amount: -11800 }] });
    expect(later.byChannel).toEqual([{ channel: 'takeaway', orders: 0, commission: 0, sales: -10000 }]);
    const gst = gstReport(s.context(boss), '2026-06-12', '2026-06-12');
    expect(gst.returnRates).toEqual([{ gst_bp: 1800, notes: 1, taxable: 10000, cgst: 900, sgst: 900 }]);
    expect(gst.notes[0]).toMatchObject({ bill_no: bill.bill_no, bill_day: '2026-06-10', total: 11800 });
    expect(branchSummary(s.context(boss), 'x').days.find((d) => d.day === '2026-06-12')).toMatchObject({ sales: -10000, foodCost: -6000, profit: -4000 });
  });

  it('refuses unpaid and cancelled bills, platform orders, and cashiers', () => {
    const towel = product('Towel');
    const id = call('shop.add', { orderId: null, code: null, itemId: towel, qty: 1, weight: null }).order!.id;
    const unpaid = call('orders.bill', { orderId: id, payments: null });
    expect(() => back(unpaid, [[0, 1]])).toThrow(/not paid/);
    call('orders.void', { orderId: id, reason: 'mistake', foodWasMade: false });
    expect(() => back(unpaid, [[0, 1]])).toThrow(/Only a paid bill/);
    const login = s.startSession(cashier.id);
    const r = s.handle({ token: login, method: 'returns.save', params: {}, requestId: String(++n), protocol: PROTOCOL });
    expect(r).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('a repeated request gives the money back once', () => {
    const towel = product('Towel');
    const bill = sell([[towel, 2]]);
    const token = s.startSession(boss.id);
    const request = { token, method: 'returns.save', params: { orderId: bill.id, lines: [{ lineId: bill.lines[0]!.id, qty: 1, damaged: false }], reason: 'not wanted', method: 'cash', drawerId: null }, requestId: 'same', protocol: PROTOCOL };
    expect(s.handle(request)).toEqual(s.handle(request));
    expect(s.db.value('SELECT COUNT(*) FROM refunds')).toBe(1);
  });

  it('returned food does not go back to stock, and its cost stays', () => {
    start('unregistered', 'cafe');
    call('menu.saveCategory', { id: null, name: 'Main' });
    call('stock.save', { id: null, name: 'Paneer', unit: 'g', minStock: 0, shelfDays: null, active: true, openingQty: 1000, unitCost: 40 });
    const categoryId = s.db.value('SELECT id FROM categories');
    const ingredientId = s.db.value('SELECT id FROM ingredients');
    call('menu.saveItem', { id: null, categoryId, name: 'Tikka', price: 20000, onlinePrice: null, gstBp: 500, food: 'veg', active: true, recipe: [{ ingredientId, qty: 100 }] } as never);
    const orderId = call('orders.open', { channel: 'takeaway', tableId: null });
    call('orders.addItem', { orderId, itemId: s.db.value('SELECT id FROM items'), qty: 2 });
    const bill = call('orders.bill', { orderId, payments: [{ method: 'cash', amount: 40000 }] });
    back(bill, [[0, 1]]);
    expect(s.db.value('SELECT stock FROM ingredients')).toBe(800);
    expect(day()).toMatchObject({ netSales: 20000, foodCost: 8000, profit: 12000 });
    expect(returnHtml(back(bill, [[0, 1]]), s.settings, 58)).toMatch(/Return slip/);
  });
});

describe('cancelled bills keep a record of the money', () => {
  it('payment and refund both stay, and add up to nothing', () => {
    const towel = product('Towel');
    const bill = sell([[towel, 1]]);
    call('orders.void', { orderId: bill.id, reason: 'wrong bill', foodWasMade: false });
    expect(call('orders.get', { orderId: bill.id })).toMatchObject({ status: 'void', payments: [{ method: 'cash', amount: 11800 }], refunds: [{ method: 'cash', amount: 11800 }] });
    expect(day()).toMatchObject({ netSales: 0, byMethod: [], cancelled: { count: 1 } });
  });
  it('a bill with a return cannot be cancelled as well', () => {
    const bill = sell([[product('Towel'), 2]]);
    back(bill, [[0, 1]]);
    expect(() => call('orders.void', { orderId: bill.id, reason: 'again', foodWasMade: false })).toThrow(/returned already/);
  });
});

describe('cash drawer', () => {
  it('adds up opening cash, sales, refunds and moves', () => {
    const towel = product('Towel');
    call('cash.open', { opening: 100000 }, cashier);
    expect(() => call('cash.open', { opening: 0 }, cashier)).toThrow(/already open/);
    const a = sell([[towel, 2]]);
    sell([[towel, 1]], { method: 'upi' });
    call('cash.move', { kind: 'in', amount: 5000, reason: 'change', category: null }, cashier);
    call('cash.move', { kind: 'out', amount: 2000, reason: 'milk', category: 'Other' }, cashier);
    back(a, [[0, 1]]); // the manager has no drawer, so it comes from the one that took the cash
    expect(call('cash.mine', {}, cashier)).toMatchObject({ opening: 100000, expected: null });
    expect(call('cash.drawers', {})).toMatchObject([{ name: 'Asha', mine: 0 }]);
    const should = 100000 + 23600 + 5000 - 2000 - 11800;
    expect(call('cash.close', { drawerId: null, counted: should - 1000, note: '' }, cashier)).toEqual({ expected: should, counted: should - 1000, difference: -1000 });
    expect(call('cash.list', { from: '2026-06-10', to: '2026-06-10' })).toMatchObject({ outside: 0, drawers: [{ name: 'Asha', received: 23600, refunded: 11800, put_in: 5000, taken_out: 2000, expected: should, closed_by: 'Asha' }] });
    expect(call('expenses.list', { from: '2026-06-10', to: '2026-06-10' })).toMatchObject([{ amount: 2000, note: 'milk' }]);
    expect(call('cash.mine', {}, cashier)).toBeNull();
  });
  it('billing works without a drawer, and that cash is shown apart', () => {
    sell([[product('Towel'), 1]]);
    expect(call('cash.list', { from: '2026-06-10', to: '2026-06-10' })).toEqual({ drawers: [], outside: 11800 });
    expect(() => call('cash.move', { kind: 'out', amount: 1, reason: 'xx', category: null }, cashier)).toThrow(/Open your cash drawer/);
  });
  it('only a manager closes the drawer of someone else, and a closed one stays closed', () => {
    const id = call('cash.open', { opening: 0 });
    expect(() => call('cash.close', { drawerId: id, counted: 0, note: '' }, cashier)).toThrow(/Only a manager/);
    const other = call('cash.open', { opening: 500 }, cashier);
    call('cash.close', { drawerId: other, counted: 500, note: '' });
    expect(() => call('cash.close', { drawerId: other, counted: 1, note: '' })).toThrow(/already closed/);
    const bill = sell([[product('Towel'), 1]]);
    expect(() => back(bill, [[0, 1]], boss, { drawerId: other })).toThrow(/already closed/);
    expect(s.db.value('SELECT COUNT(*) FROM returns')).toBe(0); // all or nothing
  });
  it('the letters CN are kept for returns', () => {
    expect(() => call('settings.save', { ...s.settings, billPrefix: 'CN' })).toThrow(/kept for returns/);
  });
});

it('data of the version before keeps every bill and payment, and accepts returns', () => {
  const f = file();
  const old = openDatabase(f, MIGRATIONS.slice(0, 2));
  old.raw.exec(`INSERT INTO staff (id, name, role, created_at) VALUES (1, 'Boss', 'owner', 0);
    INSERT INTO categories (id, name) VALUES (1, 'A'); INSERT INTO ingredients (id, name, unit, stock, avg_cost) VALUES (1, 'Soap', 'pcs', 9, 50);
    INSERT INTO items (id, category_id, name, price, kind, stock_id) VALUES (1, 1, 'Soap', 100, 'product', 1); INSERT INTO recipes VALUES (1, 1, 1);
    INSERT INTO orders (id, channel, status, bill_no, series, fy, bill_seq, day, tax_mode, subtotal, taxable, total, food_cost, opened_at, billed_at, workflow) VALUES (1, 'takeaway', 'paid', '2627/00001', '', '2627', 1, '2026-06-09', 'unregistered', 100, 100, 100, 50, 0, 0, 'shop');
    INSERT INTO order_lines (id, order_id, item_id, name, price, gst_bp, qty, taxable, cost) VALUES (1, 1, 1, 'Soap', 100, 500, 1, 100, 50);
    INSERT INTO payments (order_id, method, amount, at, day) VALUES (1, 'cash', 100, 0, '2026-06-09');`);
  old.close();
  s = new Service(f, undefined, () => new Date(2026, 5, 10, 12));
  boss = s.db.get<User>('SELECT id, name, role FROM staff')!;
  const c = s.context(boss);
  expect(summarise(c, '2026-06-09', '2026-06-09')).toMatchObject({ netSales: 100, profit: 50, byMethod: [{ method: 'cash', amount: 100 }] });
  expect(back(call('orders.get', { orderId: 1 }), [[0, 1]])).toMatchObject({ total: 100, rates: [] });
  expect(s.db.value('SELECT stock FROM ingredients')).toBe(10);
});
