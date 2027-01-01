import { BUSINESS_TYPES } from '../shared/business';
import { addDays, isoDay, type Unit } from '../shared/format';
import type { Ctx, User } from './method';
import { saveSettings } from './modules/settings';
import { hashPin } from './pin';
import type { Service } from './service';

/** name, category, unit, price per piece/kg/l, MRP, GST %, HSN, cost share, how often it sells, keeps for days */
type Row = [string, string, Unit, number, number | null, number, string, number, number, number | null];
const ROWS: Row[] = [
  ['Basmati Rice 5 kg bag', 'Grains', 'pcs', 540, 599, 5, '1006', 0.86, 3, null], ['Wheat Flour 10 kg bag', 'Grains', 'pcs', 425, 460, 5, '1101', 0.88, 4, 120], ['Toor Dal (loose)', 'Grains', 'g', 160, null, 0, '0713', 0.85, 7, null],
  ['Sugar (loose)', 'Grains', 'g', 46, null, 5, '1701', 0.91, 9, null], ['Peanuts (loose)', 'Grains', 'g', 140, null, 5, '1202', 0.82, 3, null],
  ['Sunflower Oil 1 l pouch', 'Oil and ghee', 'pcs', 145, 155, 5, '1512', 0.9, 8, null], ['Cow Ghee 500 ml jar', 'Oil and ghee', 'pcs', 320, 345, 5, '0405', 0.88, 2, 180],
  ['Milk 500 ml pouch', 'Dairy', 'pcs', 30, 30, 0, '0401', 0.94, 20, 2], ['Curd 400 g cup', 'Dairy', 'pcs', 35, 35, 5, '0403', 0.9, 8, 7], ['Paneer 200 g pack', 'Dairy', 'pcs', 85, 90, 0, '0406', 0.85, 5, 10],
  ['Glucose Biscuits 100 g', 'Snacks', 'pcs', 10, 10, 5, '1905', 0.85, 15, 180], ['Potato Chips 50 g', 'Snacks', 'pcs', 20, 20, 5, '2005', 0.84, 14, 120], ['Instant Noodles 70 g', 'Snacks', 'pcs', 14, 14, 5, '1902', 0.86, 14, 240], ['Salted Mixture 200 g', 'Snacks', 'pcs', 55, 60, 5, '2106', 0.82, 6, 120],
  ['Orange Juice 1 l', 'Drinks', 'pcs', 110, 120, 5, '2009', 0.84, 4, 150], ['Tea 250 g pack', 'Drinks', 'pcs', 140, 150, 5, '0902', 0.87, 6, null], ['Instant Coffee 50 g', 'Drinks', 'pcs', 165, 175, 5, '2101', 0.87, 3, null], ['Drinking Water 1 l', 'Drinks', 'pcs', 20, 20, 5, '2201', 0.65, 12, null],
  ['Bath Soap 100 g', 'Personal care', 'pcs', 38, 40, 5, '3401', 0.86, 8, null], ['Toothpaste 150 g', 'Personal care', 'pcs', 95, 99, 5, '3306', 0.85, 5, null], ['Shampoo 180 ml', 'Personal care', 'pcs', 140, 155, 5, '3305', 0.84, 3, null],
  ['Washing Powder 1 kg', 'Cleaning', 'pcs', 120, 130, 18, '3402', 0.87, 5, null], ['Dish Wash Bar 200 g', 'Cleaning', 'pcs', 20, 20, 18, '3401', 0.86, 7, null], ['Floor Cleaner 1 l', 'Cleaning', 'pcs', 185, 199, 18, '3402', 0.84, 2, null],
  ['Onions', 'Vegetables', 'g', 35, null, 0, '0703', 0.78, 12, 14], ['Potatoes', 'Vegetables', 'g', 30, null, 0, '0701', 0.78, 12, 14], ['Tomatoes', 'Vegetables', 'g', 40, null, 0, '0702', 0.75, 10, 5],
  ['LED Bulb 9 W', 'Household', 'pcs', 99, 120, 18, '8539', 0.72, 2, null], ['Notebook 172 pages', 'Household', 'pcs', 55, 60, 0, '4820', 0.78, 3, null], ['Steel Water Bottle', 'Household', 'pcs', 450, 599, 5, '7323', 0.7, 0, null],
];
const HISTORY = 60;
/** A valid EAN-13 with the prefix 200, which is reserved for use inside a shop. */
export function ean13(n: number): string {
  const d = `200${String(n).padStart(9, '0')}`;
  const sum = [...d].reduce((s, x, i) => s + Number(x) * (i % 2 ? 3 : 1), 0);
  return d + ((10 - (sum % 10)) % 10);
}

