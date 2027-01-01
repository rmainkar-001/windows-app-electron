import type { PayMethod, Unit } from '../../shared/format';
import { audit, type Ctx, read, write } from '../method';
import { allocate, financialYear, type TaxRate } from '../tax';
import { AppError, bool, id, int, list, obj, oneOf, opt, str } from '../validate';
import { giveBack } from './cash';
import { dueOfBill } from './credit';
import type { OrderRow } from './orders';
import { moveStock } from './stock';

/**
 * A return never changes the first bill. It has its own number, and its own day in the reports.
 * Each amount is a share of what was really charged, after discount. All returns of a bill together
 * give back exactly the bill total, to the paisa.
 */
const input = { orderId: id, lines: list(obj({ lineId: id, qty: int(1, 9999), damaged: bool }), 200, 1) };
type Input = { orderId: number; lines: { lineId: number; qty: number; damaged: boolean }[] };
interface Sold { id: number; item_id: number; name: string; qty: number; weight: number | null; gst_bp: number; taxable: number; cost: number; kind: string; stock_id: number | null; returned: number }
interface Part { l: Sold; qty: number; damaged: boolean; taxable: number; half: number; cost: number }

function work(c: Ctx, p: Input) {
  const o = c.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', p.orderId);
  if (!o) throw new AppError('NOT_FOUND', 'This bill no longer exists.');
  if (o.tax_mode === 'platform') throw new AppError('CONFLICT', 'Swiggy and Zomato give the money back themselves. Use their app.');
  if (o.status === 'billed') throw new AppError('CONFLICT', 'This bill is not paid yet. Cancel it instead.');
  if (o.status !== 'paid') throw new AppError('CONFLICT', 'Only a paid bill can have a return.');
  const sold = c.db.all<Sold>(`SELECT l.id, l.item_id, l.name, l.qty, l.weight, l.gst_bp, l.taxable, l.cost, i.kind, i.stock_id,
    (SELECT COALESCE(SUM(x.qty), 0) FROM return_lines x WHERE x.order_line_id = l.id) AS returned FROM order_lines l JOIN items i ON i.id = l.item_id WHERE l.order_id = ? ORDER BY l.id`, o.id);
  // The tax of each rate, shared over its lines in the same way every time.
  const half = new Map<number, number>();
  for (const r of c.db.all<{ gst_bp: number; cgst: number }>('SELECT gst_bp, cgst FROM order_taxes WHERE order_id = ?', o.id)) {
    const at = sold.filter((l) => l.gst_bp === r.gst_bp);
    allocate(r.cgst, at.map((l) => l.taxable)).forEach((v, i) => half.set(at[i]!.id, v));
  }
  if (new Set(p.lines.map((x) => x.lineId)).size !== p.lines.length) throw new AppError('INPUT', 'The same line was entered twice.');
  const parts = p.lines.map((x): Part => {
    const l = sold.find((s) => s.id === x.lineId);
    if (!l) throw new AppError('NOT_FOUND', 'This line is not on the bill.');
    if (x.qty > l.qty - l.returned) throw new AppError('INPUT', `${l.name}: only ${l.qty - l.returned} can still be returned.`);
    const share = (whole: number) => Math.round((whole * (l.returned + x.qty)) / l.qty) - Math.round((whole * l.returned) / l.qty);
    // Cooked food cannot go back to stock, so its cost stays. Goods go back at the cost they left with.
    return { l, qty: x.qty, damaged: x.damaged, taxable: share(l.taxable), half: share(half.get(l.id) ?? 0), cost: l.kind === 'product' ? share(l.cost) : 0 };
  });
  const sum = (f: (x: Part) => number) => parts.reduce((s, x) => s + f(x), 0);
  const taxable = sum((x) => x.taxable);
  const tax = sum((x) => x.half);
  const exact = taxable + 2 * tax;
  const left = o.total - c.db.value('SELECT SUM(total) FROM returns WHERE order_id = ?', o.id);
  const last = sold.every((l) => l.qty === l.returned + (p.lines.find((x) => x.lineId === l.id)?.qty ?? 0));
  const total = last ? left : Math.min(left, o.total % 100 === 0 ? Math.round(exact / 100) * 100 : exact);
  return { o, parts, taxable, tax, total, /** First lowers what is still owed for this bill. Only the rest is given back as money. */
    account: Math.min(total, dueOfBill(c, o)), roundOff: total - exact, cost: sum((x) => x.cost) };
}

