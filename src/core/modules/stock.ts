import { type Unit, WASTE_REASONS } from '../../shared/format';
import { type Ctx, audit, read, write } from '../method';
import { AppError, bool, day, id, int, num, none, obj, oneOf, opt, str } from '../validate';

export interface Ingredient {
  id: number; name: string; unit: Unit; stock: number; avg_cost: number; min_stock: number; shelf_days: number | null; active: number;
}
export type MoveKind = 'opening' | 'purchase' | 'sale' | 'return' | 'waste' | 'count';
interface Move { orderId?: number; purchaseId?: number; reason?: string; expiry?: string | null; unitCost?: number }
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The only way stock changes. Returns the value moved, in paise (negative when stock goes out). */
export function moveStock(c: Ctx, ingredientId: number, change: number, kind: MoveKind, m: Move = {}): number {
  const g = c.db.get<Ingredient>('SELECT * FROM ingredients WHERE id = ?', ingredientId);
  if (!g) throw new AppError('NOT_FOUND', 'This ingredient no longer exists.');
  const change3 = round3(change);
  const unitCost = m.unitCost ?? g.avg_cost;
  let avg = g.avg_cost;
  if (change3 > 0 && m.unitCost !== undefined && kind !== 'return') {
    // Weighted average. When stock was zero or below, the new price simply replaces the old one.
    avg = g.stock <= 0 ? unitCost : (g.stock * g.avg_cost + change3 * unitCost) / (g.stock + change3);
  }
  c.db.run('UPDATE ingredients SET stock = ?, avg_cost = ? WHERE id = ?', round3(g.stock + change3), avg, ingredientId);
  const value = change3 * unitCost;
  c.db.run('INSERT INTO stock_moves (ingredient_id, qty, value, kind, order_id, purchase_id, reason, expiry, at, day, staff_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    ingredientId, change3, value, kind, m.orderId, m.purchaseId, m.reason ?? '', m.expiry, c.now.getTime(), c.day, c.user.id);
  return value;
}
export const ingredients = (c: Ctx): Ingredient[] => c.db.all<Ingredient>('SELECT * FROM ingredients WHERE active = 1 ORDER BY name');

export const stock = {
  'stock.save': write('manager', obj({
    id: opt(id), name: str(80, 1), unit: oneOf('g', 'ml', 'pcs'), minStock: num(0, 1e9), shelfDays: opt(int(1, 3650)), active: bool,
    openingQty: num(0, 1e9), unitCost: num(0, 1e7),
  }), (c, p) => {
    try {
      if (p.id) {
        const old = c.db.get<Ingredient>('SELECT * FROM ingredients WHERE id = ?', p.id);
        if (old && old.unit !== p.unit && c.db.get('SELECT 1 FROM stock_moves WHERE ingredient_id = ?', p.id)) {
          throw new AppError('CONFLICT', 'The unit cannot change after stock has been recorded. Add a new ingredient instead.');
        }
        if (!p.active && c.db.get("SELECT 1 FROM recipes r JOIN items i ON i.id = r.item_id WHERE r.ingredient_id = ? AND i.active = 1 AND i.kind = 'dish'", p.id)) {
          throw new AppError('CONFLICT', 'A dish on the menu still uses this ingredient. Change its recipe first.');
        }
        const product = c.db.get<{ id: number }>('SELECT id FROM items WHERE stock_id = ?', p.id);
        if (product && !p.active) throw new AppError('CONFLICT', 'This belongs to a product. Take the product off sale instead.');
        if (product) c.db.run('UPDATE items SET name = ? WHERE id = ?', p.name, product.id); // both always have the same name
        c.db.run('UPDATE ingredients SET name=?, unit=?, min_stock=?, shelf_days=?, active=? WHERE id=?', p.name, p.unit, p.minStock, p.shelfDays, p.active, p.id);
        return p.id;
      }
      const newId = c.db.run('INSERT INTO ingredients (name, unit, min_stock, shelf_days, avg_cost) VALUES (?,?,?,?,?)', p.name, p.unit, p.minStock, p.shelfDays, p.unitCost);
      if (p.openingQty > 0) moveStock(c, newId, p.openingQty, 'opening', { unitCost: p.unitCost });
      return newId;
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', `An ingredient called "${p.name}" already exists.`);
      throw e;
    }
  }),
  'stock.count': write('manager', obj({ ingredientId: id, counted: num(0, 1e9) }), (c, p) => {
    const g = c.db.get<Ingredient>('SELECT * FROM ingredients WHERE id = ?', p.ingredientId);
    if (!g) throw new AppError('NOT_FOUND', 'This ingredient no longer exists.');
    if (Math.abs(p.counted - g.stock) < 0.001) return;
    moveStock(c, g.id, p.counted - g.stock, 'count', { reason: 'Stock count' });
    audit(c, 'stock count', `${g.name}: ${g.stock} to ${p.counted} ${g.unit}`);
  }),
  'stock.waste': write('cashier', obj({ ingredientId: opt(id), itemId: opt(id), qty: num(0.001, 1e9), reason: oneOf(...WASTE_REASONS) }), (c, p) => {
    if (p.ingredientId) { moveStock(c, p.ingredientId, -p.qty, 'waste', { reason: p.reason }); return; }
    const recipe = c.db.all<{ ingredient_id: number; qty: number }>('SELECT ingredient_id, qty FROM recipes WHERE item_id = ?', p.itemId);
    if (!recipe.length) throw new AppError('INPUT', 'This dish has no recipe yet, so its ingredients are unknown.');
    const name = c.db.get<{ name: string }>('SELECT name FROM items WHERE id = ?', p.itemId)?.name ?? '';
    for (const r of recipe) moveStock(c, r.ingredient_id, -r.qty * p.qty, 'waste', { reason: `${p.reason}: ${name}` });
  }),
  'stock.history': read('manager', obj({ ingredientId: opt(id), kind: opt(oneOf('waste', 'purchase', 'count')), from: opt(day), to: opt(day) }), (c, p) =>
    c.db.all<{ id: number; ingredient: string; unit: Unit; qty: number; value: number; kind: MoveKind; reason: string; at: number; day: string; staff: string | null; bill_no: string | null }>(`
      SELECT m.id, g.name AS ingredient, g.unit, m.qty, m.value, m.kind, m.reason, m.at, m.day, s.name AS staff, o.bill_no
      FROM stock_moves m JOIN ingredients g ON g.id = m.ingredient_id LEFT JOIN staff s ON s.id = m.staff_id LEFT JOIN orders o ON o.id = m.order_id
      WHERE (?1 IS NULL OR m.ingredient_id = ?1) AND (?2 IS NULL OR m.kind = ?2) AND (?3 IS NULL OR m.day >= ?3) AND (?4 IS NULL OR m.day <= ?4)
      ORDER BY m.id DESC LIMIT 300`, p.ingredientId, p.kind, p.from, p.to)),
  'stock.simple': read('cashier', none, (c) => ingredients(c).map((g) => ({ id: g.id, name: g.name, unit: g.unit }))),
};
