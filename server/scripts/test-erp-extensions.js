// Integration check for Phase 2-5 extensions & new modules against a RUNNING server.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { q, pool } from '../src/db.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `xa-${tag}`, B = `xb-${tag}`
let passed = 0
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); passed++; console.log('PASS', name) }

async function call(method, path, body, token) {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const login = async (school, username) => (await call('POST', '/auth/login', { school, username, password: 'password-123' })).body.token

try {
  const hash = await bcrypt.hash('password-123', 4)
  for (const code of [A, B]) {
    const s = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Ext Test ${code}`])).rows[0]
    await q("INSERT INTO users (school_id, name, username, password_hash, role, phone) VALUES ($1,'Admin','boss',$2,'admin',$3)", [s.id, hash, code === A ? '9876543210' : '9876543211'])
  }
  const ta = await login(A, 'boss'), tb = await login(B, 'boss')

  // 1. Class & student setup
  const clsA = (await call('POST', '/classes', { name: 'Class IX', section: 'A' }, ta)).body
  const stA = (await call('POST', '/students', { admission_no: 'A1', name: 'Rohan', class_id: clsA.id, roll_no: 1 }, ta)).body
  const staffA = (await call('POST', '/staff', { name: 'Meera Devi', designation: 'TGT' }, ta)).body

  // 2. Grade scale, split marks, remarks, combined result
  check('get grade scale', (await call('GET', '/exams/grade-scale', null, ta)).body.length >= 2)
  check('update grade scale', (await call('PUT', '/exams/grade-scale', { scale: [[85, 'A+'], [60, 'A'], [33, 'B'], [0, 'F']] }, ta)).status === 200)
  const ex1 = (await call('POST', '/exams', { name: 'Term 1' }, ta)).body
  const ex2 = (await call('POST', '/exams', { name: 'Term 2' }, ta)).body
  check('save split subject', (await call('PUT', `/exams/${ex1.id}/subjects`, { classId: clsA.id, items: [{ subject: 'Science', theoryMax: 80, internalMax: 20, passMarks: 33 }] }, ta)).status === 200)
  await call('PUT', `/exams/${ex2.id}/subjects`, { classId: clsA.id, items: [{ subject: 'Science', maxMarks: 100, passMarks: 33 }] }, ta)
  const s1 = (await call('GET', `/exams/${ex1.id}/subjects?classId=${clsA.id}`, null, ta)).body[0]
  const s2 = (await call('GET', `/exams/${ex2.id}/subjects?classId=${clsA.id}`, null, ta)).body[0]
  check('save split marks', (await call('PUT', `/exams/${ex1.id}/marks`, { classId: clsA.id, subjectId: s1.id, records: [{ studentId: stA.id, theoryMarks: 70, internalMarks: 18 }] }, ta)).status === 200)
  await call('PUT', `/exams/${ex2.id}/marks`, { classId: clsA.id, subjectId: s2.id, records: [{ studentId: stA.id, marks: 72 }] }, ta)
  check('save remarks & co-scholastic', (await call('PUT', `/exams/${ex1.id}/remarks`, { classId: clsA.id, records: [{ studentId: stA.id, remark: 'Good progress', coGrades: { Discipline: 'A' } }] }, ta)).status === 200)
  const rc = (await call('GET', `/exams/${ex1.id}/reportcard/${stA.id}`, null, ta)).body
  check('reportcard includes split marks + remark + custom grade', rc.card.total === 88 && rc.card.grade === 'A+' && rc.card.remark === 'Good progress' && rc.card.coGrades.Discipline === 'A')
  const comb = (await call('GET', `/exams/combined?classId=${clsA.id}&examIds=${ex1.id},${ex2.id}&weights=50,50`, null, ta)).body
  check('combined weighted result is 80%', comb.rows[0].percent === 80 && comb.rows[0].grade === 'A')

  // 3. Fee installments & late fees + head summary
  const inst = await call('POST', '/fees/charges/installments', { classId: clsA.id, label: 'Tuition', totalAmount: 4000, count: 4, firstDueDate: '2025-01-10' }, ta)
  check('installments created', inst.status === 201 && inst.body.created === 4)
  const late = await call('POST', '/fees/charges/late-fee', { classId: clsA.id, period: '2025-02', amount: 150 }, ta)
  check('late fee applied to overdue student', late.status === 200 && late.body.applied === 1)
  const led = (await call('GET', `/fees/ledger/${stA.id}`, null, ta)).body
  check('ledger balance & headSummary', led.balance === 4150 && led.headSummary.length >= 1)

  // 4. Admissions -> Admit to student
  const adm = (await call('POST', '/admissions', { applicantName: 'Kavya', classId: clsA.id, guardianName: 'Suresh', guardianPhone: '9988776655' }, ta)).body
  check('admission created', !!adm.id && adm.status === 'enquiry')
  check('cross-tenant admission blocked', (await call('GET', '/admissions', null, tb)).body.length === 0)
  const admitted = await call('POST', `/admissions/${adm.id}/admit`, { admissionNo: 'A2', classId: clsA.id, rollNo: 2 }, ta)
  check('admit student creates student row', admitted.status === 201 && !!admitted.body.studentId)

  // 5. Timetable
  check('save timetable', (await call('PUT', '/timetable', { classId: clsA.id, slots: [{ dayOfWeek: 1, periodNo: 1, startTime: '09:00', subject: 'Maths' }] }, ta)).status === 200)
  check('get timetable', (await call('GET', `/timetable?classId=${clsA.id}`, null, ta)).body.length === 1)

  // 6. Library
  const bk = (await call('POST', '/library/books', { title: 'NCERT Science', author: 'NCERT', copies: 2 }, ta)).body
  check('book created', bk.id > 0)
  const iss = (await call('POST', '/library/issues', { bookId: bk.id, studentId: stA.id, dueOn: '2026-12-30' }, ta)).body
  check('book issued', iss.id > 0)
  check('book returned', (await call('PUT', `/library/issues/${iss.id}/return`, null, ta)).status === 200)

  // 7. Transport
  const rt = (await call('POST', '/transport/routes', { name: 'North Bus', vehicleNo: 'HP-01-1234', monthlyFee: 800 }, ta)).body
  check('route created', rt.id > 0)
  check('assign student to route', (await call('PUT', '/transport/assign', { studentId: stA.id, routeId: rt.id, stopName: 'Chowk' }, ta)).status === 200)
  check('route assignment visible', (await call('GET', '/transport/assignments', null, ta)).body.length === 1)

  // 8. Payroll
  check('save staff salary', (await call('PUT', `/payroll/salaries/${staffA.id}`, { basic: 25000, allowances: 5000, deductions: 1000 }, ta)).status === 200)
  const gen = await call('POST', '/payroll/payslips/generate', { month: '2026-12' }, ta)
  check('generate payslip', gen.status === 200 && gen.body.created === 1)
  const slips = (await call('GET', '/payroll/payslips?month=2026-12', null, ta)).body
  check('payslip net_pay is 29000', slips.length === 1 && slips[0].net_pay === 29000)
  check('mark payslip paid', (await call('PUT', `/payroll/payslips/${slips[0].id}/pay`, { paidOn: '2026-12-03' }, ta)).status === 200)

  // 9. OTP request works (does not leak across schools)
  const otpReq = await call('POST', '/auth/otp/request', { school: A, phone: '9876543210' })
  check('otp request returns ok', otpReq.status === 200 && otpReq.body.ok === true)

  console.log(`\nALL ${passed} EXTENSION CHECKS PASSED`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
