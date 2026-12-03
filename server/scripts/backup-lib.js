// Shared by backup.js and restore.js: encryption of a dump and the S3-compatible storage calls.
// Works with Cloudflare R2, Backblaze B2, AWS S3, MinIO, Wasabi... anything that speaks the S3 API.
// ponytail: whole files are held in memory (fine for school databases, up to a few hundred MB). Stream it if yours gets bigger.
import crypto from 'node:crypto'
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3'

const MAGIC = Buffer.from('SVMB1')

/** AES-256-GCM with a key derived from the passphrase. Layout: magic | salt(16) | iv(12) | ciphertext | tag(16) */
export function encrypt(buf, pass) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(pass, salt, 32), iv)
  const body = Buffer.concat([c.update(buf), c.final()])
  return Buffer.concat([MAGIC, salt, iv, body, c.getAuthTag()])
}
export function decrypt(buf, pass) {
  if (buf.length < 5 + 16 + 12 + 16 || !buf.subarray(0, 5).equals(MAGIC)) throw new Error('Not a backup file made by this tool')
  const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(pass, buf.subarray(5, 21), 32), buf.subarray(21, 33))
  d.setAuthTag(buf.subarray(buf.length - 16))
  try { return Buffer.concat([d.update(buf.subarray(33, buf.length - 16)), d.final()]) } catch { throw new Error('Wrong passphrase, or the file is damaged') }
}

/** Storage settings from the environment, or null when off-site backup is not configured. */
export function remote() {
  const e = process.env
  if (!e.BACKUP_S3_BUCKET) return null
  const missing = ['BACKUP_S3_KEY_ID', 'BACKUP_S3_SECRET', 'BACKUP_PASSPHRASE'].filter((k) => !e[k])
  if (missing.length) throw new Error(`Off-site backup needs ${missing.join(', ')} in .env`)
  if (e.BACKUP_PASSPHRASE.length < 12) throw new Error('BACKUP_PASSPHRASE must be at least 12 characters')
  const client = new S3Client({
    region: e.BACKUP_S3_REGION || 'auto',
    endpoint: e.BACKUP_S3_ENDPOINT || undefined,
    forcePathStyle: Boolean(e.BACKUP_S3_ENDPOINT),
    credentials: { accessKeyId: e.BACKUP_S3_KEY_ID, secretAccessKey: e.BACKUP_S3_SECRET },
    // R2, B2 and most S3 clones reject the newer default checksum headers
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
  const Bucket = e.BACKUP_S3_BUCKET
  const prefix = e.BACKUP_S3_PREFIX ?? 'svm-backups/'
  return {
    where: `${e.BACKUP_S3_ENDPOINT || 's3'}/${Bucket}/${prefix}`,
    passphrase: e.BACKUP_PASSPHRASE,
    prefix,
    put: (key, Body) => client.send(new PutObjectCommand({ Bucket, Key: prefix + key, Body, ContentLength: Body.length })),
    get: async (key) => Buffer.from(await (await client.send(new GetObjectCommand({ Bucket, Key: key.startsWith(prefix) ? key : prefix + key }))).Body.transformToByteArray()),
    list: async () => ((await client.send(new ListObjectsV2Command({ Bucket, Prefix: prefix }))).Contents || []).map((o) => ({ key: o.Key, size: o.Size })).sort((a, b) => (a.key < b.key ? 1 : -1)), // newest first
    remove: (keys) => keys.length && client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } })),
  }
}
