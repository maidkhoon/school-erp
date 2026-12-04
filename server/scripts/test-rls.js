// Proves the DATABASE (not the app code) isolates schools. Connects as the restricted role directly.
// Needs APP_DATABASE_URL and a migrated database.
import 'dotenv/config'
import pg from 'pg'

if (!process.env.APP_DATABASE_URL) { console.error('APP_DATABASE_URL not set'); process.exit(1) }
const admin = new pg.Client({ connectionString: process.env.DATABASE_URL })
const app = new pg.Client({ connectionString: process.env.APP_DATABASE_URL })
await admin.connect(); await app.connect()

let failed = 0
const ok = (cond, name) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (!cond) failed++ }
const tag = 'rlstest' + Date.now().toString(36)
const ids = []
try {
  for (const n of ['a', 'b']) {
    const s = (await admin.query("INSERT INTO schools (slug,name) VALUES ($1,$2) RETURNING id", [`${tag}-${n}`, `RLS ${n}`])).rows[0].id
    const c = (await admin.query("INSERT INTO classes (school_id,name) VALUES ($1,'X') RETURNING id", [s])).rows[0].id
    const st = (await admin.query("INSERT INTO students (school_id,admission_no,name,class_id) VALUES ($1,'1','S',$2) RETURNING id", [s, c])).rows[0].id
    await admin.query("INSERT INTO attendance (student_id,date,status) VALUES ($1,'2026-01-01','P')", [st])
    ids.push({ s, c, st })
  }
  const [A, B] = ids
  // run sql as the app role inside a transaction locked to school `sid` (or none)
  const as = async (sid, sql, params) => {
    await app.query(sid == null ? 'BEGIN' : `BEGIN; SELECT set_config('app.school_id','${sid}',true)`)
    try { return await app.query(sql, params) } finally { await app.query('ROLLBACK') }
  }
  const count = async (sid, table, where = '') => (await as(sid, `SELECT count(*)::int n FROM ${table} ${where}`)).rows[0].n

  ok(await count(null, 'students') === 0, 'no school context sees no students')
  ok(await count(null, 'schools') === 0, 'no school context sees no schools')
  ok(await count(A.s, 'students') === (await admin.query('SELECT count(*)::int n FROM students WHERE school_id=$1', [A.s])).rows[0].n, 'school A sees exactly its own students')
  ok(await count(A.s, 'students', `WHERE school_id=${B.s}`) === 0, "school A cannot see school B's students even when asking for them")
  ok(await count(A.s, 'schools') === 1, 'school A sees only its own school row')
  ok(await count(A.s, 'attendance') === 1 && await count(A.s, 'attendance', `WHERE student_id=${B.st}`) === 0, "child table (attendance) follows the student's school")
  ok(await count(A.s, 'users', 'WHERE school_id IS NULL') === 0, 'platform owner user is invisible to schools')
  for (const t of ['classes', 'fee_heads', 'fee_charges', 'fee_payments', 'exams', 'notices', 'audit_log', 'staff', 'certificates', 'ptm_slots', 'expenses', 'syllabus_topics', 'biometric_devices', 'gps_pings', 'user_push_tokens']) ok(await count(A.s, t, `WHERE school_id=${B.s}`) === 0, `${t}: no rows of other school`)
  try { await as(A.s, "INSERT INTO classes (school_id,name) VALUES ($1,'hack')", [B.s]); ok(false, 'insert into another school is rejected') } catch { ok(true, 'insert into another school is rejected') }
  ok((await as(A.s, "UPDATE students SET name='pwned' WHERE school_id=$1", [B.s])).rowCount === 0, 'update of another school affects 0 rows')
  ok((await as(A.s, 'DELETE FROM classes WHERE school_id=$1', [B.s])).rowCount === 0, 'delete in another school affects 0 rows')
  try { await as(A.s, "INSERT INTO attendance (student_id,date,status) VALUES ($1,'2026-02-02','P')", [B.st]); ok(false, 'attendance for another school student is rejected') } catch { ok(true, 'attendance for another school student is rejected') }
  ok((await as(A.s, 'SELECT count(*)::int n FROM plans')).rows[0].n > 0, 'plans are readable')
  try { await as(A.s, "UPDATE plans SET price_monthly=1"); ok(false, 'plans are read-only') } catch { ok(true, 'plans are read-only') }
  ok((await app.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows.every((r) => !r.rolsuper && !r.rolbypassrls), 'app role is neither superuser nor BYPASSRLS')
} finally {
  await admin.query('DELETE FROM schools WHERE slug LIKE $1', [`${tag}-%`])
  await admin.end(); await app.end()
}
console.log(failed ? `\n${failed} FAILED` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
