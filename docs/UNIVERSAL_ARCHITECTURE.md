# One app for many businesses

## The idea

There is one app, one database layout and one core. A business type only decides **which parts are switched on** and which words are used. There are no separate apps and no copied tables.

```mermaid
flowchart TD
  T[Business type] --> M[Parts that are on]
  M --> R[Restaurant billing]
  M --> S[Shop billing]
  R --> O[Bills, GST, payments]
  S --> O
  O --> K[Stock moves]
  P[Purchases and suppliers] --> K
  K --> A[Profit, forecast, Ask, reports]
  O --> A
```

## Three layers

| Layer | Where | Today |
| --- | --- | --- |
| 1. Business core | `src/core/modules` | Staff, products, stock, purchases, sales, payments, returns, cash, reports, history |
| 2. Industries | Modules in `src/shared/business.ts` | Restaurant and shop |
| 3. Analysis | `src/core/analytics` | Statistics and fixed questions. It reads the core and never writes |

## Rules

1. All rules are in `src/core`. Screens only show things. A part that is off is refused in the core too, not just hidden.
2. Every call passes `Service.handle`: login, role, input check, then one database transaction. It succeeds completely or changes nothing.
3. Money is whole paise. Stock is g, ml or pieces.
4. A released database migration never changes. New needs get a new migration, and a copy of the data is made first.
5. Restaurant calculations stay as they are. Tests protect them.
6. Billing never depends on the internet, on analysis or on AI.
7. Only the main PC opens the data file. Other counters ask the main PC.

## How a shop product uses the existing tables

A product is one row in `items`, one linked row in `ingredients` (its stock) and one `recipes` row that connects them. So GST, purchases, suppliers, wastage, profit and forecast work for shops with the same code.

| | Restaurant dish | Shop product |
| --- | --- | --- |
| `items.kind` | `dish` | `product` |
| Stock goes down by | its recipe | itself: 1 piece, or the weight |
| Found by | tapping | barcode, SKU, name |
| Sale | `workflow = 'restaurant'` | `workflow = 'shop'` |

## Fixed lists in the database

SQLite cannot change a `CHECK` list without building the table again, and that puts customer data at risk. New roles, payment methods and document types will therefore get their own tables or columns beside the old ones.

| Needed | Plan |
| --- | --- |
| Accountant and stock manager roles | Permission table. The old role stays as the base |
| Returns and money given back | **Built:** `returns` and `refunds`. The first bill is never changed |
| Customer credit | `customers` and a ledger where rows are only added |
| Batches, serial numbers, IMEI | Own tables linked to the stock record |
| Sizes and colours | One product per variant, joined by a group |
| Quotations, challans, job cards | Own document tables that become a bill at the end |

## Several PCs and branches

- **Counters in one shop:** the main PC keeps the data. All PCs need the same app version.
- **Branches:** each keeps its own data and shares daily totals. Central stock and prices need a server. That is step 7, and local billing must continue when it cannot be reached.
