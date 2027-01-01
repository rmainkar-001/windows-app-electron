import { allowed, audit, type Ctx, read, write } from '../method';
import { AppError, bool, day, id, int, none, obj, oneOf, opt, type Parser, str } from '../validate';
import { balanceOf, balances, dues } from './credit';
import { checkMrp } from './products';

/** A phone number identifies a customer, so it is saved in one form: 10 digits for India. */
const phone: Parser<string> = (v, n) => {
  let s = str(20)(v, n).replace(/[\s().-]/g, '');
  if (/^(\+?91|0)\d{10}$/.test(s)) s = s.slice(-10);
  if (s && !/^\+?\d{6,15}$/.test(s)) throw new AppError('INPUT', 'Enter a phone number with digits only.');
  return s;
};
const email: Parser<string> = (v, n) => { const s = str(120)(v, n); if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new AppError('INPUT', 'This email address is not complete.'); return s; };
const gstin: Parser<string> = (v, n) => { const s = str(15)(v, n).toUpperCase(); if (s && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s)) throw new AppError('INPUT', 'This GSTIN is not valid. It has 15 letters and numbers.'); return s; };

export interface CustomerRow { id: number; name: string; phone: string; kind: 'person' | 'business'; grp: string; credit_limit: number; active: number }
export interface CustomerDetails extends CustomerRow { email: string; address: string; gstin: string; note: string; next_follow_up: string | null; created_at: number }

