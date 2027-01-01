import { addDays, daysBetween, type PayMethod } from '../../shared/format';
import { allowed, audit, type Ctx, read, write } from '../method';
import { financialYear } from '../tax';
import { AppError, bool, day, id, int, none, obj, oneOf, opt, str } from '../validate';
import { myDrawer } from './cash';

/**
 * Udhaar. No balance is stored anywhere. Each account is added up from the real bills, payments,
 * returns, refunds and receipts, so the ledger can never disagree with them.
 * A debit raises what the customer owes, a credit lowers it. All amounts are paise.
 */
export type EntryKind = 'opening' | 'debit' | 'credit' | 'sale' | 'payment' | 'cancelled' | 'return' | 'refund' | 'collection' | 'reversal' | 'payout';
const SOLD = "o.customer_id IS NOT NULL AND o.status IN ('paid','void')";
const ENTRIES = `
  SELECT customer_id, day, at, 0 AS step, 'A' || id AS no, kind, note AS text, NULL AS method, CASE WHEN amount > 0 THEN amount ELSE 0 END AS debit, CASE WHEN amount < 0 THEN -amount ELSE 0 END AS credit, NULL AS order_id FROM customer_entries
  UNION ALL SELECT o.customer_id, o.day, o.billed_at, 1, o.bill_no, 'sale', '', NULL, o.total, 0, o.id FROM orders o WHERE ${SOLD}
  UNION ALL SELECT o.customer_id, p.day, p.at, 2, o.bill_no, 'payment', '', p.method, 0, p.amount, o.id FROM payments p JOIN orders o ON o.id = p.order_id WHERE ${SOLD}
  UNION ALL SELECT o.customer_id, o.void_day, o.void_at, 3, o.bill_no, 'cancelled', o.void_reason, NULL, 0, o.total, o.id FROM orders o WHERE o.customer_id IS NOT NULL AND o.status = 'void'
  UNION ALL SELECT o.customer_id, r.day, r.at, 3, r.no, 'return', r.reason, NULL, 0, r.total, o.id FROM returns r JOIN orders o ON o.id = r.order_id WHERE ${SOLD}
  UNION ALL SELECT o.customer_id, f.day, f.at, 4, COALESCE(r.no, o.bill_no), 'refund', '', f.method, f.amount, 0, o.id FROM refunds f JOIN orders o ON o.id = f.order_id LEFT JOIN returns r ON r.id = f.return_id WHERE f.method <> 'account' AND ${SOLD}
  UNION ALL SELECT customer_id, day, at, 5, no, CASE WHEN amount > 0 THEN 'collection' WHEN reverses IS NULL THEN 'payout' ELSE 'reversal' END, note, method, CASE WHEN amount < 0 THEN -amount ELSE 0 END, CASE WHEN amount > 0 THEN amount ELSE 0 END, NULL FROM collections`;

export const balanceOf = (c: Ctx, customerId: number): number => c.db.value(`SELECT SUM(debit) - SUM(credit) FROM (${ENTRIES}) WHERE customer_id = ?`, customerId);
/** Everyone whose balance is not zero. */
export const balances = (c: Ctx): Map<number, number> =>
  new Map(c.db.all<{ id: number; n: number }>(`SELECT customer_id AS id, SUM(debit) - SUM(credit) AS n FROM (${ENTRIES}) GROUP BY customer_id HAVING SUM(debit) <> SUM(credit)`).map((r) => [r.id, r.n]));

export interface Due { customer_id: number; order_id: number | null; no: string; day: string; due: string; amount: number; left: number }
/**
 * What is still open, bill by bill. Money that was not for one bill pays the oldest due date first.
 * The open amounts, minus money that is left over, always equal the balance.
 */
