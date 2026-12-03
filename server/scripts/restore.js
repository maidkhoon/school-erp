// Restore a backup into a database you name: npm run restore -- <latest | s3 key | path to .dump or .dump.enc>
// The target is RESTORE_DATABASE_URL (never DATABASE_URL by accident). It must be a database you are ready to overwrite.
// Restoring over the live database on purpose: set RESTORE_DATABASE_URL to the same value and add --live.
import 'dotenv/config'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { remote, decrypt } from './backup-lib.js'

const args = process.argv.slice(2)
const live = args.includes('--live')
const what = args.find((a) => !a.startsWith('--'))
const target = process.env.RESTORE_DATABASE_URL
const die = (m) => { console.error('Restore FAILED:', m); process.exit(1) }

if (!what) die('say what to restore: latest, an S3 key, or a file path.  npm run restore -- latest')
if (!target) die('set RESTORE_DATABASE_URL to the (scratch) database to restore into')
if (target === process.env.DATABASE_URL && !live) die('RESTORE_DATABASE_URL is your live database. Use a scratch database, or add --live if you really mean it.')

let buf
try {
  if (fs.existsSync(what)) buf = fs.readFileSync(what)
  else {
    const off = remote()
    if (!off) die('that is not a file, and off-site storage (BACKUP_S3_BUCKET) is not configured')
    const key = what === 'latest' ? (await off.list())[0]?.key : what
    if (!key) die('no backups found in off-site storage')
    console.log(`Downloading ${key}`)
    buf = await off.get(key)
  }
  if (buf.subarray(0, 5).toString() === 'SVMB1') buf = decrypt(buf, process.env.BACKUP_PASSPHRASE || die('BACKUP_PASSPHRASE is needed to open an encrypted backup'))
} catch (e) { die(e.message) }

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'svm-restore-')), 'restore.dump')
fs.writeFileSync(tmp, buf)
const r = spawnSync(process.env.PG_RESTORE || 'pg_restore', ['--clean', '--if-exists', '--no-owner', '-d', target, tmp], { encoding: 'utf8' })
fs.rmSync(path.dirname(tmp), { recursive: true, force: true })
if (r.error || r.status !== 0) die(r.error?.message || r.stderr)
console.log('Restore OK. Run `npm run migrate` against it if the backup is from an older version of the app.')
