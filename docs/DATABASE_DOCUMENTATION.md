# Database

SQLite, one file on the main PC. The exact layout is `src/core/schema.ts`.

| Group | Tables |
| --- | --- |
| Setup | `settings`, `tables` |
| People | `staff`, `attendance`, `shifts` |
| What is sold | `categories`, `items`, `item_barcodes`, `recipes` |
| Stock | `ingredients` (every stock record, also shop products), `stock_moves` |
| Buying | `suppliers`, `rates`, `purchases`, `purchase_lines` |
| Selling | `orders`, `order_lines`, `order_taxes`, `payments` |
| Goods and money back | `returns`, `return_lines`, `refunds` |
| Cash drawers | `cash_sessions`, `cash_moves` |
| Money out, reports, history | `expenses`, `daily_reports`, `audit` |

## Migration 2 (new)

It only adds. No old column, table or value changes.

| Table | Added |
| --- | --- |
| `items` | `kind`, `stock_id`, `sell_by`, `mrp`, `hsn`, `sku`, `brand` |
| `item_barcodes` | New table. One product can have several barcodes, and a barcode belongs to one product |
| `order_lines` | `weight`, `rate`, `hsn` |
| `orders` | `workflow`. Old orders become `restaurant` |

Before the change the app saves `before-upgrade-v1.db` next to the data. If an update is rolled back, the old version continues with that copy.

## Migration 3 (new)

It only adds: `returns`, `return_lines`, `refunds`, `cash_sessions`, `cash_moves`, and the column `payments.session_id`. Bills and payments that exist stay as they are.

- A return never changes its bill. `return_lines` points to the line that was sold.
- Rows in `refunds` are only added. A cancelled bill now keeps its payment and gets a refund row. Before, the payment row was deleted.
- One open drawer per person is enforced by a unique index.

## Rules

- Money columns are whole paise. GST is in hundredths of a percent (`500` = 5%).
- Stock is g, ml or pieces. Costs are paise per g, ml or piece.
- `day` is the business day, which can end after midnight.
- Bill numbers run without gaps. Cancelled bills stay in the list.
- Append to `MIGRATIONS`. Never edit a released entry.
