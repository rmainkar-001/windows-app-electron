# Industry modules

Choose the type at the first start, or later in **Settings > Business**. Single parts can be switched on and off. Switching a part off hides it and keeps its data.

**Works for every shop type now:** barcode and name billing, packed and loose goods, MRP check, GST, held bills, discount on the bill, split payment, returns and refunds, cash drawers, customers, udhaar, special prices, stock, purchases, suppliers, staff, profit, forecast, reports, counters.

| Type | Billing | Not in the app yet |
| --- | --- | --- |
| Restaurant | Restaurant | |
| Cafe, Bakery | Both | |
| Supermarket | Shop | Batch numbers, labels from weighing scales |
| Grocery, General store | Shop | Discount on one item |
| Retail shop | Shop | Discount on one item |
| Clothing | Shop | Sizes, colours, barcode labels |
| Electronics | Shop | Serial numbers, warranty |
| Mobile shop | Shop | IMEI, warranty, repairs |
| Furniture | Shop | Quotations, advances, delivery |
| Automobile | Shop | Vehicle records, quotations, advances |
| Hardware | Shop | Price lists for groups |
| Wholesale | Shop | Price lists for groups, challans, IGST |
| Distribution | Shop | Price lists for groups, routes, IGST |
| Pharmacy | Shop | Batch numbers and the sales records that drug rules require. **Do not use it for medicines yet** |
| Service centre | Shop | Job cards, service bills |
| Other | Shop | |

Discount on one item and IGST are missing for **all** types today.

The list is in `src/shared/business.ts`. The app shows the missing parts to the owner during setup.
