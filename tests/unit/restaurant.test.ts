import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkBackup, openDatabase } from '../../src/core/db';
import type { Ctx, Role } from '../../src/core/method';
import { MIGRATIONS } from '../../src/core/schema';
import { type MethodName, type ParamsOf, PROTOCOL, type ResultOf, Service } from '../../src/core/service';
import { allocate, computeBill, financialYear } from '../../src/core/tax';

const dir = () => mkdtempSync(join(tmpdir(), 'pos-'));
let now: Date;
let s: Service;
let token: Record<Role, string>;
let ids: { table: number; paneer: number; curry: number; naan: number; supplier: number };
let n = 0;

function raw(role: Role | null, method: string, params: unknown = {}, requestId = `r${n++}`) {
  return s.handle({ token: role && token[role], method, params, requestId, protocol: PROTOCOL });
}
function api<K extends MethodName>(role: Role, method: K, params: ParamsOf<K>): ResultOf<K> {
  const r = raw(role, method, params);
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.result as ResultOf<K>;
}
const blank = { customerName: '', customerPhone: '', customerAddress: '', customerGstin: '', platformRef: '', tableId: null, discountType: 'amount' as const, discountValue: 0 };
const stockOf = (id: number) => s.db.value('SELECT stock FROM ingredients WHERE id = ?', id);

beforeEach(() => {
  now = new Date(2026, 11, 31, 13, 0);
  s = new Service(join(dir(), 'r.db'), (e, d) => { throw new Error(`${e} ${JSON.stringify(d)}`); }, () => now);
  const setup = raw(null, 'setup.create', { restaurantName: 'Test', gstScheme: 'regular', gstin: '27abcde1234f1z5', ownerName: 'Boss', pin: '1111', tables: ['T1', 'T2'] });
  if (!setup.ok) throw new Error(setup.message);
  token = { owner: (setup.result as { token: string }).token, manager: '', cashier: '' };
  for (const [role, pin] of [['manager', '2222'], ['cashier', '3333']] as const) {
    const staffId = api('owner', 'staff.save', { id: null, name: role, phone: '', job: '', role, monthlyPay: 0, active: true, pin });
    const login = raw(null, 'auth.login', { staffId, pin });
    if (!login.ok) throw new Error(login.message);
    token[role] = (login.result as { token: string }).token;
  }
  const paneer = api('manager', 'stock.save', { id: null, name: 'Paneer', unit: 'g', minStock: 500, shelfDays: 5, active: true, openingQty: 1000, unitCost: 30 }); // ₹300/kg
  const cat = api('manager', 'menu.saveCategory', { id: null, name: 'Main' });
  const item = (name: string, price: number, recipe: { ingredientId: number; qty: number }[]) => api('manager', 'menu.saveItem', { id: null, categoryId: cat, name, price, onlinePrice: price + 2000, gstBp: 500, food: 'veg', active: true, recipe });
  ids = {
    table: api('cashier', 'tables.list', {})[0]!.id, paneer, curry: item('Paneer Curry', 24000, [{ ingredientId: paneer, qty: 150 }]), naan: item('Naan', 4550, []),
    supplier: api('manager', 'suppliers.save', { id: null, name: 'Dairy', phone: '', gstin: '', address: '', leadDays: 1, active: true }),
  };
});
const order = (channel: 'dinein' | 'takeaway' | 'swiggy' = 'takeaway', items: [number, number][] = [[ids.curry, 2], [ids.naan, 3]]) => {
  const orderId = api('cashier', 'orders.open', { channel, tableId: channel === 'dinein' ? ids.table : null });
  for (const [itemId, qty] of items) api('cashier', 'orders.addItem', { orderId, itemId, qty });
  return orderId;
};
const sell = (items?: [number, number][], channel?: 'dinein' | 'takeaway' | 'swiggy') => {
  const orderId = order(channel, items);
  const b = api('cashier', 'orders.bill', { orderId, payments: null });
  return b.status === 'paid' ? b : api('cashier', 'orders.pay', { orderId, payments: [{ method: 'cash', amount: b.total }] });
};

