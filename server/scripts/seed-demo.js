// DEMO DATA ONLY: a separate "demo-school" tenant with fake classes, students, an admin and a teacher.
// It never touches real schools. Do not run in production.
import 'dotenv/config'
import bcrypt from 'bcryptjs'
import { pool } from '../src/db.js'

if (process.env.NODE_ENV === 'production') { console.error('Refusing to seed demo data in production.'); process.exit(1) }

const classes = [['Class V', 'A'], ['Class VI', 'A'], ['Class X', 'A']]
const adminPass = process.env.DEMO_ADMIN_PASSWORD || 'demo-admin-123'
const teacherPass = process.env.DEMO_TEACHER_PASSWORD || 'demo-teacher-123'
const q = (t, p) => pool.query(t, p)

const { rows: sc } = await q(
  `INSERT INTO schools (slug, name, plan_id) VALUES ('demo-school','Demo School (fake data)','unlimited')
   ON CONFLICT (slug) DO UPDATE SET name=EXCLUDED.name RETURNING id`)
const sid = sc[0].id

const user = async (name, username, pass, role) => (await q(
  `INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,$2,$3,$4,$5)
   ON CONFLICT (COALESCE(school_id,0), lower(username)) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
  [sid, name, username, await bcrypt.hash(pass, 10), role])).rows[0].id
await user('Demo Admin', 'demo.admin', adminPass, 'admin')
const teacherId = await user('Demo Teacher', 'demo.teacher', teacherPass, 'teacher')

let n = 0
for (const [i, [name, section]] of classes.entries()) {
  const { rows: c } = await q(
    `INSERT INTO classes (school_id, name, section) VALUES ($1,$2,$3) ON CONFLICT (school_id, name, section) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
    [sid, name, section])
  if (i === 0) await q('INSERT INTO teacher_classes VALUES ($1,$2) ON CONFLICT DO NOTHING', [teacherId, c[0].id])
  for (let k = 1; k <= 8; k++) {
    n++
    await q(
      `INSERT INTO students (school_id,admission_no,name,class_id,roll_no,guardian_name,guardian_phone) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (school_id, admission_no) DO NOTHING`,
      [sid, `DEMO-${n}`, `Demo Student ${n}`, c[0].id, k, `Demo Parent ${n}`, `90000000${String(n).padStart(2, '0')}`])
  }
}
await q(`INSERT INTO staff (school_id, name, designation) SELECT $1,'Demo Staff 1','Teacher' WHERE NOT EXISTS (SELECT 1 FROM staff WHERE school_id=$1 AND name='Demo Staff 1')`, [sid])
console.log(`Demo school ready. School code: demo-school | demo.admin / ${adminPass} | demo.teacher / ${teacherPass}`)
await pool.end()
