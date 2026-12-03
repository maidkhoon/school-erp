import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { PLATFORM } from '../brand'
import PoweredBy from '../PoweredBy'
import { Alert, Field } from '../components/ui'

export default function Signup() {
  const [err, setErr] = useState('')
  const [done, setDone] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const f = Object.fromEntries(new FormData(e.currentTarget))
    try {
      setDone(await api('/public/signup', { method: 'POST', body: f }))
    } catch (x) {
      setErr(x.message)
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
        <div className="card w-full max-w-sm space-y-4 p-6" role="status">
          <h1 className="text-2xl font-bold text-navy">School created</h1>
          <p className="text-sm text-ink">
            Your school code is <strong className="rounded bg-surface-2 px-1.5 py-0.5 font-mono">{done.school}</strong>.
            Use it on the sign-in page with your username. Your free trial ends{' '}
            <strong>{new Date(done.trialEnds).toLocaleDateString('en-IN')}</strong>.
          </p>
          <Link to="/login" className="btn w-full">Go to sign in</Link>
        </div>
      </main>
    )
  }

  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <div className="mb-5 text-center">
        <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="mx-auto h-12 w-auto object-contain" />
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-navy">Start a free trial</h1>
        <p className="mt-1 text-sm text-muted">Set up your school in under a minute</p>
      </div>

      <form onSubmit={submit} className="card space-y-4 p-5 sm:p-6" aria-label="Create school account">
        <Field id="schoolName" label="School name">
          <input id="schoolName" name="schoolName" className="inp" required />
        </Field>
        <Field id="slug" label="School code" hint="3–30 letters, numbers or hyphens. Staff type this to sign in.">
          <input
            id="slug"
            name="slug"
            className="inp"
            required
            pattern="[a-zA-Z0-9][a-zA-Z0-9\-]{2,29}"
            autoCapitalize="none"
            placeholder="e.g. greenvalley"
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="adminName" label="Your name">
            <input id="adminName" name="adminName" className="inp" required />
          </Field>
          <Field id="email" label="Email (for password reset)">
            <input id="email" name="email" type="email" className="inp" autoComplete="email" required />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="username" label="Username">
            <input id="username" name="username" className="inp" autoComplete="username" required />
          </Field>
          <Field id="password" label="Password (8+ chars)">
            <input id="password" name="password" type="password" minLength={8} className="inp" autoComplete="new-password" required />
          </Field>
        </div>
        {err && <Alert msg={{ err: true, text: err }} />}
        <button className="btn btn-saf w-full" disabled={busy}>{busy ? 'Creating school…' : 'Create school'}</button>
        <p className="text-center text-sm">
          Already have an account? <Link to="/login" className="font-medium text-navy underline underline-offset-2">Sign in</Link>
        </p>
      </form>
      <PoweredBy />
    </main>
  )
}