export function dues(c: Ctx, customerId: number | null = null): Map<number, Due[]> {
  const who = customerId === null ? '' : ' AND customer_id = ?';
  const args = customerId === null ? [] : [customerId];
  const debts = [
    ...c.db.all<Due & { at: number }>(`SELECT customer_id, NULL AS order_id, CASE kind WHEN 'opening' THEN 'Opening balance' ELSE 'Correction' END AS no, day, day AS due, amount, amount AS left, at FROM customer_entries WHERE amount > 0${who}`, ...args),
    ...c.db.all<Due & { at: number }>(`SELECT customer_id, id AS order_id, bill_no AS no, day, COALESCE(due_day, day) AS due, total AS amount, billed_at AS at,
      total - (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE order_id = o.id) - (SELECT COALESCE(SUM(total), 0) FROM returns WHERE order_id = o.id) + (SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE order_id = o.id AND method <> 'account') AS left
      FROM orders o WHERE status = 'paid' AND customer_id IS NOT NULL AND (credit > 0 OR EXISTS (SELECT 1 FROM refunds WHERE order_id = o.id AND method = 'account'))${who}`, ...args),
  ];
  const pool = new Map(c.db.all<{ id: number; n: number }>(`SELECT customer_id AS id, SUM(n) AS n FROM (SELECT customer_id, -amount AS n FROM customer_entries WHERE amount < 0 UNION ALL SELECT customer_id, amount FROM collections)
    ${customerId === null ? '' : 'WHERE customer_id = ?'} GROUP BY customer_id`, ...args).map((r) => [r.id, r.n]));
  const out = new Map<number, Due[]>();
  for (const d of debts) {
    if (d.left < 0) pool.set(d.customer_id, (pool.get(d.customer_id) ?? 0) - d.left);
    else if (d.left > 0) out.set(d.customer_id, [...(out.get(d.customer_id) ?? []), d]);
  }
  for (const [who2, n] of pool) if (n < 0) out.set(who2, [...(out.get(who2) ?? []), { customer_id: who2, order_id: null, no: 'Paid out', day: c.day, due: c.day, amount: -n, left: -n }]);
  for (const [who2, list] of out) {
    let money = Math.max(pool.get(who2) ?? 0, 0);
    list.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.day < b.day ? -1 : a.day > b.day ? 1 : (a.order_id ?? 0) - (b.order_id ?? 0)));
    for (const d of list) { const use = Math.min(money, d.left); d.left -= use; money -= use; }
    const still = list.filter((d) => d.left > 0).map(({ customer_id, order_id, no, day: on, due, amount, left }) => ({ customer_id, order_id, no, day: on, due, amount, left }));
    if (still.length) out.set(who2, still); else out.delete(who2);
  }
  return out;
}
export const dueOfBill = (c: Ctx, o: { id: number; customer_id: number | null }): number => (o.customer_id === null ? 0 : dues(c, o.customer_id).get(o.customer_id)?.find((d) => d.order_id === o.id)?.left ?? 0);

interface Customer { id: number; name: string; credit_limit: number; active: number }
const customer = (c: Ctx, customerId: number): Customer => {
  const x = c.db.get<Customer>('SELECT id, name, credit_limit, active FROM customers WHERE id = ?', customerId);
  if (!x) throw new AppError('NOT_FOUND', 'This customer no longer exists.');
  return x;
};
const rupee = (n: number) => (n / 100).toFixed(2);

/** The only check before udhaar is given. Called inside the transaction that finishes the bill. */
export function checkCredit(c: Ctx, customerId: number | null, amount: number, override: boolean): void {
  if (customerId === null) throw new AppError('INPUT', 'Choose a saved customer first. Udhaar needs a name.');
  const x = customer(c, customerId);
  if (!x.active) throw new AppError('CONFLICT', `${x.name} is switched off.`);
  if (c.user.role === 'cashier' && !c.settings.cashierCredit) throw new AppError('FORBIDDEN', 'Cashiers cannot give udhaar. Ask a manager.');
  const after = balanceOf(c, customerId) + amount;
  if (after <= x.credit_limit) return;
  const text = `${x.name} would owe ${rupee(after)}. The limit is ${rupee(x.credit_limit)}.`;
  if (c.settings.creditMode === 'block' && !(override && c.user.role === 'owner')) throw new AppError('CONFLICT', `${text} Only the owner can allow more.`);
  if (c.settings.creditMode === 'warn' && !override) throw new AppError('CONFLICT', `${text} Tick "Allow more than the limit" to go on.`);
  audit(c, 'udhaar above the limit', text);
}

