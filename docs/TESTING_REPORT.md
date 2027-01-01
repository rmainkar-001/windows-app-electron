# Test report, 1 January 2027

| Test | Where | Result |
| --- | --- | --- |
| `npm run typecheck` | Linux | Passed |
| `npm test` | Linux | 107 of 107 passed. 25 are new for customers and udhaar |
| `npm run test:screens`: restaurant, second counter, branches, every restaurant screen | Linux, real app | Passed |
| 1,500 random steps (sales, payments, returns, cancelled receipts): every balance, open bill and money total checked after each step | Linux | Passed |
| `npm run test:screens`: udhaar with part payment, limit, receipt, double payment, return, account, special price, new customer from a bill | Linux, real app | Passed |
| 300 random bills, returned in random parts: refunds, GST and stock equal the bill exactly | Linux | Passed |
| `npm run test:screens`: return, refund, credit note in the GST report, cash drawer with ₹10 missing | Linux, real app | Passed |
| `npm run test:screens`: new shop from setup to cancelled bill, every shop screen | Linux, real app | Passed |
| `npm run test:e2e`: install, refused false updates, update, rollback twice | Linux, real app | Passed |
| Old data opened by the new version, and the copy before the upgrade | Linux | Passed |
| Windows installer is built | Linux | Passed, unsigned |
| Windows installer is run | Wine | **Not proven.** It stops with code 2. An older installer that works on a real PC stops the same way, so Wine is the likely cause |
| All of this on real Windows | GitHub Actions | **Result not seen for this version.** The last run that we saw failed at the second counter |

## The 15 udhaar scenarios

| # | Scenario | Core test | In the real app |
| --- | --- | --- | --- |
| 1 | Cash sale without a customer | Passed | Passed |
| 2 | Full udhaar | Passed | Passed |
| 3 | Partial payment | Passed | Passed |
| 4 | Several payments | Passed | One payment |
| 5 | Limit | Passed | Passed |
| 6 | Taking a payment | Passed | Passed |
| 7 | No double payment | Passed | Passed |
| 8 | Ledger | Passed | Passed |
| 9 | Statement | Numbers and layout passed | Shown on screen. Save and print dialogs not tested |
| 10 | Return of an udhaar bill | Passed | Passed |
| 11 | Refund after part payment | Passed | Not clicked through |
| 12 | Balance after returns | Passed | Passed |
| 13 | Restart keeps the data | Passed | Passed |
| 14 | Offline | The core uses no network | Tests ran without internet access for the app |
| 15 | Rights of each person | Passed | Owner only |

With 2,000 customers and 20,000 bills: udhaar report 133 ms, search 7 ms, one account under 1 ms (core, test computer).

## Speed with 10,000 products and 4,800 bills

| Action | Time |
| --- | --- |
| Import 10,000 products | 313 ms |
| Scan a barcode | 0.9 ms |
| Search by name | 13 ms |
| Today screen | 163 ms |
| First forecast, later ones | 479 ms, 26 ms |

Measured in the core on the test computer. A shop PC will be slower.

## Found by looking at the screens, and fixed

- Messages covered the payment buttons.
- Settings showed wrong names for the parts of the app in a shop.
- A cost column was called "Products".

## Never tested

Credit note on a real printer, Real receipt printer, real barcode scanner, a slow or old PC, months of real use, GST figures checked by an accountant, several real branches, signed builds.
