import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { PLATFORM } from '../brand'
import PoweredBy from '../PoweredBy'
import { Alert, Field } from '../components/ui'

const KEY = 'erp_school_code'
const saved = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }

export default function Login({ onLogin }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const f = new FormData(e.currentTarget)
    try {
      const school = String(f.get('school') || '').trim().toLowerCase()
      const d = await api('/auth/login', { method: 'POST', body: { school, username: f.get('username'), password: f.get('password') } })
      try { localStorage.setItem(KEY, school) } catch { /* ignore */ }
      onLogin(d.token, d.user)
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-5">
        <div className="text-center">
          <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="mx-auto h-14 w-auto object-contain" />
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-navy">{PLATFORM.product}</h1>
          <p className="mt-1 text-sm text-muted">Sign in for staff, parents, and students</p>
        </div>

        <form onSubmit={submit} className="card space-y-4 p-5 sm:p-6" aria-label="Login form">
          <Field id="school" label="School code" hint="Platform owner: leave this empty.">
            <input
              id="school"
              name="school"
              className="inp"
              defaultValue={saved()}
              autoCapitalize="none"
              autoComplete="organization"
              placeholder="e.g. greenvalley"
            />
          </Field>

          <Field id="username" label="Username">
            <input id="username" name="username" className="inp" autoComplete="username" required />
          </Field>

          <Field id="password" label="Password">
            <input id="password" name="password" type="password" className="inp" autoComplete="current-password" required />
          </Field>

          {err && <Alert msg={{ err: true, text: err }} />}

          <button className="btn w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>

          <div className="flex items-center justify-between pt-1 text-sm">
            <Link to="/forgot" className="font-medium text-navy underline underline-offset-2">Forgot password?</Link>
            <Link to="/signup" className="font-medium text-navy underline underline-offset-2">Start free trial</Link>
          </div>
        </form>

        <PoweredBy />
      </div>
    </main>
  )
}
