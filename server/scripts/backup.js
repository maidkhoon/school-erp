// Database backup: npm run backup  (schedule it daily with Task Scheduler / cron).
// 1. Writes backups/svm-YYYY-MM-DD-HHMM.dump (pg_dump custom format) and keeps the newest BACKUP_KEEP files (default 14).
// 2. If BACKUP_S3_BUCKET is set: encrypts that file with BACKUP_PASSPHRASE, uploads it to S3-compatible storage (R2, B2, S3...),
//    checks it arrived with the right size, keeps the newest BACKUP_REMOTE_KEEP (default 30) there, and records the time on the Platform page.
//    A failure exits non-zero, is written to the error log (and emailed if ALERT_EMAIL is set).
// Restore: npm run restore (see restore.js and DEPLOY.md).
import 'dotenv/config'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pool } from '../src/db.js'
import { logError } from '../src/errors.js'
import { remote, encrypt } from './backup-lib.js'

async function fail(msg) {
  console.error('Backup FAILED:', msg)
  await logError('process', new Error(`Backup FAILED: ${msg}`), { path: 'npm run backup' })
  process.exit(1)
}

const url = process.env.DATABASE_URL
if (!url) { console.error('DATABASE_URL missing in .env'); process.exit(1) }
const dir = path.resolve(process.env.BACKUP_DIR || 'backups')
const keep = Number(process.env.BACKUP_KEEP) || 14
const remoteKeep = Number(process.env.BACKUP_REMOTE_KEEP) || 30
fs.mkdirSync(dir, { recursive: true })

const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '')
const file = path.join(dir, `svm-${stamp}.dump`)
// PG_DUMP can point at pg_dump.exe when it is not on PATH (e.g. C:\Program Files\PostgreSQL\18\bin\pg_dump.exe)
const out = spawnSync(process.env.PG_DUMP || 'pg_dump', ['--format=custom', '--no-owner', `--file=${file}`, url], { encoding: 'utf8' })
if (out.error || out.status !== 0) {
  fs.rmSync(file, { force: true })
  await fail(out.error?.message || out.stderr)
}
const size = fs.statSync(file).size
if (size < 1000) await fail('file is suspiciously small')

const old = fs.readdirSync(dir).filter((f) => /^svm-.*\.dump$/.test(f)).sort().reverse().slice(keep)
for (const f of old) fs.rmSync(path.join(dir, f))
console.log(`Backup OK: ${file} (${(size / 1024).toFixed(0)} KB), removed ${old.length} old`)

let off
try { off = remote() } catch (e) { await fail(e.message) }
if (!off) {
  console.warn('WARNING: BACKUP_S3_BUCKET not set. This backup exists only on this machine (see DEPLOY.md, Off-site backup).')
  process.exit(0)
}
try {
  const enc = encrypt(fs.readFileSync(file), off.passphrase)
  const name = `${path.basename(file)}.enc`
  await off.put(name, enc)
  const listed = await off.list()
  const got = listed.find((o) => o.key === off.prefix + name)
  if (!got || got.size !== enc.length) throw new Error('the uploaded file is missing or has the wrong size')
  await pool.query(
    `INSERT INTO backup_status (id, last_ok_at, size_bytes, location) VALUES (1, now(), $1, $2)
     ON CONFLICT (id) DO UPDATE SET last_ok_at = now(), size_bytes = EXCLUDED.size_bytes, location = EXCLUDED.location`, [enc.length, `${off.where}${name}`])
  console.log(`Off-site OK: ${off.where}${name} (${(enc.length / 1024).toFixed(0)} KB, encrypted)`)
  try { const extra = listed.slice(remoteKeep).map((o) => o.key); await off.remove(extra.map((k) => k)); if (extra.length) console.log(`Off-site: removed ${extra.length} old`) }
  catch (e) { console.warn('Off-site cleanup failed (backup itself is fine):', e.message) }
} catch (e) {
  await fail(`off-site upload: ${e.message}`)
}
process.exit(0)
