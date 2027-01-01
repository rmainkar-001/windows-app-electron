import type { Unit } from '../../shared/format';
import { audit, type Ctx, needs, read, write } from '../method';
import { AppError, bool, id, int, list, num, obj, oneOf, opt, type Parser, str } from '../validate';
import { categoryId } from './menu';
import { addLine, openShopSale, type OrderView, viewOrder } from './orders';
import { moveStock } from './stock';

/**
 * A product is an item that is sold, linked to one stock record with a "recipe" of one unit.
 * Billing, GST, purchases, suppliers, wastage, forecasts and profit therefore work for shops
 * with the same code as for restaurants. Loose goods are priced per kg or litre.
 */
export interface Product {
  id: number; name: string; category: string; price: number; mrp: number | null; gst_bp: number; hsn: string; sku: string; brand: string;
  sell_by: 'piece' | 'weight'; unit: Unit; stock: number; min_stock: number; active: number; barcode: string | null;
}
const COLUMNS = `i.id, i.name, k.name AS category, i.price, i.mrp, i.gst_bp, i.hsn, i.sku, i.brand, i.sell_by, g.unit, g.stock, g.min_stock, i.active,
  (SELECT barcode FROM item_barcodes b WHERE b.item_id = i.id ORDER BY rowid LIMIT 1) AS barcode`;
const FROM = "FROM items i JOIN categories k ON k.id = i.category_id JOIN ingredients g ON g.id = i.stock_id WHERE i.kind = 'product'";

const barcode: Parser<string> = (v, n) => {
  const s = str(48, 3)(v, n);
  if (!/^[\x21-\x7e]+$/.test(s)) throw new AppError('INPUT', 'A barcode has only letters, numbers and signs, without spaces.');
  return s;
};
const hsn: Parser<string> = (v, n) => {
  const s = str(8)(v, n);
  if (s && !/^(\d{2}|\d{4}|\d{6}|\d{8})$/.test(s)) throw new AppError('INPUT', 'An HSN code has 4, 6 or 8 numbers.');
  return s;
};
const shape = {
  name: str(80, 1), category: str(40, 1), price: int(0, 1e9), mrp: opt(int(1, 1e9)), gstBp: int(0, 4000), hsn, sku: str(40), brand: str(40),
  unit: oneOf('pcs', 'g', 'ml'), barcodes: list(barcode, 20), minStock: num(0, 1e9), shelfDays: opt(int(1, 3650)), active: bool,
  /** Only used for a new product. Cost is in paise per g, ml or piece. */
  openingQty: num(0, 1e9), unitCost: num(0, 1e9),
};
const product = obj({ id: opt(id), ...shape });
type Input = ReturnType<typeof product>;

/** Selling above the printed MRP is not allowed in India. MRP includes all taxes. */
export function checkMrp(c: Ctx, p: { name: string; price: number; mrp: number | null; gstBp: number }): void {
  if (!p.mrp) return;
  const withTax = c.settings.gstScheme === 'regular' && !c.settings.pricesIncludeTax ? Math.round((p.price * (10_000 + p.gstBp)) / 10_000) : p.price;
  if (withTax > p.mrp) throw new AppError('INPUT', `${p.name}: the price with GST is higher than the MRP.`);
}
const sameName = (e: unknown, name: string): never => {
  const s = String(e);
  if (s.includes('UNIQUE') && s.includes('sku')) throw new AppError('CONFLICT', `${name}: another product already has this SKU.`);
  if (s.includes('UNIQUE')) throw new AppError('CONFLICT', `"${name}" already exists as a product or stock item.`);
  throw e;
};

