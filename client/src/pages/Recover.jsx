import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { PLATFORM } from '../brand'
import PoweredBy from '../PoweredBy'
import { Alert, Field } from '../components/ui'

const AuthShell = ({ title, subtitle, children }) => (
  <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
    <div className="w-full max-w-sm space-y-5">
      <div className="text-center">
        <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="mx-auto h-12 w-auto object-contain" />
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-navy">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      <div className="card space-y-4 p-5 sm:p-6">{children}</div>
      <PoweredBy />
    </div>
  </main>
)

// Step 1: ask for a reset link
export function Forgot() {
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault(); setBusy(true); setMsg(null)
    const f = new FormData(e.currentTarget)
    try {
      const d = await api('/auth/forgot', { method: 'POST', body: { school: String(f.get('school') || '').trim(), username: f.get('username') } })
      setMsg({ text: d.message })
    } catch (x) {
      setMsg({ err: true, text: x.message })
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthShell title="Forgot password" subtitle="We email a reset link to the address saved on your login.">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-xs text-muted">No email on file? Ask your school admin to reset your password.</p>
        <Field id="school" label="School code" hint="Platform owner: leave empty.">
          <input id="school" name="school" className="inp" autoCapitalize="none" placeholder="e.g. greenvalley" />
        </Field>
        <Field id="username" label="Username">
          <input id="username" name="username" className="inp" autoComplete="username" required />
        </Field>
        <Alert msg={msg} />
        <button className="btn w-full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        <p className="text-center text-sm"><Link to="/login" className="font-medium text-navy underline underline-offset-2">Back to sign in</Link></p>
      </form>
    </AuthShell>
  )
}

// Step 2: the emailed link lands here with ?token=
export function Reset() {
  const [params] = useSearchParams()
  const [msg, setMsg] = useState(null)
  const [done, setDone] = useState(false)
  async function submit(e) {
    e.preventDefault(); setMsg(null)
    const f = new FormData(e.currentTarget)
    if (f.get('password') !== f.get('again')) return setMsg({ err: true, text: 'The two passwords do not match.' })
    try {
      await api('/auth/reset', { method: 'POST', body: { token: params.get('token') || '', password: f.get('password') } })
      setDone(true)
    } catch (x) {
      setMsg({ err: true, text: x.message })
    }
  }
  if (done) {
    return (
      <AuthShell title="Password changed">
        <p className="text-sm text-ink">You can sign in with your new password now.</p>
        <Link to="/login" className="btn w-full">Go to sign in</Link>
      </AuthShell>
    )
  }
  return (
    <AuthShell title="Choose a new password">
      <form onSubmit={submit} className="space-y-4">
        <Field id="password" label="New password (8+ characters)">
          <input id="password" name="password" type="password" minLength={8} className="inp" autoComplete="new-password" required />
        </Field>
        <Field id="again" label="Type it again">
          <input id="again" name="again" type="password" minLength={8} className="inp" autoComplete="new-password" required />
        </Field>
        <Alert msg={msg} />
        <button className="btn w-full">Change password</button>
        <p className="text-center text-sm"><Link to="/forgot" className="font-medium text-navy underline underline-offset-2">Need a new link?</Link></p>
      </form>
    </AuthShell>
  )
}
