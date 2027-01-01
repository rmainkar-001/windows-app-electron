# Roadmap

**The app is not ready for production as a universal ERP.** Step 1 is done. Each step is built, tested and released alone, and the restaurant tests must pass every time.

| Step | What | For whom |
| --- | --- | --- |
| **1. Done** | Business types, parts on and off, products with barcode, MRP and HSN, loose goods, shop billing, held bills, import | Shops |
| 2 | Returns, exchange and refunds, cash drawer opening and closing, discount on one product, coupons | All |
| 3 | Batches with expiry, serial numbers and IMEI, sizes and colours, return to supplier | Supermarket, mobile, electronics, clothing |
| 4 | Customer records, credit (udhaar) and payments, supplier dues, price lists, packs, IGST | Grocery, hardware, wholesale, distribution |
| 5 | Quotations, advances, delivery, job cards, warranty, vehicle records | Furniture, automobile, mobile, service |
| 6 | More roles: accountant, stock manager. Permissions for each person | Larger businesses |
| 7 | Server for branches, central products and stock moves. Billing stays offline | Several branches |
| 8 | Encrypted data, build tools updated, independent security check, tests on slow PCs | All |
| 9 | Certificate, final name, first stable release | All |

Pharmacy needs steps 2 and 3 and then a check of the drug rules with a pharmacist.

## Before you use it for real bills

- [ ] GitHub checks are green on Windows
- [ ] Bills come out right on your receipt printer
- [ ] Your scanner works in the scan box
- [ ] Your accountant has checked GST rates, a bill and the GST report
- [ ] A backup was made on a second drive and restored once as a test
- [ ] The update key is saved in a safe place away from this PC
- [ ] Two weeks of billing next to your present system show the same totals

## Before version 1.0.0

- [ ] Final app name and app ID. They cannot change later without a new installation
- [ ] Decision about a code signing certificate
