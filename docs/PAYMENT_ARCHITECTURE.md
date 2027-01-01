# Payments

## Today

- Ways to pay: cash, UPI, card, and platform for Swiggy and Zomato. One bill can use up to five payments.
- The sum must equal the bill total, or the core refuses it.
- **UPI and card are notes made by the cashier.** The app is not connected to a bank or a card machine. The cashier must see the money arrive before choosing UPI or card.
- Cancelling a bill keeps the payment and adds a refund with the same amounts. On the same day both cancel out.
- A return gives back money by cash, UPI or card. The app writes it down and sends no money itself.

## Cash drawers

Should be there = opening cash + cash from bills + cash put in - cash given back - cash taken out.

- A drawer belongs to one person. Using drawers is optional, and billing never waits for one.
- A cashier does not see what should be there before counting. A manager does.
- Cash given back comes from the chosen drawer. Without a choice: the person's own, else the one that took the cash.
- Cash taken without an open drawer is shown apart.
- Opening, moves and closing are in the history.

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
