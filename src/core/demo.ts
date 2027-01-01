import { addDays, isoDay, toDate, type Unit } from '../shared/format';
import type { Ctx, User } from './method';
import { hashPin } from './pin';
import { saveSettings } from './modules/settings';
import type { Service } from './service';

/** Repeatable random numbers, so the sample restaurant always looks the same. */
function random(seed: number) {
  let s = seed;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type Ing = [name: string, unit: Unit, rupeesPerBig: number, min: number, shelf: number | null, pack: number, supplier: number];
const INGREDIENTS: Ing[] = [
  ['Paneer', 'g', 340, 2000, 5, 1000, 0], ['Milk', 'ml', 58, 5000, 3, 1000, 0], ['Curd', 'g', 80, 2000, 5, 1000, 0], ['Butter', 'g', 540, 1000, 60, 500, 0], ['Cream', 'ml', 220, 1000, 7, 1000, 0], ['Ghee', 'g', 620, 1000, 180, 1000, 0],
  ['Chicken', 'g', 240, 3000, 2, 1000, 1], ['Mutton', 'g', 720, 1500, 2, 1000, 1], ['Eggs', 'pcs', 7, 30, 15, 30, 1],
  ['Onion', 'g', 32, 5000, 20, 5000, 2], ['Tomato', 'g', 36, 4000, 6, 5000, 2], ['Potato', 'g', 28, 4000, 25, 5000, 2], ['Green vegetables', 'g', 50, 2000, 3, 1000, 2], ['Coriander', 'g', 90, 300, 2, 250, 2],
  ['Basmati rice', 'g', 110, 5000, null, 10000, 3], ['Wheat flour', 'g', 42, 5000, 90, 10000, 3], ['Maida', 'g', 45, 3000, 90, 5000, 3], ['Toor dal', 'g', 150, 2000, 180, 5000, 3], ['Urad dal', 'g', 140, 1500, 180, 5000, 3], ['Cooking oil', 'ml', 145, 4000, 180, 5000, 3], ['Spice mix', 'g', 480, 500, 180, 500, 3], ['Tea leaves', 'g', 420, 300, 365, 500, 3], ['Sugar', 'g', 46, 2000, null, 5000, 3], ['Soft drink bottles', 'pcs', 16, 24, 120, 24, 3],
];
type Dish = [name: string, category: string, price: number, food: 'veg' | 'egg' | 'nonveg', weight: number, recipe: Record<string, number>];
const DISHES: Dish[] = [
  ['Paneer Butter Masala', 'Main course', 240, 'veg', 9, { Paneer: 120, Butter: 20, Cream: 30, Tomato: 150, Onion: 80, 'Spice mix': 8 }],
  ['Paneer Tikka', 'Starters', 260, 'veg', 6, { Paneer: 160, Curd: 40, 'Spice mix': 8, Onion: 40 }],
  ['Veg Manchurian', 'Starters', 180, 'veg', 4, { 'Green vegetables': 150, Maida: 50, 'Cooking oil': 40, Onion: 40 }],
  ['Chicken Tikka', 'Starters', 290, 'nonveg', 5, { Chicken: 220, Curd: 50, 'Spice mix': 10 }],
  ['Dal Tadka', 'Main course', 160, 'veg', 8, { 'Toor dal': 80, Ghee: 15, Onion: 40, Tomato: 40, 'Spice mix': 5 }],
  ['Dal Makhani', 'Main course', 210, 'veg', 5, { 'Urad dal': 80, Butter: 25, Cream: 30, Tomato: 60 }],
  ['Kolhapuri Veg', 'Main course', 200, 'veg', 4, { 'Green vegetables': 200, Onion: 80, 'Cooking oil': 30, 'Spice mix': 12 }],
  ['Chicken Curry', 'Main course', 270, 'nonveg', 6, { Chicken: 220, Onion: 100, Tomato: 80, 'Cooking oil': 30, 'Spice mix': 10 }],
  ['Mutton Rassa', 'Main course', 320, 'nonveg', 3, { Mutton: 200, Onion: 100, 'Cooking oil': 35, 'Spice mix': 14 }],
  ['Egg Curry', 'Main course', 150, 'egg', 3, { Eggs: 2, Onion: 80, Tomato: 60, 'Cooking oil': 25, 'Spice mix': 8 }],
  ['Veg Biryani', 'Rice', 200, 'veg', 5, { 'Basmati rice': 150, 'Green vegetables': 120, Ghee: 15, Onion: 60, 'Spice mix': 8 }],
  ['Chicken Biryani', 'Rice', 260, 'nonveg', 10, { 'Basmati rice': 150, Chicken: 200, Ghee: 15, Onion: 60, Curd: 40, 'Spice mix': 10 }],
  ['Jeera Rice', 'Rice', 130, 'veg', 5, { 'Basmati rice': 140, Ghee: 12 }],
  ['Butter Naan', 'Breads', 50, 'veg', 18, { Maida: 90, Butter: 10, Curd: 10 }],
  ['Tandoori Roti', 'Breads', 25, 'veg', 20, { 'Wheat flour': 70 }],
  ['Aloo Paratha', 'Breads', 90, 'veg', 5, { 'Wheat flour': 100, Potato: 120, Ghee: 12 }],
  ['Misal Pav', 'Snacks', 90, 'veg', 7, { 'Urad dal': 50, Onion: 40, 'Cooking oil': 20, 'Spice mix': 6, Coriander: 5 }],
  ['Vada Pav', 'Snacks', 30, 'veg', 10, { Potato: 100, Maida: 40, 'Cooking oil': 15 }],
  ['Masala Chai', 'Drinks', 25, 'veg', 16, { Milk: 100, 'Tea leaves': 4, Sugar: 10 }],
  ['Sweet Lassi', 'Drinks', 80, 'veg', 4, { Curd: 180, Sugar: 25, Milk: 50 }],
  ['Cold Drink', 'Drinks', 30, 'veg', 7, { 'Soft drink bottles': 1 }],
  ['Gulab Jamun', 'Desserts', 70, 'veg', 3, { Milk: 80, Maida: 20, Sugar: 50, Ghee: 10 }],
];
const HISTORY = 90;
export type DemoKind = 'restaurant' | 'shop';

/** Fills an empty database with a believable restaurant by running it through the same code as real use. */
export function fillDemo(service: Service, now = new Date()): void {
  const { db } = service;
  const rnd = random(20261231);
  const today = isoDay(now);
  const at = (day: string, minutes: number) => { const d = toDate(day); d.setMinutes(minutes); return d; };
  db.tx(() => {
    saveSettings(db, { restaurantName: 'Sample Restaurant', address: 'Shivaji Nagar, Pune', phone: '98000 00000', gstScheme: 'regular', gstin: '27ABCDE1234F1Z5', fssai: '10000000000000' });
    const pinHash = hashPin('1234');
    const people = ([['Owner', 'Owner', 'owner', 0], ['Sunita', 'Manager', 'manager', 28000], ['Amit', 'Cashier', 'cashier', 18000], ['Priya', 'Cashier', 'cashier', 18000], ['Ganesh', 'Cook', 'staff', 24000], ['Ravi', 'Waiter', 'staff', 14000]] as const)
      .map(([name, job, role, pay]) => ({ name, role, id: db.run('INSERT INTO staff (name, job, role, pin_hash, monthly_pay, created_at) VALUES (?,?,?,?,?,?)', name, job, role, role === 'staff' ? null : pinHash, pay * 100, now.getTime()) }));
    const owner: User = { id: people[0]!.id, name: 'Owner', role: 'owner' };
    const cashiers = [people[2]!, people[3]!].map((p): User => ({ id: p.id, name: p.name, role: 'manager' }));
    const base = service.context(owner, now);
    const ctx = (when: Date, user = owner): Ctx => ({ ...base, now: when, user, day: isoDay(new Date(when.getTime() - 4 * 3_600_000)) });
    const start = addDays(today, -HISTORY);
    const c0 = ctx(at(start, 540));

    const tableIds = Array.from({ length: 12 }, (_, i) => db.run('INSERT INTO tables (name, sort) VALUES (?, ?)', `T${i + 1}`, i));
    const suppliers = [['Shree Dairy', 1], ['Fresh Meat Centre', 1], ['Market Yard Vegetables', 1], ['Laxmi Wholesale', 2]].map(([name, lead], i) =>
      service.call(c0, 'suppliers.save', { id: null, name: name as string, phone: `98000 0000${i + 1}`, gstin: '', address: 'Pune', leadDays: lead as number, active: true }));
    const second = service.call(c0, 'suppliers.save', { id: null, name: 'City Super Store', phone: '98000 00009', gstin: '', address: 'Pune', leadDays: 1, active: true });
    const ing = new Map(INGREDIENTS.map(([name, unit, per, min, shelf, pack, s]) => {
      const factor = unit === 'pcs' ? 1 : 1000;
      const id = service.call(c0, 'stock.save', { id: null, name, unit, minStock: min, shelfDays: shelf, active: true, openingQty: min * 3, unitCost: (per * 100) / factor });
      const price = Math.round((per * 100 * pack) / factor);
      service.call(c0, 'rates.save', { supplierId: suppliers[s]!, ingredientId: id, packQty: pack, price });
      if (rnd() < 0.5) service.call(c0, 'rates.save', { supplierId: second, ingredientId: id, packQty: pack, price: Math.round(price * (0.97 + rnd() * 0.15)) });
      return [name, { id, pack, price, supplier: suppliers[s]!, shelf, min }];
    }));
    const categories = new Map([...new Set(DISHES.map((d) => d[1]))].map((name) => [name, service.call(c0, 'menu.saveCategory', { id: null, name })]));
    const dishes = DISHES.map(([name, category, price, food, weight, recipe]) => ({
      name, weight, id: service.call(c0, 'menu.saveItem', {
        id: null, categoryId: categories.get(category)!, name, price: price * 100, onlinePrice: Math.round(price * 1.15) * 100, gstBp: 500, food, active: true,
        recipe: Object.entries(recipe).map(([k, qty]) => ({ ingredientId: ing.get(k)!.id, qty })),
      }),
    }));
    const totalWeight = dishes.reduce((s, d) => s + d.weight, 0);
    const pick = () => { let x = rnd() * totalWeight; for (const d of dishes) { x -= d.weight; if (x <= 0) return d; } return dishes[0]!; };
    const perDish = new Map(DISHES.map((d) => [d[0], d[5]]));
    const recent = new Map<string, number>();
    const WEEKDAY = [1.45, 0.75, 0.85, 0.9, 1, 1.2, 1.4];
    const nowMinutes = Math.round((now.getTime() - toDate(today).getTime()) / 60_000);

    for (let n = 0; n <= HISTORY; n++) {
      const day = addDays(start, n);
      const isToday = n === HISTORY;
      const weekday = toDate(day).getDay();
      // Morning delivery: top up to about three days of use.
      for (const [name, g] of ing) {
        const daily = (recent.get(name) ?? 0) || g.min / 2;
        const stock = db.value('SELECT stock FROM ingredients WHERE id = ?', g.id);
        const cover = g.shelf && g.shelf < 4 ? 2 : 4;
        if (stock > daily * (cover - 1) || isToday) continue;
        const packs = Math.max(1, Math.ceil((daily * cover - Math.max(0, stock)) / g.pack));
        const c = ctx(at(day, 480 + n % 30));
        const price = Math.round(g.price * (1 + (name === 'Tomato' && n > HISTORY - 8 ? 0.35 : 0) + (rnd() - 0.5) * 0.04));
        const id = service.call(c, 'purchases.save', { purchaseId: null, supplierId: g.supplier, lines: [{ ingredientId: g.id, packQty: g.pack, packs, price }] });
        const line = db.value('SELECT id FROM purchase_lines WHERE purchase_id = ?', id);
        service.call(c, 'purchases.receive', { purchaseId: id, invoiceNo: `INV-${1000 + id}`, lines: [{ lineId: line, packs, price, expiry: g.shelf ? addDays(day, g.shelf) : null }] });
      }
      for (const [i, p] of people.entries()) {
        if (i === 0 || rnd() < 0.07) continue;
        const begin = i % 2 ? 600 : 660;
        db.run('INSERT OR IGNORE INTO shifts (staff_id, day, start_min, end_min) VALUES (?,?,?,?)', p.id, day, begin, begin + 720);
        const inAt = begin - 10 + Math.round(rnd() * 28);
        if (isToday && inAt > nowMinutes) continue;
        const out = begin + 720 + Math.round(rnd() * 20);
        db.run('INSERT INTO attendance (staff_id, day, in_at, out_at) VALUES (?,?,?,?)', p.id, day, at(day, inAt).getTime(), isToday && out > nowMinutes ? null : at(day, out).getTime());
      }
      const used = new Map<string, number>();
      const orders = Math.round((34 + n * 0.09) * WEEKDAY[weekday]! * (0.88 + rnd() * 0.24));
      const minutes = Array.from({ length: orders }, () => Math.round(rnd() < 0.42 ? 720 + rnd() * 180 : rnd() < 0.8 ? 1140 + rnd() * 210 : 600 + rnd() * 700)).sort((a, b) => a - b);
      for (const m of minutes) {
        if (isToday && m > nowMinutes) break;
        const roll = rnd();
        const channel = roll < 0.48 ? 'dinein' : roll < 0.64 ? 'takeaway' : roll < 0.7 ? 'delivery' : roll < 0.86 ? 'zomato' : 'swiggy';
        const c = ctx(at(day, m), cashiers[m < 960 ? 0 : 1]);
        const orderId = service.call(c, 'orders.open', { channel, tableId: channel === 'dinein' ? tableIds[Math.floor(rnd() * 12)]! : null });
        for (let k = 0, lines = 2 + Math.floor(rnd() * 3); k < lines; k++) {
          const d = pick();
          const qty = d.weight > 12 ? 1 + Math.floor(rnd() * 3) : 1 + (rnd() < 0.2 ? 1 : 0);
          service.call(c, 'orders.addItem', { orderId, itemId: d.id, qty });
          for (const [name, q] of Object.entries(perDish.get(d.name)!)) used.set(name, (used.get(name) ?? 0) + q * qty);
        }
        const blank = { orderId, customerName: '', customerPhone: '', customerAddress: '', customerGstin: '', platformRef: '', tableId: null };
        if (channel === 'swiggy' || channel === 'zomato') service.call(c, 'orders.update', { ...blank, platformRef: String(100000 + Math.floor(rnd() * 899999)), discountType: 'amount', discountValue: 0 });
        else if (rnd() < 0.05) service.call(c, 'orders.update', { ...blank, discountType: 'percent', discountValue: 1000 });
        const bill = service.call(c, 'orders.bill', { orderId, payments: null, terms: null });
        if (bill.status === 'billed') { const p = rnd(); service.call(c, 'orders.pay', { orderId, payments: [{ method: p < 0.58 ? 'upi' : p < 0.88 ? 'cash' : 'card', amount: bill.total }], terms: null }); }
      }
      for (const [name, q] of used) recent.set(name, (recent.get(name) ?? q) * 0.7 + q * 0.3);
      if (rnd() < 0.3 && !isToday) {
        const name = ['Tomato', 'Green vegetables', 'Milk', 'Coriander', 'Curd'][Math.floor(rnd() * 5)]!;
        service.call(ctx(at(day, 1380)), 'stock.waste', { ingredientId: ing.get(name)!.id, itemId: null, qty: 200 + Math.round(rnd() * 900), reason: 'Spoiled' });
      }
      const dom = Number(day.slice(8));
      const pay = (category: 'Rent' | 'Salaries' | 'Electricity' | 'Gas' | 'Marketing', rupees: number, note: string) => service.call(ctx(at(day, 700)), 'expenses.save', { id: null, day, category, amount: rupees * 100, note });
      if (dom === 1) { pay('Rent', 45000, 'Shop rent'); pay('Salaries', 102000, 'Monthly salaries'); }
      if (dom === 10) pay('Electricity', 11800, 'MSEDCL bill');
      if (dom % 6 === 0) pay('Gas', 3700, '2 commercial cylinders');
      if (dom === 15) pay('Marketing', 4000, 'Leaflets and Instagram');
    }
    // A few open tables, so the billing screen is not empty.
    for (const [i, t] of [2, 5, 6].entries()) {
      const c = ctx(new Date(now.getTime() - (i + 1) * 14 * 60_000), cashiers[0]);
      const orderId = service.call(c, 'orders.open', { channel: 'dinein', tableId: tableIds[t]! });
      for (let k = 0; k < 3; k++) service.call(c, 'orders.addItem', { orderId, itemId: pick().id, qty: 1 + (k % 2) });
      if (i) service.call(c, 'orders.sendToKitchen', { orderId });
    }
    // Too much cream, so the wastage screen has something to show.
    const cream = ing.get('Cream')!;
    const c = ctx(now);
    const id = service.call(c, 'purchases.save', { purchaseId: null, supplierId: cream.supplier, lines: [{ ingredientId: cream.id, packQty: 1000, packs: 14, price: cream.price }] });
    service.call(c, 'purchases.receive', { purchaseId: id, invoiceNo: 'INV-BULK', lines: [{ lineId: db.value('SELECT id FROM purchase_lines WHERE purchase_id = ?', id), packs: 14, price: cream.price, expiry: addDays(today, 3) }] });
  });
}
