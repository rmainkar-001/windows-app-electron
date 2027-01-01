import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { billHtml } from '../../src/main/documents';
import { outlook } from '../../src/core/analytics/forecast';
import { suggestPurchases } from '../../src/core/analytics/planning';
import { summarise } from '../../src/core/analytics/summary';
import { ean13, fillShopDemo } from '../../src/core/demoShop';
import type { Role, User } from '../../src/core/method';
import { openDatabase } from '../../src/core/db';
import { MIGRATIONS } from '../../src/core/schema';
import { type MethodName, type ParamsOf, PROTOCOL, type ResultOf, Service } from '../../src/core/service';
import { shopWords } from '../../src/shared/business';

let s: Service;
let n = 0;
const file = () => join(mkdtempSync(join(tmpdir(), 'shop-')), 'a.db');
const raw = (method: string, params: unknown, token: string | null = null) => s.handle({ token, method, params, requestId: String(++n), protocol: PROTOCOL });
const user = (role: Role = 'owner'): User => ({ ...s.db.get<User>('SELECT id, name, role FROM staff')!, role });
const call = <K extends MethodName>(m: K, p: ParamsOf<K>, role: Role = 'owner'): ResultOf<K> => s.call(s.context(user(role)), m, p);
const P = { category: 'General', price: 11800, mrp: null, gstBp: 1800, hsn: '8539', sku: '', brand: '', unit: 'pcs' as const, barcodes: [] as string[], minStock: 0, shelfDays: null, active: true, openingQty: 10, unitCost: 6000 };
const add = (p: Partial<ParamsOf<'shop.add'>>, role: Role = 'cashier') => call('shop.add', { orderId: null, code: null, itemId: null, qty: 1, weight: null, ...p }, role);
const pay = (orderId: number) => call('orders.bill', { orderId, payments: [{ method: 'cash', amount: call('orders.get', { orderId }).total }] }, 'cashier');
const stock = (id: number) => call('products.get', { id }).stock;

beforeEach(() => {
  s = new Service(file());
  expect(raw('setup.create', { restaurantName: 'Shop', gstScheme: 'regular', gstin: '27ABCDE1234F1Z5', ownerName: 'Boss', pin: '1111', tables: ['1'], businessType: 'grocery' }).ok).toBe(true);
});

describe('business types', () => {
  it('sets up a shop without restaurant parts, and closes them in the core too', () => {
    expect(s.settings).toMatchObject({ businessType: 'grocery', pricesIncludeTax: true });
    expect(s.settings.modules).not.toContain('restaurant');
    expect(call('tables.list', {})).toEqual([]);
    expect(() => call('orders.open', { channel: 'takeaway', tableId: null })).toThrow(/switched off/);
  });
  it('a restaurant has no shop billing until the owner switches it on', () => {
    s = new Service(file());
    raw('setup.create', { restaurantName: 'R', gstScheme: 'unregistered', gstin: '', ownerName: 'Boss', pin: '1111', tables: [] });
    expect(s.settings).toMatchObject({ businessType: 'restaurant', pricesIncludeTax: false });
    expect(() => call('products.save', { id: null, name: 'X', ...P })).toThrow(/switched off/);
    call('settings.save', { ...s.settings, modules: ['restaurant', 'shop'] });
    expect(call('products.save', { id: null, name: 'X', ...P })).toBeGreaterThan(0);
    expect(() => call('settings.save', { ...s.settings, modules: ['staff'] })).toThrow(/Keep/);
  });
  it('speaks the language of a shop', () => {
    expect(shopWords('Ingredients')).toBe('Products');
    expect(shopWords('This dish is not on the menu any more.')).toBe('This product is not in the list any more.');
    expect(shopWords('₹100 of sales came from dishes without a recipe')).toBe('₹100 of sales came from products without a purchase price');
  });
});