describe('bill arithmetic', () => {
  it('always adds up, for thousands of random bills', () => {
    let seed = 1;
    const r = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
    for (let i = 0; i < 5000; i++) {
      const lines = Array.from({ length: 1 + r(8) }, () => ({ gross: r(100_000), gstBp: [0, 500, 1800][r(3)]! }));
      const percent = r(2) === 1;
      const b = computeBill({ lines, discountType: percent ? 'percent' : 'amount', discountValue: percent ? r(10_001) : r(60_000), chargeTax: r(4) > 0, pricesIncludeTax: r(2) === 1, roundToRupee: r(2) === 1 });
      expect(b.taxable + b.cgst + b.sgst + b.roundOff).toBe(b.total);
      expect(b.lineTaxable.reduce((x, y) => x + y, 0)).toBe(b.taxable);
      expect(Math.abs(b.roundOff)).toBeLessThanOrEqual(50);
      expect(b.discount).toBeLessThanOrEqual(b.subtotal);
      expect(Math.min(...b.lineTaxable, b.total)).toBeGreaterThanOrEqual(0);
    }
  });
  it('matches bills worked out by hand', () => {
    const input = { lines: [{ gross: 48000, gstBp: 500 }, { gross: 13650, gstBp: 500 }], discountType: 'percent' as const, discountValue: 1000, chargeTax: true, pricesIncludeTax: false, roundToRupee: true };
    // 616.50 - 61.65 = 554.85; 2.5% = 13.87 twice; 582.59 rounds to 583
    expect(computeBill(input)).toMatchObject({ subtotal: 61650, discount: 6165, taxable: 55485, cgst: 1387, sgst: 1387, roundOff: 41, total: 58300 });
    // ₹105 with 5% GST inside is ₹100 + ₹2.50 + ₹2.50
    expect(computeBill({ ...input, lines: [{ gross: 10500, gstBp: 500 }], discountValue: 0, pricesIncludeTax: true })).toMatchObject({ taxable: 10000, cgst: 250, sgst: 250, total: 10500 });
  });
  it('splits without losing a paisa and knows the financial year', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect([financialYear('2027-03-31'), financialYear('2027-04-01')]).toEqual(['2627', '2728']);
  });
});

