import jwt from 'jsonwebtoken'
import { q, inSchool } from './db.js'

const secret = () => {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) throw new Error('JWT_SECRET missing or too short (min 16 chars) in .env')
  return process.env.JWT_SECRET
}

export const signToken = (user) => jwt.sign({ id: user.id, ms: Date.now() }, secret(), { expiresIn: '12h' })

// Loads the user and their school; blocks disabled users, suspended and expired schools.
export async function requireAuth(req, res, next) {
  try {
    const h = req.headers.authorization || ''
    const token = h.startsWith('Bearer ') ? h.slice(7) : null
    if (!token) return res.status(401).json({ error: 'Login required' })
    const { id, iat, ms } = jwt.verify(token, secret())
    const { rows } = await q(
      `SELECT u.id, u.name, u.username, u.role, u.active, u.school_id,
              s.name AS school_name, s.slug AS school_slug, s.status AS school_status, s.plan_id,
              s.logo, s.brand_color, s.address AS school_address, s.phone AS school_phone,
              (s.valid_until IS NOT NULL AND s.valid_until < now()) AS school_expired,
              floor(extract(epoch FROM u.pw_changed_at))::float8 AS pw_epoch,
              floor(extract(epoch FROM u.pw_changed_at) * 1000)::float8 AS pw_ms
       FROM users u LEFT JOIN schools s ON s.id = u.school_id WHERE u.id=$1`,
      [id],
    )
    const u = rows[0]
    if (!u || !u.active) return res.status(401).json({ error: 'Account disabled' })
    if (u.pw_ms && (ms != null ? ms < u.pw_ms : iat < u.pw_epoch)) return res.status(401).json({ error: 'Password was changed, please log in again' }) // sessions from before a reset die
    if (u.school_id && u.school_status !== 'active') return res.status(403).json({ error: 'This school account is suspended. Contact support.' })
    // an expired school can still open its billing page and /auth/me, otherwise it could never pay to get back in
    const renewing = /^\/api\/(billing|auth\/me)(\/|\?|$)/.test(req.originalUrl)
    if (u.school_id && u.school_expired && !renewing) return res.status(402).json({ error: 'Subscription expired. Open "Subscription" to renew online, or contact support.' })
    req.user = u
    next()
  } catch {
    res.status(401).json({ error: 'Session expired, please log in again' })
  }
}

// Role gates. A school route also requires a school (the platform super_admin has none).
export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'Not allowed' })
export const requireAdmin = requireRole('admin')
export const requireSuper = requireRole('super_admin')
// Everything after this runs locked to the user's school (database row-level security, see db.js)
export const requireSchool = (req, res, next) =>
  req.user?.school_id ? inSchool(req.user.school_id, next) : res.status(403).json({ error: 'Open a school account to use this' })

// School staff only: parents have their own read-only API (/api/parent); students only have the chat
export const notParent = (req, res, next) =>
  ['parent', 'student'].includes(req.user?.role) ? res.status(403).json({ error: 'Not allowed' }) : next()

/** Admin: any class of their school. Teacher: only classes assigned to them. Always inside the user's school. */
export async function canAccessClass(user, classId) {
  const { rows } = user.role === 'admin'
    ? await q('SELECT 1 FROM classes WHERE id=$1 AND school_id=$2', [classId, user.school_id])
    : await q('SELECT 1 FROM teacher_classes t JOIN classes c ON c.id=t.class_id WHERE t.user_id=$1 AND t.class_id=$2 AND c.school_id=$3', [user.id, classId, user.school_id])
  return rows.length > 0
}

// tiny in-memory throttle: 8 attempts / 15 min per key (single server; use Redis if you scale out)
const fails = new Map()
export function throttle(key) {
  const now = Date.now()
  const arr = (fails.get(key) || []).filter((t) => now - t < 15 * 60 * 1000)
  fails.set(key, arr)
  return arr.length >= 8
}
export const recordFail = (key) => fails.set(key, [...(fails.get(key) || []), Date.now()])
export const clearFails = (key) => fails.delete(key)