function save(c: Ctx, p: Input): number {
  checkMrp(c, p);
  const category = categoryId(c, p.category);
  const sellBy = p.unit === 'pcs' ? 'piece' : 'weight';
  let itemId = p.id;
  try {
    if (itemId) {
      const old = c.db.get<{ stock_id: number; price: number; unit: Unit }>("SELECT i.stock_id, i.price, g.unit FROM items i JOIN ingredients g ON g.id = i.stock_id WHERE i.id = ? AND i.kind = 'product'", itemId);
      if (!old) throw new AppError('NOT_FOUND', 'This product no longer exists.');
      if (old.unit !== p.unit && c.db.get('SELECT 1 FROM stock_moves WHERE ingredient_id = ?', old.stock_id)) throw new AppError('CONFLICT', 'The unit cannot change after stock has been recorded. Add a new product instead.');
      c.db.run('UPDATE ingredients SET name=?, unit=?, min_stock=?, shelf_days=?, active=? WHERE id=?', p.name, p.unit, p.minStock, p.shelfDays, p.active, old.stock_id);
      c.db.run('UPDATE items SET category_id=?, name=?, price=?, mrp=?, gst_bp=?, hsn=?, sku=?, brand=?, sell_by=?, active=? WHERE id=?', category, p.name, p.price, p.mrp, p.gstBp, p.hsn, p.sku, p.brand, sellBy, p.active, itemId);
      c.db.run('UPDATE recipes SET qty = ? WHERE item_id = ?', sellBy === 'piece' ? 1 : 1000, itemId);
      if (old.price !== p.price) audit(c, 'price changed', `${p.name}: ${(old.price / 100).toFixed(2)} to ${(p.price / 100).toFixed(2)}`);
    } else {
      const stockId = c.db.run('INSERT INTO ingredients (name, unit, min_stock, shelf_days, avg_cost) VALUES (?,?,?,?,?)', p.name, p.unit, p.minStock, p.shelfDays, p.unitCost);
      itemId = c.db.run("INSERT INTO items (category_id, name, price, mrp, gst_bp, hsn, sku, brand, sell_by, active, kind, stock_id) VALUES (?,?,?,?,?,?,?,?,?,?,'product',?)", category, p.name, p.price, p.mrp, p.gstBp, p.hsn, p.sku, p.brand, sellBy, p.active, stockId);
      c.db.run('INSERT INTO recipes (item_id, ingredient_id, qty) VALUES (?,?,?)', itemId, stockId, sellBy === 'piece' ? 1 : 1000);
      if (p.openingQty > 0) moveStock(c, stockId, p.openingQty, 'opening', { unitCost: p.unitCost });
    }
  } catch (e) { sameName(e, p.name); }
  c.db.run('DELETE FROM item_barcodes WHERE item_id = ?', itemId);
  for (const b of new Set(p.barcodes)) {
    const used = c.db.get<{ name: string }>('SELECT i.name FROM item_barcodes b JOIN items i ON i.id = b.item_id WHERE b.barcode = ?', b);
    if (used) throw new AppError('CONFLICT', `Barcode ${b} already belongs to ${used.name}.`);
    c.db.run('INSERT INTO item_barcodes (barcode, item_id) VALUES (?, ?)', b, itemId);
  }
  return itemId!;
}

const byCode = (c: Ctx, code: string): number | undefined =>
  c.db.get<{ id: number }>('SELECT item_id AS id FROM item_barcodes WHERE barcode = ?', code)?.id
  ?? c.db.get<{ id: number }>("SELECT id FROM items WHERE kind = 'product' AND sku <> '' AND sku = ? COLLATE NOCASE", code)?.id;

