import { AppError, bool, id, int, list, none, num, obj, oneOf, opt, str } from '../validate';
import { type Ctx, read, write } from '../method';
import type { Unit } from '../../shared/format';

export interface MenuItem {
  id: number; category_id: number; category: string; name: string; price: number; online_price: number | null; gst_bp: number;
  food: 'veg' | 'egg' | 'nonveg'; active: number;
  /** Ingredient cost in paise at today's average prices, or null without a recipe. */
  cost: number | null;
}
export const allItems = (c: Ctx, activeOnly = false, dishesOnly = false): MenuItem[] => c.db.all<MenuItem>(`
  SELECT i.*, k.name AS category,
    (SELECT CASE WHEN i.kind = 'product' THEN NULLIF(CAST(ROUND(SUM(r.qty * g.avg_cost)) AS INTEGER), 0) ELSE CAST(ROUND(SUM(r.qty * g.avg_cost)) AS INTEGER) END FROM recipes r JOIN ingredients g ON g.id = r.ingredient_id WHERE r.item_id = i.id) AS cost
  FROM items i JOIN categories k ON k.id = i.category_id WHERE ${activeOnly ? 'i.active = 1' : '1'}${dishesOnly ? " AND i.kind = 'dish'" : ''} ORDER BY k.sort, k.name, i.name`);

/** Selling price without tax, which is what a dish really earns. */
export const netPrice = (c: Ctx, i: { price: number; gst_bp: number }): number =>
  c.settings.gstScheme === 'regular' && c.settings.pricesIncludeTax ? Math.round((i.price * 10_000) / (10_000 + i.gst_bp)) : i.price;

const itemShape = { categoryId: id, name: str(80, 1), price: int(0, 1e8), onlinePrice: opt(int(0, 1e8)), gstBp: int(0, 4000), food: oneOf('veg', 'egg', 'nonveg'), active: bool };
const unique = (e: unknown, message: string): never => {
  if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', message);
  throw e;
};
function saveCategory(c: Ctx, categoryId: number | null, name: string): number {
  try {
    if (!categoryId) return c.db.run('INSERT INTO categories (name, sort) VALUES (?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories))', name);
    c.db.run('UPDATE categories SET name = ? WHERE id = ?', name, categoryId);
    return categoryId;
  } catch (e) { return unique(e, `A category called "${name}" already exists.`); }
}
/** Finds the category, or adds it. */
export const categoryId = (c: Ctx, name: string): number => c.db.get<{ id: number }>('SELECT id FROM categories WHERE name = ?', name)?.id ?? saveCategory(c, null, name);

export const menu = {
  'menu.list': read('cashier', none, (c) => ({
    categories: c.db.all<{ id: number; name: string }>('SELECT id, name FROM categories ORDER BY sort, name'),
    // What a dish costs is for managers.
    items: allItems(c, false, true).map((i) => (c.user.role === 'cashier' ? { ...i, cost: null } : i)),
  })),
  'menu.recipe': read('manager', obj({ itemId: id }), (c, p) => c.db.all<{ ingredient_id: number; name: string; unit: Unit; qty: number; avg_cost: number }>(
    'SELECT r.ingredient_id, g.name, g.unit, r.qty, g.avg_cost FROM recipes r JOIN ingredients g ON g.id = r.ingredient_id WHERE r.item_id = ? ORDER BY g.name', p.itemId)),
  'menu.saveCategory': write('manager', obj({ id: opt(id), name: str(40, 1) }), (c, p) => saveCategory(c, p.id, p.name)),
  'menu.deleteCategory': write('manager', obj({ id }), (c, p) => {
    if (c.db.get('SELECT 1 FROM items WHERE category_id = ?', p.id)) throw new AppError('CONFLICT', 'Move the dishes in this category first.');
    c.db.run('DELETE FROM categories WHERE id = ?', p.id);
  }),
  'menu.saveItem': write('manager', obj({
    id: opt(id), ...itemShape, recipe: list(obj({ ingredientId: id, qty: num(0.001, 1e6) }), 60),
  }), (c, p) => {
    let itemId = p.id;
    try {
      if (itemId) c.db.run('UPDATE items SET category_id=?, name=?, price=?, online_price=?, gst_bp=?, food=?, active=? WHERE id=? AND kind = \'dish\'', p.categoryId, p.name, p.price, p.onlinePrice, p.gstBp, p.food, p.active, itemId);
      else itemId = c.db.run('INSERT INTO items (category_id, name, price, online_price, gst_bp, food, active) VALUES (?,?,?,?,?,?,?)', p.categoryId, p.name, p.price, p.onlinePrice, p.gstBp, p.food, p.active);
    } catch (e) { unique(e, `A dish called "${p.name}" already exists.`); }
    c.db.run('DELETE FROM recipes WHERE item_id = ?', itemId);
    if (new Set(p.recipe.map((r) => r.ingredientId)).size !== p.recipe.length) throw new AppError('INPUT', 'The recipe lists the same ingredient twice.');
    for (const r of p.recipe) c.db.run('INSERT INTO recipes (item_id, ingredient_id, qty) VALUES (?, ?, ?)', itemId, r.ingredientId, r.qty);
    return itemId!;
  }),
  /** Adds new dishes and updates the price of existing ones, matched by name. */
  'menu.import': write('manager', obj({
    rows: list(obj({ category: str(40, 1), name: str(80, 1), price: int(0, 1e8), gstBp: int(0, 4000), food: oneOf('veg', 'egg', 'nonveg') }), 2000, 1),
  }), (c, p) => {
    let added = 0;
    for (const r of p.rows) {
      const category = categoryId(c, r.category);
      const old = c.db.get<{ id: number; kind: string }>('SELECT id, kind FROM items WHERE name = ?', r.name);
      if (old && old.kind !== 'dish') throw new AppError('CONFLICT', `"${r.name}" is already a shop product. Nothing was imported.`);
      if (old) c.db.run('UPDATE items SET category_id=?, price=?, gst_bp=?, food=?, active=1 WHERE id=?', category, r.price, r.gstBp, r.food, old.id);
      else { c.db.run('INSERT INTO items (category_id, name, price, gst_bp, food) VALUES (?,?,?,?,?)', category, r.name, r.price, r.gstBp, r.food); added++; }
    }
    return { added, updated: p.rows.length - added };
  }),
};
