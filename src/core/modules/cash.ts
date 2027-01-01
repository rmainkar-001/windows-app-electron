import { EXPENSE_CATEGORIES, type PayMethod } from '../../shared/format';
import { allowed, audit, type Ctx, read, write } from '../method';
import { AppError, day, id, int, none, obj, oneOf, opt, str } from '../validate';

/**
 * A drawer belongs to one person, from counting the opening cash to counting it again at the end.
 * Using drawers is optional: billing never waits for one.
 */
interface Session { id: number; staff_id: number; day: string; opened_at: number; opening: number; closed_at: number | null; expected: number | null; counted: number | null; note: string }
export interface Drawer extends Session {
  name: string; closed_by: string | null; received: number; collected: number; refunded: number; put_in: number; taken_out: number; bills: number;
  moves: { kind: 'in' | 'out'; amount: number; reason: string; at: number }[];
}

const openOf = (c: Ctx, staffId: number) => c.db.get<Session>('SELECT * FROM cash_sessions WHERE staff_id = ? AND closed_at IS NULL', staffId);
/** The open drawer of the person at work, or null. */
export const myDrawer = (c: Ctx): number | null => openOf(c, c.user.id)?.id ?? null;

/** Records money given back. Without a chosen drawer: the person's own, else the one that took the cash, if still open. */
export function giveBack(c: Ctx, r: { orderId: number; returnId: number | null; method: PayMethod; amount: number; drawerId?: number | null }): void {
  if (r.amount <= 0) return;
  let drawer: number | null = null;
  if (r.method === 'cash') {
    if (r.drawerId) {
      if (!c.db.get('SELECT 1 FROM cash_sessions WHERE id = ? AND closed_at IS NULL', r.drawerId)) throw new AppError('CONFLICT', 'That cash drawer is already closed.');
      drawer = r.drawerId;
    } else {
      drawer = myDrawer(c) ?? c.db.get<{ id: number }>('SELECT s.id FROM payments p JOIN cash_sessions s ON s.id = p.session_id WHERE p.order_id = ? AND s.closed_at IS NULL LIMIT 1', r.orderId)?.id ?? null;
    }
  }
  c.db.run('INSERT INTO refunds (order_id, return_id, method, amount, at, day, staff_id, session_id) VALUES (?,?,?,?,?,?,?,?)', r.orderId, r.returnId, r.method, r.amount, c.now.getTime(), c.day, c.user.id, drawer);
}

function view(c: Ctx, s: Session): Drawer {
  const sum = (sql: string) => c.db.value(sql, s.id);
  return {
    ...s, name: c.db.get<{ name: string }>('SELECT name FROM staff WHERE id = ?', s.staff_id)!.name,
    closed_by: c.db.get<{ name: string }>('SELECT t.name FROM cash_sessions s JOIN staff t ON t.id = s.closed_by WHERE s.id = ?', s.id)?.name ?? null,
    received: sum("SELECT SUM(amount) FROM payments WHERE session_id = ? AND method = 'cash'"), collected: sum("SELECT SUM(amount) FROM collections WHERE session_id = ? AND method = 'cash' AND amount > 0"), bills: sum("SELECT COUNT(DISTINCT order_id) FROM payments WHERE session_id = ? AND method = 'cash'"),
    refunded: sum("SELECT SUM(amount) FROM refunds WHERE session_id = ? AND method = 'cash'") + sum("SELECT -SUM(amount) FROM collections WHERE session_id = ? AND method = 'cash' AND amount < 0"),
    put_in: sum("SELECT SUM(amount) FROM cash_moves WHERE session_id = ? AND kind = 'in'"), taken_out: sum("SELECT SUM(amount) FROM cash_moves WHERE session_id = ? AND kind = 'out'"),
    moves: c.db.all('SELECT kind, amount, reason, at FROM cash_moves WHERE session_id = ? ORDER BY id', s.id),
  };
}
const expected = (d: Drawer) => d.opening + d.received + d.collected + d.put_in - d.refunded - d.taken_out;
const need = (c: Ctx): Session => { const s = openOf(c, c.user.id); if (!s) throw new AppError('CONFLICT', 'Open your cash drawer first.'); return s; };

