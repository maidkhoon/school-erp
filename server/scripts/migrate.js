// Creates the database (if missing), applies sql/schema.sql and creates the first admin.
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import bcrypt from 'bcryptjs'

const url = process.env.DATABASE_URL
if (!url) { console.error('DATABASE_URL missing. Copy .env.example to .env and fill it in.'); process.exit(1) }

async function connect() {
  const c = new pg.Client({ connectionString: url })
  try {
    await c.connect()
    return c
  } catch (e) {
    if (e.code !== '3D000') throw e // 3D000 = database does not exist
    const u = new URL(url)
    const dbName = u.pathname.slice(1)
    if (!/^[a-z0-9_]+$/i.test(dbName)) throw new Error('Unsafe database name')
    u.pathname = '/postgres'
    const admin = new pg.Client({ connectionString: u.toString() })
    await admin.connect()
    await admin.query(`CREATE DATABASE "${dbName}"`)
    await admin.end()
    console.log(`Created database "${dbName}"`)
    const c2 = new pg.Client({ connectionString: url })
    await c2.connect()
    return c2
  }
}

const here = path.dirname(fileURLToPath(import.meta.url))
const db = await connect()
await db.query(fs.readFileSync(path.join(here, '../sql/schema.sql'), 'utf8'))
console.log('Schema applied.')

// Ordered incremental migrations (server/sql/migrations/*.sql)
await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())')
const migDir = path.join(here, '../sql/migrations')
if (fs.existsSync(migDir)) {
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()
  const done = new Set((await db.query('SELECT filename FROM schema_migrations')).rows.map((r) => r.filename))
  for (const f of files) {
    if (done.has(f)) continue
    const sql = fs.readFileSync(path.join(migDir, f), 'utf8')
    await db.query('BEGIN')
    try {
      await db.query(sql)
      await db.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [f])
      await db.query('COMMIT')
      console.log(`Migration applied: ${f}`)
    } catch (e) {
      await db.query('ROLLBACK')
      throw e
    }
  }
}

// Platform owner (can create/suspend schools, cannot see school data)
const sup = await db.query("SELECT count(*)::int AS n FROM users WHERE role='super_admin'")
if (sup.rows[0].n === 0) {
  const { SUPER_ADMIN_USERNAME, SUPER_ADMIN_PASSWORD } = process.env
  if (!SUPER_ADMIN_USERNAME || !SUPER_ADMIN_PASSWORD || SUPER_ADMIN_PASSWORD.length < 12) {
    console.error('No platform owner exists. Set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD (12+ chars) in .env and run again.')
    process.exit(1)
  }
  await db.query("INSERT INTO users (name, username, password_hash, role) VALUES ('Platform Owner',$1,$2,'super_admin')", [SUPER_ADMIN_USERNAME, await bcrypt.hash(SUPER_ADMIN_PASSWORD, 10)])
  console.log(`Platform owner "${SUPER_ADMIN_USERNAME}" created.`)
}

// Optional first school + its admin on a fresh database. Without SCHOOL_SLUG it is skipped: schools sign up at /signup.
const sch = await db.query('SELECT count(*)::int AS n FROM schools')
const { ADMIN_USERNAME, ADMIN_PASSWORD, ADMIN_NAME = 'Administrator', SCHOOL_SLUG, SCHOOL_NAME } = process.env
if (sch.rows[0].n === 0 && !SCHOOL_SLUG) console.log('No school created (SCHOOL_SLUG not set). Schools sign up at /signup.')
else if (sch.rows[0].n === 0) {
  if (!SCHOOL_NAME || !ADMIN_USERNAME || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) {
    console.error('SCHOOL_SLUG is set, so also set SCHOOL_NAME, ADMIN_USERNAME and ADMIN_PASSWORD (8+ chars) in .env, or remove SCHOOL_SLUG.')
    process.exit(1)
  }
  const s = await db.query("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [SCHOOL_SLUG, SCHOOL_NAME])
  await db.query("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,$2,$3,$4,'admin')", [s.rows[0].id, ADMIN_NAME, ADMIN_USERNAME, await bcrypt.hash(ADMIN_PASSWORD, 10)])
  console.log(`School "${SCHOOL_SLUG}" and its admin "${ADMIN_USERNAME}" created.`)
}
// Restricted role used by school requests (subject to row-level security). Optional: without it RLS is not enforced.
if (process.env.APP_DATABASE_URL) {
  const u = new URL(process.env.APP_DATABASE_URL)
  const role = decodeURIComponent(u.username), pw = decodeURIComponent(u.password)
  if (!/^[a-z_][a-z0-9_]*$/i.test(role) || !pw) { console.error('APP_DATABASE_URL needs a simple role name and a password'); process.exit(1) }
  const lit = `'${pw.replace(/'/g, "''")}'`
  const exists = (await db.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rows.length
  // Managed Postgres (Neon, RDS) owners are not superusers and may not touch SUPERUSER/BYPASSRLS flags on an existing role: only set them on CREATE, and verify below.
  await db.query(exists ? `ALTER ROLE "${role}" LOGIN PASSWORD ${lit}` : `CREATE ROLE "${role}" LOGIN PASSWORD ${lit} NOSUPERUSER NOBYPASSRLS`)
  const fl = (await db.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=$1', [role])).rows[0]
  if (fl.rolsuper || fl.rolbypassrls) { console.error(`Role "${role}" is superuser/bypassrls, so row-level security would NOT apply. Use a plain role name.`); process.exit(1) }
  const dbName = (await db.query('SELECT current_database() AS n')).rows[0].n
  await db.query(`
    GRANT CONNECT ON DATABASE "${dbName}" TO "${role}";
    GRANT USAGE ON SCHEMA public TO "${role}";
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${role}";
    REVOKE INSERT, UPDATE, DELETE ON plans FROM "${role}";
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${role}";
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${role}";
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "${role}";`)
  console.log(`Restricted role "${role}" ready (row-level security enforced for school requests).`)
}
await db.end()
