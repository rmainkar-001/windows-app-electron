import type { Unit } from '../../shared/format';
import { read, write, type Ctx } from '../method';
import { AppError, bool, day, id, int, list, none, num, obj, oneOf, opt, str } from '../validate';
import { moveStock } from './stock';

export interface Supplier { id: number; name: string; phone: string; gstin: string; address: string; lead_days: number; active: number }
export interface Rate {
  supplier_id: number; supplier: string; ingredient_id: number; ingredient: string; unit: Unit; pack_qty: number; price: number; updated_at: number; lead_days: number;
}
export const rates = (c: Ctx): Rate[] => c.db.all<Rate>(`
  SELECT r.supplier_id, s.name AS supplier, r.ingredient_id, g.name AS ingredient, g.unit, r.pack_qty, r.price, r.updated_at, s.lead_days
  FROM rates r JOIN suppliers s ON s.id = r.supplier_id JOIN ingredients g ON g.id = r.ingredient_id
  WHERE s.active = 1 AND g.active = 1 ORDER BY g.name, r.price / r.pack_qty`);

export interface PurchaseLine {
  id: number; ingredient_id: number; name: string; unit: Unit; pack_qty: number; packs: number; price: number;
  received_packs: number | null; received_price: number | null; expiry: string | null; shelf_days: number | null;
}
export interface Purchase {
  id: number; supplier_id: number; supplier: string; phone: string; status: 'draft' | 'ordered' | 'received' | 'cancelled';
  invoice_no: string; created_at: number; ordered_day: string | null; received_day: string | null; total: number; lines: PurchaseLine[];
}
export function getPurchase(c: Ctx, purchaseId: number): Purchase {
  const p = c.db.get<Omit<Purchase, 'lines'>>('SELECT p.*, s.name AS supplier, s.phone FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?', purchaseId);
  if (!p) throw new AppError('NOT_FOUND', 'This purchase order no longer exists.');
  return { ...p, lines: c.db.all<PurchaseLine>('SELECT l.*, g.name, g.unit, g.shelf_days FROM purchase_lines l JOIN ingredients g ON g.id = l.ingredient_id WHERE l.purchase_id = ? ORDER BY g.name', purchaseId) };
}
const line = obj({ ingredientId: id, packQty: num(0.001, 1e8), packs: num(0.001, 1e6), price: int(0, 1e9) });
type Line = ReturnType<typeof line>;
export function savePurchase(c: Ctx, purchaseId: number | null, supplierId: number, lines: Line[]): number {
  const total = Math.round(lines.reduce((s, l) => s + l.packs * l.price, 0));
  let pid = purchaseId;
  if (pid) {
    if (getPurchase(c, pid).status !== 'draft') throw new AppError('CONFLICT', 'This order was already sent, so it cannot be edited.');
    c.db.run('UPDATE purchases SET supplier_id = ?, total = ? WHERE id = ?', supplierId, total, pid);
    c.db.run('DELETE FROM purchase_lines WHERE purchase_id = ?', pid);
  } else pid = c.db.run("INSERT INTO purchases (supplier_id, status, created_at, total) VALUES (?, 'draft', ?, ?)", supplierId, c.now.getTime(), total);
  for (const l of lines) c.db.run('INSERT INTO purchase_lines (purchase_id, ingredient_id, pack_qty, packs, price) VALUES (?,?,?,?,?)', pid, l.ingredientId, l.packQty, l.packs, l.price);
  return pid;
}
const setRate = (c: Ctx, supplierId: number, ingredientId: number, packQty: number, price: number) =>
  c.db.run(`INSERT INTO rates (supplier_id, ingredient_id, pack_qty, price, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(supplier_id, ingredient_id) DO UPDATE SET pack_qty = excluded.pack_qty, price = excluded.price, updated_at = excluded.updated_at`,
  supplierId, ingredientId, packQty, price, c.now.getTime());