describe('billing', () => {
  it('bills a table, takes stock out and records the payment', () => {
    const orderId = order('dinein');
    expect(api('cashier', 'orders.board', {})).toMatchObject([{ table_name: 'T1', items: 5, unsent: 5 }]);
    expect(api('cashier', 'orders.sendToKitchen', { orderId }).lines).toHaveLength(2);
    api('cashier', 'orders.addItem', { orderId, itemId: ids.naan, qty: 1 });
    expect(api('cashier', 'orders.sendToKitchen', { orderId }).lines).toEqual([{ name: 'Naan', qty: 1, note: '' }]);
    const b = api('cashier', 'orders.bill', { orderId, payments: null });
    expect(b).toMatchObject({ status: 'billed', bill_no: '2627/00001', food_cost: 9000, taxable: 66200, cgst: 1655, total: 69500 });
    expect(stockOf(ids.paneer)).toBe(700);
    expect(raw('cashier', 'orders.pay', { orderId, payments: [{ method: 'cash', amount: 100 }] })).toMatchObject({ ok: false });
    expect(api('cashier', 'orders.pay', { orderId, payments: [{ method: 'cash', amount: 50000 }, { method: 'upi', amount: 19500 }] }).status).toBe('paid');
    expect(raw('cashier', 'orders.addItem', { orderId, itemId: ids.naan, qty: 1 })).toMatchObject({ ok: false, code: 'CONFLICT' });
  });
  it('charges no GST on Swiggy orders, uses the online price and its own bill series', () => {
    const b = sell([[ids.curry, 1]], 'swiggy');
    expect(b).toMatchObject({ bill_no: 'ON2627/00001', cgst: 0, taxable: 26000, total: 26000, commission: 6500, status: 'paid', tax_mode: 'platform' });
    expect(sell().bill_no).toBe('2627/00001');
    const g = api('manager', 'reports.gst', { from: '2026-12-31', to: '2026-12-31' });
    expect(g.platform).toMatchObject([{ channel: 'swiggy', sales: 26000 }]);
    expect(g.rates).toHaveLength(1);
  });
  it('never charges GST without GST registration', () => {
    api('owner', 'settings.save', { ...api('owner', 'settings.get', {}), gstScheme: 'unregistered' });
    expect(sell()).toMatchObject({ cgst: 0, sgst: 0, total: 61700, tax_mode: 'unregistered' });
  });
  it('cancels a bill: number kept, stock back or counted as wastage', () => {
    const a = sell([[ids.curry, 2]]);
    api('manager', 'orders.void', { orderId: a.id, reason: 'Wrong table', foodWasMade: false });
    expect(stockOf(ids.paneer)).toBe(1000);
    const b = sell([[ids.curry, 2]]);
    api('manager', 'orders.void', { orderId: b.id, reason: 'Guest left', foodWasMade: true });
    expect(stockOf(ids.paneer)).toBe(700);
    const t = api('manager', 'analysis.sales', { from: '2026-12-31', to: '2026-12-31' }).now;
    expect(t).toMatchObject({ orders: 0, netSales: 0, waste: 9000, profit: -9000, cancelled: { count: 2 } });
    expect(sell().bill_no).toBe('2627/00003');
  });
  it('limits what a cashier can do', () => {
    const orderId = order();
    expect(raw('cashier', 'orders.update', { ...blank, orderId, discountType: 'percent', discountValue: 2000 })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    api('manager', 'orders.update', { ...blank, orderId, discountType: 'percent', discountValue: 2000 });
    api('cashier', 'orders.update', { ...blank, orderId, customerName: 'Asha', discountType: 'percent', discountValue: 2000 });
    const line = api('cashier', 'orders.sendToKitchen', { orderId }) && api('cashier', 'orders.get', { orderId }).lines[0]!;
    expect(raw('cashier', 'orders.setLine', { orderId, lineId: line.id, qty: 0, note: '' })).toMatchObject({ code: 'FORBIDDEN' });
    expect(raw('cashier', 'orders.discard', { orderId })).toMatchObject({ code: 'FORBIDDEN' });
    const b = api('cashier', 'orders.bill', { orderId, payments: null });
    expect(b.discount).toBe(12330);
    expect(raw('cashier', 'orders.void', { orderId, reason: 'test', foodWasMade: false })).toMatchObject({ code: 'FORBIDDEN' });
    for (const m of ['analysis.sales', 'staff.save', 'settings.save', 'chat.ask', 'expenses.list']) expect(raw('cashier', m, {})).toMatchObject({ code: 'FORBIDDEN' });
    expect(raw(null, 'orders.board')).toMatchObject({ code: 'LOGIN' });
    expect(JSON.stringify(api('manager', 'staff.list', {}))).not.toContain('pin_hash');
  });
  it('puts a bill after midnight on the evening before', () => {
    now = new Date(2027, 0, 1, 1, 30);
    expect(sell().day).toBe('2026-12-31');
    now = new Date(2027, 0, 1, 4, 30);
    expect(sell().day).toBe('2027-01-01');
  });
  it('does a repeated request only once', () => {
    const orderId = order('takeaway', []);
    const p = { orderId, itemId: ids.naan, qty: 1 };
    raw('cashier', 'orders.addItem', p, 'same');
    raw('cashier', 'orders.addItem', p, 'same');
    expect(api('cashier', 'orders.get', { orderId }).lines[0]!.qty).toBe(1);
  });
  it('saves nothing when a step fails', () => {
    const orderId = order();
    expect(raw('cashier', 'orders.bill', { orderId, payments: [{ method: 'cash', amount: 1 }] })).toMatchObject({ ok: false });
    expect(stockOf(ids.paneer)).toBe(1000);
    expect(api('cashier', 'orders.get', { orderId }).status).toBe('open');
  });
});

describe('sign in', () => {
  it('locks after five wrong PINs, and stops at once when a person is removed', () => {
    const people = (raw(null, 'auth.people') as { result: { people: { id: number; name: string }[] } }).result.people;
    const cashier = people.find((p) => p.name === 'cashier')!;
    for (let i = 0; i < 5; i++) expect(raw(null, 'auth.login', { staffId: cashier.id, pin: '9999' })).toMatchObject({ code: 'LOGIN' });
    expect(raw(null, 'auth.login', { staffId: cashier.id, pin: '3333' })).toMatchObject({ ok: false });
    now = new Date(now.getTime() + 61_000);
    expect(raw(null, 'auth.login', { staffId: cashier.id, pin: '3333' })).toMatchObject({ ok: true });
    api('owner', 'staff.save', { id: cashier.id, name: 'cashier', phone: '', job: '', role: 'cashier', monthlyPay: 0, active: false, pin: null });
    expect(raw('cashier', 'orders.board')).toMatchObject({ code: 'LOGIN' });
    expect(raw(null, 'setup.create', { restaurantName: 'X', gstScheme: 'unregistered', gstin: '', ownerName: 'Thief', pin: '0000', tables: [] })).toMatchObject({ ok: false });
  });
});

describe('stock and purchases', () => {
  it('receives goods at the price really paid and averages the cost', () => {
    api('manager', 'rates.save', { supplierId: ids.supplier, ingredientId: ids.paneer, packQty: 1000, price: 32000 });
    const [purchaseId] = api('manager', 'purchases.fromSuggestions', { lines: [{ supplierId: ids.supplier, ingredientId: ids.paneer, packs: 2 }] });
    api('manager', 'purchases.setStatus', { purchaseId: purchaseId!, status: 'ordered' });
    const p = api('manager', 'purchases.get', { purchaseId: purchaseId! });
    const receive = { purchaseId: p.id, invoiceNo: 'A1', lines: [{ lineId: p.lines[0]!.id, packs: 1, price: 36000, expiry: '2027-01-04' }] };
    api('manager', 'purchases.receive', receive);
    expect(raw('manager', 'purchases.receive', receive)).toMatchObject({ code: 'CONFLICT' });
    const g = api('manager', 'stock.list', {})[0]!;
    expect(g.stock).toBe(2000);
    expect(g.avg_cost).toBeCloseTo(33);
    expect(api('manager', 'rates.list', {})[0]!.price).toBe(36000);
    expect(api('manager', 'purchases.get', { purchaseId: p.id }).total).toBe(36000);
  });
  it('keeps the running stock equal to the history', () => {
    sell(); sell([[ids.curry, 1]], 'swiggy');
    api('cashier', 'stock.waste', { ingredientId: ids.paneer, itemId: null, qty: 50, reason: 'Spoiled' });
    api('cashier', 'stock.waste', { ingredientId: null, itemId: ids.curry, qty: 1, reason: 'Spilled or burnt' });
    api('manager', 'stock.count', { ingredientId: ids.paneer, counted: 333 });
    expect(stockOf(ids.paneer)).toBe(333);
    expect(s.db.value('SELECT ROUND(SUM(qty), 3) FROM stock_moves WHERE ingredient_id = ?', ids.paneer)).toBe(333);
  });
});

describe('data file', () => {
  it('backs up, and refuses files that are not a backup', () => {
    sell();
    const file = join(dir(), 'copy.db');
    s.db.backupTo(file);
    expect(() => checkBackup(file)).not.toThrow();
    expect(() => checkBackup(import.meta.filename)).toThrow('not a usable backup');
  });
  it('goes back to the copy when an app update that changed the data is rolled back', () => {
    const file = join(dir(), 'r.db');
    const old = openDatabase(file);
    old.run("INSERT INTO categories (name) VALUES ('Kept')");
    old.close();
    const next = openDatabase(file, [...MIGRATIONS, 'ALTER TABLE categories ADD COLUMN colour TEXT;']);
    expect(next.value('PRAGMA user_version')).toBe(MIGRATIONS.length + 1);
    next.close();
    const back = openDatabase(file);
    expect(back.value('PRAGMA user_version')).toBe(MIGRATIONS.length);
    expect(back.all('SELECT name FROM categories')).toHaveLength(1);
    back.close();
  });
  it('leaves the file unchanged when an upgrade fails', () => {
    const file = join(dir(), 'r.db');
    openDatabase(file).close();
    expect(() => openDatabase(file, [...MIGRATIONS, 'CREATE TABLE a (x); NOT SQL;'])).toThrow();
    const back = openDatabase(file);
    expect(back.get("SELECT 1 FROM sqlite_master WHERE name = 'a'")).toBeUndefined();
  });
});

export type { Ctx };
