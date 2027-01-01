# Using the restaurant app

## First day

The app opens with the same three choices every time. Changing between them never mixes or deletes data.

1. Open the app and choose **Look around with sample data** and **Sample restaurant** to try everything. Nothing you do there counts.
2. Click **Open my own business**, then **Start my business**. Choose **Restaurant**, then enter your name, GST details, number of tables and a PIN.
3. **Menu and recipes**: add categories and dishes, or save the Excel file, fill it in and import it (keep the CSV format).
4. **Stock**: add ingredients with the amount and price you have now.
5. **Menu and recipes**: open each dish and add its recipe. Stock, food cost, profit and purchase suggestions depend on recipes.
6. **Purchases > Suppliers**, then **Compare prices**: add who delivers what, and for how much.
7. **Staff > People**: add your team. Cashiers can bill but cannot see profit.
8. **Settings > Printers**: choose the bill printer. **Settings > Backup**: choose a second folder on another drive.

## What each module does

| Module | Where | How it works |
| --- | --- | --- |
| POS and billing | Billing, Bills and orders | Tables, takeaway, delivery, kitchen slips, discounts, split payment, GST bills, cancelled bills with a reason |
| Inventory | Stock | Goes down with each bill through the recipes. Counting, wastage, full history |
| Purchase automation | Purchases > What to buy | Expected use + delivery time + 20% spare, minus stock and open orders, never more than keeps |
| Sales analytics | Analysis > Sales and profit | Compares a period with the one before and explains the differences in words |
| Demand forecasting | Analysis > Forecast | Tests four methods on your own past days and uses the most accurate. Shows its typical error |
| Food cost | Analysis > Food cost | Recipe cost at average purchase prices |
| Wastage | Analysis > Wastage | Stock that will expire or last over a month |
| Menu intelligence | Analysis > Menu | Popular or not, earns well or not, with advice |
| Staff | Staff | Clocking with PIN, weekly shifts, hours, late arrivals, sales per hour |
| Suppliers | Purchases | Orders, goods received, price comparison, rising prices |
| Business chat | Ask | Common questions in English, and some Hindi and Marathi words |
| Automated reports | Reports | Each day after closing, also as PDF in Documents |
| Online orders | Billing > + Swiggy / + Zomato | Entered by hand. Own bill series, online prices, commission, no GST charged |
| Branches | Branches | Each branch keeps its data and shares daily totals through a folder |

**The analysis is calculated on your PC with statistics, not with a language model.** It is free, works offline and sends nothing anywhere. It cannot understand every question, and it does not know about festivals or weather.

## Swiggy and Zomato

Orders do not arrive by themselves. That needs API access, which Swiggy and Zomato give only to approved partners. Until then, staff enter each order with its order ID.

On these orders the platform collects and pays the GST (CGST Act, section 9(5)), so the app charges none and lists them apart in the GST report. Enter your real commission in Settings, because profit depends on it.

## Several branches

1. Install the app at each branch and set it up there.
2. In Settings, give each branch its own **branch name** and, if they use the same GSTIN, its own **bill number prefix**.
3. On each main PC, open **Branches** and choose the same shared folder (Google Drive, OneDrive or a network drive that is installed as a folder in Windows).

Only daily totals are shared. Anyone with access to the folder can read them. Menus and stock are not shared between branches.

## Several counters in one restaurant

Settings > Counter PCs > Turn on. Install the app on the other PC, choose **Use as a second billing counter**, and enter the address and code. The main PC must stay on.

## GST

The app supports regular registration, composition scheme and no registration. Ask your accountant to check the GST rate of your dishes, the bill layout and the monthly report before you rely on them. The app does not file returns and does not make e-invoices. Alcohol is outside GST and needs its own treatment: do not bill it with this app.

## Your data

- On the main PC in `%APPDATA%\MyWindowsApp` (the staging app uses its own folder). Uninstalling the app does not delete it.
- A backup is made every day and 30 are kept. Also choose a second folder: a backup on the same PC does not help when the disk breaks.
- The data file is not encrypted. Use a Windows password on the PC.
- There is no way to recover a forgotten owner PIN. Add a second owner, or keep the PIN somewhere safe.

## For developers

- `src/core` holds all rules and data access, without Electron. Every call passes `Service.handle`, which checks the person's role and the input and runs changes in one transaction.
- Money is whole paise. Stock is g, ml or pcs.
- Database changes: append to `MIGRATIONS` in `src/core/schema.ts`. Never edit a released entry. A copy is made before each upgrade, and a rolled-back app returns to it.
- `npm run test:screens` opens the real app, sets up a restaurant by clicking, and visits every screen.
