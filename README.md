# Medicine Tracker

Private order, tracking and reorder-call app. Runs on Cloudflare Workers + D1, with Google sign-in.
Never put patient data, passwords or keys in this repository.

| File or folder | What it is |
| --- | --- |
| `schema.sql` | Creates the 12 database tables. Run once. |
| `seed.sql` | Starting lists: medicines, staff names, dosages, doctors, couriers. Run once, after schema.sql. |
| `wrangler.jsonc` | Tells Cloudflare how to run the app and which database to use. |
| `server/worker.js`, `gate.js` | The gate: checks the login on every request. |
| `server/auth.js` | Google sign-in, and finding the staff member. |
| `server/api.js` | Saves and reads orders, calls, lists, dashboard and imports. |
| `server/email.js` | The order e-mail layout and sending through Resend. |
| `server/export.js` | CSV files and the backup file. |
| `public/index.html`, `styles.css` | Page frame, colours and sizes. |
| `public/shared.js` | Calculations, statuses and checks, used by the phone and the server. |
| `public/app.js`, `core.js` | Start-up, menu and common helpers. |
| `public/order-form.js` | Order entry. |
| `public/orders.js`, `calls.js`, `dashboard.js`, `settings.js` | The other screens. |
| `public/sw.js`, `manifest.webmanifest`, `icons/` | Install to home screen and opening without signal. |

Cloudflare build settings: no build command, deploy command `npx wrangler deploy`, Worker name `medicine-tracker`, database name `medicine-db`.

| Name in Cloudflare | Type | Value |
| --- | --- | --- |
| `DB` | D1 binding | added automatically by `wrangler.jsonc` |
| `GOOGLE_CLIENT_ID` | Text | the Client ID from Google |
| `GOOGLE_CLIENT_SECRET` | Secret | the Client secret from Google |
| `OWNER_EMAIL` | Text | the owner's Google e-mail |
| `RESEND_API_KEY` | Secret | your Resend key |
