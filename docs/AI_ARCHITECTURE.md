# Analysis and AI

## Today

There is **no language model** in the app. Analysis is arithmetic and statistics on your own PC. It is free, works offline and sends nothing anywhere.

| Part | File | How |
| --- | --- | --- |
| Figures | `summary.ts` | One place for sales, cost and profit |
| What stands out | `insights.ts` | Compares a period with the one before |
| Forecast | `forecast.ts` | Tests four methods on past days, uses the best and shows its usual error |
| What to buy, wastage | `planning.ts` | Expected use, delivery time, how long goods keep |
| Questions | `chat.ts` | Recognises kinds of questions and calls the functions above |

## Rules

1. Analysis only reads. It cannot change, pay, order or delete anything.
2. It uses the same functions as the reports. It never runs SQL made from text.
3. It answers only managers and owners.
4. When it does not know, it says so and does not invent a number.
5. Billing works when analysis fails.

## Questions from the plan

| Question | Answered |
| --- | --- |
| Today's sales, best sellers, what to buy, what may go to waste | Yes |
| Products that do not move | Partly: lowest earners |
| Stock of one product | See **Stock** |
| Best branch | See **Branches** |
| Unpaid invoices of customers | No, customer credit is not built |

## If a language model is added later

- Only when the owner switches it on, as it sends data out and costs money.
- It may only choose one of the functions above and put the result into words. Numbers come from the app.
- It has the rights of the person who asks. Every change needs a confirmation by that person.
- The key is not in the app or on GitHub, so it needs a small server.
