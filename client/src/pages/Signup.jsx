import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { PLATFORM } from '../brand'
import PoweredBy from '../PoweredBy'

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
      <main className="mx-auto mt-16 max-w-sm px-4">
        <div className="card space-y-3" role="status">
          <h1 className="font-serif text-2xl text-navy">School created</h1>
          <p className="text-sm">Your school code is <strong>{done.school}</strong>. Use it on the login page together with your username. Free trial ends {new Date(done.trialEnds).toLocaleDateString('en-IN')}.</p>
          <Link to="/login" className="btn w-full text-center">Go to login</Link>
        </div>
      </main>
    )
  }

  return (
    <main className="mx-auto mt-10 max-w-sm px-4 pb-10">
      <form onSubmit={submit} className="card space-y-4" aria-labelledby="t">
        <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="mx-auto h-12 w-auto" />
        <h1 id="t" className="font-serif text-2xl text-navy">Start a free trial</h1>
        <div><label htmlFor="schoolName" className="text-sm font-semibold">School name</label><input id="schoolName" name="schoolName" className="inp mt-1" required /></div>
        <div>
          <label htmlFor="slug" className="text-sm font-semibold">School code</label>
          <input id="slug" name="slug" className="inp mt-1" required pattern="[a-zA-Z0-9][a-zA-Z0-9\-]{2,29}" autoCapitalize="none" placeholder="e.g. greenvalley" />
          <p className="mt-1 text-xs text-navy/60">3-30 letters, numbers or hyphens. Staff type this to log in.</p>
        </div>
        <div><label htmlFor="adminName" className="text-sm font-semibold">Your name</label><input id="adminName" name="adminName" className="inp mt-1" required /></div>
        <div><label htmlFor="email" className="text-sm font-semibold">Your email (used to reset your password)</label><input id="email" name="email" type="email" className="inp mt-1" autoComplete="email" required /></div>
        <div><label htmlFor="username" className="text-sm font-semibold">Username</label><input id="username" name="username" className="inp mt-1" autoComplete="username" required /></div>
        <div><label htmlFor="password" className="text-sm font-semibold">Password (8+ characters)</label><input id="password" name="password" type="password" minLength={8} className="inp mt-1" autoComplete="new-password" required /></div>
        {err && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{err}</p>}
        <button className="btn btn-saf w-full" disabled={busy}>{busy ? 'Creating…' : 'Create school'}</button>
        <p className="text-center text-sm"><Link to="/login" className="underline">Back to login</Link></p>
      </form>
    </main>
  )
}
