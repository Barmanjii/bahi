# Bahi

Your bank accounts, credit cards, spending and loans in one ledger that stays on your own computer.

![The month page: money in on the left, money out on the right, and what is due next](docs/month.png)

The look comes from the bahi khata, the red cloth-bound account book used across India. Each month is one page, with money in on the left and money out on the right.

The red cover swings open when you start. What you write is in ink: a pen follows your typing, then writes the saved entry into the book. If your computer is set to reduce motion, the cover and pen stay still.

## Try it

You need [Node.js](https://nodejs.org) 22.18 or later. Nothing else has to be installed or compiled.

```bash
npm install
npm run demo
```

Open <http://localhost:4321>. The demo uses an invented person's money and forgets every change when it stops.

To keep your own ledger, run `npm start` instead. It is saved in `data/bahi.db`.

## What it does

- **Month:** income, spending, loan repayments and investments on one page, with a limit for each category, spending compared with last month, and everything due in the next 31 days.
- **Year:** twelve months side by side, from January or from April.
- **Transactions:** search and filter everything. Sort a shop once and its past and future payments follow.
- **Cards and accounts:** each card's bill, part payments, spending since the bill, limit used and earlier bills.
- **Repeating charges:** which app or service charges which card or account, how much, how often, and when the price changed.
- **Loans:** what is left, when it ends, the interest still to come, and what paying extra each month saves. It covers bank loans, card EMIs, and money borrowed from or lent to friends.

![The loans page, with what is left on each loan and what paying extra saves](docs/loans.png)

## Adding your data

1. Add your accounts and cards. Only the last four digits are ever stored.
2. Download a statement from your bank as CSV, or save an Excel statement as CSV.
3. Choose **Add statement** and check the first few rows before saving.

Loading the same statement twice adds nothing. A wrong one can be taken out again in Settings. PDF and Excel files cannot be read yet.

## How it counts

- Paying a card bill or moving money between your own accounts is not spending, so card purchases are never counted twice.
- Borrowed money and money taken out of investments are not income.
- If you paid a card bill but have not loaded that card's statement, the month says that spending is missing.
- A balance stays blank until you give an opening balance. The app does not guess.
- Every EMI due up to today is taken as paid.

## Privacy

- The app answers only to the computer it runs on. It has no login, so there is no setting to open it to a network.
- It never asks for a bank login, and it makes no requests to the internet.
- The ledger file and exports are not encrypted. Keep disk encryption on.
- `.gitignore` leaves out the ledger, statements and backups, and the automatic checks fail if one is ever committed.

Please do not attach real statements to an issue. Change the names and amounts first.

## Working on it

TypeScript throughout: React for the screens, [Hono](https://hono.dev) for the server, and the SQLite that comes with Node.

| Folder | Holds |
| --- | --- |
| `shared/` | Dates, loan maths, repeating charge detection, shared types |
| `server/` | The API, the ledger file, statement reading, demo data |
| `web/` | The screens |
| `tests/`, `e2e/` | Unit tests and browser tests |

```bash
npm run dev:server          # the API with demo data
npm run dev                 # the screens, reloading as you edit
npm run typecheck
npm test
npx playwright install chromium && npm run test:browser
```

Money is always a whole number of paise, and dates are plain `YYYY-MM-DD` text.

## Licence

[MIT](LICENSE). The typefaces, Anek and Kalam, are under the SIL Open Font License.