describe('shop billing', () => {
  it('scans, counts the same product up, takes GST out of the price and stock out of the shop', () => {
    const id = call('products.save', { id: null, name: 'Bulb', ...P, barcodes: ['8901234567894'] });
    const first = add({ code: '8901234567894' }).order!;
    const second = add({ orderId: first.id, code: '8901234567894', qty: 2 }).order!;
    expect(second.lines).toHaveLength(1);
    expect(second).toMatchObject({ total: 35400, taxable: 30000, cgst: 2700, sgst: 2700, workflow: 'shop' });
    const bill = pay(first.id);
    expect(bill).toMatchObject({ status: 'paid', food_cost: 18000 });
    expect(stock(id)).toBe(7);
    const html = billHtml(bill, s.settings, 80);
    expect(html).toContain('HSN 8539');
    expect(html).not.toContain('996331'); // restaurant service code
  });
  it('sells loose goods by weight, each weighing on its own line', () => {
    const id = call('products.save', { id: null, name: 'Sugar', ...P, unit: 'g', price: 4600, gstBp: 500, hsn: '1701', openingQty: 50_000, unitCost: 4 });
    const asked = add({ itemId: id });
    expect(asked).toMatchObject({ order: null, ask: { name: 'Sugar' } });
    const a = add({ itemId: id, weight: 750 }).order!;
    const b = add({ orderId: a.id, itemId: id, weight: 1235 }).order!;
    expect(b.lines.map((l) => l.price)).toEqual([3450, 5681]);
    call('orders.setLine', { orderId: a.id, lineId: b.lines[0]!.id, qty: 2, note: '' });
    const bill = pay(a.id);
    expect(stock(id)).toBe(50_000 - 2 * 750 - 1235);
    expect(bill.food_cost).toBe(6000 + 4940);
    const c = s.context(user());
    expect(summarise(c, c.day, c.day).byItem[0]!.qty).toBeCloseTo(2.735);
    expect(billHtml(bill, s.settings, 80)).toContain('1.235 kg');
    call('orders.void', { orderId: a.id, reason: 'mistake', foodWasMade: false });
    expect(stock(id)).toBe(50_000);
  });
  it('refuses unknown codes, products off sale, and a weight for something sold by the piece', () => {
    const id = call('products.save', { id: null, name: 'Soap', ...P, sku: 'SP-1' });
    expect(() => add({ code: '000' })).toThrow('No product has the code 000.');
    expect(() => add({ itemId: id, weight: 100 })).toThrow();
    expect(add({ code: 'sp-1' }).order!.lines[0]!.name).toBe('Soap');
    call('products.save', { id, name: 'Soap', ...P, sku: 'SP-1', active: false });
    expect(() => add({ code: 'SP-1' })).toThrow(/not on sale/);
  });
  it('warns, but still sells, when the app shows too little stock', () => {
    const id = call('products.save', { id: null, name: 'Pen', ...P, openingQty: 1 });
    expect(add({ itemId: id }).warning).toBeNull();
    expect(add({ itemId: id, qty: 2 }).warning).toContain('only 1 pcs');
  });
  it('a refused first scan leaves no empty bill behind', () => {
    const before = s.db.value('SELECT COUNT(*) FROM orders');
    expect(() => s.db.tx(() => add({ code: 'nothing' }))).toThrow();
    expect(s.db.value('SELECT COUNT(*) FROM orders')).toBe(before);
  });
});

