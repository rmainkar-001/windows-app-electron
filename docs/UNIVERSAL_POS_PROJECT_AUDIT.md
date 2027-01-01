# Universal POS project audit

1 January 2027, after customers and udhaar were added. Based on the code and on test runs, not on what the screens look like.

- **COMPLETE:** built and covered by tests that passed on Linux. It does not mean proven in a real shop.
- **PARTIALLY COMPLETE:** works, but parts of the request are missing.
- **MISSING:** nothing is built.
- **BROKEN:** known not to work.
- **NEEDS VERIFICATION:** built, but it needs real Windows, a real device, or an expert to prove it.

Nothing is known to be BROKEN today. One item was broken on real Windows at the last check and has a fix that is not confirmed yet (second counter, see below).

## Core

| Module | Status | What is missing or must be checked |
| --- | --- | --- |
| Architecture, secure IPC | COMPLETE | |
| Database and migrations | COMPLETE | Migration 4. A copy is made before each upgrade |
| Sign-in with PIN | COMPLETE | |
| Roles | PARTIALLY COMPLETE | Owner, manager, cashier. No custom roles, accountant or stock manager |
| Business setup | PARTIALLY COMPLETE | Type, name, GST and owner at the start; numbering, printers and the rest in Settings. Only rupees. Payment methods cannot be chosen |
| Modules on and off | COMPLETE | Closed in the core too |
| Organizations | MISSING | One business per data file |
| History of actions | COMPLETE | The owner can edit the data file itself, as it is not encrypted |

## Billing and money

| Module | Status | What is missing or must be checked |
| --- | --- | --- |
| Restaurant billing | COMPLETE | |
| Shop billing with barcode, SKU, weight | NEEDS VERIFICATION | No real scanner was tested. No labels from weighing scales |
| Hold and resume, cancel, reprint | COMPLETE | |
| Discount on the bill | COMPLETE | |
| Discount on one item, coupons | MISSING | Next step |
| CGST and SGST | NEEDS VERIFICATION | An accountant must check rates, bill and credit note |
| IGST, e-invoice, e-way bill | MISSING | |
| Cash, UPI, card, split payment | COMPLETE | UPI and card are notes by the cashier, not confirmed by a bank |
| Credit sale and partial payment | COMPLETE | New |
| Bank transfer | PARTIALLY COMPLETE | For udhaar payments, not at the billing counter |
| Advance payment, wallet | MISSING | |
| Returns and refunds | COMPLETE | New. Loose goods come back as one whole weighing. Swiggy and Zomato refunds stay in their apps |
| Exchange | PARTIALLY COMPLETE | Done as a return and a new bill, not in one step |
| Cash drawers | COMPLETE | New. One drawer per person, not per PC |
| Payment gateway | MISSING | Needs a partner |
| Receipt and kitchen printing | NEEDS VERIFICATION | Never tested with a real printer |
| Barcode label printing | MISSING | |

## Products and stock

| Module | Status | What is missing or must be checked |
| --- | --- | --- |
| Products, categories, brand, SKU, several barcodes, MRP, GST, HSN | COMPLETE | |
| Import from CSV | COMPLETE | No export of the product list |
| Sizes, colours, models, bundles, images | MISSING | |
| Customer prices | COMPLETE | New. One special price per product and customer |
| Retail and wholesale price lists | MISSING | |
| Serial number, IMEI, warranty | MISSING | |
| Batches and expiry | PARTIALLY COMPLETE | An expiry date per purchase and warnings. No choice of batch when selling |
| Stock in, out, count, wastage, history, value | COMPLETE | |
| Low-stock warning | COMPLETE | |
| Warehouses, transfers, reserved stock | MISSING | |

## Buying and customers

| Module | Status | What is missing or must be checked |
| --- | --- | --- |
| Suppliers, orders, price comparison, suggestions | COMPLETE | |
| Goods received | PARTIALLY COMPLETE | Less than ordered can be received, but the rest cannot follow on the same order |
| Purchase returns, supplier payments and dues | MISSING | |
| Customer list, groups, history | COMPLETE | New. A group is only a label, without own prices |
| Udhaar, limits, due dates, overdue | COMPLETE | New |
| Collecting payments, receipts, ledger | COMPLETE | New |
| Statements as PDF, print, CSV | NEEDS VERIFICATION | The layout and the numbers are tested. Saving and printing through the Windows dialogs were not |
| Reminders | COMPLETE | Inside the app. No SMS or WhatsApp |

## Industries

| Type | Status | What is missing |
| --- | --- | --- |
| Restaurant | COMPLETE | Swiggy and Zomato orders are entered by hand |
| Cafe, bakery | COMPLETE | |
| Supermarket, grocery, general, retail | PARTIALLY COMPLETE | Batches, scale labels |
| Clothing | PARTIALLY COMPLETE | Sizes, colours, labels |
| Electronics, mobile | PARTIALLY COMPLETE | Serial numbers, IMEI, warranty, repairs |
| Furniture, automobile | PARTIALLY COMPLETE | Quotations, advances, delivery, installation |
| Hardware, wholesale, distribution | PARTIALLY COMPLETE | Price lists, challans, IGST |
| Service centre | PARTIALLY COMPLETE | Only the sale of parts. No job cards |

## Counters, branches, analysis

| Module | Status | What is missing or must be checked |
| --- | --- | --- |
| Second billing counter | NEEDS VERIFICATION | Passes on Linux. On real Windows the reconnect test failed before the last fix |
| Protection against double requests | COMPLETE | |
| Billing on a counter while the main PC is off | MISSING | It stops until the main PC is back |
| Branch comparison | COMPLETE | Daily totals through a shared folder |
| Branch stock, prices, central server | MISSING | |
| Sales, profit, cost and wastage analysis | COMPLETE | Operational figures, not statutory accounts |
| Forecast and purchase suggestions | COMPLETE | The forecast counts what was sold and does not take off returns |
| Questions | PARTIALLY COMPLETE | Fixed kinds of questions. English, with some Hindi and Marathi words. No language model |
| Customer analysis, cash flow, document reading | MISSING | |

## Reports

| Module | Status | What is missing or must be checked |
| --- | --- | --- |
| Daily, product, category, stock, GST, expenses, returns | COMPLETE | PDF for the daily report, CSV for the others |
| Cash difference per person | COMPLETE | New |
| Customer and outstanding reports | COMPLETE | New |
| Supplier and purchase reports | PARTIALLY COMPLETE | Totals in the supplier list |

## Windows and safety

| Module | Status | What is missing or must be checked |
| --- | --- | --- |
| Installer, shortcuts, uninstall | NEEDS VERIFICATION | Earlier test versions ran on a real PC. This one did not yet |
| One running copy of the app | COMPLETE | |
| Signed updates and rollback | COMPLETE | |
| Code signing | MISSING | Needs a certificate |
| Backup and restore | COMPLETE | Not encrypted |
| Encrypted data | MISSING | |
| Work offline | COMPLETE | |

## Most important next

1. Green CI on real Windows, a real printer, a real scanner, and an accountant's check.
2. Discount on one item.
3. Batches, serial numbers and sizes, supplier dues, IGST.
