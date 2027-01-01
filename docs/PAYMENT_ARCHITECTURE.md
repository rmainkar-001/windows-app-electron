# Payments

## Today

- Ways to pay: cash, UPI, card, and platform for Swiggy and Zomato. One bill can use up to five payments.
- The sum must equal the bill total, or the core refuses it.
- **UPI and card are notes made by the cashier.** The app is not connected to a bank or a card machine. The cashier must see the money arrive before choosing UPI or card.
- Cancelling a bill removes its payments from the reports. The history keeps the bill number, total and reason, but not who got money back and how.

## Plan for step 2

| Table | Holds |
| --- | --- |
| `refunds` | Money given back: bill, amount, way, person, reason. Rows are only added |
| `cash_sessions` | Opening cash, expected cash, counted cash and difference for each cashier |
| `cash_moves` | Cash put in or taken out, with a reason |

## Plan for a payment partner (later)

```mermaid
stateDiagram-v2
  [*] --> waiting
  waiting --> success: partner confirms
  waiting --> failed: partner refuses
  waiting --> unknown: no answer
  unknown --> success: checked again
  unknown --> failed: checked again
```

1. A started payment is never shown as paid. Only an answer that was checked makes it paid.
2. Every request has its own number, so a repeat cannot charge twice.
3. Secret keys stay out of the app and out of GitHub. They need a small server.
4. Cash billing continues when the partner or the internet is down.
5. Card numbers are never saved.