export const customers = {
  'customers.search': read('cashier', obj({ text: str(80), inactive: bool, owing: bool, offset: int(0) }), (c, p) => {
    const words = p.text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
    const where = `${p.inactive ? '1' : 'active = 1'}${words.map(() => " AND instr(lower(name || ' ' || phone || ' ' || grp || ' ' || gstin), ?) > 0").join('')}`;
    const owing = p.owing ? balances(c) : null;
    const all = c.db.all<CustomerRow>(`SELECT id, name, phone, kind, grp, credit_limit, active FROM customers WHERE ${where} ORDER BY name, id`, ...words).filter((r) => !owing || (owing.get(r.id) ?? 0) > 0);
    return { total: all.length, rows: all.slice(p.offset, p.offset + 50).map((r) => ({ ...r, balance: owing?.get(r.id) ?? balanceOf(c, r.id) })) };
  }),
  'customers.get': read('manager', obj({ customerId: id }), (c, p) => {
    const x = c.db.get<CustomerDetails>('SELECT * FROM customers WHERE id = ?', p.customerId);
    if (!x) throw new AppError('NOT_FOUND', 'This customer no longer exists.');
    const sum = (sql: string) => c.db.value(sql, x.id);
    const open = new Map((dues(c, x.id).get(x.id) ?? []).map((d) => [d.order_id, d.left]));
    return {
      ...x, balance: balanceOf(c, x.id),
      bought: sum("SELECT SUM(total) FROM orders WHERE customer_id = ? AND status = 'paid'"),
      returned: sum('SELECT SUM(r.total) FROM returns r JOIN orders o ON o.id = r.order_id WHERE o.customer_id = ?'),
      /** Money received and kept: at the counter and later, minus what was given back. */
      paid: sum("SELECT SUM(p.amount) FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.customer_id = ? AND o.status IN ('paid','void')") + sum('SELECT SUM(amount) FROM collections WHERE customer_id = ?')
        - sum("SELECT SUM(f.amount) FROM refunds f JOIN orders o ON o.id = f.order_id WHERE f.method <> 'account' AND o.customer_id = ?"),
      bills: c.db.all<{ id: number; bill_no: string; day: string; due_day: string | null; total: number; credit: number; status: 'paid' | 'void'; returned: number }>(
        "SELECT id, bill_no, day, due_day, total, credit, status, (SELECT COALESCE(SUM(total), 0) FROM returns WHERE order_id = o.id) AS returned FROM orders o WHERE customer_id = ? AND status IN ('paid','void') ORDER BY billed_at DESC, id DESC LIMIT 200", x.id)
        .map((b) => ({ ...b, left: open.get(b.id) ?? 0 })),
      prices: c.db.all<{ item_id: number; name: string; list: number; price: number }>('SELECT p.item_id, i.name, i.price AS list, p.price FROM customer_prices p JOIN items i ON i.id = p.item_id WHERE p.customer_id = ? ORDER BY i.name', x.id),
      followUps: c.db.all<{ id: number; at: number; day: string; note: string; next_day: string | null; staff: string | null }>('SELECT f.id, f.at, f.day, f.note, f.next_day, s.name AS staff FROM customer_follow_ups f LEFT JOIN staff s ON s.id = f.staff_id WHERE f.customer_id = ? ORDER BY f.id DESC LIMIT 100', x.id),
    };
  }),
  /** A cashier may write down who the customer is. The limit belongs to the owner, old balances to a manager. */
  'customers.save': write('cashier', obj({
    id: opt(id), name: str(80, 1), phone, email, address: str(200), gstin, kind: oneOf('person', 'business'), grp: str(40), note: str(200), active: bool, creditLimit: opt(int(0, 1e11)), opening: opt(int(-1e11, 1e11)),
  }), (c, p) => {
    const old = p.id ? c.db.get<CustomerDetails>('SELECT * FROM customers WHERE id = ?', p.id) : null;
    if (p.id && !old) throw new AppError('NOT_FOUND', 'This customer no longer exists.');
    const limit = p.creditLimit ?? old?.credit_limit ?? c.settings.creditLimit;
    if (limit !== (old?.credit_limit ?? c.settings.creditLimit) && c.user.role !== 'owner') throw new AppError('FORBIDDEN', 'Only the owner can change the udhaar limit.');
    if (old && p.opening) throw new AppError('INPUT', 'An old balance is entered only for a new customer. Use a correction instead.');
    if ((p.opening || (old && Boolean(old.active) !== p.active)) && !allowed(c.user.role, 'manager')) throw new AppError('FORBIDDEN', 'Ask a manager to do this.');
    if (old?.active && !p.active && balanceOf(c, old.id) !== 0) throw new AppError('CONFLICT', `${old.name} still has a balance. Settle it first.`);
    const same = p.phone ? c.db.get<{ name: string }>('SELECT name FROM customers WHERE phone = ? AND id <> ?', p.phone, p.id ?? 0) : undefined;
    if (same) throw new AppError('CONFLICT', `${same.name} is already saved with this phone number.`);
    let customerId = p.id;
    if (old) c.db.run('UPDATE customers SET name=?, phone=?, email=?, address=?, gstin=?, kind=?, grp=?, note=?, active=?, credit_limit=? WHERE id=?', p.name, p.phone, p.email, p.address, p.gstin, p.kind, p.grp, p.note, p.active, limit, old.id);
    else {
      customerId = c.db.run('INSERT INTO customers (name, phone, email, address, gstin, kind, grp, note, credit_limit, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', p.name, p.phone, p.email, p.address, p.gstin, p.kind, p.grp, p.note, limit, c.now.getTime());
      if (p.opening) {
        c.db.run("INSERT INTO customer_entries (customer_id, kind, amount, note, day, at, staff_id) VALUES (?, 'opening', ?, 'Opening balance', ?, ?, ?)", customerId, p.opening, c.day, c.now.getTime(), c.user.id);
        audit(c, 'opening balance', `${p.name}: ${(p.opening / 100).toFixed(2)}`);
      }
    }
    if (old && limit !== old.credit_limit) audit(c, 'udhaar limit changed', `${p.name}: ${(old.credit_limit / 100).toFixed(2)} to ${(limit / 100).toFixed(2)}`);
    return customerId!;
  }),
  /** Deletes a customer without any history. With history, the customer is only hidden. */
  'customers.remove': write('manager', obj({ customerId: id }), (c, p) => {
    const x = c.db.get<{ name: string }>('SELECT name FROM customers WHERE id = ?', p.customerId);
    if (!x) throw new AppError('NOT_FOUND', 'This customer no longer exists.');
    if (balanceOf(c, p.customerId) !== 0) throw new AppError('CONFLICT', `${x.name} still has a balance. Settle it first.`);
    const used = c.db.get('SELECT 1 FROM orders WHERE customer_id = ?1 UNION ALL SELECT 1 FROM customer_entries WHERE customer_id = ?1 UNION ALL SELECT 1 FROM collections WHERE customer_id = ?1 LIMIT 1', p.customerId);
    if (used) c.db.run('UPDATE customers SET active = 0 WHERE id = ?', p.customerId);
    else c.db.run('DELETE FROM customers WHERE id = ?', p.customerId);
    audit(c, used ? 'customer hidden' : 'customer deleted', x.name);
    return { deleted: !used };
  }),
  'customers.groups': read('cashier', none, (c) => c.db.all<{ grp: string }>("SELECT DISTINCT grp FROM customers WHERE grp <> '' ORDER BY grp").map((g) => g.grp)),
  'customers.items': read('manager', obj({ text: str(80, 1) }), (c, p) => c.db.all<{ id: number; name: string; price: number }>('SELECT id, name, price FROM items WHERE active = 1 AND instr(lower(name), lower(?)) > 0 ORDER BY name LIMIT 20', p.text)),
  /** price null removes the special price. */
  'customers.setPrice': write('manager', obj({ customerId: id, itemId: id, price: opt(int(1, 1e9)) }), (c, p) => {
    const item = c.db.get<{ name: string; mrp: number | null; gst_bp: number }>('SELECT name, mrp, gst_bp FROM items WHERE id = ?', p.itemId);
    if (!item || !c.db.get('SELECT 1 FROM customers WHERE id = ?', p.customerId)) throw new AppError('NOT_FOUND', 'This product or customer no longer exists.');
    if (p.price === null) { c.db.run('DELETE FROM customer_prices WHERE customer_id = ? AND item_id = ?', p.customerId, p.itemId); return; }
    checkMrp(c, { name: item.name, price: p.price, mrp: item.mrp, gstBp: item.gst_bp });
    c.db.run('INSERT INTO customer_prices (customer_id, item_id, price) VALUES (?,?,?) ON CONFLICT(customer_id, item_id) DO UPDATE SET price = excluded.price', p.customerId, p.itemId, p.price);
  }),
  'customers.followUp': write('manager', obj({ customerId: id, note: str(200, 2), nextDay: opt(day) }), (c, p) => {
    if (p.nextDay && p.nextDay < c.day) throw new AppError('INPUT', 'The next reminder cannot be in the past.');
    if (!c.db.get('SELECT 1 FROM customers WHERE id = ?', p.customerId)) throw new AppError('NOT_FOUND', 'This customer no longer exists.');
    c.db.run('INSERT INTO customer_follow_ups (customer_id, note, next_day, day, at, staff_id) VALUES (?,?,?,?,?,?)', p.customerId, p.note, p.nextDay, c.day, c.now.getTime(), c.user.id);
    c.db.run('UPDATE customers SET next_follow_up = ? WHERE id = ?', p.nextDay, p.customerId);
  }),
};
/** The price for this customer, or null for the normal price. */
export const specialPrice = (c: Ctx, customerId: number | null, itemId: number): number | null =>
  (customerId === null ? null : c.db.get<{ price: number }>('SELECT price FROM customer_prices WHERE customer_id = ? AND item_id = ?', customerId, itemId)?.price ?? null);
