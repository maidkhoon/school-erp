// E2EE teacher-parent-student chat, against a RUNNING server. Uses the real browser crypto module (client/src/chatCrypto.js)
// so it proves a real encrypt/decrypt round trip, and that the server/database/other users cannot read anything.
// Creates two throwaway schools and removes them.
import 'dotenv/config'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import pg from 'pg'
import { q, pool } from '../src/db.js'
import * as C from '../../client/src/chatCrypto.js'

const base = `http://localhost:${process.env.PORT || 4000}/api`
const tag = Math.random().toString(36).slice(2, 7)
const A = `ca-${tag}`, B = `cb-${tag}`
let passed = 0
const check = (name, cond) => { assert.ok(cond, `FAIL: ${name}`); passed++; console.log('PASS', name) }
const rejects = async (p) => { try { await p; return false } catch { return true } }

async function call(method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const login = async (school, username) => (await call('POST', '/auth/login', { school, username, password: 'password-123' })).body.token
const PASS = 'correct horse battery staple'

// a logged-in person; setup() gives them a chat identity
async function person(school, username) {
  const token = await login(school, username)
  const me = (await call('GET', '/auth/me', null, token)).body.user
  return { token, id: me.id, pass: PASS + username }
}
async function setup(p) {
  const id = await C.createIdentity(p.pass)
  const r = await call('PUT', '/chat/keys', { pub: id.pub, wrapped: id.wrapped, salt: id.salt }, p.token)
  p.pub = id.pub; p.priv = id.privateKey
  return r
}

try {
  const hash = await bcrypt.hash('password-123', 4)
  const sch = {}
  for (const code of [A, B]) {
    sch[code] = (await q("INSERT INTO schools (slug, name, plan_id) VALUES ($1,$2,'unlimited') RETURNING id", [code, `Chat Test ${code}`])).rows[0].id
    await q("INSERT INTO users (school_id, name, username, password_hash, role) VALUES ($1,'Boss','boss',$2,'admin')", [sch[code], hash])
  }
  const ta = await login(A, 'boss'), tb = await login(B, 'boss')
  const c5 = (await call('POST', '/classes', { name: 'Class V' }, ta)).body, c6 = (await call('POST', '/classes', { name: 'Class VI' }, ta)).body
  const cB = (await call('POST', '/classes', { name: 'Class V' }, tb)).body
  const mk = async (adm, name, cls, tok = ta) => (await call('POST', '/students', { admission_no: adm, name, class_id: cls.id }, tok)).body
  const kid1 = await mk('1', 'Kid One', c5), kid2 = await mk('2', 'Kid Two', c6), kidB = await mk('1', 'Other School Kid', cB, tb)
  const user = (body, tok = ta) => call('POST', '/auth/users', { password: 'password-123', ...body }, tok)
  await user({ name: 'Teacher One', username: 't1', role: 'teacher', classIds: [c5.id] })
  await user({ name: 'Teacher Two', username: 't2', role: 'teacher', classIds: [c6.id] })
  await user({ name: 'Teacher B', username: 'tb', role: 'teacher', classIds: [cB.id] }, tb)
  await call('POST', '/parents', { name: 'Parent One', username: 'p1', password: 'password-123', studentIds: [kid1.id] }, ta)
  await call('POST', '/parents', { name: 'Parent Other', username: 'p2', password: 'password-123', studentIds: [kid2.id] }, ta)
  await call('POST', '/parents', { name: 'Parent B', username: 'pb', password: 'password-123', studentIds: [kidB.id] }, tb)

  // ---- student logins ----
  const mkStu = (body, tok = ta) => call('POST', '/parents/student-logins', { username: 's1', password: 'password-123', studentId: kid1.id, ...body }, tok)
  check('weak student password rejected', (await mkStu({ password: 'short' })).status === 400)
  check('student of another school rejected', (await mkStu({ studentId: kidB.id })).status === 400)
  check('student login created', (await mkStu({})).status === 201)
  check('second login for same student rejected', (await mkStu({ username: 's1b' })).status === 409)
  check('duplicate username rejected', (await mkStu({ studentId: kid2.id })).status === 409)
  await mkStu({ username: 's2', studentId: kid2.id }); await call('POST', '/parents/student-logins', { username: 'sb', password: 'password-123', studentId: kidB.id }, tb)
  const t1 = await person(A, 't1'), t2 = await person(A, 't2'), p1 = await person(A, 'p1'), p2 = await person(A, 'p2'), s1 = await person(A, 's1'), s2 = await person(A, 's2')
  const tB = await person(B, 'tb'), pB = await person(B, 'pb'), sB = await person(B, 'sb')

  // ---- a student login is locked out of everything except chat ----
  for (const [m, path] of [['GET', '/students'], ['GET', '/classes'], ['GET', `/attendance?classId=${c5.id}`], ['GET', '/fees/dues'], ['GET', '/exams'], ['GET', '/parents'], ['GET', '/auth/users'], ['GET', '/parent/children'], ['GET', '/export/students']]) {
    check(`student blocked from ${m} ${path.split('?')[0]}`, [401, 403].includes((await call(m, path, null, s1.token)).status))
  }
  check('student can list notices', (await call('GET', '/notices', null, s1.token)).status === 200)
  check('admin has no chat access', (await call('GET', '/chat/threads', null, ta)).status === 403)

  // ---- keys: server stores only public key + passphrase-encrypted private key ----
  check('junk public key rejected', (await call('PUT', '/chat/keys', { pub: 'AAAA', wrapped: 'AAAA', salt: 'AAAA' }, t1.token)).status === 400)
  check('teacher keys created', (await setup(t1)).status === 201)
  check('keys are write-once', (await call('PUT', '/chat/keys', { pub: t1.pub, wrapped: 'AAAA', salt: 'AAAA' }, t1.token)).status === 409)
  const stored = (await call('GET', '/chat/keys/me', null, t1.token)).body
  check('server holds the encrypted private key, which unlocks only with the passphrase', stored.hasKeys && !!(await C.unlockIdentity(stored, t1.pass)) && await rejects(C.unlockIdentity(stored, 'wrong passphrase')))
  await setup(t2); await setup(tB)

  // ---- who may start a chat ----
  const cand = (await call('GET', '/chat/candidates', null, t1.token)).body
  check('teacher sees only own-class students', cand.length === 1 && cand[0].id === kid1.id && cand[0].thread_id === null)
  check('student not in own class has no candidate page', (await call('GET', `/chat/candidates/${kid2.id}`, null, t1.token)).status === 404)
  const mkThread = async (who, studentId, parentId, wrapFor) => {
    const key = await C.newThreadKey()
    const wraps = {}
    for (const m of wrapFor) wraps[m.id] = await C.wrapFor(key, m.pub)
    return { key, res: await call('POST', '/chat/threads', { studentId, parentId, wraps }, who.token) }
  }
  check('thread blocked until parent and student have keys', (await call('POST', '/chat/threads', { studentId: kid1.id, parentId: p1.id, wraps: { [t1.id]: 'AAAA', [p1.id]: 'AAAA', [s1.id]: 'AAAA' } }, t1.token)).status === 409)
  await setup(p1); await setup(s1); await setup(p2); await setup(s2)
  check('teacher cannot chat about a student they do not teach', (await mkThread(t2, kid1.id, p1.id, [t2, p1, s1])).res.status === 403)
  check('parent cannot start a thread', (await mkThread(p1, kid1.id, p1.id, [t1, p1, s1])).res.status === 403)
  check('student cannot start a thread', (await mkThread(s1, kid1.id, p1.id, [t1, p1, s1])).res.status === 403)
  check('parent of another student rejected', (await mkThread(t1, kid1.id, p2.id, [t1, p2, s1])).res.status === 400)
  check('missing wrapped keys rejected', (await call('POST', '/chat/threads', { studentId: kid1.id, parentId: p1.id, wraps: { [t1.id]: 'AAAA' } }, t1.token)).status === 400)
  const made = await mkThread(t1, kid1.id, p1.id, [t1, p1, s1])
  check('teacher opens the thread', made.res.status === 201)
  const tid = made.res.body.id
  check('same thread cannot be opened twice', (await mkThread(t1, kid1.id, p1.id, [t1, p1, s1])).res.status === 409)

  // ---- real round trip: everyone in the thread can read, nobody else can ----
  const keyOf = async (p) => C.unwrapThreadKey((await call('GET', `/chat/threads/${tid}`, null, p.token)).body.members.find((m) => m.id === p.id).wrapped_key, p.priv)
  const send = async (p, text) => { const k = await keyOf(p); return call('POST', `/chat/threads/${tid}/messages`, await C.encryptMessage(k, tid, p.id, text), p.token) }
  const SECRET = 'Kid One is weak in fractions, needs extra practice 9f3a'
  check('teacher sends', (await send(t1, SECRET)).status === 201)
  check('parent replies', (await send(p1, 'Thank you, we will practise daily')).status === 201)
  check('student replies', (await send(s1, 'Ok sir')).status === 201)
  const rows = (await call('GET', `/chat/threads/${tid}/messages`, null, p1.token)).body
  check('three messages stored', rows.length === 3)
  for (const [name, p] of [['teacher', t1], ['parent', p1], ['student', s1]]) {
    check(`${name} decrypts the teacher's message`, (await C.decryptMessage(await keyOf(p), tid, rows[0].sender_id, rows[0])) === SECRET)
  }
  const dump = JSON.stringify((await pool.query('SELECT * FROM chat_messages WHERE thread_id=$1', [tid])).rows) + JSON.stringify((await pool.query('SELECT * FROM chat_members WHERE thread_id=$1', [tid])).rows)
  check('plaintext never appears in the database', !dump.includes('fractions') && !dump.includes('9f3a') && !dump.includes('practise'))
  const k1 = await keyOf(t1)
  check('message cannot be re-attributed to another sender', await rejects(C.decryptMessage(k1, tid, p1.id, rows[0])))
  check('message cannot be moved to another thread', await rejects(C.decryptMessage(k1, tid + 1, t1.id, rows[0])))
  const wrongWrapped = (await call('GET', `/chat/threads/${tid}`, null, t1.token)).body.members.find((m) => m.id === t1.id).wrapped_key
  check("another teacher's key cannot unwrap the thread key", await rejects(C.unwrapThreadKey(wrongWrapped, t2.priv)))
  check('only own wrapped key is returned', (await call('GET', `/chat/threads/${tid}`, null, t1.token)).body.members.filter((m) => m.wrapped_key).length === 1)
  check('long message rejected', (await call('POST', `/chat/threads/${tid}/messages`, { iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'A'.repeat(30000) }, t1.token)).status === 400)
  // ---- attachments: encrypted in the client, ciphertext only on the server ----
  const FILE = new TextEncoder().encode('MARKSHEET-SCAN-7c1e confidential bytes')
  const upload = (p, bytes, id = tid) => fetch(`${base}/chat/threads/${id}/files`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${p.token}` }, body: bytes })
  const encFile = await C.encryptFile(k1, tid, t1.id, FILE)
  const up = await upload(t1, encFile)
  const fileId = (await up.json()).id
  check('teacher uploads an encrypted file', up.status === 201 && fileId > 0)
  const down = async (p, fid = fileId) => fetch(`${base}/chat/threads/${tid}/files/${fid}`, { headers: { authorization: `Bearer ${p.token}` } })
  const got = await down(p1)
  check('parent downloads and decrypts the file', got.status === 200 && new TextDecoder().decode(await C.decryptFile(await keyOf(p1), tid, t1.id, await got.arrayBuffer())) === new TextDecoder().decode(FILE))
  check('file cannot be attributed to another sender', await rejects(C.decryptFile(k1, tid, p1.id, encFile)))
  check('file bytes in the database are not plaintext', !Buffer.from((await pool.query('SELECT data FROM chat_files WHERE id=$1', [fileId])).rows[0].data).toString('latin1').includes('MARKSHEET'))
  check('plain (unencrypted-size) tiny upload rejected', (await upload(t1, new Uint8Array(5))).status === 400)
  check('file over 5 MB rejected', [400, 413].includes((await upload(t1, new Uint8Array(5 * 1024 * 1024 + 200))).status))
  for (const [name, p] of [['other teacher', t2], ['other student', s2], ['other-school teacher', tB], ['school admin', { token: ta }]]) {
    check(`${name} cannot download or upload files`, [403, 404].includes((await down(p)).status) && [403, 404].includes((await upload(p, encFile)).status))
  }
  check('after= returns only newer messages', (await call('GET', `/chat/threads/${tid}/messages?after=${rows[1].id}`, null, t1.token)).body.length === 1)

  // ---- outsiders: other teacher, other parent, other student, admin, other school ----
  for (const [name, p] of [['other teacher', t2], ['other parent', p2], ['other student', s2], ['other-school teacher', tB], ['other-school parent', pB], ['other-school student', sB], ['school admin', { token: ta }], ['other-school admin', { token: tb }]]) {
    const read = (await call('GET', `/chat/threads/${tid}/messages`, null, p.token)).status
    const write = (await call('POST', `/chat/threads/${tid}/messages`, { iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAA' }, p.token)).status
    const meta = (await call('GET', `/chat/threads/${tid}`, null, p.token)).status
    check(`${name} cannot read, write or open the thread`, [403, 404].includes(read) && [403, 404].includes(write) && [403, 404].includes(meta))
  }
  check('other teacher sees no threads', (await call('GET', '/chat/threads', null, t2.token)).body.length === 0)
  check('other school sees no threads', (await call('GET', '/chat/threads', null, tB.token)).body.length === 0)
  check('thread list for members shows it', (await call('GET', '/chat/threads', null, s1.token)).body.length === 1 && (await call('GET', '/chat/threads', null, t1.token)).body[0].has_key === true)
  const app = new pg.Client({ connectionString: process.env.APP_DATABASE_URL || process.env.DATABASE_URL })
  await app.connect()
  await app.query(`BEGIN; SELECT set_config('app.school_id','${sch[B]}',true)`)
  const leak = (await app.query('SELECT (SELECT count(*) FROM chat_messages) m, (SELECT count(*) FROM chat_threads) t, (SELECT count(*) FROM chat_members) k')).rows[0]
  await app.query('ROLLBACK'); await app.end()
  check('row-level security hides school A chat rows from school B', !process.env.APP_DATABASE_URL || (leak.m === '0' && leak.t === '0' && leak.k === '0'))

  // ---- key reset: an admin who resets a password (or anyone who replaces keys) must NOT gain access to history ----
  check('parent resets chat keys', (await call('POST', '/chat/keys/reset', null, p1.token)).status === 200)
  check('reset parent can no longer send', (await call('POST', `/chat/threads/${tid}/messages`, { iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAA' }, p1.token)).status === 409)
  const noKey = (await call('GET', `/chat/threads/${tid}`, null, p1.token)).body.members.find((m) => m.id === p1.id)
  check('reset parent holds no thread key', noKey.has_key === false && noKey.wrapped_key === null)
  check('no key to re-share before new keys exist', (await call('PUT', `/chat/threads/${tid}/members/${p1.id}/key`, { wrapped: 'AAAA', fp: 'x' }, t1.token)).status === 409)
  await setup(p1) // new keypair, as a person who forgot the passphrase (or an impersonating admin) would create
  check('new keys alone do not reveal history (still no key for this thread)', (await call('GET', `/chat/threads/${tid}`, null, p1.token)).body.members.find((m) => m.id === p1.id).wrapped_key === null)
  const fp = (await C.fingerprint(p1.pub)).full
  const kt = await keyOf(t1)
  check('re-share with a stale fingerprint is refused', (await call('PUT', `/chat/threads/${tid}/members/${p1.id}/key`, { wrapped: await C.wrapFor(kt, p1.pub), fp: 'deadbeef' }, t1.token)).status === 409)
  check('a member without the key cannot re-share', (await call('PUT', `/chat/threads/${tid}/members/${s1.id}/key`, { wrapped: 'AAAA', fp }, p1.token)).status === 409)
  check('teacher re-shares after checking the code', (await call('PUT', `/chat/threads/${tid}/members/${p1.id}/key`, { wrapped: await C.wrapFor(kt, p1.pub), fp }, t1.token)).status === 200)
  const rows2 = (await call('GET', `/chat/threads/${tid}/messages`, null, p1.token)).body
  check('parent reads old history again with new keys', (await C.decryptMessage(await keyOf(p1), tid, rows2[0].sender_id, rows2[0])) === SECRET)

  // ---- live links are re-checked on every request ----
  await pool.query('DELETE FROM teacher_classes WHERE user_id=$1', [t1.id])
  check('unassigned teacher loses the thread', (await call('GET', `/chat/threads/${tid}/messages`, null, t1.token)).status === 404)
  check('thread is hidden from parent too while unlinked', (await call('GET', '/chat/threads', null, p1.token)).body.length === 0)
  await pool.query('INSERT INTO teacher_classes VALUES ($1,$2)', [t1.id, c5.id])
  check('re-assigning restores it', (await call('GET', `/chat/threads/${tid}/messages`, null, t1.token)).status === 200)
  await call('PUT', `/auth/users/${s1.id}`, { active: false }, ta)
  check('disabled student login cannot use chat', (await call('GET', '/chat/threads', null, s1.token)).status === 401)
  check('thread unusable while student login is disabled', (await call('GET', `/chat/threads/${tid}/messages`, null, t1.token)).status === 404)

  // ---- AI analyze role gate & document extraction ----
  await call('PUT', `/auth/users/${s1.id}`, { active: true }, ta)
  check('student blocked from AI analyze', (await call('POST', `/chat/threads/${tid}/analyze`, { messages: [{ sender: 'T', text: 'hi' }] }, s1.token)).status === 403)
  check('student blocked from extract-doc', (await fetch(`${base}/chat/threads/${tid}/extract-doc`, { method: 'POST', headers: { authorization: `Bearer ${s1.token}`, 'content-type': 'application/octet-stream' }, body: Buffer.from('secret') })).status === 403)
  const extCsv = await fetch(`${base}/chat/threads/${tid}/extract-doc`, {
    method: 'POST',
    headers: { authorization: `Bearer ${t1.token}`, 'content-type': 'application/octet-stream', 'x-file-name': 'marks.csv', 'x-file-type': 'text/csv' },
    body: Buffer.from('Name,Maths\nAsha,92'),
  })
  const extBody = await extCsv.json()
  check('teacher extracts text from csv document', extCsv.status === 200 && extBody.text.includes('Asha,92'))
  const aiTeach = await call('POST', `/chat/threads/${tid}/analyze`, { messages: [{ sender: 'T', text: 'hi', fileName: 'marks.csv', fileText: extBody.text }] }, t1.token)
  check('teacher reaches AI analyze (503 if key unset, 200/400 otherwise)', [200, 400, 502, 503].includes(aiTeach.status))

  console.log(`\nAll ${passed} chat checks passed`)
} finally {
  await q('DELETE FROM schools WHERE slug = ANY($1)', [[A, B]])
  await pool.end()
}
