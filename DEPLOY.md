# Putting the ERP online

Nothing here needs code changes. You need a server, a domain and a managed or self-run PostgreSQL.

## What to buy / choose
- **Server:** any small VPS (2 GB RAM is enough for dozens of schools) or a container host. Needs Node 22 or Docker.
- **Database:** PostgreSQL 15+. Managed (Neon, Supabase, RDS) is easiest because backups come with it.
- **Domain + HTTPS:** point a domain at the server and put Caddy or nginx in front (Caddy gets HTTPS certificates automatically).

## Environment variables (see `server/.env.example`)
| Variable | Notes |
|---|---|
| `DATABASE_URL` | Use a **strong** database password, not the local `NayaPass123`. |
| `APP_DATABASE_URL` | Restricted role `erp_app` that school requests use, so Postgres enforces row-level security. `npm run migrate` creates the role from this URL (same database, strong password). Without it the server warns and isolation relies on app code only. |
| `JWT_SECRET` | 32+ random characters. Changing it logs everyone out. |
| `SUPER_ADMIN_USERNAME` / `SUPER_ADMIN_PASSWORD` | The platform owner login. 12+ characters. |
| `TRUST_PROXY=1` | Set this behind Caddy/nginx so rate limits and the audit log see the real client IP. |
| `ALLOW_SIGNUP=false` | Closes public signup (create schools yourself or leave it open for trials). |
| `RATE_LIMIT_PER_MIN` | Optional, default 600 requests per IP per minute on `/api`. |

## Run with Docker
```
docker build -t school-erp .
docker run -d --restart unless-stopped -p 4000:4000 --env-file server/.env school-erp
```
The container applies the schema on start (`migrate` is safe to repeat), then serves the API and the web app on port 4000.

## Run without Docker
```
cd client && npm ci && npm run build
cd ../server && npm ci --omit=dev && npm run migrate && npm start
```
Keep it alive with pm2 or a systemd service.

## Caddy (HTTPS in two lines)
```
erp.yourdomain.com {
  reverse_proxy localhost:4000
}
```

## Backups (do this before the first real school)
- `npm run backup` (in `server/`) writes a `pg_dump` file to `server/backups/` and keeps the newest 14.
  On Windows set `PG_DUMP` to the full path of `pg_dump.exe` if it is not on PATH.
- Schedule it daily: Windows Task Scheduler or `0 2 * * * cd /app/server && npm run backup`.
- **Off-site copy:** set up encrypted upload to cloud storage, see "Off-site backup" below. A backup on the same disk is not a backup.
- Restore: `pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backups/<file>.dump`. The restore was tested on this project.
- If you use a managed database, turn on its automatic backups as well.

## Before you sell
1. Change the Postgres password and the platform owner password. Never reuse the demo logins.
2. Set plan prices on the platform page, then record each school's payment there; it extends their access.
3. Check the CI is green (`.github/workflows/ci.yml` runs all test suites on every push).
4. Write your terms, privacy policy and data-retention promise. This holds children's data. Get a lawyer's view for India's DPDP Act.
5. Decide who handles support and how a school that leaves gets its data (admins can already download it from "Teachers & logins").

## Razorpay (online subscription payment)

