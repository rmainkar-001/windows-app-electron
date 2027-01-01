import { bool, id, int, list, none, num, obj, oneOf, opt, str, AppError } from '../validate';
import { BUSINESS_TYPES, type BusinessType, type Module, MODULES } from '../../shared/business';
import type { Db } from '../db';
import { audit, read, write } from '../method';

const shape = {
  restaurantName: str(80, 1), branchName: str(60), address: str(300), phone: str(40), gstin: str(15), fssai: str(20),
  gstScheme: oneOf('regular', 'composition', 'unregistered'), pricesIncludeTax: bool, roundToRupee: bool,
  billPrefix: str(3), receiptFooter: str(200), dayStartHour: int(0, 12), reportHour: int(0, 23),
  /** Hundredths of a percent, including the GST charged on the commission. */
  swiggyCommission: int(0, 10_000), zomatoCommission: int(0, 10_000),
  cashierMaxDiscount: int(0, 10_000), foodCostTarget: num(5, 95), purchaseDays: int(1, 30),
  /** Udhaar: what happens above the limit, the limit and days for new customers, from how many percent to warn. */
  creditMode: oneOf('allow', 'warn', 'block'), creditLimit: int(0, 1e11), creditDays: int(0, 365), creditWarnAt: int(1, 100), cashierCredit: bool,
  businessType: oneOf(...(Object.keys(BUSINESS_TYPES) as BusinessType[])), modules: list(oneOf(...(Object.keys(MODULES) as Module[])), 20, 1),
};
export type Settings = { [K in keyof typeof shape]: ReturnType<(typeof shape)[K]> };

export const DEFAULTS: Settings = {
  restaurantName: 'My restaurant', branchName: '', address: '', phone: '', gstin: '', fssai: '', gstScheme: 'unregistered', pricesIncludeTax: false,
  roundToRupee: true, billPrefix: '', receiptFooter: 'Thank you. Please visit again.', dayStartHour: 4, reportHour: 23,
  swiggyCommission: 2500, zomatoCommission: 2500, cashierMaxDiscount: 1000, foodCostTarget: 35, purchaseDays: 3,
  creditMode: 'block', creditLimit: 0, creditDays: 30, creditWarnAt: 80, cashierCredit: true,
  // Everyone who installed the app before business types existed has a restaurant.
  businessType: 'restaurant', modules: [...BUSINESS_TYPES.restaurant.modules],
};

export function loadSettings(db: Db): Settings {
  const rows = db.all<{ key: string; value: string }>('SELECT key, value FROM settings');
  return { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown])) };
}
export function saveSettings(db: Db, s: Partial<Settings>): void {
  for (const [k, v] of Object.entries(s)) {
    db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v));
  }
}
export function checkGst(s: { gstScheme: string; gstin: string }): void {
  if (s.gstScheme !== 'unregistered' && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s.gstin)) {
    throw new AppError('INPUT', 'Enter your 15-character GSTIN, or choose "Not registered for GST".');
  }
}

export const settings = {
  'settings.get': read('cashier', none, (c) => c.settings),
  'settings.save': write('owner', obj(shape), (c, p) => {
    p.gstin = p.gstin.toUpperCase();
    p.billPrefix = p.billPrefix.toUpperCase();
    checkGst(p);
    if (!/^[A-Z0-9]*$/.test(p.billPrefix) || p.billPrefix === 'ON') throw new AppError('INPUT', 'Use only letters and numbers in the bill prefix, and not "ON".');
    if (/^(CN|RC)/.test(p.billPrefix)) throw new AppError('INPUT', 'CN is kept for returns and RC for receipts. Choose other letters for your bills.');
    p.modules = [...new Set(p.modules)];
    if (!p.modules.includes('restaurant') && !p.modules.includes('shop')) throw new AppError('INPUT', 'Keep restaurant billing or shop billing switched on.');
    if (!p.modules.includes('restaurant') && c.db.get("SELECT 1 FROM orders WHERE status IN ('open','billed') AND workflow = 'restaurant'")) throw new AppError('CONFLICT', 'Finish the open restaurant orders first.');
    if (!p.modules.includes('shop') && c.db.get("SELECT 1 FROM orders WHERE status IN ('open','billed') AND workflow = 'shop'")) throw new AppError('CONFLICT', 'Finish the held shop bills first.');
    saveSettings(c.db, p);
    audit(c, 'settings', 'Settings changed');
  }),
  'tables.list': read('cashier', none, (c) => c.db.all<{ id: number; name: string }>('SELECT id, name FROM tables WHERE active = 1 ORDER BY sort, id')),
  'tables.save': write('owner', obj({ tables: list(obj({ id: opt(id), name: str(20, 1) }), 200) }), (c, p) => {
    const keep = new Set(p.tables.flatMap((t) => (t.id ? [t.id] : [])));
    for (const t of c.db.all<{ id: number; name: string }>('SELECT id, name FROM tables WHERE active = 1')) {
      if (keep.has(t.id)) continue;
      if (c.db.get("SELECT 1 FROM orders WHERE table_id = ? AND status = 'open'", t.id)) throw new AppError('CONFLICT', `Table ${t.name} has an open order. Close it first.`);
      c.db.run('UPDATE tables SET active = 0, name = name || ? WHERE id = ?', ` (removed ${t.id})`, t.id);
    }
    if (new Set(p.tables.map((t) => t.name.toLowerCase())).size !== p.tables.length) throw new AppError('INPUT', 'Two tables have the same name.');
    for (const t of p.tables) if (t.id) c.db.run('UPDATE tables SET name = ? WHERE id = ?', `~${t.id}`, t.id); // lets two tables swap names
    p.tables.forEach((t, i) => {
      if (t.id) c.db.run('UPDATE tables SET name = ?, sort = ? WHERE id = ?', t.name, i, t.id);
      else c.db.run('INSERT INTO tables (name, sort) VALUES (?, ?)', t.name, i);
    });
  }),
  'audit.list': read('owner', none, (c) => c.db.all<{ id: number; at: number; name: string | null; action: string; detail: string }>(
    'SELECT a.id, a.at, s.name, a.action, a.detail FROM audit a LEFT JOIN staff s ON s.id = a.staff_id ORDER BY a.id DESC LIMIT 300')),
};
