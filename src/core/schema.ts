/** Append only. Never edit an entry that has been released: installed apps have already run it. */
export const MIGRATIONS: string[] = [`
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

CREATE TABLE staff (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', job TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','staff')), pin_hash TEXT,
  monthly_pay INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL) STRICT;
CREATE TABLE attendance (
  id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id), day TEXT NOT NULL,
  in_at INTEGER NOT NULL, out_at INTEGER, CHECK (out_at IS NULL OR out_at >= in_at)) STRICT;
CREATE INDEX attendance_day ON attendance(day);
CREATE UNIQUE INDEX attendance_open ON attendance(staff_id) WHERE out_at IS NULL;
CREATE TABLE shifts (
  staff_id INTEGER NOT NULL REFERENCES staff(id), day TEXT NOT NULL, start_min INTEGER NOT NULL, end_min INTEGER NOT NULL,
  PRIMARY KEY (staff_id, day)) STRICT;

CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, sort INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE items (
  id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id), name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  price INTEGER NOT NULL, online_price INTEGER, gst_bp INTEGER NOT NULL DEFAULT 500,
  food TEXT NOT NULL DEFAULT 'veg' CHECK (food IN ('veg','egg','nonveg')), active INTEGER NOT NULL DEFAULT 1) STRICT;

CREATE TABLE ingredients (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, unit TEXT NOT NULL CHECK (unit IN ('g','ml','pcs')),
  stock REAL NOT NULL DEFAULT 0, avg_cost REAL NOT NULL DEFAULT 0, min_stock REAL NOT NULL DEFAULT 0,
  shelf_days INTEGER, active INTEGER NOT NULL DEFAULT 1) STRICT;
CREATE TABLE recipes (
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL CHECK (qty > 0), PRIMARY KEY (item_id, ingredient_id)) STRICT;
CREATE TABLE stock_moves (
  id INTEGER PRIMARY KEY, ingredient_id INTEGER NOT NULL REFERENCES ingredients(id), qty REAL NOT NULL, value REAL NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opening','purchase','sale','return','waste','count')),
  order_id INTEGER, purchase_id INTEGER, reason TEXT NOT NULL DEFAULT '', expiry TEXT,
  at INTEGER NOT NULL, day TEXT NOT NULL, staff_id INTEGER REFERENCES staff(id)) STRICT;
CREATE INDEX moves_ingredient ON stock_moves(ingredient_id, id);
CREATE INDEX moves_day ON stock_moves(day, kind);
CREATE INDEX moves_order ON stock_moves(order_id) WHERE order_id IS NOT NULL;

CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT NOT NULL DEFAULT '', gstin TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '', lead_days INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1) STRICT;
CREATE TABLE rates (
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  pack_qty REAL NOT NULL CHECK (pack_qty > 0), price INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (supplier_id, ingredient_id)) STRICT;
CREATE TABLE purchases (
  id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  status TEXT NOT NULL CHECK (status IN ('draft','ordered','received','cancelled')), invoice_no TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, ordered_day TEXT, received_day TEXT, total INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE purchase_lines (
  id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id), pack_qty REAL NOT NULL, packs REAL NOT NULL, price INTEGER NOT NULL,
  received_packs REAL, received_price INTEGER, expiry TEXT) STRICT;
CREATE INDEX purchase_lines_purchase ON purchase_lines(purchase_id);

CREATE TABLE tables (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1) STRICT;
CREATE TABLE orders (
  id INTEGER PRIMARY KEY, channel TEXT NOT NULL CHECK (channel IN ('dinein','takeaway','delivery','swiggy','zomato')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','billed','paid','void','discarded')),
  table_id INTEGER REFERENCES tables(id), customer_name TEXT NOT NULL DEFAULT '', customer_phone TEXT NOT NULL DEFAULT '',
  customer_address TEXT NOT NULL DEFAULT '', customer_gstin TEXT NOT NULL DEFAULT '', platform_ref TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL DEFAULT 'amount' CHECK (discount_type IN ('amount','percent')), discount_value INTEGER NOT NULL DEFAULT 0,
  discount_by INTEGER REFERENCES staff(id),
  series TEXT, fy TEXT, bill_seq INTEGER, bill_no TEXT UNIQUE, day TEXT, tax_mode TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0, discount INTEGER NOT NULL DEFAULT 0, taxable INTEGER NOT NULL DEFAULT 0,
  cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, round_off INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
  food_cost INTEGER NOT NULL DEFAULT 0, commission INTEGER NOT NULL DEFAULT 0,
  opened_at INTEGER NOT NULL, billed_at INTEGER, paid_at INTEGER, opened_by INTEGER REFERENCES staff(id), billed_by INTEGER REFERENCES staff(id),
  void_reason TEXT NOT NULL DEFAULT '', UNIQUE (series, fy, bill_seq)) STRICT;
CREATE UNIQUE INDEX orders_table ON orders(table_id) WHERE status = 'open' AND table_id IS NOT NULL;
CREATE INDEX orders_day ON orders(day, status);
CREATE INDEX orders_status ON orders(status);
CREATE TABLE order_lines (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, item_id INTEGER NOT NULL REFERENCES items(id),
  name TEXT NOT NULL, price INTEGER NOT NULL, gst_bp INTEGER NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0), note TEXT NOT NULL DEFAULT '',
  sent_qty INTEGER NOT NULL DEFAULT 0, taxable INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE INDEX order_lines_order ON order_lines(order_id);
CREATE INDEX order_lines_item ON order_lines(item_id);
CREATE TABLE order_taxes (
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, gst_bp INTEGER NOT NULL, taxable INTEGER NOT NULL,
  cgst INTEGER NOT NULL, sgst INTEGER NOT NULL, PRIMARY KEY (order_id, gst_bp)) STRICT;
CREATE TABLE payments (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), method TEXT NOT NULL CHECK (method IN ('cash','upi','card','platform')),
  amount INTEGER NOT NULL, at INTEGER NOT NULL, day TEXT NOT NULL, staff_id INTEGER REFERENCES staff(id)) STRICT;
CREATE INDEX payments_order ON payments(order_id);
CREATE INDEX payments_day ON payments(day);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY, day TEXT NOT NULL, category TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '',
  staff_id INTEGER REFERENCES staff(id), at INTEGER NOT NULL) STRICT;
CREATE INDEX expenses_day ON expenses(day);
CREATE TABLE daily_reports (day TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;
CREATE TABLE audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, staff_id INTEGER, action TEXT NOT NULL, detail TEXT NOT NULL) STRICT;
`, `
-- 2: shop products. An item can be sold as a product that is linked to one stock record.
ALTER TABLE items ADD COLUMN kind TEXT NOT NULL DEFAULT 'dish' CHECK (kind IN ('dish','product','service'));
ALTER TABLE items ADD COLUMN stock_id INTEGER REFERENCES ingredients(id);
ALTER TABLE items ADD COLUMN sell_by TEXT NOT NULL DEFAULT 'piece' CHECK (sell_by IN ('piece','weight'));
ALTER TABLE items ADD COLUMN mrp INTEGER;
ALTER TABLE items ADD COLUMN hsn TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN sku TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN brand TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX items_sku ON items(sku COLLATE NOCASE) WHERE sku <> '';
CREATE UNIQUE INDEX items_stock ON items(stock_id) WHERE stock_id IS NOT NULL;
CREATE TABLE item_barcodes (barcode TEXT PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE) STRICT;
CREATE INDEX item_barcodes_item ON item_barcodes(item_id);
-- Loose goods: one line has the weight in g or ml and the price per kg or litre. price = rate x weight.
ALTER TABLE order_lines ADD COLUMN weight REAL CHECK (weight IS NULL OR weight > 0);
ALTER TABLE order_lines ADD COLUMN rate INTEGER;
ALTER TABLE order_lines ADD COLUMN hsn TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN workflow TEXT NOT NULL DEFAULT 'restaurant' CHECK (workflow IN ('restaurant','shop'));
`, `
-- 3: returns, refunds and cash drawers. Bills and payments that exist are not changed.
CREATE TABLE cash_sessions (
  id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id), day TEXT NOT NULL, opened_at INTEGER NOT NULL, opening INTEGER NOT NULL CHECK (opening >= 0),
  closed_at INTEGER, closed_by INTEGER REFERENCES staff(id), expected INTEGER, counted INTEGER, note TEXT NOT NULL DEFAULT '') STRICT;
CREATE UNIQUE INDEX cash_open ON cash_sessions(staff_id) WHERE closed_at IS NULL;
CREATE INDEX cash_day ON cash_sessions(day);
CREATE TABLE cash_moves (
  id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES cash_sessions(id), kind TEXT NOT NULL CHECK (kind IN ('in','out')),
  amount INTEGER NOT NULL CHECK (amount > 0), reason TEXT NOT NULL, at INTEGER NOT NULL, staff_id INTEGER REFERENCES staff(id)) STRICT;
CREATE INDEX cash_moves_session ON cash_moves(session_id);
ALTER TABLE payments ADD COLUMN session_id INTEGER REFERENCES cash_sessions(id);
CREATE INDEX payments_session ON payments(session_id) WHERE session_id IS NOT NULL;
CREATE TABLE returns (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), series TEXT NOT NULL, fy TEXT NOT NULL, seq INTEGER NOT NULL, no TEXT NOT NULL UNIQUE,
  day TEXT NOT NULL, at INTEGER NOT NULL, staff_id INTEGER REFERENCES staff(id), reason TEXT NOT NULL,
  taxable INTEGER NOT NULL, cgst INTEGER NOT NULL, sgst INTEGER NOT NULL, round_off INTEGER NOT NULL, total INTEGER NOT NULL CHECK (total >= 0), cost INTEGER NOT NULL,
  UNIQUE (series, fy, seq)) STRICT;
CREATE INDEX returns_order ON returns(order_id);
CREATE INDEX returns_day ON returns(day);
CREATE TABLE return_lines (
  id INTEGER PRIMARY KEY, return_id INTEGER NOT NULL REFERENCES returns(id), order_line_id INTEGER NOT NULL REFERENCES order_lines(id), item_id INTEGER NOT NULL REFERENCES items(id),
  qty INTEGER NOT NULL CHECK (qty > 0), units REAL NOT NULL, gst_bp INTEGER NOT NULL, taxable INTEGER NOT NULL, cgst INTEGER NOT NULL, sgst INTEGER NOT NULL,
  cost INTEGER NOT NULL, damaged INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE INDEX return_lines_return ON return_lines(return_id);
CREATE INDEX return_lines_line ON return_lines(order_line_id);
-- Money given back, for a return or a cancelled bill. Rows are only added.
CREATE TABLE refunds (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), return_id INTEGER REFERENCES returns(id), method TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0), at INTEGER NOT NULL, day TEXT NOT NULL, staff_id INTEGER REFERENCES staff(id), session_id INTEGER REFERENCES cash_sessions(id)) STRICT;
CREATE INDEX refunds_order ON refunds(order_id);
CREATE INDEX refunds_day ON refunds(day);
CREATE INDEX refunds_session ON refunds(session_id) WHERE session_id IS NOT NULL;
`, `
-- 4: customers and udhaar. Old bills keep the name that was typed, and belong to no account.
CREATE TABLE customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', gstin TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'person', grp TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', credit_limit INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  next_follow_up TEXT, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL) STRICT;
CREATE UNIQUE INDEX customers_phone ON customers(phone) WHERE phone <> '';
CREATE INDEX customers_name ON customers(name);
CREATE TABLE customer_prices (
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  price INTEGER NOT NULL CHECK (price > 0), PRIMARY KEY (customer_id, item_id)) STRICT;
CREATE TABLE customer_follow_ups (
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE, note TEXT NOT NULL, next_day TEXT,
  day TEXT NOT NULL, at INTEGER NOT NULL, staff_id INTEGER REFERENCES staff(id)) STRICT;
CREATE INDEX follow_ups_customer ON customer_follow_ups(customer_id);
-- Opening balances and corrections. Above zero: the customer owes more.
CREATE TABLE customer_entries (
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), kind TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount <> 0),
  note TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL, staff_id INTEGER REFERENCES staff(id)) STRICT;
CREATE INDEX customer_entries_customer ON customer_entries(customer_id);
-- Money received later for udhaar. Below zero: a cancelled receipt or money paid out. Rows are only added.
CREATE TABLE collections (
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), series TEXT NOT NULL, fy TEXT NOT NULL, seq INTEGER NOT NULL, no TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL CHECK (amount <> 0), method TEXT NOT NULL, reference TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, at INTEGER NOT NULL,
  staff_id INTEGER REFERENCES staff(id), session_id INTEGER REFERENCES cash_sessions(id), reverses INTEGER UNIQUE REFERENCES collections(id), balance INTEGER NOT NULL,
  UNIQUE (series, fy, seq)) STRICT;
CREATE INDEX collections_customer ON collections(customer_id);
CREATE INDEX collections_day ON collections(day);
CREATE INDEX collections_session ON collections(session_id) WHERE session_id IS NOT NULL;
ALTER TABLE orders ADD COLUMN customer_id INTEGER REFERENCES customers(id);
ALTER TABLE orders ADD COLUMN credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0);
ALTER TABLE orders ADD COLUMN due_day TEXT;
ALTER TABLE orders ADD COLUMN void_at INTEGER;
ALTER TABLE orders ADD COLUMN void_day TEXT;
CREATE INDEX orders_customer ON orders(customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX orders_credit ON orders(customer_id) WHERE credit > 0;
`];
