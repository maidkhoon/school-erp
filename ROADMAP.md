# School ERP (SaaS) roadmap

Decisions: shared PostgreSQL database with `school_id` on every school table, Express + React kept (TypeScript later), sold to other schools.

## Phase 1: SaaS core (DONE, verified by `npm run test:tenancy`, 26 checks)
- Multi-tenant data model: `schools`, `plans`, `users.school_id`, `classes/students/staff.school_id`; unique keys are per school.
- Login by school code + username. Platform owner (`super_admin`) logs in with an empty school code.
- Self-service signup with a 30-day trial (`/signup`), can be closed with `ALLOW_SIGNUP=false`.
- Plans with student limits (Trial 100, Starter 500, Standard 2000, Unlimited). Limits are editable in the `plans` table; prices are not set yet.
- Platform page: change plan, +30 days, suspend/activate. Suspended = 403, expired = 402.
- Audit log (`audit_log`) for user, student and attendance changes.
- Existing SVM Karsog data was migrated into the `svm-karsog` school.
- Attendance module (students, staff, WhatsApp absent alerts) is fully tenant-scoped.

## Phase 2: Fees and accounts (DONE except online payment; verified by `npm run test:fees`, 29 checks)
- Fee heads, fee structure per class, "generate charges" for a period (never double-charges), one-off charges and concessions (negative amount).
- Student ledger (balance = charges - payments), gap-free receipt numbers per school, printable receipt, void with reason (payments are never deleted).
- Dues list with WhatsApp reminder link and CSV, collection report by mode and by day with CSV.
- `accountant` role: sees Fees only. Teachers cannot reach fee data.
- Not yet: parents paying school fees online (subscription payment by schools is done), late fees, installments, fee-wise (head-wise) receipts.

## Phase 3: Exams and results (DONE; verified by `npm run test:exams`, 35 checks)
- Admin creates exams and sets subjects (max and pass marks) per class. Teachers enter marks only for their assigned classes, with an Absent option.
- Publish locks marks and subjects for everyone; admin can unpublish to correct.
- Results sheet: total, percentage, grade, PASS/FAIL (every subject must reach pass marks), rank (ties share a rank), PENDING until all subjects have marks. CSV download.
- Printable report card per student (browser print / save as PDF).
- Grade scale is a per-school setting in the database (`schools.grade_scale`, default 90/80/70/60/50/40/33 -> A1..E). There is no screen to edit it yet.
- Not yet: co-scholastic grades, term-wise weighting (e.g. 2 terms combined), remarks, subject teachers, internal/practical split.

## Phase 4: Parent portal and notices (DONE without OTP; verified by `npm run test:portal`, 38 checks)
- Admin creates a parent login (Parents page) and links one or more students. Parents log in with school code + username + password, like staff.
- Parent home is read-only and limited to linked children: attendance by month, fees ledger (voided payments hidden), published results only.
- Notices: admin posts to the whole school or one class; parents see school-wide notices and those for their children's classes.
- Parents are blocked from every staff route (students, classes, attendance, fees, exams, users, reports).
- Not yet: phone + OTP login and automatic SMS/WhatsApp alerts (needs a provider choice), parent self-service password reset, online fee payment (needs Razorpay), push notifications.

## Phase 5: Run it as a business (first half DONE; verified by `npm run test:platform`, 22 checks)
Done:
- Security: helmet headers, 600 req/min/IP rate limit on `/api` (plus the existing login/signup throttle), 1 MB body limit, `TRUST_PROXY` for running behind a proxy.
- Billing (manual): plan prices editable on the Platform page; "Record payment" stores the payment, extends access by N months and sets the plan; payment history per school.
- Backups: `npm run backup` (pg_dump, keeps newest 14). A restore into a scratch database was tested.
- Data export: school admins download all their data as one JSON file (no password hashes).
- Per-school branding: logo (resized in the browser, stored as a small PNG data URL), main colour (re-themes the app), address and phone, set on the "School profile" page; logo and address appear on the header, receipts and report cards. Verified by `npm run test:branding` (16 checks) and a browser check of the header and settings page; the receipt and report-card print layouts were built but not opened.
- Row-Level Security: every school table has a policy keyed on `app.school_id`, set per transaction by the server; school requests connect as the non-superuser `erp_app` role. Verified by `npm run test:rls` (22 checks run directly against the database) and all other suites passing under it. Login, signup and platform-owner routes use the owner connection. Needs `APP_DATABASE_URL`.
- Online subscription payment: a school admin pays for N months with Razorpay Checkout (Subscription page); the amount is computed on the server, a signed webhook or the browser callback settles the order exactly once and extends access, an expired school can still open the billing page to renew, printable receipts. Verified by `npm run test:billing` (28 checks against a fake Razorpay). Needs the `RAZORPAY_*` keys, see [DEPLOY.md](DEPLOY.md).
- Password reset by email: "Forgot password" on the login page, one-hour single-use links (only a hash is stored), the same answer whether or not the account exists, rate limited, and a reset or admin password change signs out older sessions. Users carry an optional email (asked at signup, editable by admins). Verified by `npm run test:reset` (20 checks); real mail delivery needs `SMTP_URL`, see [DEPLOY.md](DEPLOY.md).
- Error monitoring: server errors, crashes and browser errors are deduplicated into an error log the platform owner reads and resolves on the Platform page, optional first-occurrence email alert, a health check that also pings the database for uptime monitors. Verified by `npm run test:errors` (17 checks). See [DEPLOY.md](DEPLOY.md).
- Off-site backup: `npm run backup` also uploads an encrypted copy (AES-256-GCM, passphrase only the owner holds) to S3-compatible storage, verifies it arrived, keeps the newest 30, records the time on the Platform page (red after 36 hours) and reports failures to the error log. `npm run restore` restores the latest or a named backup into a scratch database and refuses to touch the live one by accident. Verified by `npm run test:backup` (17 checks, including a real restore); not yet tried against a real provider.
- Deployment: `Dockerfile`, `.github/workflows/ci.yml` (runs every test suite on push), [DEPLOY.md](DEPLOY.md) with env vars, Caddy, backup schedule and a pre-sale checklist.

Not done yet:
- Razorpay Subscriptions (automatic repeat charge). Today a school pays by hand with Razorpay Checkout each renewal, see "Online subscription payment" above.
- (Row-Level Security: DONE, see Done above.)
- TypeScript.
- Later modules: timetable, library, transport, HR/payroll, admissions.

## What I need from you (not code)
Razorpay account for Phase 2/5, an SMS/WhatsApp provider choice for Phase 4, a domain and hosting choice for Phase 5, and plan prices when you decide them.
