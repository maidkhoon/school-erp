# School ERP: multi-school SaaS (attendance, fees, exams, parent portal)

Server: Node + Express + PostgreSQL. Client: React + Vite + Tailwind.

## One-time setup
1. In `server/`, copy `.env.example` to `.env` and fill in your PostgreSQL password,
   a long JWT_SECRET, and the first admin username/password.
2. `cd server && npm run migrate`  (creates the database, tables and the platform owner; a first school only if `SCHOOL_SLUG` is set)
3. Optional demo data (fake students): `npm run seed:demo`

## Run
    cd server && npm run dev      # API on http://localhost:4000
    cd client && npm run dev      # App on http://localhost:5174

## Features
- Teacher: mark today's attendance (Present / Absent / Leave) for assigned classes only
- Admin: any date, students (add/edit/CSV import), classes, staff attendance, teacher logins,
  daily summary, monthly report with CSV download (below 75% highlighted)
- Parent alert: one-click WhatsApp message for absent students (no paid service; logged)

## Not yet (later phases)
SMS provider, automatic alerts, fees, results, parent login.

## Multi-school (SaaS) notes
- Log in with **school code** + username. Each school has its own code (chosen at signup). The platform owner leaves the school code empty (credentials: `SUPER_ADMIN_*` in `server/.env`).
- New schools sign up at `/signup` (30-day trial). Set `ALLOW_SIGNUP=false` in `server/.env` to close signup.
- `npm run seed:demo` creates a separate `demo-school` (demo.admin / demo-admin-123, demo.teacher / demo-teacher-123, fake data).
- With the API running, `npm run test:tenancy` (in `server/`) checks that schools cannot see each other's data.
- Roadmap: see `ROADMAP.md`.

## Going live
See [DEPLOY.md](DEPLOY.md) (hosting, backups, env vars) and [ROADMAP.md](ROADMAP.md).
