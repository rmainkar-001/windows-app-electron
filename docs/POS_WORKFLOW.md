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

## Not built yet

Returns and exchange, discount on one product, coupons, labels from weighing scales, loyalty points, opening and closing the cash drawer.

Restaurant billing is unchanged and described in [RESTAURANT.md](RESTAURANT.md).
