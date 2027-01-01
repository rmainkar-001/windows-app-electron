# Shop billing

1. Scan a barcode, or type part of a name and press **Enter**. The cursor is always in the box.
2. `3*` before a code or name adds three.
3. Loose goods ask for the weight in kg or litres.
4. Change quantities with − and +. Add a customer or a discount when needed.
5. **F9** takes exact cash. **F10** opens the payment window for UPI, card, change and split payment.

| Key | Does |
| --- | --- |
| F2 | Goes to the scan box |
| F4 | Holds the bill and starts a new one |
| F9 | Exact cash |
| F10 | Payment |

## What the app does in the background

- Fast scans wait in line, so none is lost.
- A bill starts with its first product. A wrong first scan leaves nothing behind.
- When stock shows zero, the app warns and still sells. The goods are in the customer's hand, so the count is wrong, not the sale.
- At payment, one transaction gives the bill number, calculates GST, lowers the stock and saves the payment. If any part fails, nothing is saved.
- Cancelling a bill needs a manager. The goods go back into stock unless you mark them as damaged.

Scanners must work like a keyboard and send Enter after the code. That is how most USB scanners arrive. **No real scanner has been tested yet**, only very fast key presses.

## Udhaar

1. **Payment (F10) > Udhaar.** Find the customer by name or phone, or add a new one.
2. Enter what is paid now, if anything, and the due date. The rest goes on the account.
3. Later: **Customers > Take payment.** Print the receipt.
4. **Customers**, then the name: account, bills, special prices and reminders. Save the statement as PDF or for Excel, or print it.
5. **Customers > Udhaar** shows who owes, and what is overdue.

- Cash sales need no customer.
- Above the limit the app stops. To let the owner allow it, hold the bill (F4), sign in as owner and open it again.
- A wrong receipt is cancelled under **Payments received**. It stays in the list.

## Returns

1. Open **Bills** and the bill, then **Return items**. This needs a manager.
2. Choose how many pieces came back, and mark damaged ones.
3. Enter the reason and how the money goes back. The button shows the exact amount, after discount.
4. The app makes a credit note with its own number (CN...). The bill itself does not change.

- All returns of a bill together give back exactly the bill total.
- For an exchange, finish the return, then make a new bill.
- Unpaid bills are cancelled, not returned. Swiggy and Zomato refunds are made in their own apps.
- Returns count on the day they happen, in sales, profit, GST report and branch totals.

## Not built yet

Discount on one item, coupons, labels from weighing scales, loyalty points, exchange in one step, returning part of one weighing.

Restaurant billing is unchanged and described in [RESTAURANT.md](RESTAURANT.md).
