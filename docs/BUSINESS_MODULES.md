# Business types

Choose the type at the first start, or later in **Settings > Business**. Single parts can be switched on and off. Switching a part off hides it and keeps its data.

**Works for every shop type now:** barcode and name billing, packed and loose goods, MRP check, GST, held bills, discount on the bill, split payment, stock, purchases, suppliers, staff, profit, forecast, reports, counters.

| Type | Billing | Not in the app yet |
| --- | --- | --- |
| Restaurant | Restaurant | |
| Cafe, Bakery | Both | |
| Supermarket | Shop | Batch numbers, labels from weighing scales |
| Grocery, General store | Shop | Customer credit (udhaar) |
| Retail shop | Shop | Returns and exchange |
| Clothing | Shop | Sizes, colours, exchange |
| Electronics | Shop | Serial numbers, warranty |
| Mobile shop | Shop | IMEI, warranty, repairs |
| Furniture | Shop | Quotations, advances, delivery |
| Automobile | Shop | Vehicle records, quotations, advances |
| Hardware | Shop | Customer credit, price lists |
| Wholesale | Shop | Price lists, credit, challans, IGST |
| Distribution | Shop | Price lists, credit, routes, IGST |
| Pharmacy | Shop | Batch numbers and the sales records that drug rules require. **Do not use it for medicines yet** |
| Service centre | Shop | Job cards, service bills |
| Other | Shop | |

Returns, exchange and customer credit are missing for **all** types today.

The list is in `src/shared/business.ts`. The app shows the missing parts to the owner during setup.
