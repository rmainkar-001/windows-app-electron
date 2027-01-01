# Changelog

## Not released yet: customers and udhaar

**New**
- Customers with phone, group, GSTIN, limit, special prices and history.
- Udhaar: full or partial, with due date and limit. Receipts for payments, also by bank transfer.
- Account and statement for each customer: PDF, print and Excel.
- Overdue list, reminders, and udhaar on the Today screen, in reports and in Ask.

**Changed**
- A return of a bill that is not fully paid lowers the udhaar first.
- The letters RC cannot be used as a bill prefix.
- The second counter and the main PC must both have this version.
- New database layout (migration 4). It only adds, and a copy is made first.

## Returns and cash drawers

**New**
- Return items from a paid bill, with a credit note, exact refund and damaged goods.
- Cash drawer for each person: opening cash, cash in and out, count and difference.
- Returns in the daily report, GST report, profit and branch totals.

**Changed**
- A cancelled bill keeps its payment and gets a refund entry. If it is cancelled on a later day, the money shows as received on the first day and as given back on the later one.
- The letters CN cannot be used as a bill prefix.
- The second counter and the main PC must both have this version.
- New database layout (migration 3). It only adds, and a copy is made first.

## Not released yet: step 1 of the universal app

**New**
- New name: RozBill, with the app ID `com.rozbill.pos`. It installs as a new app. To move data, make a backup in the old app and restore it in the new one.
- 18 business types. Parts of the app can be switched on and off.
- Shop billing for barcode scanners, with loose goods by weight, held bills and keys.
- Products with barcodes, MRP, HSN, SKU and brand. Import from Excel (CSV).
- Sample shop with 60 days of sales.
- Long lists show 300 rows first.

**Changed**
- The app says "business" where it is not only for restaurants.
- The second counter and the main PC must both have this version.
- New database layout (migration 2). It only adds, and a copy is made first.

**Fixed**
- A second counter asked for its code again after a power cut.
- Cashiers could receive the cost of dishes.
- The restaurant service code was printed on bills for goods.
- The forecast made the app slow with many products.

## 1.0.0-staging.5
- Three choices at every start.

## Earlier staging versions
- Restaurant app, self-updating with rollback, second counter, branches, daily reports.