describe('products', () => {
  it('protects MRP, barcodes, names and the unit', () => {
    expect(() => call('products.save', { id: null, name: 'A', ...P, mrp: 11700 })).toThrow(/higher than the MRP/);
    const id = call('products.save', { id: null, name: 'A', ...P, mrp: 11800, barcodes: ['111'] });
    expect(() => call('products.save', { id: null, name: 'B', ...P, barcodes: ['111'] })).toThrow('Barcode 111 already belongs to A.');
    expect(() => call('products.save', { id: null, name: 'a', ...P })).toThrow(/already exists/);
    expect(() => call('products.save', { id, name: 'A', ...P, unit: 'g' })).toThrow(/unit cannot change/);
    call('settings.save', { ...s.settings, pricesIncludeTax: false });
    expect(() => call('products.save', { id, name: 'A', ...P, mrp: 11800 })).toThrow(/higher than the MRP/);
  });
  it('keeps the product and its stock record under one name, and writes price changes down', () => {
    const id = call('products.save', { id: null, name: 'A', ...P });
    call('products.save', { id, name: 'A2', ...P, price: 12000 });
    const row = call('stock.list', {})[0]!;
    expect(row.name).toBe('A2');
    expect(call('audit.list', {})[0]).toMatchObject({ action: 'price changed', detail: 'A2: 118.00 to 120.00' });
    call('stock.save', { id: row.id, name: 'A3', unit: 'pcs', minStock: 1, shelfDays: null, active: true, openingQty: 0, unitCost: 0 });
    expect(call('products.get', { id }).name).toBe('A3');
  });
  it('a cashier sees no purchase prices and cannot change products', () => {
    call('products.save', { id: null, name: 'A', ...P });
    expect(JSON.stringify(call('products.search', { text: '', category: '', inactive: false, offset: 0 }, 'cashier'))).not.toMatch(/cost/i);
    const pin = s.db.run("INSERT INTO staff (name, role, created_at) VALUES ('C', 'cashier', 0)");
    expect(raw('products.save', {}, s.startSession(pin))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(raw('products.get', { id: 1 }, s.startSession(pin))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });
  it('imports all rows or none, and updates known products without touching stock', () => {
    const row = (name: string, x = {}) => ({ ...P, name, ...x });
    expect(call('products.import', { rows: [row('A', { barcodes: ['111'] }), row('B')] })).toEqual({ added: 2, updated: 0 });
    expect(call('products.import', { rows: [row('A new name', { barcodes: ['111'], price: 12300 })] })).toEqual({ added: 0, updated: 1 });
    const a = call('products.search', { text: '111', category: '', inactive: false, offset: 0 }).rows[0]!;
    expect(a).toMatchObject({ name: 'A new name', price: 12300, stock: 10 });
    expect(() => call('products.import', { rows: [row('C'), row('D', { mrp: 1 })] })).toThrow(/^Row 3: .*Nothing was imported/);
    expect(call('products.search', { text: 'C', category: '', inactive: false, offset: 0 }).rows.some((r) => r.name === 'C')).toBe(false);
  });
  it('can be bought from suppliers like any other stock', () => {
    const id = call('products.save', { id: null, name: 'A', ...P, minStock: 20 });
    const supplierId = call('suppliers.save', { id: null, name: 'S', phone: '', gstin: '', address: '', leadDays: 1, active: true });
    const ingredientId = s.db.value('SELECT stock_id FROM items WHERE id = ?', id);
    call('rates.save', { supplierId, ingredientId, packQty: 12, price: 84000 });
    expect(call('purchases.suggest', {})[0]).toMatchObject({ name: 'A', packs: 1 });
    const purchaseId = call('purchases.save', { purchaseId: null, supplierId, lines: [{ ingredientId, packQty: 12, packs: 1, price: 84000 }] });
    call('purchases.receive', { purchaseId, invoiceNo: '', lines: [{ lineId: call('purchases.get', { purchaseId }).lines[0]!.id, packs: 1, price: 84000, expiry: null }] });
    expect(stock(id)).toBe(22);
  });
});

it('upgrades a restaurant from the first version and keeps every figure', () => {
  const f = file();
  const old = openDatabase(f, [MIGRATIONS[0]!]);
  old.raw.exec(`INSERT INTO staff (name, role, created_at) VALUES ('Boss','owner',0); INSERT INTO categories (name) VALUES ('Main');
    INSERT INTO items (category_id, name, price) VALUES (1,'Dal',16000); INSERT INTO ingredients (name, unit, stock, avg_cost) VALUES ('Toor dal','g',5000,1.5);
    INSERT INTO recipes VALUES (1,1,80); INSERT INTO orders (channel, status, opened_at, bill_no, day, taxable, total, billed_at) VALUES ('takeaway','paid',1,'2627/00001','2026-12-31',16000,16000,1);
    INSERT INTO order_lines (order_id, item_id, name, price, gst_bp, qty, taxable) VALUES (1,1,'Dal',16000,500,1,16000); INSERT INTO settings VALUES ('restaurantName','"Old place"');`);
  old.close();
  s = new Service(f);
  expect(s.settings).toMatchObject({ restaurantName: 'Old place', businessType: 'restaurant', pricesIncludeTax: false });
  expect(s.settings.modules).toContain('restaurant');
  const menu = call('menu.list', {}).items;
  expect(menu).toMatchObject([{ name: 'Dal', price: 16000, cost: 120 }]);
  const o = call('orders.get', { orderId: 1 });
  expect(o).toMatchObject({ bill_no: '2627/00001', total: 16000, workflow: 'restaurant' });
  expect(o.lines[0]).toMatchObject({ weight: null, qty: 1 });
  expect(s.db.value('PRAGMA user_version')).toBe(MIGRATIONS.length);
  s.close();
  // A rolled-back app finds the copy from before the upgrade.
  const back = openDatabase(f, [MIGRATIONS[0]!]);
  expect(back.value('SELECT COUNT(*) FROM orders')).toBe(1);
  back.close();
});

it('makes a believable sample shop', () => {
  s = new Service(file());
  fillShopDemo(s);
  const c = s.context(user());
  expect(ean13(1)).toMatch(/^\d{13}$/);
  expect(summarise(c, '2000-01-01', c.day).orders).toBeGreaterThan(2000);
  expect(suggestPurchases(c).length).toBeGreaterThan(0);
  expect(call('orders.board', {}).filter((o) => o.workflow === 'shop')).toHaveLength(1);
  expect(s.db.value('SELECT COUNT(*) FROM ingredients WHERE abs(stock - (SELECT COALESCE(SUM(qty),0) FROM stock_moves m WHERE m.ingredient_id = ingredients.id)) > 0.01')).toBe(0);
}, 60_000);

it('stays fast with 10,000 products and a year of bills', () => {
  const rows = Array.from({ length: 10_000 }, (_, i) => ({ ...P, name: `Product ${i} ${['red', 'blue', 'green'][i % 3]}`, category: `C${i % 40}`, barcodes: [ean13(i)], openingQty: 50 }));
  const time = (f: () => unknown) => { const t = performance.now(); f(); return performance.now() - t; };
  const results: Record<string, number> = {};
  results.import = time(() => call('products.import', { rows }));
  s.db.tx(() => {
    const day0 = s.context(user()).now.getTime();
    for (let d = 1; d <= 80; d++) for (let k = 0; k < 60; k++) {
      const c = s.context(user(), new Date(day0 - d * 86_400_000));
      const o = s.call(c, 'shop.add', { orderId: null, code: ean13((d * 977 + k * 131) % 10_000), itemId: null, qty: 1, weight: null }).order!;
      s.call(c, 'orders.bill', { orderId: o.id, payments: [{ method: 'cash', amount: o.total }] });
    }
  });
  results.scan = time(() => add({ code: ean13(5000) }));
  results.search = time(() => call('products.search', { text: 'product red 99', category: '', inactive: false, offset: 0 }));
  results.forecast = time(() => outlook(s.context(user())));
  const before = outlook(s.context(user()));
  const o = add({ code: ean13(7) }).order!;
  pay(o.id);
  results.nextForecast = time(() => outlook(s.context(user())));
  const after = outlook(s.context(user()));
  expect(after.items.map((i) => i.forecast)).toEqual(before.items.map((i) => i.forecast)); // today's bill changes nothing in the past
  results.home = time(() => call('home.get', {}));
  results.suggest = time(() => call('purchases.suggest', {}));
  if (process.env.SHOW_SPEED) writeFileSync(process.env.SHOW_SPEED, JSON.stringify(results));
  expect(results.scan).toBeLessThan(150);
  expect(results.search).toBeLessThan(300);
  expect(results.home).toBeLessThan(4000);
  void DatabaseSync;
}, 120_000);
