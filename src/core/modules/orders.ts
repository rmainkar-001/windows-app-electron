import { addDays, CHANNELS, type Channel, isPlatform, type PayMethod, type Unit } from '../../shared/format';
import { allowed, audit, type Ctx, needs, read, write } from '../method';
import { computeBill, financialYear, type TaxRate } from '../tax';
import { AppError, bool, day, id, int, list, none, obj, oneOf, opt, str } from '../validate';
import { giveBack, myDrawer } from './cash';
import { checkCredit, dueOfBill } from './credit';
import { specialPrice } from './customers';
import { moveStock } from './stock';

export interface OrderRow {
  id: number; channel: Channel; status: 'open' | 'billed' | 'paid' | 'void' | 'discarded'; table_id: number | null;
  customer_name: string; customer_phone: string; customer_address: string; customer_gstin: string; platform_ref: string;
  discount_type: 'amount' | 'percent'; discount_value: number; discount_by: number | null; bill_no: string | null; day: string | null; tax_mode: string | null;
  subtotal: number; discount: number; taxable: number; cgst: number; sgst: number; round_off: number; total: number;
  food_cost: number; commission: number; opened_at: number; billed_at: number | null; paid_at: number | null; void_reason: string; workflow: 'restaurant' | 'shop';
  customer_id: number | null; /** Put on the account when the bill was finished. Never changes. */ credit: number; due_day: string | null;
}
export interface OrderLine { id: number; item_id: number; name: string; price: number; gst_bp: number; qty: number; note: string; sent_qty: number; food: string; weight: number | null; rate: number | null; hsn: string; unit: Unit | null; returned: number }
export interface OrderView extends OrderRow {
  table_name: string | null; staff: string | null; lines: OrderLine[]; rates: TaxRate[]; payments: { method: PayMethod; amount: number }[];
  returns: { id: number; no: string; day: string; total: number; reason: string }[]; refunds: { method: PayMethod; amount: number }[];
  /** Still owed for this bill today. */ due: number;
}

const linesOf = (c: Ctx, orderId: number) => c.db.all<OrderLine>(
  'SELECT l.id, l.item_id, l.name, l.price, l.gst_bp, l.qty, l.note, l.sent_qty, i.food, l.weight, l.rate, l.hsn, g.unit, (SELECT COALESCE(SUM(x.qty), 0) FROM return_lines x WHERE x.order_line_id = l.id) AS returned FROM order_lines l JOIN items i ON i.id = l.item_id LEFT JOIN ingredients g ON g.id = i.stock_id WHERE l.order_id = ? ORDER BY l.id', orderId);
const row = (c: Ctx, orderId: number): OrderRow => {
  const o = c.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', orderId);
  if (!o) throw new AppError('NOT_FOUND', 'This order no longer exists.');
  return o;
};
const openRow = (c: Ctx, orderId: number): OrderRow => {
  const o = row(c, orderId);
  if (o.status !== 'open') throw new AppError('CONFLICT', 'This order has already been billed on another screen.');
  return o;
};
/** Swiggy and Zomato pay the GST themselves (CGST Act, section 9(5)), so the restaurant charges none on those orders. */
const taxMode = (c: Ctx, o: OrderRow): string => (isPlatform(o.channel) ? 'platform' : c.settings.gstScheme);
function totals(c: Ctx, o: OrderRow, lines: OrderLine[]) {
  const mode = taxMode(c, o);
  return computeBill({
    lines: lines.map((l) => ({ gross: l.price * l.qty, gstBp: l.gst_bp })), discountType: o.discount_type, discountValue: o.discount_value,
    chargeTax: mode === 'regular', pricesIncludeTax: c.settings.pricesIncludeTax, roundToRupee: c.settings.roundToRupee && mode !== 'platform',
  });
}

