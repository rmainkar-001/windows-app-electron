# Security review

A review of the code by its author, not an independent test. Have one done before you sell the app to others.

## In place

| Area | Protection |
| --- | --- |
| Pages | Sandbox, context isolation, no Node.js, strict content policy, no pop-ups, navigation or permissions |
| Calls | Only listed calls exist. Each checks login, role and input in the core |
| PIN | Saved as a salted scrypt hash. Five wrong tries lock that person for a minute |
| Database | Values are never put into SQL text. The question box cannot run SQL |
| Cashiers | See no costs, purchase prices or profit. Large discounts and cancelled bills need a manager |
| Udhaar | The owner sets limits. Managers see accounts, correct balances and cancel receipts. Cashiers can give udhaar within the limit, if the owner allows it, and take payments |
| Returns and refunds | Need a manager. A repeated request gives the money back once |
| Counters | TLS with a shared key. The key is in the connection code |
| Updates | Signed list (Ed25519), file size and SHA-256 checked, return to the old version on failure |
| Program | Electron fuses closed, app package checked for changes |
| Installed parts | `npm audit --omit=dev`: 0 known weaknesses |

## Open

| Point | What to do |
| --- | --- |
| Data and backups are not encrypted | Use a Windows password and BitLocker. Encryption in the app is step 8 |
| The counter code is saved as plain text in the Windows user folder | Anyone with that Windows account can read it. Turn sharing off and on to get a new code |
| Customer names, phones and debts are in the data file without encryption | Protect the PC and backups. Show statements only to the customer |
| A PIN is short | Good against colleagues, not against someone who has the data file |
| The owner can change everything | The history shows important actions, but someone with the data file can edit it |
| No code signing certificate | Windows warns at installation. The check of the publisher has never run with a real certificate |
| Build tools: 1 high and 7 moderate reports | Not in the installed app. Update them in step 8 |

Nobody can promise that antivirus programs never warn. Signing and a good reputation lower the chance.
