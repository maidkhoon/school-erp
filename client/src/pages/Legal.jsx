import { Link } from 'react-router-dom'
import { PLATFORM } from '../brand'
import PoweredBy from '../PoweredBy'

function Doc({ title, children }) {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <div className="mb-4 flex items-center justify-between">
        <Link to="/login" className="text-sm font-semibold text-navy underline">← Back to sign in</Link>
        <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="h-8 w-auto" />
      </div>
      <article className="card space-y-4 p-6 text-sm leading-relaxed text-ink">
        <h1 className="text-2xl font-bold text-navy">{title}</h1>
        {children}
      </article>
      <PoweredBy />
    </main>
  )
}

export function Privacy() {
  return (
    <Doc title="Privacy Policy">
      <p className="text-muted">Applies to {PLATFORM.product} operated by {PLATFORM.vendorFull} ({PLATFORM.vendor}).</p>
      <h2 className="text-base font-bold text-navy">1. School Data Ownership</h2>
      <p>Each school is the Data Fiduciary for its students, parents, and staff records under India&apos;s Digital Personal Data Protection (DPDP) Act. {PLATFORM.vendor} acts solely as a data processor hosting isolated per-school records with PostgreSQL Row-Level Security.</p>
      <h2 className="text-base font-bold text-navy">2. End-to-End Encrypted Chat</h2>
      <p>Private teacher-parent-student chats and file attachments are encrypted in the user&apos;s browser before transmission. Neither the school server nor {PLATFORM.vendor} can read chat message contents or attachments.</p>
      <h2 className="text-base font-bold text-navy">3. Retention, Export &amp; Deletion</h2>
      <p>School administrators can export all school data as JSON at any time from Teachers &amp; logins. For account closure or erasure requests, parents may contact their school office, and schools may contact {PLATFORM.vendor} support via {PLATFORM.url}.</p>
    </Doc>
  )
}

export function Terms() {
  return (
    <Doc title="Terms of Service">
      <p className="text-muted">Terms governing use of {PLATFORM.product} by {PLATFORM.vendorFull} ({PLATFORM.vendor}).</p>
      <h2 className="text-base font-bold text-navy">1. Authorized Use</h2>
      <p>Schools are responsible for issuing and maintaining staff, parent, and student credentials and obtaining guardian consent where required by applicable law.</p>
      <h2 className="text-base font-bold text-navy">2. Subscriptions &amp; Payments</h2>
      <p>Subscription renewals and optional parent online fee payments are processed via Razorpay. Schools must maintain valid billing status for continued access after any trial period.</p>
      <h2 className="text-base font-bold text-navy">3. Availability &amp; Backups</h2>
      <p>Off-site encrypted database backups are maintained for disaster recovery. Schools retain full ownership of their exported records.</p>
    </Doc>
  )
}
