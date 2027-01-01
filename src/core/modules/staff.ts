import { addDays, EXPENSE_CATEGORIES } from '../../shared/format';
import { allowed, audit, type Ctx, read, write } from '../method';
import { checkPin, hashPin } from '../pin';
import { AppError, bool, day, id, int, none, obj, oneOf, opt, str, type Parser } from '../validate';

export type StaffRole = 'owner' | 'manager' | 'cashier' | 'staff';
export interface StaffRow { id: number; name: string; phone: string; job: string; role: StaffRole; pin_hash: string | null; monthly_pay: number; active: number }
export const pin: Parser<string> = (v) => {
  if (typeof v !== 'string' || !/^\d{4,8}$/.test(v)) throw new AppError('INPUT', 'A PIN is 4 to 8 numbers.');
  return v;
};
const byId = (c: Ctx, staffId: number): StaffRow => {
  const s = c.db.get<StaffRow>('SELECT * FROM staff WHERE id = ?', staffId);
  if (!s) throw new AppError('NOT_FOUND', 'This person is not in the staff list.');
  return s;
};
const HOUR = 3_600_000;

export const staff = {
  'staff.list': read('manager', none, (c) => c.db.all<StaffRow>('SELECT * FROM staff WHERE active = 1 ORDER BY name').map(({ pin_hash, monthly_pay, ...s }) => ({
    ...s, hasPin: pin_hash !== null, monthly_pay: c.user.role === 'owner' ? monthly_pay : null,
  }))),
  'staff.save': write('owner', obj({
    id: opt(id), name: str(60, 1), phone: str(20), job: str(40), role: oneOf('owner', 'manager', 'cashier', 'staff'), monthlyPay: int(0, 1e9), active: bool, pin: opt(pin),
  }), (c, p) => {
    const old = p.id ? byId(c, p.id) : null;
    const hash = p.pin ? hashPin(p.pin) : old?.pin_hash ?? null;
    if (p.role !== 'staff' && !hash) throw new AppError('INPUT', 'Set a PIN, so this person can sign in.');
    if (old?.role === 'owner' && (p.role !== 'owner' || !p.active) && c.db.value("SELECT COUNT(*) FROM staff WHERE role = 'owner' AND active = 1") < 2) {
      throw new AppError('CONFLICT', 'There must always be at least one owner.');
    }
    if (!p.active && c.db.get('SELECT 1 FROM attendance WHERE staff_id = ? AND out_at IS NULL', p.id)) throw new AppError('CONFLICT', 'This person is still clocked in.');
    audit(c, 'staff', `${old ? 'Changed' : 'Added'} ${p.name} (${p.role})${p.active ? '' : ', removed'}${p.pin && old ? ', new PIN' : ''}`);
    if (!old) return c.db.run('INSERT INTO staff (name, phone, job, role, pin_hash, monthly_pay, created_at) VALUES (?,?,?,?,?,?,?)', p.name, p.phone, p.job, p.role, hash, p.monthlyPay, c.now.getTime());
    c.db.run('UPDATE staff SET name=?, phone=?, job=?, role=?, pin_hash=?, monthly_pay=?, active=? WHERE id=?', p.name, p.phone, p.job, p.role, hash, p.monthlyPay, p.active, old.id);
    return old.id;
  }),

  'attendance.day': read('cashier', obj({ day }), (c, p) => c.db.all<{ id: number; name: string; job: string; needsPin: number; start_min: number | null; end_min: number | null; open_id: number | null }>(`
    SELECT s.id, s.name, s.job, s.pin_hash IS NOT NULL AS needsPin, h.start_min, h.end_min, (SELECT id FROM attendance WHERE staff_id = s.id AND out_at IS NULL) AS open_id
    FROM staff s LEFT JOIN shifts h ON h.staff_id = s.id AND h.day = ? WHERE s.active = 1 ORDER BY s.name`, p.day).map((s) => ({
    ...s, times: c.db.all<{ id: number; in_at: number; out_at: number | null }>('SELECT id, in_at, out_at FROM attendance WHERE staff_id = ? AND day = ? ORDER BY in_at', s.id, p.day),
  }))),
  /** Anyone can clock themselves in with their PIN. A manager can do it for them. */
  'attendance.clock': write('cashier', obj({ staffId: id, pin: opt(pin) }), (c, p) => {
    const s = byId(c, p.staffId);
    if (!allowed(c.user.role, 'manager') && c.user.id !== s.id) {
      if (!s.pin_hash) throw new AppError('FORBIDDEN', 'Ask a manager to clock this person in or out.');
      if (!p.pin || !checkPin(p.pin, s.pin_hash)) throw new AppError('FORBIDDEN', 'That PIN is not right.');
    }
    const open = c.db.get<{ id: number }>('SELECT id FROM attendance WHERE staff_id = ? AND out_at IS NULL', s.id);
    if (open) c.db.run('UPDATE attendance SET out_at = ? WHERE id = ?', c.now.getTime(), open.id);
    else c.db.run('INSERT INTO attendance (staff_id, day, in_at) VALUES (?,?,?)', s.id, c.day, c.now.getTime());
    return { name: s.name, in: !open };
  }),
  'attendance.edit': write('manager', obj({ id: opt(id), staffId: id, day, inAt: opt(int(1, 1e14)), outAt: opt(int(1, 1e14)) }), (c, p) => {
    const name = byId(c, p.staffId).name;
    if (p.inAt === null) c.db.run('DELETE FROM attendance WHERE id = ? AND staff_id = ?', p.id, p.staffId);
    else {
      if (p.outAt !== null && p.outAt < p.inAt) throw new AppError('INPUT', 'The end time is before the start time.');
      if (p.outAt !== null && p.outAt - p.inAt > 24 * HOUR) throw new AppError('INPUT', 'That is longer than 24 hours.');
      if (p.outAt === null && c.db.get('SELECT 1 FROM attendance WHERE staff_id = ? AND out_at IS NULL AND id IS NOT ?', p.staffId, p.id)) throw new AppError('CONFLICT', `${name} is already clocked in.`);
      if (p.id) c.db.run('UPDATE attendance SET in_at = ?, out_at = ? WHERE id = ? AND staff_id = ?', p.inAt, p.outAt, p.id, p.staffId);
      else c.db.run('INSERT INTO attendance (staff_id, day, in_at, out_at) VALUES (?,?,?,?)', p.staffId, p.day, p.inAt, p.outAt);
    }
    audit(c, 'attendance', `Changed times for ${name} on ${p.day}`);
  }),

  'shifts.week': read('cashier', obj({ from: day }), (c, p) => ({
    people: c.db.all<{ id: number; name: string; job: string }>('SELECT id, name, job FROM staff WHERE active = 1 ORDER BY name'),
    shifts: c.db.all<{ staff_id: number; day: string; start_min: number; end_min: number }>('SELECT * FROM shifts WHERE day BETWEEN ? AND ?', p.from, addDays(p.from, 6)),
  })),
  'shifts.set': write('manager', obj({ staffId: id, day, start: opt(int(0, 1439)), end: opt(int(0, 2160)) }), (c, p) => {
    if (p.start === null || p.end === null) { c.db.run('DELETE FROM shifts WHERE staff_id = ? AND day = ?', p.staffId, p.day); return; }
    const end = p.end <= p.start ? p.end + 1440 : p.end; // past midnight
    c.db.run('INSERT INTO shifts (staff_id, day, start_min, end_min) VALUES (?,?,?,?) ON CONFLICT(staff_id, day) DO UPDATE SET start_min = excluded.start_min, end_min = excluded.end_min', p.staffId, p.day, p.start, end);
  }),
  'shifts.copyWeek': write('manager', obj({ from: day }), (c, p) => {
    c.db.run("INSERT OR IGNORE INTO shifts (staff_id, day, start_min, end_min) SELECT h.staff_id, date(h.day, '+7 days'), h.start_min, h.end_min FROM shifts h JOIN staff s ON s.id = h.staff_id AND s.active = 1 WHERE h.day BETWEEN ? AND ?", addDays(p.from, -7), addDays(p.from, -1));
  }),

  'staff.performance': read('manager', obj({ from: day, to: day }), (c, p) => {
    const hours = new Map<number, { hours: number; days: Set<string>; late: number }>();
    for (const a of c.db.all<{ staff_id: number; day: string; in_at: number; out_at: number | null; start_min: number | null; first: number }>(`
      SELECT a.staff_id, a.day, a.in_at, a.out_at, h.start_min, a.in_at = (SELECT MIN(in_at) FROM attendance b WHERE b.staff_id = a.staff_id AND b.day = a.day) AS first
      FROM attendance a LEFT JOIN shifts h ON h.staff_id = a.staff_id AND h.day = a.day WHERE a.day BETWEEN ? AND ?`, p.from, p.to)) {
      const e = hours.get(a.staff_id) ?? { hours: 0, days: new Set<string>(), late: 0 };
      e.hours += ((a.out_at ?? c.now.getTime()) - a.in_at) / HOUR;
      e.days.add(a.day);
      const at = new Date(a.in_at);
      if (a.first && a.start_min !== null && at.getHours() * 60 + at.getMinutes() > a.start_min + 10) e.late++;
      hours.set(a.staff_id, e);
    }
    const bills = new Map(c.db.all<{ id: number; orders: number; sales: number }>(
      "SELECT billed_by AS id, COUNT(*) AS orders, SUM(taxable) AS sales FROM orders WHERE status IN ('billed','paid') AND day BETWEEN ? AND ? GROUP BY billed_by", p.from, p.to).map((b) => [b.id, b]));
    return c.db.all<{ id: number; name: string; job: string }>('SELECT id, name, job FROM staff WHERE active = 1 ORDER BY name').map((s) => {
      const h = hours.get(s.id);
      const b = bills.get(s.id);
      return { ...s, hours: Math.round((h?.hours ?? 0) * 10) / 10, days: h?.days.size ?? 0, late: h?.late ?? 0, orders: b?.orders ?? 0, sales: b?.sales ?? 0, salesPerHour: h?.hours && b ? Math.round(b.sales / h.hours) : null };
    });
  }),
};

