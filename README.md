# Billit

QR ordering and billing for small food shops in India. Customers scan a code on the table, order from their own phone and follow their order. The shop accepts orders, runs table bills, prints them with GST, and sees its sales. There is no app to install.

### Live at **[billit.services](https://billit.services)**

## Try the demo

| | |
|---|---|
| **Shop side** | Open [billit.services](https://billit.services) and click **Open the live demo**, or log in with mobile `0000000000` and password `demo1234` |
| **Customer side** | Open the [demo café's menu](https://billit.services/s/demo-cafe) and place an order |

Open both side by side: order as a customer, then accept the order on the shop side and watch the customer's page change.

The demo is one sample café shared by everyone. Its orders are made up, no money is taken, its settings are locked, and it starts again every 3 hours.

## What it does

- **Customers:** scan, order, add more to the same table's bill, and see when the food is ready.
- **Shops:** live order screen with alerts, table bills, staff logins, counter orders, sales reports, and bills for 80 mm and 58 mm printers.
- **Sales forecast:** our own small model learns each shop's weekdays and trend, tests itself on past weeks, and shows a range for the next 7 days only when it is accurate enough. See `backend/forecast.js`.
- **Payments:** the shop's own UPI ID, its own Razorpay account, or pay at the counter. Billit never holds the money.
- **Menus:** type them, paste them, or read them from photos with Claude.

Built with Node.js 24, Postgres, and plain HTML, CSS and JavaScript. It has three runtime dependencies and no build step.

## Run on this computer

    npm install
    npm start

| Page | Address |
|---|---|
| Shop owner | http://localhost:3000 |
| Customer menu | `/s/<shop>` (the QR code opens this) |
| Token screen for a TV | `/board/<shop>` |
| Billit team | http://localhost:3000/admin |

The admin password is in `data/admin-password.txt`, unless you set `ADMIN_PASSWORD`. If the file is missing, it is created the first time someone tries to log in.
Run the tests with `npm test`.

## Folders

| Folder | What is in it |
|---|---|
| `frontend/pages` | One HTML file for each page |
| `frontend/assets` | The browser code, styles and icon. Anyone can download these files, so never put a secret here. |
| `backend` | The server: `app.js` (all the rules and addresses), `db.js` (database), `menu-reader.js` (menu photos), `gateway.js` (Razorpay), `demo.js` (the public demo shop), `forecast.js` (the sales model), `server.js` (starts it) |
| `backend/test`, `backend/scripts` | Tests, and the one-time copy from the old version |
| `api` | A small file that Vercel needs. It must stay here. |
| `data` | Private: the local database, admin password and backups. Never upload it. |

## Reading menu photos

Owners can add a whole menu by pasting text, which needs no setup, or from photos, which are read by Claude. For photos, create an API key in the [Claude Console](https://platform.claude.com) and add it to a file named `.env` in this folder, then restart:

    ANTHROPIC_API_KEY=your-key

Photos are sent to Anthropic and each one costs money. The limits are 15 a day per shop and 200 a day in total (top of `backend/app.js`). Set a spending limit in the Console too.

## Payments

Each shop uses one of these:

- **UPI ID (default):** the customer pays the shop's UPI ID and taps "I have paid". Staff check their own UPI app and tap "Mark paid".
- **Razorpay (optional):** the owner opens **Shop > Automatic payment check** and pastes the Key ID and Key Secret of the shop's own Razorpay account. Orders then reach the queue only after Razorpay confirms the payment, and the money goes to the shop's account. Billit never holds it.

Keys that start with `rzp_test_` take no real money. Billit checks every payment with Razorpay itself, so the webhook shown in the Shop tab is optional. It only makes confirmation faster.

## What shops pay for Billit

A shop is free for 3 months from the day it registers, then pays ₹105 a month on its `/plan` page. The money goes to the Billit team's own Razorpay account, set with `BILLIT_RAZORPAY_KEY_ID` and `BILLIT_RAZORPAY_KEY_SECRET`. The price and free months are at the top of `backend/plan.js` (the sign-up page in `owner.js` mentions them too).

When the time is up the shop locks: no new orders, menu changes, QR or reports. Staff can still finish orders they already have, and nothing is deleted. Paying unlocks it at once. The team can also add months from the admin panel. Until the two keys are set, no shop locks.

## Database

Without any setup, Billit keeps its data in a small Postgres database in `data/pg`. Only one copy of Billit can use it at a time.

To use Supabase, create a project, then click **Connect** and copy the **Transaction pooler** connection string (port 6543). Put it in `.env`, with your database password in place of `[YOUR-PASSWORD]`:

    DATABASE_URL=postgresql://...

Billit creates its tables the first time it starts. Keep this string secret: it gives full access to all data. The tables are closed to Supabase's public API, so do not add access rules to them.

To move data from the old SQLite version into an empty database:

    node --env-file-if-exists=.env backend/scripts/copy-sqlite.js data/backups/sqlite-version/data

## Put it online

| Setting | Value |
|---|---|
| `DATABASE_URL` | Required. The Supabase connection string. |
| `ADMIN_PASSWORD` | Required for admin login. At least 12 characters, and known only to your team. |
| `SECRETS_KEY` | Required for Razorpay. A random text of at least 32 characters that locks the shops' Razorpay secrets. Keep a copy: if it changes, every shop must connect again. |
| `BILLIT_RAZORPAY_KEY_ID`, `BILLIT_RAZORPAY_KEY_SECRET` | The Billit team's own Razorpay keys, for shops' monthly payments. |
| `BASE_URL` | The permanent address, like `https://billit.example`. QR codes contain it, so set it before printing any. |
| `CRON_SECRET` | Optional. A random text of at least 16 characters. Lets Vercel train the sales forecasts every night. Without it they are trained when an owner opens Reports. |
| `ANTHROPIC_API_KEY` | Optional. Turns on menu photos. |
| `DATABASE_CA` | Only for a database that is not Supabase and uses its own certificate. |
| `TRUST_PROXY` | `1` on Render and similar hosts. Not needed on Vercel. |

- **Vercel:** import the repository with the preset "Other" and no build command. `vercel.json` does the rest and runs it in Mumbai, so create the Supabase project there too (South Asia, `ap-south-1`). The free Hobby plan is for non-commercial use only.
- **Render or another Node 24 host:** start command `npm start`.

Use a separate Supabase project for testing, so test orders never mix with real ones.

## Backups

In the admin panel, **Download all data** saves shops, menus, orders and reports as one file. It leaves out photos and passwords. Do this regularly: free Supabase plans may not include backups. The file has customers' names and phone numbers, so keep it private.

## Not built yet

- Adding shops to Razorpay for them. Each shop opens its own account. Doing it from Billit needs Razorpay's Aggregator approval.
- Refunds from Billit. Shops refund in their Razorpay dashboard.
- Phone number check by OTP. Owners log in with a password, and the Billit team can reset it.
- Part payment (advance) for cakes.
- Play Store app.

## Contributing

Help is welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run Billit, where things are and what to check. Report security problems [privately](SECURITY.md).

## Licence

[MIT](LICENSE)