/** A large discount needs a manager. One that a manager gave stays valid when a cashier prints the bill. */
function checkDiscount(c: Ctx, o: OrderRow, lines: OrderLine[]): void {
  const giver = c.db.get<{ role: string }>('SELECT role FROM staff WHERE id = ?', o.discount_by)?.role;
  if (allowed(c.user.role, 'manager') || giver === 'manager' || giver === 'owner') return;
  const t = totals(c, o, lines);
  if (t.discount > Math.round((t.subtotal * c.settings.cashierMaxDiscount) / 10_000)) {
    throw new AppError('FORBIDDEN', `You can give up to ${c.settings.cashierMaxDiscount / 100}% discount. Ask a manager for more.`);
  }
}

export function viewOrder(c: Ctx, orderId: number): OrderView {
  const o = c.db.get<OrderRow & { table_name: string | null; staff: string | null }>(`
    SELECT o.*, t.name AS table_name, s.name AS staff FROM orders o LEFT JOIN tables t ON t.id = o.table_id
    LEFT JOIN staff s ON s.id = COALESCE(o.billed_by, o.opened_by) WHERE o.id = ?`, orderId);
  if (!o) throw new AppError('NOT_FOUND', 'This order no longer exists.');
  const lines = linesOf(c, orderId);
  const payments = c.db.all<{ method: PayMethod; amount: number }>('SELECT method, amount FROM payments WHERE order_id = ? ORDER BY id', orderId);
  if (o.status === 'open') {
    const t = totals(c, o, lines);
    return { ...o, subtotal: t.subtotal, discount: t.discount, taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, round_off: t.roundOff, total: t.total, tax_mode: taxMode(c, o), lines, rates: t.rates, payments, returns: [], refunds: [], due: 0 };
  }
  const rates = c.db.all<TaxRate>('SELECT gst_bp AS gstBp, taxable, cgst, sgst FROM order_taxes WHERE order_id = ? ORDER BY gst_bp', orderId);
  return {
    ...o, lines, rates, payments, returns: c.db.all('SELECT id, no, day, total, reason FROM returns WHERE order_id = ? ORDER BY id', orderId),
    refunds: c.db.all('SELECT method, amount FROM refunds WHERE order_id = ? ORDER BY id', orderId),
    due: o.status === 'paid' ? dueOfBill(c, o) : 0,
  };
}

type Terms = { due: string | null; override: boolean } | null;
/** A part with the method 'account' is udhaar: it is not money, so it goes on the bill and not into the payments. */
function takePayment(c: Ctx, o: { id: number; channel: Channel; total: number; customer_id: number | null }, payments: { method: PayMethod; amount: number }[], terms: Terms = null): void {
  const sum = payments.reduce((s, p) => s + p.amount, 0);
  if (sum !== o.total) throw new AppError('INPUT', 'The payment does not match the bill total.');
  if (payments.some((p) => (p.method === 'platform') !== isPlatform(o.channel))) throw new AppError('INPUT', 'This way of paying does not fit this type of order.');
  const credit = payments.filter((p) => p.method === 'account').reduce((s, p) => s + p.amount, 0);
  if (credit > 0) {
    const due = terms?.due ?? addDays(c.day, c.settings.creditDays);
    if (due < c.day) throw new AppError('INPUT', 'The due date cannot be in the past.');
    checkCredit(c, o.customer_id, credit, terms?.override ?? false);
    c.db.run('UPDATE orders SET credit = ?, due_day = ? WHERE id = ?', credit, due, o.id);
  }
  for (const p of payments) {
    if (p.method !== 'account' && p.amount > 0) c.db.run('INSERT INTO payments (order_id, method, amount, at, day, staff_id, session_id) VALUES (?,?,?,?,?,?,?)', o.id, p.method, p.amount, c.now.getTime(), c.day, c.user.id, p.method === 'cash' ? myDrawer(c) : null);
  }
  c.db.run("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?", c.now.getTime(), o.id);
}