/** A sample grocery shop, made by running sales and deliveries through the real code. */
export function fillShopDemo(service: Service, now = new Date()): void {
  const { db } = service;
  let seed = 7;
  const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const today = isoDay(new Date(now.getTime() - 4 * 3_600_000));
  db.tx(() => {
    saveSettings(db, { restaurantName: 'Sample Super Shop', address: 'Shivaji Nagar, Pune', phone: '98000 00000', businessType: 'supermarket', modules: [...BUSINESS_TYPES.supermarket.modules], gstScheme: 'regular', gstin: '27ABCDE1234F1Z5', pricesIncludeTax: true, foodCostTarget: 90 });
    const pin = hashPin('1234');
    const people = ([['Owner', 'Owner', 'owner', 0], ['Meena', 'Cashier', 'cashier', 16000], ['Sagar', 'Cashier', 'cashier', 16000], ['Vikas', 'Helper', 'staff', 13000]] as const)
      .map(([name, job, role, pay]) => db.run('INSERT INTO staff (name, job, role, pin_hash, monthly_pay, created_at) VALUES (?,?,?,?,?,?)', name, job, role, role === 'staff' ? null : pin, pay * 100, now.getTime()));
    const owner: User = { id: people[0]!, name: 'Owner', role: 'owner' };
    const at = (day: string, min: number) => { const d = new Date(`${day}T00:00:00`); d.setMinutes(min); return d; };
    const ctx = (when: Date, user = owner): Ctx => service.context(user, when);
    const start = addDays(today, -HISTORY);
    const c0 = ctx(at(start, 480));
    const suppliers = [['Mahalaxmi Traders', 1], ['City Wholesale', 2]].map(([name, lead], i) => service.call(c0, 'suppliers.save', { id: null, name: name as string, phone: `98000 0001${i}`, gstin: '', address: 'Pune', leadDays: lead as number, active: true }));
    const goods = ROWS.map(([name, category, unit, price, mrp, gst, hsn, share, weight, shelf], i) => {
      const factor = unit === 'pcs' ? 1 : 1000;
      const perDay = weight * (unit === 'pcs' ? 1.6 : 900);
      const unitCost = (price * 100 * share) / factor;
      const id = service.call(c0, 'products.save', { id: null, name, category, price: price * 100, mrp: mrp === null ? null : mrp * 100, gstBp: gst * 100, hsn, sku: `P${String(i + 1).padStart(3, '0')}`, brand: '', unit, barcodes: [ean13(i + 1)], minStock: Math.round(perDay * 2), shelfDays: shelf, active: true, openingQty: Math.max(Math.round(perDay * (shelf && shelf < 8 ? 2 : 9)), 12 * (unit === 'pcs' ? 1 : 1000)), unitCost });
      const stockId = db.value('SELECT stock_id FROM items WHERE id = ?', id);
      const pack = unit === 'pcs' ? (price > 200 ? 6 : 24) : 25_000;
      suppliers.forEach((supplierId, k) => service.call(c0, 'rates.save', { supplierId, ingredientId: stockId, packQty: pack, price: Math.round(unitCost * pack * (k ? 0.985 + rnd() * 0.05 : 1)) }));
      return { id, stockId, unit, weight, shelf, perDay, pack, price: Math.round(unitCost * pack) };
    });
    const total = goods.reduce((s, g) => s + g.weight, 0);
    const pick = () => { let x = rnd() * total; for (const g of goods) { x -= g.weight; if (x <= 0) return g; } return goods[0]!; };
    // A few customers with udhaar: limit, bags of rice, days ago, paid a week later.
    const regulars = ([['Ramesh Patil', '9822000001', 5000, 3, 40, 600], ['Sunita Joshi', '9822000002', 3000, 5, 12, 0], ['Hotel Sai Krupa', '9822000003', 25000, 14, 50, 4000]] as const).map(([name, phone, limit, bags, ago, paid]) => ({
      bags, ago, paid, id: service.call(c0, 'customers.save', { id: null, name, phone, email: '', address: '', gstin: '', kind: name.startsWith('Hotel') ? 'business' : 'person', grp: name.startsWith('Hotel') ? 'Wholesale' : 'Regular', note: '', active: true, creditLimit: limit * 100, opening: null }),
    }));
    for (let n = 0; n <= HISTORY; n++) {
      const day = addDays(start, n);
      const weekday = new Date(`${day}T12:00:00`).getDay();
      if (n < HISTORY) for (const g of goods) {
        const have = db.value('SELECT stock FROM ingredients WHERE id = ?', g.stockId);
        const cover = g.shelf && g.shelf < 8 ? 2 : 8;
        if (!g.weight || have > g.perDay * (cover / 2)) continue;
        const packs = Math.max(1, Math.ceil((g.perDay * cover - Math.max(have, 0)) / g.pack));
        const c = ctx(at(day, 500));
        const pid = service.call(c, 'purchases.save', { purchaseId: null, supplierId: suppliers[0]!, lines: [{ ingredientId: g.stockId, packQty: g.pack, packs, price: g.price }] });
        service.call(c, 'purchases.receive', { purchaseId: pid, invoiceNo: `M-${pid}`, lines: [{ lineId: db.value('SELECT id FROM purchase_lines WHERE purchase_id = ?', pid), packs, price: g.price, expiry: g.shelf ? addDays(day, g.shelf) : null }] });
      }
      for (const r of regulars) {
        const c = ctx(at(day, 530));
        if (n === HISTORY - r.ago) {
          const orderId = service.call(c, 'shop.add', { orderId: null, code: ean13(1), itemId: null, qty: r.bags, weight: null }).order!.id;
          const { total } = service.call(c, 'orders.setCustomer', { orderId, customerId: r.id });
          service.call(c, 'orders.bill', { orderId, payments: [{ method: 'account', amount: total }], terms: null });
        }
        if (r.paid && n === HISTORY - r.ago + 7) service.call(c, 'credit.collect', { customerId: r.id, amount: r.paid * 100, method: 'upi', reference: '', note: '', day: null, again: false });
      }
      const bills = Math.round([62, 42, 44, 45, 48, 55, 66][weekday]! * (0.9 + rnd() * 0.2));
      for (const min of Array.from({ length: bills }, () => Math.round(540 + rnd() * 750)).sort((a, b) => a - b)) {
        const when = at(day, min);
        if (when > now) break;
        const c = ctx(when, { id: people[min < 900 ? 1 : 2]!, name: '', role: 'manager' });
        let orderId: number | null = null;
        for (let k = 0, lines = 1 + Math.floor(rnd() * 6); k < lines; k++) {
          const g = pick();
          orderId = service.call(c, 'shop.add', { orderId, code: null, itemId: g.id, qty: g.unit === 'pcs' ? 1 + Math.floor(rnd() * 2.2) : 1, weight: g.unit === 'pcs' ? null : 250 * (1 + Math.floor(rnd() * 7)) }).order!.id;
        }
        const t = service.call(c, 'orders.get', { orderId: orderId! }).total;
        const r = rnd();
        service.call(c, 'orders.bill', { orderId: orderId!, payments: [{ method: r < 0.55 ? 'upi' : r < 0.93 ? 'cash' : 'card', amount: t }], terms: null });
      }
      const pay = (category: 'Rent' | 'Salaries' | 'Electricity', rupees: number) => service.call(ctx(at(day, 700)), 'expenses.save', { id: null, day, category, amount: rupees * 100, note: '' });
      if (day.endsWith('-01')) { pay('Rent', 12000); pay('Salaries', 29000); }
      if (day.endsWith('-10')) pay('Electricity', 3200);
    }
    // One held bill.
    const c = ctx(now, { id: people[1]!, name: 'Meena', role: 'manager' });
    const held = service.call(c, 'shop.add', { orderId: null, code: ean13(1), itemId: null, qty: 1, weight: null }).order!.id;
    service.call(c, 'shop.add', { orderId: held, code: ean13(6), itemId: null, qty: 2, weight: null });
  });
}
