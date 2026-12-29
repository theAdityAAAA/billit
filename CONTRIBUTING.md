# Contributing to Billit

Thanks for helping. Bug reports, small fixes, translations and new features are all welcome.

## Start here

You need Node.js 24 or newer. There is nothing else to install or sign up for: without any settings, Billit uses a small database inside the project folder.

    git clone https://github.com/theAdityAAAA/billit.git
    cd billit
    npm install
    npm start

Open http://localhost:3000 and click **Open the live demo** for a sample café with orders in it, or register a shop of your own.

New here? Look for issues labelled [good first issue](https://github.com/theAdityAAAA/billit/labels/good%20first%20issue). Comment on one before you start, so two people don't do the same work. For a big change, open an issue first so we can agree on it.

## Where things are

The [README](README.md#folders) lists the folders. In short: `backend/app.js` has every rule and address, `backend/db.js` has the tables, and each page in `frontend/pages` has its own file in `frontend/assets`.

## Before you open a pull request

1. Run `npm test`. Everything must pass.
2. Add a test in `backend/test` if you changed how the server behaves.
3. Try the change in a browser at phone size. Most customers and many shops use a phone.
4. Keep it to one change, and say what it does and why.

## Rules that keep shops safe

- **Never trust the browser.** Prices, totals and permissions are always checked on the server.
- **Check who is asking.** A route for shops uses `member` (owner or staff) or `owner` (owner only).
- **Escape what people type.** Put it on a page with `esc()`.
- **Store money as whole paise** and times as milliseconds.
- **Add to the database, don't rewrite it.** Live shops upgrade in place, so follow the upgrade blocks in `backend/db.js`.
- **Never commit** passwords, keys, `.env`, or real customers' details, not even in a comment or a test.
- Ask before adding a new package. Billit has few on purpose.

## Security problems

Please don't open a public issue. See [SECURITY.md](SECURITY.md).

## Licence

By contributing, you agree that your work is shared under the project's [MIT License](LICENSE).