/** What a cashier needs to see before giving udhaar or taking money. */
export function creditInfo(c: Ctx, customerId: number) {
  const x = customer(c, customerId);
  const balance = balanceOf(c, customerId);
  const open = dues(c, customerId).get(customerId) ?? [];
  return {
    id: x.id, name: x.name, balance, limit: x.credit_limit, available: Math.max(x.credit_limit - balance, 0), near: balance > 0 && balance >= (x.credit_limit * c.settings.creditWarnAt) / 100,
    overdue: open.filter((d) => d.due < c.day).reduce((s, d) => s + d.left, 0), dues: open, dueDay: addDays(c.day, c.settings.creditDays), mode: c.settings.creditMode, warnAt: c.settings.creditWarnAt,
  };
}

export interface LedgerRow { day: string; at: number; no: string; kind: EntryKind; text: string; method: PayMethod | null; debit: number; credit: number; balance: number; order_id: number | null }
export function ledger(c: Ctx, customerId: number, from: string, to: string) {
  customer(c, customerId);
  if (daysBetween(from, to) < 0) throw new AppError('INPUT', 'The start date is after the end date.');
  const opening = c.db.value(`SELECT SUM(debit) - SUM(credit) FROM (${ENTRIES}) WHERE customer_id = ? AND day < ?`, customerId, from);
  let balance = opening;
  const rows = c.db.all<LedgerRow>(`SELECT day, at, no, kind, text, method, debit, credit, order_id FROM (${ENTRIES}) WHERE customer_id = ? AND day BETWEEN ? AND ? ORDER BY day, at, step, no`, customerId, from, to)
    .map((r) => { balance += r.debit - r.credit; return { ...r, balance }; });
  const details = c.db.get<{ id: number; name: string; phone: string; address: string; gstin: string }>('SELECT id, name, phone, address, gstin FROM customers WHERE id = ?', customerId)!;
  const open = dues(c, customerId).get(customerId) ?? [];
  return { customer: details, from, to, opening, rows, closing: balance, now: balanceOf(c, customerId), dues: open, overdue: open.filter((d) => d.due < c.day).reduce((s, d) => s + d.left, 0) };
}

export interface Receipt { id: number; no: string; customer_id: number; customer: string; phone: string; amount: number; method: PayMethod; reference: string; note: string; day: string; at: number; staff: string | null; balance: number; reversed: number; reverses: number | null }
const RECEIPT = `SELECT x.id, x.no, x.customer_id, k.name AS customer, k.phone, x.amount, x.method, x.reference, x.note, x.day, x.at, s.name AS staff, x.balance, x.reverses,
  EXISTS (SELECT 1 FROM collections y WHERE y.reverses = x.id) AS reversed FROM collections x JOIN customers k ON k.id = x.customer_id LEFT JOIN staff s ON s.id = x.staff_id`;