export const purchasing = {
  'suppliers.list': read('manager', none, (c) => c.db.all<Supplier & { spent: number; last_day: string | null }>(`
    SELECT s.*, COALESCE((SELECT SUM(total) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'received'), 0) AS spent,
      (SELECT MAX(received_day) FROM purchases p WHERE p.supplier_id = s.id) AS last_day
    FROM suppliers s WHERE s.active = 1 ORDER BY s.name`)),
  'suppliers.save': write('manager', obj({ id: opt(id), name: str(80, 1), phone: str(20), gstin: str(15), address: str(200), leadDays: int(0, 60), active: bool }), (c, p) => {
    try {
      if (!p.id) return c.db.run('INSERT INTO suppliers (name, phone, gstin, address, lead_days) VALUES (?,?,?,?,?)', p.name, p.phone, p.gstin.toUpperCase(), p.address, p.leadDays);
      c.db.run('UPDATE suppliers SET name=?, phone=?, gstin=?, address=?, lead_days=?, active=? WHERE id=?', p.name, p.phone, p.gstin.toUpperCase(), p.address, p.leadDays, p.active, p.id);
      return p.id;
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', `A supplier called "${p.name}" already exists.`);
      throw e;
    }
  }),
  /** Sorted by ingredient, cheapest supplier first. */
  'rates.list': read('manager', none, rates),
  'rates.save': write('manager', obj({ supplierId: id, ingredientId: id, packQty: num(0.001, 1e8), price: int(1, 1e9) }), (c, p) => { setRate(c, p.supplierId, p.ingredientId, p.packQty, p.price); }),
  'rates.delete': write('manager', obj({ supplierId: id, ingredientId: id }), (c, p) => { c.db.run('DELETE FROM rates WHERE supplier_id = ? AND ingredient_id = ?', p.supplierId, p.ingredientId); }),

  'purchases.list': read('manager', none, (c) => c.db.all<Omit<Purchase, 'lines'> & { items: number }>(`
    SELECT p.*, s.name AS supplier, s.phone, (SELECT COUNT(*) FROM purchase_lines l WHERE l.purchase_id = p.id) AS items
    FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
    ORDER BY CASE p.status WHEN 'draft' THEN 0 WHEN 'ordered' THEN 1 ELSE 2 END, p.id DESC LIMIT 200`)),
  'purchases.get': read('manager', obj({ purchaseId: id }), (c, p) => getPurchase(c, p.purchaseId)),
  'purchases.save': write('manager', obj({ purchaseId: opt(id), supplierId: id, lines: list(line, 200, 1) }), (c, p) => savePurchase(c, p.purchaseId, p.supplierId, p.lines)),
  /** Turns accepted suggestions into one draft order per supplier. */
  'purchases.fromSuggestions': write('manager', obj({ lines: list(obj({ supplierId: id, ingredientId: id, packs: num(0.001, 1e6) }), 500, 1) }), (c, p) => {
    const known = rates(c);
    const bySupplier = new Map<number, Line[]>();
    for (const l of p.lines) {
      const r = known.find((x) => x.supplier_id === l.supplierId && x.ingredient_id === l.ingredientId);
      if (!r) throw new AppError('CONFLICT', 'A supplier price changed. Open the suggestions again.');
      bySupplier.set(l.supplierId, [...(bySupplier.get(l.supplierId) ?? []), { ingredientId: l.ingredientId, packQty: r.pack_qty, packs: l.packs, price: r.price }]);
    }
    return [...bySupplier].map(([supplierId, lines]) => savePurchase(c, null, supplierId, lines));
  }),
  'purchases.setStatus': write('manager', obj({ purchaseId: id, status: oneOf('ordered', 'cancelled') }), (c, p) => {
    const old = getPurchase(c, p.purchaseId);
    if (old.status !== 'draft' && !(old.status === 'ordered' && p.status === 'cancelled')) throw new AppError('CONFLICT', 'This order is already finished.');
    c.db.run('UPDATE purchases SET status = ?, ordered_day = CASE WHEN ? = ? THEN ? ELSE ordered_day END WHERE id = ?', p.status, p.status, 'ordered', c.day, p.purchaseId);
  }),
  /** Adds what really arrived to stock, at the price really paid, and remembers that price. */
  'purchases.receive': write('manager', obj({
    purchaseId: id, invoiceNo: str(40), lines: list(obj({ lineId: id, packs: num(0, 1e6), price: int(0, 1e9), expiry: opt(day) }), 200, 1),
  }), (c, p) => {
    const old = getPurchase(c, p.purchaseId);
    if (old.status !== 'draft' && old.status !== 'ordered') throw new AppError('CONFLICT', 'This order was already received.');
    let total = 0;
    for (const got of p.lines) {
      const l = old.lines.find((x) => x.id === got.lineId);
      if (!l) throw new AppError('NOT_FOUND', 'This order has changed. Open it again.');
      c.db.run('UPDATE purchase_lines SET received_packs = ?, received_price = ?, expiry = ? WHERE id = ?', got.packs, got.price, got.expiry, l.id);
      if (!got.packs) continue;
      total += got.packs * got.price;
      moveStock(c, l.ingredient_id, got.packs * l.pack_qty, 'purchase', { purchaseId: old.id, unitCost: got.price / l.pack_qty, expiry: got.expiry, reason: old.supplier });
      if (got.price > 0) setRate(c, old.supplier_id, l.ingredient_id, l.pack_qty, got.price);
    }
    if (!total && !p.lines.some((l) => l.packs)) throw new AppError('INPUT', 'Enter what you received, or cancel the order.');
    c.db.run("UPDATE purchases SET status = 'received', invoice_no = ?, received_day = ?, total = ? WHERE id = ?", p.invoiceNo, c.day, Math.round(total), old.id);
  }),
};
