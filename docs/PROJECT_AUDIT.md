# Project audit

Checked on 1 January 2027, starting from GitHub commit `9c9887e` (version 1.0.0-staging.5).

## What was there, and works

| Area | State |
| --- | --- |
| Desktop app | Electron, React and TypeScript. Pages run in a sandbox without Node.js |
| Data | One SQLite file on the main PC. Works offline |
| Restaurant | Tables, takeaway, delivery, Swiggy and Zomato by hand, kitchen slips, recipes, GST bills, split payment, cancelled bills |
| Stock and buying | Moves for every change, average cost, suppliers, purchase orders, suggestions |
| Staff | PIN login, clocking, shifts. Roles: owner, manager, cashier |
| Analysis | Profit, forecast, food cost, wastage, question box. All calculated on the PC |
| Several PCs | Second billing counter over an encrypted local connection. Branches share daily totals through a folder |
| Updates | Signed updates with automatic return to the old version |
| Tests | Unit tests, a test that clicks through the real app, and a real update and rollback test |

## Problems found

| # | Finding | Risk | State |
| --- | --- | --- | --- |
| 1 | `menu.list` sent the cost of each dish to cashiers | Cashiers could find out margins | **Fixed** |
| 2 | Service code SAC 996331 was printed on every normal bill | Wrong for goods | **Fixed**: only on restaurant bills |
| 3 | The forecast was calculated again after every bill | 480 ms with 10,000 products | **Fixed**: about 26 ms after the first time |
| 4 | A second counter asked for its code again after a sudden stop | Counter cannot bill | **Changed**, still to be confirmed on real Windows |
| 5 | Cancelling a bill deletes its payment rows | No record of money given back | Open, step 2 |
| 6 | Roles, sale types, payment methods and stock move kinds are fixed lists inside the database | New ones need new tables or columns | Open. See [UNIVERSAL_ARCHITECTURE.md](UNIVERSAL_ARCHITECTURE.md) |
| 7 | UPI and card are only notes made by the cashier | The app cannot know that money arrived | Open, by design until a payment partner is connected |
| 8 | No customer records, credit, returns, cash counting, batches, serial numbers or sizes | Many businesses need them | Open, steps 2 to 5 |
| 9 | Only CGST and SGST are calculated, no IGST | Sales to another state get a wrong bill | Open, step 4 |
| 10 | The data file and backups are not encrypted | Anyone who can use the Windows account can copy them | Open, step 8 |
| 11 | The app is not code-signed | Windows shows "Unknown publisher" | Open, needs a certificate |
| 12 | Receipt printing was never tested with a real printer | Layout or width may be wrong | Open, needs your printer |
| 13 | Tools used to build the app have known weaknesses according to `npm audit` (1 high, 7 moderate) | They are not part of the installed app, which has none reported | Open, step 8 |

## Conclusion

The base is good enough to extend. A rewrite is not needed: bills, GST, stock, suppliers and reports can serve shops as well. What a shop lacks can be added beside the restaurant parts.