function receive(c: Ctx, r: { customerId: number; amount: number; method: PayMethod; reference: string; note: string; day: string; reverses: number | null; drawer: number | null }): number {
  const fy = financialYear(r.day);
  const series = `RC${c.settings.billPrefix}`;
  const seq = c.db.value('SELECT MAX(seq) FROM collections WHERE series = ? AND fy = ?', series, fy) + 1;
  // The balance printed on the receipt is a note of that moment. It is never used for calculating.
  return c.db.run('INSERT INTO collections (customer_id, series, fy, seq, no, amount, method, reference, note, day, at, staff_id, session_id, reverses, balance) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    r.customerId, series, fy, seq, `${series}${fy}/${String(seq).padStart(5, '0')}`, r.amount, r.method, r.reference, r.note, r.day, c.now.getTime(), c.user.id, r.method === 'cash' ? r.drawer : null, r.reverses, balanceOf(c, r.customerId) - r.amount);
}

const money = { amount: int(1, 1e11), method: oneOf('cash', 'upi', 'card', 'bank') };
export const credit = {
  'credit.info': read('cashier', obj({ customerId: id }), (c, p) => creditInfo(c, p.customerId)),
  /** `again` confirms that an equal payment a moment ago was a different one. */
  'credit.collect': write('cashier', obj({ customerId: id, ...money, reference: str(60), note: str(120), day: opt(day), again: bool }), (c, p) => {
    const x = customer(c, p.customerId);
    const on = p.day ?? c.day;
    if (on > c.day) throw new AppError('INPUT', 'The payment date cannot be in the future.');
    if (on !== c.day && !allowed(c.user.role, 'manager')) throw new AppError('FORBIDDEN', 'Only a manager can enter a payment for an earlier day.');
    const owes = balanceOf(c, x.id);
    if (owes <= 0) throw new AppError('CONFLICT', `${x.name} owes nothing.`);
    if (p.amount > owes) throw new AppError('INPUT', `${x.name} owes only ${rupee(owes)}.`);
    if (!p.again && c.db.get('SELECT 1 FROM collections WHERE customer_id = ? AND amount = ? AND method = ? AND at > ? AND id NOT IN (SELECT reverses FROM collections WHERE reverses IS NOT NULL)', x.id, p.amount, p.method, c.now.getTime() - 10 * 60_000)) {
      throw new AppError('CONFLICT', `The same payment from ${x.name} was saved a few minutes ago. If this is a second payment, tick "This is another payment".`);
    }
    const receiptId = receive(c, { customerId: x.id, amount: p.amount, method: p.method, reference: p.reference, note: p.note, day: on, reverses: null, drawer: on === c.day ? myDrawer(c) : null });
    audit(c, 'udhaar received', `${x.name}: ${rupee(p.amount)} by ${p.method}${on === c.day ? '' : ` for ${on}`}`);
    return c.db.get<Receipt>(`${RECEIPT} WHERE x.id = ?`, receiptId)!;
  }),
  /** A wrong receipt is never deleted. An equal entry against it is added. */
  'credit.reverse': write('manager', obj({ receiptId: id, reason: str(120, 3) }), (c, p) => {
    const r = c.db.get<{ id: number; no: string; customer_id: number; amount: number; method: PayMethod; session_id: number | null }>('SELECT * FROM collections WHERE id = ?', p.receiptId);
    if (!r) throw new AppError('NOT_FOUND', 'This receipt does not exist.');
    if (r.amount < 0) throw new AppError('CONFLICT', 'Only a payment that was received can be cancelled.');
    if (c.db.get('SELECT 1 FROM collections WHERE reverses = ?', r.id)) throw new AppError('CONFLICT', 'This receipt is already cancelled.');
    const same = r.session_id && c.db.get('SELECT 1 FROM cash_sessions WHERE id = ? AND closed_at IS NULL', r.session_id) ? r.session_id : myDrawer(c);
    receive(c, { customerId: r.customer_id, amount: -r.amount, method: r.method, reference: r.no, note: p.reason, day: c.day, reverses: r.id, drawer: same });
    audit(c, 'udhaar receipt cancelled', `${r.no}, ${rupee(r.amount)}: ${p.reason}`);
  }),
  /** Gives back money that the business owes the customer, for example after a return. */
  'credit.payOut': write('manager', obj({ customerId: id, ...money, note: str(120, 3) }), (c, p) => {
    const x = customer(c, p.customerId);
    const have = -balanceOf(c, x.id);
    if (p.amount > have) throw new AppError('INPUT', have > 0 ? `You owe ${x.name} only ${rupee(have)}.` : `You owe ${x.name} nothing.`);
    receive(c, { customerId: x.id, amount: -p.amount, method: p.method, reference: '', note: p.note, day: c.day, reverses: null, drawer: myDrawer(c) });
    audit(c, 'paid out to customer', `${x.name}: ${rupee(p.amount)} by ${p.method}`);
  }),
  'credit.adjust': write('manager', obj({ customerId: id, kind: oneOf('debit', 'credit'), amount: int(1, 1e11), note: str(120, 3) }), (c, p) => {
    const x = customer(c, p.customerId);
    c.db.run('INSERT INTO customer_entries (customer_id, kind, amount, note, day, at, staff_id) VALUES (?,?,?,?,?,?,?)', x.id, p.kind, p.kind === 'debit' ? p.amount : -p.amount, p.note, c.day, c.now.getTime(), c.user.id);
    audit(c, 'udhaar corrected', `${x.name}: ${p.kind === 'debit' ? '+' : '-'}${rupee(p.amount)}, ${p.note}`);
  }),
  'credit.ledger': read('manager', obj({ customerId: id, from: day, to: day }), (c, p) => ledger(c, p.customerId, p.from, p.to)),
  'credit.receipt': read('cashier', obj({ receiptId: id }), (c, p) => {
    const r = c.db.get<Receipt>(`${RECEIPT} WHERE x.id = ?`, p.receiptId);
    if (!r) throw new AppError('NOT_FOUND', 'This receipt does not exist.');
    return r;
  }),
  'credit.collections': read('manager', obj({ from: day, to: day }), (c, p) => ({
    rows: c.db.all<Receipt>(`${RECEIPT} WHERE x.day BETWEEN ? AND ? ORDER BY x.id DESC LIMIT 1000`, p.from, p.to),
    total: c.db.value('SELECT SUM(amount) FROM collections WHERE day BETWEEN ? AND ?', p.from, p.to),
    byMethod: c.db.all<{ method: PayMethod; amount: number }>('SELECT method, SUM(amount) AS amount FROM collections WHERE day BETWEEN ? AND ? GROUP BY method HAVING SUM(amount) <> 0 ORDER BY amount DESC', p.from, p.to),
    byDay: c.db.all<{ day: string; amount: number }>('SELECT day, SUM(amount) AS amount FROM collections WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day DESC', p.from, p.to),
    byMonth: c.db.all<{ month: string; amount: number }>("SELECT substr(day, 1, 7) AS month, SUM(amount) AS amount FROM collections WHERE day BETWEEN ? AND ? GROUP BY month ORDER BY month DESC", p.from, p.to),
  })),
  'credit.report': read('manager', none, (c) => creditReport(c)),
};

export function creditReport(c: Ctx) {
  const all = balances(c);
  const open = dues(c);
  const people = c.db.all<{ id: number; name: string; phone: string; credit_limit: number; next_follow_up: string | null }>('SELECT id, name, phone, credit_limit, next_follow_up FROM customers ORDER BY name');
  const rows = people.flatMap((x) => {
    const balance = all.get(x.id) ?? 0;
    if (balance <= 0) return [];
    const late = (open.get(x.id) ?? []).filter((d) => d.due < c.day);
    return [{ ...x, balance, overdue: late.reduce((s, d) => s + d.left, 0), days: late.length ? daysBetween(late[0]!.due, c.day) : 0, near: balance >= (x.credit_limit * c.settings.creditWarnAt) / 100, over: balance > x.credit_limit }];
  }).sort((a, b) => b.balance - a.balance);
  // How long the open amounts are past their due date.
  const age = { notDue: 0, to30: 0, to60: 0, older: 0 };
  for (const r of rows) for (const d of open.get(r.id) ?? []) { const n = daysBetween(d.due, c.day); age[n <= 0 ? 'notDue' : n <= 30 ? 'to30' : n <= 60 ? 'to60' : 'older'] += d.left; }
  return {
    outstanding: rows.reduce((s, r) => s + r.balance, 0), overdue: rows.reduce((s, r) => s + r.overdue, 0), rows, age,
    /** Money the business owes to customers. */
    weOwe: -[...all.values()].filter((n) => n < 0).reduce((a, b) => a + b, 0),
    followUps: people.filter((x) => x.next_follow_up && x.next_follow_up <= c.day && (all.get(x.id) ?? 0) > 0).map((x) => ({ id: x.id, name: x.name, phone: x.phone, day: x.next_follow_up!, balance: all.get(x.id)! })).sort((a, b) => (a.day < b.day ? -1 : 1)),
  };
}
