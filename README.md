<img src="web/public/icon.svg" width="72" alt="">

# Bahi

[![CI](https://github.com/Barmanjii/bahi/actions/workflows/ci.yml/badge.svg)](https://github.com/Barmanjii/bahi/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Barmanjii/bahi/actions/workflows/codeql.yml/badge.svg)](https://github.com/Barmanjii/bahi/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Self-hosted personal finance ledger for bank accounts, credit cards, spending and loans. It runs on your computer and stores data in SQLite files. Amounts are in Indian rupees.

![Month page](docs/month.png)

## Requirements

[Node.js](https://nodejs.org) 22.18 or later.

## Quick start

```bash
git clone https://github.com/Barmanjii/bahi.git
cd bahi
npm install
npm run demo   # sample data, kept in memory
npm start      # your own ledger, saved in data/
```

Open <http://localhost:4321>.

## Features

| Area | Details |
| --- | --- |
| Month and year | Income, spending, loan repayments and investments. Category limits, and what is still to pay as one total for each type, such as SIPs or card bills, that opens to show its parts. Calendar or April to March years. |
| Transactions | Listed by day with our own icon for each and what the day cost. Manual entry and CSV and PDF statement import with duplicate detection. Search, filters, and category rules per merchant. |
| Bank mails | Finds payments and bills in your bank's mails, from Gmail or pasted, and in SMS messages you paste, and lets you check it before it is added. Matches cards by their last four digits, suggests a category, marks a card bill as paid when its exact amount goes out, and spots payments that a statement already brought. |
| Cards | A page for each card: bills month by month, what each was spent on, part payments, spending since the last bill, limit used. Yearly fee and how much more to spend to skip it, rewards, good and bad points, and a side by side comparison. |
| Repeating charges | Add rent, SIPs and bills before they are due, and they are marked as paid when a statement brings them. Others are found from transactions and sorted into subscriptions, bills and SIPs, with frequency, account and price changes. Groups can be renamed, and you can make your own. |
| Spend less | Subscriptions, habits and fees that could go, each with what it would keep in a year. Six month trends by category, the dearest days of the week and where the money goes. |
| Loans | EMI schedule, interest left, effect of paying extra. Money borrowed from or lent to friends. Why you took it, what was agreed, and what closing it today would cost and save. |
| Insurance | For me, my family or both. Vehicle, health, life and other policies: cover, premium, renewal date, claim number and notes. Premiums show with the other dues. |
| Books | Separate ledgers, each in its own file. Starting categories for personal, household, student or small business use. |
| Appearance | Cover colour, paper, ink, pen and lettering per book, gold thread, paper book and digital styles, light and dark themes. |
| Profiles | An optional login. Each person signs in with a phone number or a name and a password, or with a code sent by email, and sees only their own books. |
| Phone | Every page fits a phone, with the menu at the bottom and room for a finger. The demo can be added to a home screen. |
| Backup | JSON export and restore per book. |

![Appearance settings](docs/looks.png)

## Browser demo

`npm run build:browser` builds a demo into `dist-browser/` that any static host can serve. The server code runs inside the page on [SQLite Wasm](https://github.com/sqlite/sqlite-wasm), starts with sample data, and keeps changes in that browser. `.github/workflows/demo.yml` publishes it when GitHub Pages is on, with **GitHub Actions** as the source.

Try it at <https://barmanjii.github.io/bahi/>. For real accounts, run Bahi on your own computer.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4321` | Port on `127.0.0.1` |
| `BAHI_URL` | none | A second address, such as `https://bahi.example.net`, for other devices. See below |
| `BAHI_DATA` | `./data` | Folder that holds the books, one `.db` file each |

Profiles other than the owner keep their books in `profiles/` inside the data folder. For a forgotten password, sign in with a code by email, or run `npm run password` on the computer that holds the books.

To back up, use **Settings > Export everything**, or copy the data folder while the app is stopped.

## Opening it from your phone

Bahi stays on `127.0.0.1`. A private network program on the same computer can pass it on over HTTPS, for example [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve), which only your own signed in devices can reach.

1. Turn on the login under **Settings > Profiles and login**. Without it, Bahi refuses every other address.
2. Install Tailscale on the computer and the phone, then run `tailscale serve --bg 4321` on the computer. It prints an address that ends in `.ts.net`.
3. Start Bahi with that address in `BAHI_URL`, and open it on the phone.

The computer has to be on. Connect Gmail on the computer itself, because Google only sends you back there.

## Connecting Gmail

Open **Settings > Bank mails > Connect Gmail**. Bahi then reads payment alerts and bills that your banks send, and lists them on top of Transactions for you to add or skip.

- Connect as many Gmail accounts as you like. Each is read and disconnected on its own, and a payment that two of them tell of is counted once.
- It asks Google for read only access and fetches mails from bank and card company addresses only. `server/mail.ts` has the list.
- New mails are looked for every five minutes while Bahi is open, and when it opens.
- Everything waits on top of Transactions until you add it. Tick **Add payments and bills by themselves** to skip that for cards and accounts whose last four digits are in the book. A mail that Google cannot tie to the bank still waits.
- Only payments that your bank mails about can be found. Load the statement at the end of the month for the rest. What a mail already brought is not added twice. The same payment told by both a mail and an SMS is one entry, matched by its UPI reference, or by account, amount and day when there is none.
- Mails go straight from Google to your computer. Bahi keeps the payment or bill it found with the mail's sender and subject, not the mail itself.
- Each copy of Bahi needs a Google key once. The dialog has the steps, and takes the file that Google lets you download. It is kept in `google.json` in the data folder. After that, everyone who uses this copy connects with one button.
- Google shows a warning because the key's app is not verified by them, and allows at most 100 people per key.
- The sign-in token is kept in a file beside the book, `<book>.gmail.json`, and is left out of exports. A `.db` file that you hand to someone gives no access to your mail. On another computer, connect Gmail again. **Disconnect** deletes it and tells Google to end the access.
- The [privacy policy](https://barmanjii.github.io/bahi/privacy.html) says what is read and kept. Update `web/public/privacy.html` when that changes.

Alerts are read by wording, so some banks or mail types may not be recognised yet. A statement attached as a PDF can be opened there with **Open its PDF**. Bahi fetches it from Gmail at that moment and does not keep the file.

## Importing statements

Bahi reads CSV and PDF files. Save Excel statements as CSV first.

A PDF is opened in your browser, and its password is not kept. Bahi checks the entries against the running balance when the statement has one, and shows the totals to compare when it does not. Scanned statements cannot be read. Prefer CSV when your bank offers it, and do not load the same month as both, because the descriptions differ.

1. Choose **Add statement** and pick the file.
2. Check the detected columns and where the entries will go, and save.

A bank's own file is about one account, so add that account first under **Cards and accounts**. A file about several accounts needs a column that names them:

```csv
Date,Account,Description,Amount,Category
2026-12-01,Home Bank,Salary,90000,Salary
2026-12-05,Home Bank,Card payment,-5000,Card bills
```

- The first line has the headings. Use `Card` in place of `Account` for a file of card entries.
- Dates are `2026-12-31` or day first, such as `31/12/2026`.
- Money out and card purchases are minus. If purchases are plus in your file, tick the box that swaps the signs.
- An account or card is matched by its name, or by the last four digits at the end of the name. One that is not in the book is added.
- `Category` is optional. Use `Card bills` for card bill payments and `Own transfers` for moves between your own accounts, so they do not count as spending.

Importing the same file again adds nothing. Remove an import under **Settings > Statements loaded**.

### Loans

**Loans > Load a file** adds many loans at once. Load your statements first, so that the accounts are there.

```csv
Name,Principal,Rate,EMI,Months,First EMI,Account,Why
Scooter loan,80000,10.5,,24,2026-02-05,Home Bank,Scooter
Phone,30000,0,5000,6,2026-10-12,Gold card,New phone
```

- `Principal` is the amount borrowed at the start, not what is left. `Rate` is percent a year.
- Give `EMI`, `Months` or both. A loan with no interest needs neither.
- A loan with the same name, amount and first date is not added twice.

## Accounting rules

- Card bill payments and transfers between your own accounts are not spending.
- Borrowed money and withdrawn investments are not income.
- A card bill paid without that card's statement loaded is reported as missing spending.
- A salary paid at the end of a month can count in the next one. Turn it on for its category under **Settings**. Dates and balances stay as they are.
- Balances are blank until an opening balance is set.
- EMIs due up to today are treated as paid.
- For a purchase on a card EMI, put the purchase and any credit for it under `Bought on EMI`, and the instalments under `Loan repayments`. Then it counts once, as it is paid. Add it as a loan too, to see what is left.

## Security

- The server listens on `127.0.0.1` only. `BAHI_URL` allows one more address, over HTTPS and only with the login on. Keep that address on a private network, not on the open internet.
- There is no login until you turn it on under **Settings > Profiles and login**. Passwords are stored as scrypt hashes, and repeated wrong tries have to wait. A login ends after 30 days, or after 7 days without use.
- Codes by email are off until the owner sets them up. They go out through the owner's own Gmail with a Google app password, which is free. The app password is kept unencrypted in `profiles/login.db` in the data folder, and gives access to that mailbox, so a separate Gmail account for it is safer.
- A login keeps people apart in the app. Whoever can open the data folder can read every book in it.
- Requests from other origins are rejected. The app contacts nobody, except Google after you connect Gmail.
- Ledger files and exports are not encrypted. Use disk encryption.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Development

```bash
npm run dev:server   # API with sample data, restarts on change
npm run dev          # front end with hot reload
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

| Path | Contents |
| --- | --- |
| `server/` | HTTP API ([Hono](https://hono.dev)), SQLite storage, statement import, sample data |
| `web/` | React front end |
| `shared/` | Types, date and loan calculations, appearance options |
| `tests/`, `e2e/` | Unit and API tests, Playwright tests |

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). The Anek and Kalam fonts are licensed under the SIL Open Font License.