export const expenses = {
  'expenses.list': read('manager', obj({ from: day, to: day }), (c, p) => c.db.all<{ id: number; day: string; category: string; amount: number; note: string; staff: string | null }>(
    'SELECT e.id, e.day, e.category, e.amount, e.note, s.name AS staff FROM expenses e LEFT JOIN staff s ON s.id = e.staff_id WHERE e.day BETWEEN ? AND ? ORDER BY e.day DESC, e.id DESC', p.from, p.to)),
  'expenses.save': write('manager', obj({ id: opt(id), day, category: oneOf(...EXPENSE_CATEGORIES), amount: int(1, 1e10), note: str(120) }), (c, p) => {
    if (p.id) c.db.run('UPDATE expenses SET day=?, category=?, amount=?, note=? WHERE id=?', p.day, p.category, p.amount, p.note, p.id);
    else c.db.run('INSERT INTO expenses (day, category, amount, note, staff_id, at) VALUES (?,?,?,?,?,?)', p.day, p.category, p.amount, p.note, c.user.id, c.now.getTime());
  }),
  'expenses.delete': write('manager', obj({ id }), (c, p) => {
    const e = c.db.get<{ category: string; amount: number; day: string }>('SELECT * FROM expenses WHERE id = ?', p.id);
    if (!e) return;
    c.db.run('DELETE FROM expenses WHERE id = ?', p.id);
    audit(c, 'expense deleted', `${e.category}, ${(e.amount / 100).toFixed(2)}, ${e.day}`);
  }),
};
