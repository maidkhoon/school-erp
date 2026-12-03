import 'dotenv/config'
import pg from 'pg'
import { AsyncLocalStorage } from 'node:async_hooks'

// Return DATE columns as plain 'YYYY-MM-DD' strings (no timezone shifting)
pg.types.setTypeParser(1082, (v) => v)

// Two connections to the same database:
//  - pool    : owner/admin role. Login, signup, platform-owner routes and migrations. Bypasses row-level security.
//  - appPool : restricted role (APP_DATABASE_URL). Every school request runs here, inside a transaction that sets
//              app.school_id, so Postgres itself hides other schools' rows (see "Row-level security" in schema.sql).
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const appPool = process.env.APP_DATABASE_URL ? new pg.Pool({ connectionString: process.env.APP_DATABASE_URL }) : pool
if (appPool === pool) console.warn('WARNING: APP_DATABASE_URL not set, row-level security is NOT enforced (see DEPLOY.md)')

const school = new AsyncLocalStorage()
/** Runs fn (the rest of a request) with every q()/tx() locked to one school. */
export const inSchool = (schoolId, fn) => {
  if (!Number.isInteger(schoolId)) throw new Error('inSchool needs an integer school id')
  return school.run(schoolId, fn)
}

/** Starts a transaction (caller COMMITs/ROLLBACKs and releases). School-locked when inside inSchool(). */
export async function tx() {
  const sid = school.getStore()
  const c = await (sid ? appPool : pool).connect()
  try { await c.query(sid ? `BEGIN; SELECT set_config('app.school_id','${sid}',true)` : 'BEGIN') } catch (e) { c.release(); throw e }
  return c
}

export async function q(text, params) {
  if (!school.getStore()) return pool.query(text, params)
  const c = await tx()
  try {
    const r = await c.query(text, params)
    await c.query('COMMIT')
    return r
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
}

// Append-only record of who did what (never blocks the request)
export const audit = (req, action, entity, entityId, detail) =>
  q('INSERT INTO audit_log (school_id,user_id,action,entity,entity_id,detail,ip) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [req.user?.school_id ?? null, req.user?.id ?? null, action, entity ?? null, entityId == null ? null : String(entityId), detail ?? null, req.ip])
    .catch((e) => console.error('audit failed:', e.message))

// Today's date in India, as YYYY-MM-DD
export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