/** Adds to an open order. Loose goods get a line of their own, because every weight is different. */
export function addLine(c: Ctx, orderId: number, itemId: number, qty: number, weight: number | null = null): void {
  const o = openRow(c, orderId);
  const item = c.db.get<{ name: string; price: number; online_price: number | null; gst_bp: number; sell_by: string; hsn: string }>('SELECT * FROM items WHERE id = ? AND active = 1', itemId);
  if (!item) throw new AppError('NOT_FOUND', 'This dish is not on the menu any more.');
  const listed = isPlatform(o.channel) ? item.online_price ?? item.price : specialPrice(c, o.customer_id, itemId) ?? item.price;
  if ((item.sell_by === 'weight') !== (weight !== null)) throw new AppError('INPUT', item.sell_by === 'weight' ? `Enter the weight of ${item.name}.` : `${item.name} is sold by the piece.`);
  const price = weight === null ? listed : Math.round((listed * weight) / 1000);
  const same = weight === null ? c.db.get<{ id: number }>("SELECT id FROM order_lines WHERE order_id = ? AND item_id = ? AND price = ? AND note = ''", o.id, itemId, price) : undefined;
  if (same) c.db.run('UPDATE order_lines SET qty = qty + ? WHERE id = ?', qty, same.id);
  else c.db.run('INSERT INTO order_lines (order_id, item_id, name, price, gst_bp, qty, weight, rate, hsn) VALUES (?,?,?,?,?,?,?,?,?)', o.id, itemId, item.name, price, item.gst_bp, qty, weight, weight === null ? null : listed, item.hsn);
}
export const openShopSale = (c: Ctx): number =>
  c.db.run("INSERT INTO orders (channel, workflow, opened_at, opened_by) VALUES ('takeaway', 'shop', ?, ?)", c.now.getTime(), c.user.id);

const channel = oneOf(...(Object.keys(CHANNELS) as Channel[]));
const payment = obj({ method: oneOf('cash', 'upi', 'card', 'platform', 'account'), amount: int(0, 1e9) });
/** Only for udhaar. Without a date, the days from the settings count. */
const terms = opt(obj({ due: opt(day), override: bool }));
const customer = { customerName: str(80), customerPhone: str(20), customerAddress: str(200), customerGstin: str(15), platformRef: str(40) };