export const cash = {
  /** A cashier counts without being told what should be there, so the count is honest. */
  'cash.mine': read('cashier', none, (c) => {
    const s = openOf(c, c.user.id);
    if (!s) return null;
    const d = view(c, s);
    return { id: d.id, day: d.day, opened_at: d.opened_at, opening: d.opening, moves: d.moves, expected: allowed(c.user.role, 'manager') ? expected(d) : null };
  }),
  'cash.open': write('cashier', obj({ opening: int(0, 1e9) }), (c, p) => {
    if (openOf(c, c.user.id)) throw new AppError('CONFLICT', 'Your cash drawer is already open.');
    return c.db.run('INSERT INTO cash_sessions (staff_id, opened_at, day, opening) VALUES (?,?,?,?)', c.user.id, c.now.getTime(), c.day, p.opening);
  }),
  /** With a category, money taken out is also saved as a business expense. */
  'cash.move': write('cashier', obj({ kind: oneOf('in', 'out'), amount: int(1, 1e9), reason: str(120, 2), category: opt(oneOf(...EXPENSE_CATEGORIES)) }), (c, p) => {
    const s = need(c);
    if (p.category && p.kind === 'in') throw new AppError('INPUT', 'Only money taken out can be an expense.');
    c.db.run('INSERT INTO cash_moves (session_id, kind, amount, reason, at, staff_id) VALUES (?,?,?,?,?,?)', s.id, p.kind, p.amount, p.reason, c.now.getTime(), c.user.id);
    if (p.category) c.db.run('INSERT INTO expenses (day, category, amount, note, staff_id, at) VALUES (?,?,?,?,?,?)', c.day, p.category, p.amount, p.reason, c.user.id, c.now.getTime());
    audit(c, p.kind === 'in' ? 'cash put in' : 'cash taken out', `${(p.amount / 100).toFixed(2)}: ${p.reason}`);
  }),
  'cash.close': write('cashier', obj({ drawerId: opt(id), counted: int(0, 1e10), note: str(200) }), (c, p) => {
    const s = p.drawerId ? c.db.get<Session>('SELECT * FROM cash_sessions WHERE id = ?', p.drawerId) : need(c);
    if (!s) throw new AppError('NOT_FOUND', 'This cash drawer does not exist.');
    if (s.staff_id !== c.user.id && !allowed(c.user.role, 'manager')) throw new AppError('FORBIDDEN', 'Only a manager can close the drawer of someone else.');
    if (s.closed_at) throw new AppError('CONFLICT', 'This cash drawer is already closed.');
    const d = view(c, s);
    const should = expected(d);
    c.db.run('UPDATE cash_sessions SET closed_at = ?, closed_by = ?, expected = ?, counted = ?, note = ? WHERE id = ?', c.now.getTime(), c.user.id, should, p.counted, p.note, s.id);
    audit(c, 'cash drawer closed', `${d.name}: expected ${(should / 100).toFixed(2)}, counted ${(p.counted / 100).toFixed(2)}`);
    return { expected: should, counted: p.counted, difference: p.counted - should };
  }),
  'cash.list': read('manager', obj({ from: day, to: day }), (c, p) => ({
    drawers: c.db.all<Session>('SELECT * FROM cash_sessions WHERE closed_at IS NULL OR day BETWEEN ? AND ? ORDER BY closed_at IS NOT NULL, opened_at DESC LIMIT 400', p.from, p.to)
      .map((s) => { const d = view(c, s); return { ...d, expected: s.expected ?? expected(d) }; }),
    /** Cash that nobody has to account for, because no drawer was open. */
    outside: c.db.value("SELECT SUM(amount) FROM payments WHERE method = 'cash' AND session_id IS NULL AND day BETWEEN ? AND ?", p.from, p.to)
      + c.db.value("SELECT SUM(amount) FROM collections WHERE method = 'cash' AND session_id IS NULL AND day BETWEEN ? AND ?", p.from, p.to)
      - c.db.value("SELECT SUM(amount) FROM refunds WHERE method = 'cash' AND session_id IS NULL AND day BETWEEN ? AND ?", p.from, p.to),
  })),
  'cash.drawers': read('manager', none, (c) => c.db.all<{ id: number; name: string; mine: number }>('SELECT s.id, t.name, s.staff_id = ? AS mine FROM cash_sessions s JOIN staff t ON t.id = s.staff_id WHERE s.closed_at IS NULL ORDER BY mine DESC, s.id', c.user.id)),
};
