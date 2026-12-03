import crypto from 'node:crypto'
import { pool } from './db.js'
import { sendMail } from './mail.js'

// Error monitoring without an outside service: every distinct error is one row in error_log (with a counter),
// the platform owner reads them on the Platform page, and ALERT_EMAIL (optional) gets a mail the first time a new one appears.
// Uses the owner connection on purpose: it must still work when the school-locked connection is the thing that is broken.
const cut = (v, n) => (v == null ? null : String(v).slice(0, n))

/** Never throws. err can be an Error or { message, stack }. ctx = { path, userId, schoolId }. */
export async function logError(source, err, ctx = {}) {
  try {
    const message = cut(err?.message ?? err, 500) || 'Unknown error'
    const stack = cut(err?.stack, 4000)
    const where = (stack || '').split('\n')[1] || '' // first stack frame, so the same message from different code stays separate
    const fp = crypto.createHash('sha1').update(`${source}|${message}|${where.trim()}`).digest('hex')
    const { rows } = await pool.query(
      `INSERT INTO error_log (fingerprint, source, message, stack, path, user_id, school_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (fingerprint) DO UPDATE SET count = error_log.count + 1, last_at = now(), resolved_at = NULL, path = EXCLUDED.path, user_id = EXCLUDED.user_id, school_id = EXCLUDED.school_id
       RETURNING (xmax = 0) AS fresh`,
      [fp, source, message, stack, cut(ctx.path, 300), ctx.userId ?? null, ctx.schoolId ?? null])
    if (rows[0].fresh && process.env.ALERT_EMAIL) {
      sendMail({ to: process.env.ALERT_EMAIL, subject: `[FTAS School ERP] new ${source} error: ${message.slice(0, 80)}`, text: `${message}\n\nWhere: ${ctx.path || '-'}\n\n${stack || ''}` })
        .catch((e) => console.error('alert email failed:', e.message))
    }
  } catch (e) { console.error('could not record error:', e.message) }
}