1. In the Razorpay dashboard, copy your **Key Id** and **Key Secret** (use Test Mode first) into `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
2. Dashboard, Settings, Webhooks, add `https://YOUR-DOMAIN/api/billing/webhook`, tick **payment.captured** and **order.paid**, choose a secret and put it in `RAZORPAY_WEBHOOK_SECRET`. The webhook is what extends a school even if its admin closes the browser before Checkout returns.
3. Restart. Each school admin now sees **Subscription** in the menu: pick months, pay, access extends, a receipt is printable. Set plan prices first (platform owner page), a plan without a price cannot be paid for online.
4. Test: pay with Razorpay's test card in Test Mode, then check the payment shows in the school's history. Go live by swapping in live keys and a live webhook.
`npm run test:billing` checks all of this without calling Razorpay (it needs the `RAZORPAY_*` values and `RAZORPAY_API_URL=http://localhost:4010` in the server's environment, as in `.github/workflows/ci.yml`).

## Password reset by email

1. Pick any SMTP provider (Gmail with an app password, Brevo, Zoho, Amazon SES) and set `SMTP_URL`, for example `smtps://you@gmail.com:APP-PASSWORD@smtp.gmail.com:465`, plus `MAIL_FROM` (the sender address) and `APP_URL` (your site, for example `https://erp.yourdomain.com`; the reset link is built from it).
2. Without `SMTP_URL` the server only prints the email (with the link) to its console, which is fine on your own computer and wrong in production.
3. A user can only reset by email if an address is saved on their login: new schools enter one at signup, and an admin can add or change any email on the "Teachers & logins" page. Users without one ask their admin to reset the password.
4. Links work once and expire after one hour. A reset or an admin password change signs out that user's older sessions.
`npm run test:reset` checks all of this except the real mail delivery. Send yourself one real reset mail after you set the SMTP values.

## Error monitoring

- Every server error, crash and browser JavaScript error is saved once (with a counter) and listed on the platform owner's home page under **Errors**. Mark one resolved after you fix it; it reopens by itself if it happens again.
- Set `ALERT_EMAIL` (needs the SMTP settings above) to get an email the first time a new error appears.
- Add an uptime monitor (UptimeRobot or Better Stack, both have free plans) on `https://YOUR-DOMAIN/api/health`. It answers 200 only when the database responds, 503 otherwise.
- The server exits after an unexpected crash on purpose, so run it under something that restarts it (Docker `restart: always`, pm2 or systemd).
`npm run test:errors` covers the log, the owner-only access and the health check. The alert email itself is not tested.

## Off-site backup

`npm run backup` can also send each backup to cloud storage, **encrypted** (AES-256-GCM) with a passphrase only you know, so the storage provider never sees student data.

1. Make a bucket at any S3-compatible provider. Cloudflare R2 (generous free tier) and Backblaze B2 are the easy ones; AWS S3 and MinIO work too. Create an access key limited to that bucket.
2. Put these in `server/.env`:
   - `BACKUP_S3_BUCKET`, `BACKUP_S3_KEY_ID`, `BACKUP_S3_SECRET`
   - `BACKUP_S3_ENDPOINT` (R2: `https://<account-id>.r2.cloudflarestorage.com`; B2: `https://s3.<region>.backblazeb2.com`; leave empty for AWS S3, and then set `BACKUP_S3_REGION`)
   - `BACKUP_PASSPHRASE`: at least 12 characters. **Store it in your password manager as well. Without it the backups cannot be opened, and nobody can recover it for you.**
   - Optional: `BACKUP_REMOTE_KEEP` (default 30 files kept in storage), `BACKUP_S3_PREFIX` (default `svm-backups/`).
3. Run `npm run backup` once and look for `Off-site OK`. Then schedule it daily as before.
4. The platform owner's home page shows **Last off-site backup** and turns red after 36 hours, so a stopped schedule does not go unnoticed. A failed backup also shows up in the Errors list (and in your `ALERT_EMAIL` inbox).
5. **Practice a restore before you need one**, into a scratch database (never the live one by accident):
   ```
   createdb svm_restore_test
   set RESTORE_DATABASE_URL=postgresql://user:pass@localhost:5432/svm_restore_test
   npm run restore -- latest
   ```
   `latest` means the newest file in storage; you can also pass a storage key or a file path (`.dump` or encrypted `.dump.enc`). Set `PG_RESTORE` to the full path of `pg_restore` if it is not on PATH. For a real disaster, restore into a fresh database, point `DATABASE_URL` at it, and run `npm run migrate`.
`npm run test:backup` checks encryption, upload, retention, failures and a real restore (it plays the storage service itself, so it needs no account). It needs `pg_dump` and `pg_restore` (set `PG_DUMP` and `PG_RESTORE` if they are not on PATH) and is not part of CI. The upload to a real provider is not tested until you try it once.
