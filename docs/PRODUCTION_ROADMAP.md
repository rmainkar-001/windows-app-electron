# Roadmap

**The app is not ready for production as a universal ERP.** Steps 1, 2 and the customer part of step 4 are done. Each step is built, tested and released alone, and the restaurant tests must pass every time.

| Step | What | For whom |
| --- | --- | --- |
| **1. Done** | Business types, parts on and off, products with barcode, MRP and HSN, loose goods, shop billing, held bills, import | Shops |
| **2. Done** | Returns, refunds, credit notes, cash drawers | All |
| 2b | Discount on one item, coupons, exchange in one step | All |
| 3 | Batches with expiry, serial numbers and IMEI, sizes and colours, return to supplier | Supermarket, mobile, electronics, clothing |
| **4a. Done** | Customers, udhaar, limits, receipts, statements, special prices | All |
| 4b | Supplier dues, price lists for groups, packs, IGST | Grocery, hardware, wholesale, distribution |
| 5 | Quotations, advances, delivery, job cards, warranty, vehicle records | Furniture, automobile, mobile, service |
| 6 | More roles: accountant, stock manager. Permissions for each person | Larger businesses |
| 7 | Server for branches, central products and stock moves. Billing stays offline | Several branches |
| 8 | Encrypted data, build tools updated, independent security check, tests on slow PCs | All |
| 9 | Certificate, final name, first stable release | All |

Pharmacy needs steps 2 and 3 and then a check of the drug rules with a pharmacist.

## The phases of the master plan

| Phase | State |
| --- | --- |
| P0 Audit and stability | Audit done. Windows CI must be confirmed |
| P1 Core and POS | Mostly done: more roles and item discount are missing |
| P2 Products, stock, purchases, payments | Partly: steps 2b, 3 and 4 |
| P3 Industries | Partly: steps 3 and 5 |
| P4 Counters and branches | Counters built, central server missing: step 7 |
| P5 Analysis and AI | Statistics built, language model not planned for billing |
| P6 Security and speed | Partly: step 8 |
| P7 Windows release | Installer and updates built, certificate missing: step 9 |

## Before you use it for real bills

- [ ] GitHub checks are green on Windows
- [ ] Bills come out right on your receipt printer
- [ ] Your scanner works in the scan box
- [ ] Your accountant has checked GST rates, a bill and the GST report
- [ ] A backup was made on a second drive and restored once as a test
- [ ] The update key is saved in a safe place away from this PC
- [ ] Two weeks of billing next to your present system show the same totals

## Before version 1.0.0

- [ ] RozBill checked as a trademark (class 9 and 42) and on the Play Store. Name and app ID cannot change later without a new installation
- [ ] Decision about a code signing certificate
