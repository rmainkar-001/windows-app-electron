# Stock

Every change is a row in `stock_moves` with amount, value, kind, person and time. Kinds: `opening`, `purchase`, `sale`, `return`, `waste`, `count`. The current stock and the average cost are kept on the stock record and change in the same transaction.

| Event | Effect |
| --- | --- |
| Bill | Dishes lower their ingredients. Products lower themselves, by piece or weight |
| Purchase received | Stock goes up, average cost is calculated again |
| Cancelled bill | Goods return at the cost they left with. Damaged goods are written off |
| Return | Good items go back to stock at the cost they left with. Damaged ones go back and are written off as wastage. Cooked food never goes back, and its cost stays |
| Count | The difference is saved as its own move |

- Stock can go below zero, so billing never stops. The app marks these products **Count it**.
- Profit uses the average purchase price. Products without a purchase price are reported, because profit would look too high.
- Product import adds or changes up to 20,000 products at once: all rows or none. It never changes the stock of products that already exist.

## Plan

| Step | Adds |
| --- | --- |
| 3 | Batches with expiry, serial numbers and IMEI, sizes and colours, return to supplier |
| 4 | Several price lists, packs (1 box = 12 pieces) |
| 7 | Moving stock between branches |