export interface ReturnView {
  id: number; no: string; day: string; at: number; reason: string; taxable: number; cgst: number; sgst: number; round_off: number; total: number; staff: string | null;
  bill_no: string; bill_day: string; customer_name: string; customer_phone: string; customer_gstin: string; tax_mode: string | null;
  lines: { name: string; qty: number; weight: number | null; unit: Unit | null; hsn: string; amount: number }[]; rates: TaxRate[]; refunds: { method: PayMethod; amount: number }[];
}
export function viewReturn(c: Ctx, returnId: number): ReturnView {
  const r = c.db.get<Omit<ReturnView, 'lines' | 'rates' | 'refunds'>>(`SELECT r.id, r.no, r.day, r.at, r.reason, r.taxable, r.cgst, r.sgst, r.round_off, r.total, s.name AS staff,
    o.bill_no, o.day AS bill_day, o.customer_name, o.customer_phone, o.customer_gstin, o.tax_mode FROM returns r JOIN orders o ON o.id = r.order_id LEFT JOIN staff s ON s.id = r.staff_id WHERE r.id = ?`, returnId);
  if (!r) throw new AppError('NOT_FOUND', 'This return does not exist.');
  return {
    ...r, lines: c.db.all(`SELECT l.name, x.qty, l.weight, g.unit, l.hsn, x.taxable + x.cgst + x.sgst AS amount FROM return_lines x JOIN order_lines l ON l.id = x.order_line_id JOIN items i ON i.id = l.item_id LEFT JOIN ingredients g ON g.id = i.stock_id WHERE x.return_id = ? ORDER BY x.id`, returnId),
    rates: c.db.all('SELECT gst_bp AS gstBp, SUM(taxable) AS taxable, SUM(cgst) AS cgst, SUM(sgst) AS sgst FROM return_lines WHERE return_id = ? GROUP BY gst_bp HAVING SUM(cgst) > 0 ORDER BY gst_bp', returnId),
    refunds: c.db.all('SELECT method, amount FROM refunds WHERE return_id = ? ORDER BY id', returnId),
  };
}

export const returns = {
  'returns.preview': read('manager', obj(input), (c, p) => { const w = work(c, p); return { total: w.total, account: w.account, customer: w.o.customer_id !== null }; }),
  'returns.save': write('manager', obj({ ...input, reason: str(120, 3), /** 'account' keeps the money on the account of the customer. */ method: oneOf('cash', 'upi', 'card', 'account'), drawerId: opt(id) }), (c, p) => {
    const w = work(c, p);
    if (p.method === 'account' && w.o.customer_id === null) throw new AppError('INPUT', 'This bill has no saved customer. Give the money back.');
    const account = p.method === 'account' ? w.total : w.account;
    const fy = financialYear(c.day);
    const series = `CN${c.settings.billPrefix}`;
    const seq = c.db.value('SELECT MAX(seq) FROM returns WHERE series = ? AND fy = ?', series, fy) + 1;
    const no = `${series}${fy}/${String(seq).padStart(5, '0')}`;
    const returnId = c.db.run('INSERT INTO returns (order_id, series, fy, seq, no, day, at, staff_id, reason, taxable, cgst, sgst, round_off, total, cost) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      w.o.id, series, fy, seq, no, c.day, c.now.getTime(), c.user.id, p.reason, w.taxable, w.tax, w.tax, w.roundOff, w.total, w.cost);
    for (const x of w.parts) {
      c.db.run('INSERT INTO return_lines (return_id, order_line_id, item_id, qty, units, gst_bp, taxable, cgst, sgst, cost, damaged) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        returnId, x.l.id, x.l.item_id, x.qty, x.qty * (x.l.weight === null ? 1 : x.l.weight / 1000), x.l.gst_bp, x.taxable, x.half, x.half, x.cost, x.damaged);
      if (!x.l.stock_id) continue;
      const amount = x.qty * (x.l.weight ?? 1);
      const unitCost = x.cost / amount;
      moveStock(c, x.l.stock_id, amount, 'return', { orderId: w.o.id, unitCost, reason: `Return ${no}` });
      if (x.damaged) moveStock(c, x.l.stock_id, -amount, 'waste', { orderId: w.o.id, unitCost, reason: `Damaged, return ${no}` });
    }
    giveBack(c, { orderId: w.o.id, returnId, method: 'account', amount: account });
    giveBack(c, { orderId: w.o.id, returnId, method: p.method, amount: w.total - account, drawerId: p.drawerId });
    audit(c, 'goods returned', `${no} for bill ${w.o.bill_no}, ${(w.total / 100).toFixed(2)}: ${p.reason}`);
    return viewReturn(c, returnId);
  }),
  'returns.get': read('cashier', obj({ returnId: id }), (c, p) => viewReturn(c, p.returnId)),
};
