# Repository guide

Instructions for coding agents and contributors.

## Commands

```bash
npm run typecheck
npm test               # one file: node --test tests/books.test.ts
npm run test:browser   # one file: npx playwright test e2e/books.spec.ts
npm run demo           # http://localhost:4321 with sample data
```

`test:browser` and `demo` build the front end first. A direct `npx playwright test` does not, so run `npm run build && npm run build:browser` before it.

## Rules

- Never add real financial data anywhere, including tests, screenshots and commit messages.
- Money is an integer number of paise. Dates are `YYYY-MM-DD` strings, months are `YYYY-MM`.
- The server listens on `127.0.0.1` only. Do not add an option to change that. Other devices come in through `BAHI_URL`, which needs HTTPS and the login.
- No outbound requests, analytics, remote fonts or remote images. The exceptions are `server/gmail.ts`, which talks to Google after a person connects Gmail, and `server/post.ts`, which emails codes through Gmail after the owner sets it up.
- Do not add a dependency when Node, React or the browser already covers the need.
- API route segments use `snake_case`. Writes accept JSON only.
- Exported functions have a one line comment that says what they do.

## Design

- One font, `Anek`, everywhere. `--hand` sets what the user wrote, and is the same font unless they pick Handwriting. Dense tables stay in print.
- Text sizes are `--tiny`, `--small`, `--text`, `--lead`, `--title` and `--head`. Do not write a size in pixels.
- Use the CSS variables in `web/src/style.css`. Write colours as `light-dark(light, dark)`.
- Appearance options are declared in `shared/look.ts`. Each needs a matching `[data-…]` rule in `style.css`.
- Buttons come in three kinds. `.primary` is the main thing to do, and a page or dialog has one. A plain button is a light tint of the same colour. `.quiet` has no box. `Mark` in `web/src/icons.tsx` draws the small picture in front of the words.
- Text contrast is at least 4.5:1. Colour is never the only signal.
- Animation is skipped under `prefers-reduced-motion`.

## Structure

- `server/login.ts` signs people in and hands each request to the books of that profile. Add routes for books in `server/books.ts` or `server/app.ts`, never beside them, so they stay behind the login.
- `server/shelf.ts` opens the books. `server/books.ts` routes `/api/book/:id/*` to that book's API in `server/app.ts`.
- `server/mail.ts` reads the text of one bank mail. A new wording needs a sample with made up names and numbers in `tests/mail.test.ts`. `server/inbox.ts` keeps what was found until the person adds it.
- `server/access.ts` keeps what opens a mailbox in a file beside the book. Never put a token or key in the book itself.
- `server/gmail.ts` signs in to Google and fetches bank mails. Tests replace `fetch`, and must never reach Google.
- `server/post.ts` sends one email through Gmail. Tests give `Profiles` a `send` of their own, and must never send mail.
- `web/src/pdf.ts` gets the words out of a PDF in the page, so its password never reaches the server. `shared/pdf.ts` turns them into entries. A new layout needs a sample with made up data in `tests/pdf.test.ts`.
- `server/patterns.ts` finds trends and what could be cut.
- `server/views.ts` computes the month, year and recurring views. Calculations shared with the front end are in `shared/`.
- `web/src/browser/` is the demo without a server. `node.ts` stands in for the Node modules that `server/` imports, so add there anything new you import from Node.
- `web/src/lib.ts`: `api()` calls the open book, `request()` calls the server directly.
