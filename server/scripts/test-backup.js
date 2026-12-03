// Off-site backup: encryption, upload and size check, retention, failure reporting, and a real restore into a scratch database.
// Needs pg_dump and pg_restore: put them on PATH or set PG_DUMP and PG_RESTORE (see DEPLOY.md). Plays the storage service on port 4020.
// Not in CI on purpose: the runner's pg_dump version may not match the Postgres service.
import 'dotenv/config'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import pg from 'pg'
import { pool } from '../src/db.js'
import { decrypt } from './backup-lib.js'

if (spawnSync(process.env.PG_DUMP || 'pg_dump', ['--version']).error) { console.log('SKIP  pg_dump not found: set PG_DUMP and PG_RESTORE'); process.exit(0) }
let failed = 0
const ok = (cond, name) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (!cond) failed++ }

// Fake S3 storage (path style: /bucket/key)
const store = new Map()
let broken = false
const srv = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (d) => chunks.push(d))
  req.on('end', () => {
    const body = Buffer.concat(chunks), u = new URL(req.url, 'http://x')
    if (broken) { res.statusCode = 500; return res.end('<Error><Code>InternalError</Code></Error>') }
    const key = decodeURIComponent(u.pathname.replace(/^\/bucket\/?/, ''))
    if (req.method === 'PUT') { store.set(key, body); res.setHeader('ETag', '"x"'); return res.end() }
    if (req.method === 'GET' && u.searchParams.get('list-type') === '2') {
      const prefix = u.searchParams.get('prefix') || ''
      const items = [...store].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.length}</Size><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents>`).join('')
      res.setHeader('Content-Type', 'application/xml')
      return res.end(`<?xml version="1.0"?><ListBucketResult><Name>bucket</Name><Prefix>${prefix}</Prefix><KeyCount>${store.size}</KeyCount><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`)
    }
    if (req.method === 'GET') { const b = store.get(key); if (!b) { res.statusCode = 404; return res.end('<Error><Code>NoSuchKey</Code></Error>') } return res.end(b) }
    if (req.method === 'POST' && u.searchParams.has('delete')) {
      const keys = [...body.toString().matchAll(/<Key>(.*?)<\/Key>/g)].map((m) => m[1])
      keys.forEach((k) => store.delete(k))
      res.setHeader('Content-Type', 'application/xml')
      return res.end(`<?xml version="1.0"?><DeleteResult>${keys.map((k) => `<Deleted><Key>${k}</Key></Deleted>`).join('')}</DeleteResult>`)
    }
    res.statusCode = 400; res.end()
  })
})
await new Promise((r) => srv.listen(4020, r))

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svm-bk-test-'))
const PASS = 'correct horse battery staple'
const env = { ...process.env, BACKUP_DIR: dir, BACKUP_S3_BUCKET: 'bucket', BACKUP_S3_ENDPOINT: 'http://localhost:4020', BACKUP_S3_REGION: 'auto', BACKUP_S3_KEY_ID: 'k', BACKUP_S3_SECRET: 's', BACKUP_PASSPHRASE: PASS, BACKUP_REMOTE_KEEP: '2', ALERT_EMAIL: '' }
const run = (script, args = [], over = {}) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(import.meta.dirname, script), ...args], { env: { ...env, ...over }, cwd: path.join(import.meta.dirname, '..') })
  let out = ''
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d))
  p.on('close', (code) => resolve({ code, out }))
})

const prev = (await pool.query('SELECT * FROM backup_status WHERE id=1')).rows[0]
const scratch = `svm_rst_${Date.now().toString(36)}`
try {
  // 1. normal run
  let r = await run('backup.js')
  ok(r.code === 0 && /Off-site OK/.test(r.out), `backup with storage configured succeeds ${r.code === 0 ? '' : r.out}`)
  const keys = [...store.keys()]
  ok(keys.length === 1 && keys[0].startsWith('svm-backups/svm-') && keys[0].endsWith('.dump.enc'), 'one encrypted file was uploaded')
  const stored = store.get(keys[0])
  ok(stored.subarray(0, 5).toString() === 'SVMB1' && !stored.includes('PGDMP'), 'what is stored is encrypted, not a readable dump')
  const local = fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith('.dump'))))
  ok(decrypt(stored, PASS).equals(local) && local.subarray(0, 5).toString() === 'PGDMP', 'decrypting gives back exactly the local pg_dump file')
  let threw = false; try { decrypt(stored, 'wrong passphrase here') } catch { threw = true }
  const tampered = Buffer.from(stored); tampered[60] ^= 1
  let threw2 = false; try { decrypt(tampered, PASS) } catch { threw2 = true }
  ok(threw && threw2, 'wrong passphrase and a damaged file are both refused')
  const st = (await pool.query('SELECT * FROM backup_status WHERE id=1')).rows[0]
  ok(st && Date.now() - st.last_ok_at < 120000 && Number(st.size_bytes) === stored.length, 'last successful off-site backup time and size recorded')

  // 2. retention
  for (const d of ['2020-01-01', '2020-01-02', '2020-01-03']) store.set(`svm-backups/svm-${d}-0000.dump.enc`, Buffer.from('old'))
  r = await run('backup.js')
  ok(r.code === 0 && store.size === 2 && store.has(keys[0]) && !store.has('svm-backups/svm-2020-01-01-0000.dump.enc') && store.has('svm-backups/svm-2020-01-03-0000.dump.enc'), 'only the newest 2 stay in storage')

  // 3. failures are loud
  const before = (await pool.query('SELECT last_ok_at FROM backup_status WHERE id=1')).rows[0].last_ok_at
  r = await run('backup.js', [], { BACKUP_PASSPHRASE: '' })
  ok(r.code === 1 && /BACKUP_PASSPHRASE/.test(r.out) && store.size === 2, 'no passphrase: refuses to upload, exits 1')
  broken = true
  r = await run('backup.js')
  broken = false
  ok(r.code === 1 && /off-site upload/.test(r.out), 'storage down: exits 1')
  const errs = (await pool.query("SELECT message FROM error_log WHERE message LIKE 'Backup FAILED%'")).rows.map((x) => x.message)
  ok(errs.some((m) => /BACKUP_PASSPHRASE/.test(m)) && errs.some((m) => /off-site upload/.test(m)), 'both failures appear in the error log')
  ok(+(await pool.query('SELECT last_ok_at FROM backup_status WHERE id=1')).rows[0].last_ok_at === +before, 'a failed run does not refresh the last-success time')
  r = await run('backup.js', [], { BACKUP_S3_BUCKET: '' })
  ok(r.code === 0 && /WARNING/.test(r.out) && store.size === 2, 'without storage settings it still backs up locally and warns')

  // 4. real restore into a scratch database
  await pool.query(`CREATE DATABASE ${scratch}`)
  const url = new URL(process.env.DATABASE_URL); url.pathname = `/${scratch}`
  r = await run('restore.js', ['latest'], { RESTORE_DATABASE_URL: url.toString() })
  ok(r.code === 0 && /Restore OK/.test(r.out), `restore latest from storage succeeds ${r.code === 0 ? '' : r.out}`)
  const c = new pg.Client({ connectionString: url.toString() }); await c.connect()
  const got = (await c.query('SELECT count(*)::int AS n FROM schools')).rows[0].n
  await c.end()
  ok(got === (await pool.query('SELECT count(*)::int AS n FROM schools')).rows[0].n && got > 0, 'restored database has the same schools as the live one')
  r = await run('restore.js', ['latest'], { RESTORE_DATABASE_URL: process.env.DATABASE_URL })
  ok(r.code === 1 && /live database/.test(r.out), 'refuses to restore over the live database by accident')
  r = await run('restore.js', ['latest'], { RESTORE_DATABASE_URL: url.toString(), BACKUP_PASSPHRASE: 'some other passphrase' })
  ok(r.code === 1 && /Wrong passphrase/.test(r.out), 'restore with the wrong passphrase fails cleanly')
  r = await run('restore.js', ['latest'], { RESTORE_DATABASE_URL: '' })
  ok(r.code === 1, 'restore without a target database fails')
} finally {
  await pool.query(`DROP DATABASE IF EXISTS ${scratch}`).catch(() => {})
  await pool.query("DELETE FROM error_log WHERE message LIKE 'Backup FAILED%'")
  if (prev) await pool.query('UPDATE backup_status SET last_ok_at=$1, size_bytes=$2, location=$3 WHERE id=1', [prev.last_ok_at, prev.size_bytes, prev.location])
  else await pool.query('DELETE FROM backup_status')
  fs.rmSync(dir, { recursive: true, force: true })
  srv.close()
  await pool.end()
}
console.log(failed ? `\n${failed} FAILED` : '\nAll backup checks passed')
process.exit(failed ? 1 : 0)