export const products = {
  /** Answers from the database page by page, so a catalogue of many thousands stays fast. */
  'products.search': read('cashier', obj({ text: str(80), category: str(40), inactive: bool, offset: int(0) }), (c, p) => {
    needs(c, 'shop');
    const words = p.text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    const where = [p.inactive ? '' : ' AND i.active = 1', p.category ? ' AND k.name = ?' : '',
      ...words.map(() => " AND (instr(lower(i.name || ' ' || i.brand || ' ' || i.sku), ?) > 0 OR i.id IN (SELECT item_id FROM item_barcodes WHERE barcode = ?))")].join('');
    const args = [...(p.category ? [p.category] : []), ...words.flatMap((w) => [w, w])];
    return {
      total: c.db.value(`SELECT COUNT(*) ${FROM}${where}`, ...args),
      rows: c.db.all<Product>(`SELECT ${COLUMNS} ${FROM}${where} ORDER BY i.name LIMIT 60 OFFSET ?`, ...args, p.offset),
    };
  }),
  'products.categories': read('cashier', obj({}), (c) => c.db.all<{ name: string }>("SELECT DISTINCT k.name FROM categories k JOIN items i ON i.category_id = k.id WHERE i.kind = 'product' AND i.active = 1 ORDER BY k.name").map((k) => k.name)),
  'products.get': read('manager', obj({ id }), (c, p) => {
    const x = c.db.get<Product & { avg_cost: number; shelf_days: number | null }>(`SELECT ${COLUMNS}, g.avg_cost, g.shelf_days ${FROM} AND i.id = ?`, p.id);
    if (!x) throw new AppError('NOT_FOUND', 'This product no longer exists.');
    return { ...x, barcodes: c.db.all<{ barcode: string }>('SELECT barcode FROM item_barcodes WHERE item_id = ? ORDER BY rowid', p.id).map((b) => b.barcode) };
  }),
  'products.save': write('manager', product, (c, p) => { needs(c, 'shop'); return save(c, p); }),
  /** All rows or none. Known products (same barcode, SKU or name) get the new details; their stock is not touched. */
  'products.import': write('manager', obj({ rows: list(obj(shape), 20_000, 1) }), (c, p) => {
    needs(c, 'shop');
    let added = 0;
    p.rows.forEach((r, i) => {
      try {
        const known = r.barcodes.map((b) => byCode(c, b)).find(Boolean) ?? (r.sku ? byCode(c, r.sku) : undefined) ?? c.db.get<{ id: number }>("SELECT id FROM items WHERE kind = 'product' AND name = ?", r.name)?.id ?? null;
        const old = known ? c.db.get<{ min_stock: number; shelf_days: number | null }>('SELECT g.min_stock, g.shelf_days FROM items i JOIN ingredients g ON g.id = i.stock_id WHERE i.id = ?', known) : null;
        const codes = known ? c.db.all<{ barcode: string }>('SELECT barcode FROM item_barcodes WHERE item_id = ? ORDER BY rowid', known).map((b) => b.barcode) : [];
        save(c, { ...r, id: known, minStock: r.minStock || old?.min_stock || 0, shelfDays: r.shelfDays ?? old?.shelf_days ?? null, barcodes: [...new Set([...codes, ...r.barcodes])] });
        if (!known) added++;
      } catch (e) {
        if (e instanceof AppError) throw new AppError(e.code, `Row ${i + 2}: ${e.message} Nothing was imported.`);
        throw e;
      }
    });
    audit(c, 'products imported', `${added} added, ${p.rows.length - added} updated`);
    return { added, updated: p.rows.length - added };
  }),

  /**
   * Scanning or choosing a product. Starts the sale with the first product, so an empty screen leaves
   * nothing behind. Loose goods without a weight are not added: the answer asks for the weight.
   */
  'shop.add': write('cashier', obj({ orderId: opt(id), code: opt(str(48)), itemId: opt(id), qty: int(1, 9999), weight: opt(num(1, 1e7)) }), (c, p): { order: OrderView | null; ask: { id: number; name: string; price: number; unit: Unit } | null; warning: string | null } => {
    needs(c, 'shop');
    const found = p.itemId ?? (p.code ? byCode(c, p.code) : undefined);
    if (!found) throw new AppError('NOT_FOUND', p.code ? `No product has the code ${p.code}.` : 'Choose a product.');
    const x = c.db.get<Product>(`SELECT ${COLUMNS} ${FROM} AND i.id = ?`, found);
    if (!x) throw new AppError('NOT_FOUND', 'This product no longer exists.');
    if (!x.active) throw new AppError('CONFLICT', `${x.name} is not on sale.`);
    if (x.sell_by === 'weight' && p.weight === null) return { order: p.orderId ? viewOrder(c, p.orderId) : null, ask: { id: x.id, name: x.name, price: x.price, unit: x.unit }, warning: null };
    const orderId = p.orderId ?? openShopSale(c);
    addLine(c, orderId, x.id, p.qty, p.weight);
    const order = viewOrder(c, orderId);
    const used = order.lines.filter((l) => l.item_id === x.id).reduce((s, l) => s + l.qty * (l.weight ?? 1), 0);
    return { order, ask: null, warning: used > x.stock ? `${x.name}: the app shows only ${Math.max(x.stock, 0) / (x.unit === 'pcs' ? 1 : 1000)} ${x.unit === 'pcs' ? 'pcs' : x.unit === 'g' ? 'kg' : 'l'} in stock.` : null };
  }),
};