export const orders = {
  /** Everything the billing screen needs to show what is going on right now. */
  'orders.board': read('cashier', none, (c) => c.db.all<{
    id: number; channel: Channel; status: 'open' | 'billed'; table_id: number | null; table_name: string | null; customer_name: string; platform_ref: string;
    opened_at: number; bill_no: string | null; total: number; items: number; unsent: number; workflow: 'restaurant' | 'shop';
  }>(`
    SELECT o.id, o.channel, o.status, o.table_id, t.name AS table_name, o.customer_name, o.platform_ref, o.opened_at, o.bill_no, o.total, o.workflow,
      COALESCE(SUM(l.qty), 0) AS items, COALESCE(SUM(MAX(l.qty - l.sent_qty, 0)), 0) AS unsent
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id LEFT JOIN order_lines l ON l.order_id = o.id
    WHERE o.status IN ('open', 'billed') GROUP BY o.id ORDER BY o.id`).map((o) => (o.status === 'open' ? { ...o, total: viewOrder(c, o.id).total } : o))),
  'orders.get': read('cashier', obj({ orderId: id }), (c, p) => viewOrder(c, p.orderId)),
  'orders.open': write('cashier', obj({ channel, tableId: opt(id) }), (c, p) => {
    needs(c, 'restaurant');
    if ((p.channel === 'dinein') !== (p.tableId !== null)) throw new AppError('INPUT', 'Choose a table for dine-in orders.');
    if (p.tableId) {
      const existing = c.db.get<{ id: number }>("SELECT id FROM orders WHERE table_id = ? AND status = 'open'", p.tableId);
      if (existing) return existing.id;
    }
    return c.db.run('INSERT INTO orders (channel, table_id, opened_at, opened_by) VALUES (?,?,?,?)', p.channel, p.tableId, c.now.getTime(), c.user.id);
  }),
  'orders.addItem': write('cashier', obj({ orderId: id, itemId: id, qty: int(1, 9999) }), (c, p) => {
    addLine(c, p.orderId, p.itemId, p.qty);
    return viewOrder(c, p.orderId);
  }),
  'orders.setLine': write('cashier', obj({ orderId: id, lineId: id, qty: int(0, 9999), note: str(80) }), (c, p) => {
    const o = openRow(c, p.orderId);
    const l = linesOf(c, o.id).find((x) => x.id === p.lineId);
    if (!l) throw new AppError('NOT_FOUND', 'This line was already removed.');
    if (p.qty < l.sent_qty) {
      if (!allowed(c.user.role, 'manager')) throw new AppError('FORBIDDEN', 'The kitchen already has this dish. Ask a manager to remove it.');
      audit(c, 'dish removed', `${l.name}: ${l.sent_qty} to ${p.qty} after it was sent to the kitchen (order ${o.id})`);
    }
    if (p.qty === 0) c.db.run('DELETE FROM order_lines WHERE id = ?', l.id);
    else c.db.run('UPDATE order_lines SET qty = ?, note = ?, sent_qty = MIN(sent_qty, ?) WHERE id = ?', p.qty, p.note, p.qty, l.id);
    return viewOrder(c, o.id);
  }),
  'orders.update': write('cashier', obj({ orderId: id, ...customer, discountType: oneOf('amount', 'percent'), discountValue: int(0, 1e9), tableId: opt(id) }), (c, p) => {
    const o = openRow(c, p.orderId);
    if (p.discountType === 'percent' && p.discountValue > 10_000) throw new AppError('INPUT', 'A discount cannot be more than 100%.');
    const changed = p.discountType !== o.discount_type || p.discountValue !== o.discount_value;
    if (changed) checkDiscount(c, { ...o, discount_type: p.discountType, discount_value: p.discountValue, discount_by: c.user.id }, linesOf(c, o.id));
    const table = o.channel === 'dinein' ? p.tableId ?? o.table_id : null;
    if (table !== o.table_id && c.db.get("SELECT 1 FROM orders WHERE table_id = ? AND status = 'open'", table)) throw new AppError('CONFLICT', 'That table already has an order.');
    c.db.run(`UPDATE orders SET customer_name=?, customer_phone=?, customer_address=?, customer_gstin=?, platform_ref=?, discount_type=?, discount_value=?, discount_by=?, table_id=? WHERE id=?`,
      p.customerName, p.customerPhone, p.customerAddress, p.customerGstin.toUpperCase(), p.platformRef, p.discountType, p.discountValue, changed ? c.user.id : o.discount_by, table, o.id);
    return viewOrder(c, o.id);
  }),
  /** Links a saved customer, or none. Lines with a special price of the old or new customer get the right price. */
  'orders.setCustomer': write('cashier', obj({ orderId: id, customerId: opt(id) }), (c, p) => {
    const o = row(c, p.orderId);
    if (o.status !== 'open' && o.status !== 'billed') throw new AppError('CONFLICT', 'This bill is finished. Its customer cannot change.');
    if (isPlatform(o.channel)) throw new AppError('CONFLICT', 'Swiggy and Zomato orders have no customer account.');
    const x = p.customerId === null ? null : c.db.get<{ name: string; phone: string; address: string; gstin: string; active: number }>('SELECT * FROM customers WHERE id = ?', p.customerId);
    if (x === undefined) throw new AppError('NOT_FOUND', 'This customer no longer exists.');
    if (x && !x.active) throw new AppError('CONFLICT', `${x.name} is switched off.`);
    c.db.run('UPDATE orders SET customer_id = ?, customer_name = ?, customer_phone = ?, customer_address = ?, customer_gstin = ? WHERE id = ?', p.customerId, x?.name ?? '', x?.phone ?? '', x?.address ?? '', x?.gstin ?? '', o.id);
    if (o.status === 'open') {
      for (const l of c.db.all<{ id: number; item_id: number; weight: number | null; list: number }>('SELECT l.id, l.item_id, l.weight, i.price AS list FROM order_lines l JOIN items i ON i.id = l.item_id WHERE l.order_id = ?', o.id)) {
        const now = specialPrice(c, p.customerId, l.item_id);
        if (now === null && specialPrice(c, o.customer_id, l.item_id) === null) continue;
        const listed = now ?? l.list;
        c.db.run('UPDATE order_lines SET price = ?, rate = ? WHERE id = ?', l.weight === null ? listed : Math.round((listed * l.weight) / 1000), l.weight === null ? null : listed, l.id);
      }
    }
    return viewOrder(c, o.id);
  }),
  /** Returns only what the kitchen has not seen yet. */
  'orders.sendToKitchen': write('cashier', obj({ orderId: id }), (c, p) => {
    const o = viewOrder(c, openRow(c, p.orderId).id);
    const fresh = o.lines.filter((l) => l.qty > l.sent_qty).map((l) => ({ name: l.name, qty: l.qty - l.sent_qty, note: l.note }));
    if (!fresh.length) throw new AppError('INPUT', 'There is nothing new to send to the kitchen.');
    c.db.run('UPDATE order_lines SET sent_qty = qty WHERE order_id = ?', o.id);
    return { orderId: o.id, channel: o.channel, table: o.table_name, customer: o.customer_name, platformRef: o.platform_ref, at: c.now.getTime(), staff: c.user.name, lines: fresh };
  }),
  /** Fixes the bill, takes the ingredients out of stock and, when given, records the payment. */
  'orders.bill': write('cashier', obj({ orderId: id, payments: opt(list(payment, 5, 1)), terms }), (c, p) => {
    const o = openRow(c, p.orderId);
    const lines = linesOf(c, o.id);
    if (!lines.length) throw new AppError('INPUT', 'Add at least one dish first.');
    checkDiscount(c, o, lines);
    const t = totals(c, o, lines);

    const platform = isPlatform(o.channel);
    const series = platform ? 'ON' : c.settings.billPrefix;
    const fy = financialYear(c.day);
    const seq = c.db.value('SELECT MAX(bill_seq) FROM orders WHERE series = ? AND fy = ?', series, fy) + 1;
    const billNo = `${series}${fy}/${String(seq).padStart(5, '0')}`;

    let foodCost = 0;
    lines.forEach((l, i) => {
      let cost = 0;
      for (const r of c.db.all<{ ingredient_id: number; qty: number }>('SELECT ingredient_id, qty FROM recipes WHERE item_id = ?', l.item_id)) {
        cost -= moveStock(c, r.ingredient_id, -r.qty * l.qty * (l.weight === null ? 1 : l.weight / 1000), 'sale', { orderId: o.id });
      }
      cost = Math.round(cost);
      foodCost += cost;
      c.db.run('UPDATE order_lines SET taxable = ?, cost = ?, sent_qty = qty WHERE id = ?', t.lineTaxable[i]!, cost, l.id);
    });
    for (const r of t.rates) c.db.run('INSERT INTO order_taxes (order_id, gst_bp, taxable, cgst, sgst) VALUES (?,?,?,?,?)', o.id, r.gstBp, r.taxable, r.cgst, r.sgst);
    const rate = o.channel === 'swiggy' ? c.settings.swiggyCommission : o.channel === 'zomato' ? c.settings.zomatoCommission : 0;
    c.db.run(`UPDATE orders SET status='billed', series=?, fy=?, bill_seq=?, bill_no=?, day=?, tax_mode=?, subtotal=?, discount=?, taxable=?, cgst=?, sgst=?, round_off=?, total=?,
      food_cost=?, commission=?, billed_at=?, billed_by=? WHERE id=?`, series, fy, seq, billNo, c.day, taxMode(c, o), t.subtotal, t.discount, t.taxable, t.cgst, t.sgst, t.roundOff, t.total,
      foodCost, Math.round((t.taxable * rate) / 10_000), c.now.getTime(), c.user.id, o.id);
    const payments = platform ? [{ method: 'platform' as const, amount: t.total }] : p.payments;
    if (payments) takePayment(c, { id: o.id, channel: o.channel, total: t.total, customer_id: o.customer_id }, payments, p.terms);
    return viewOrder(c, o.id);
  }),
  'orders.pay': write('cashier', obj({ orderId: id, payments: list(payment, 5, 1), terms }), (c, p) => {
    const o = row(c, p.orderId);
    if (o.status !== 'billed') throw new AppError('CONFLICT', 'This bill is not waiting for payment.');
    takePayment(c, o, p.payments, p.terms);
    return viewOrder(c, o.id);
  }),
  'orders.discard': write('cashier', obj({ orderId: id }), (c, p) => {
    const o = openRow(c, p.orderId);
    const sent = linesOf(c, o.id).some((l) => l.sent_qty > 0);
    if (sent && !allowed(c.user.role, 'manager')) throw new AppError('FORBIDDEN', 'The kitchen already has this order. Ask a manager to cancel it.');
    if (sent) audit(c, 'order cancelled', `Order ${o.id} was cancelled after it was sent to the kitchen`);
    c.db.run("UPDATE orders SET status = 'discarded' WHERE id = ?", o.id);
  }),
  /** The bill number stays in the list as cancelled, because GST bill numbers may not have gaps. */
  'orders.void': write('manager', obj({ orderId: id, reason: str(120, 3), foodWasMade: bool }), (c, p) => {
    const o = row(c, p.orderId);
    if (o.status !== 'billed' && o.status !== 'paid') throw new AppError('CONFLICT', 'Only a finished bill can be cancelled.');
    if (o.day !== c.day && c.user.role !== 'owner') throw new AppError('FORBIDDEN', 'Only the owner can cancel a bill from an earlier day.');
    if (c.db.get('SELECT 1 FROM returns WHERE order_id = ?', o.id)) throw new AppError('CONFLICT', 'Part of this bill was returned already. Return the rest instead of cancelling it.');
    for (const m of c.db.all<{ ingredient_id: number; qty: number; value: number }>("SELECT ingredient_id, qty, value FROM stock_moves WHERE order_id = ? AND kind = 'sale'", o.id)) {
      const unitCost = m.qty ? m.value / m.qty : 0;
      moveStock(c, m.ingredient_id, -m.qty, 'return', { orderId: o.id, unitCost, reason: 'Bill cancelled' });
      if (p.foodWasMade) moveStock(c, m.ingredient_id, m.qty, 'waste', { orderId: o.id, unitCost, reason: `Cancelled bill ${o.bill_no}` });
    }
    // The payment stays on record, and what was given back is recorded beside it.
    for (const p2 of c.db.all<{ method: PayMethod; amount: number }>('SELECT method, amount FROM payments WHERE order_id = ?', o.id)) giveBack(c, { orderId: o.id, returnId: null, ...p2 });
    c.db.run("UPDATE orders SET status = 'void', void_reason = ?, void_at = ?, void_day = ? WHERE id = ?", p.reason, c.now.getTime(), c.day, o.id);
    audit(c, 'bill cancelled', `${o.bill_no}, total ${(o.total / 100).toFixed(2)}: ${p.reason}`);
  }),
  'orders.list': read('cashier', obj({ from: day, to: day, channel: opt(channel), status: opt(oneOf('billed', 'paid', 'void')), search: str(60), offset: int(0) }), (c, p) => {
    const where = `o.day BETWEEN ?1 AND ?2 AND (?3 IS NULL OR o.channel = ?3) AND (?4 IS NULL OR o.status = ?4)
      AND (?5 = '' OR instr(lower(o.bill_no || ' ' || o.customer_name || ' ' || o.customer_phone || ' ' || o.platform_ref), lower(?5)) > 0)`;
    const args = [p.from, p.to, p.channel, p.status, p.search];
    return {
      total: c.db.value(`SELECT COUNT(*) FROM orders o WHERE ${where}`, ...args),
      rows: c.db.all<{ id: number; bill_no: string; day: string; billed_at: number; channel: Channel; status: 'billed' | 'paid' | 'void'; table_name: string | null; customer_name: string; total: number; methods: string | null; workflow: 'restaurant' | 'shop'; returned: number; credit: number }>(`
        SELECT o.id, o.bill_no, o.day, o.billed_at, o.channel, o.status, t.name AS table_name, o.customer_name, o.total, o.workflow, o.credit,
          (SELECT group_concat(method) FROM payments WHERE order_id = o.id) AS methods, (SELECT COALESCE(SUM(total), 0) FROM returns WHERE order_id = o.id) AS returned
        FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE ${where} ORDER BY o.billed_at DESC, o.id DESC LIMIT 100 OFFSET ?6`, ...args, p.offset),
    };
  }),
};
