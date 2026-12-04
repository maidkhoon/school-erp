import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api'
import { Alert, Badge, Skeleton } from '../components/ui'
import { QrCode } from '../components/QrCode'
import { IconPrint } from '../components/Icons'

const TITLES = {
  TC: 'Transfer Certificate (T.C.)',
  BONAFIDE: 'Bonafide Student Certificate',
  CHARACTER: 'Character Certificate',
}

function CertificateBody({ c }) {
  const p = c.payload_json || {}
  const cls = [c.class_name, c.section].filter(Boolean).join(' ') || p.lastClass || '—'
  const guardian = p.fatherOrGuardian || c.guardian_name || 'Parent/Guardian'

  if (c.type === 'TC') {
    return (
      <div className="space-y-3 text-sm leading-relaxed text-ink">
        <p>
          This is to certify that <strong>{c.student_name}</strong> (Admission No. <strong>{c.admission_no}</strong>),
          son/daughter/ward of <strong>{guardian}</strong>
          {p.dob ? <>, born on <strong>{p.dob}</strong></> : null}, was a bonafide student of this school studying in{' '}
          <strong>{cls}</strong>.
        </p>
        <p>
          He/she has cleared all school dues up to date. Reason for leaving:{' '}
          <strong>{p.reason || 'Parent request'}</strong>. Conduct and character during stay:{' '}
          <strong>{p.conduct || 'Good'}</strong>.
        </p>
        {p.remarks && <p>Remarks: {p.remarks}</p>}
      </div>
    )
  }

  if (c.type === 'CHARACTER') {
    return (
      <div className="space-y-3 text-sm leading-relaxed text-ink">
        <p>
          This is to certify that <strong>{c.student_name}</strong> (Admission No. <strong>{c.admission_no}</strong>),
          son/daughter/ward of <strong>{guardian}</strong>, is/was a student of <strong>{cls}</strong> in this institution.
        </p>
        <p>
          To the best of our knowledge, he/she bears a <strong>{p.conduct || 'Good'}</strong> moral character and has not
          been involved in any disciplinary misconduct.
        </p>
        {p.reason && <p>Purpose: {p.reason}</p>}
      </div>
    )
  }

  return (
    <div className="space-y-3 text-sm leading-relaxed text-ink">
      <p>
        This is to certify that <strong>{c.student_name}</strong> (Admission No. <strong>{c.admission_no}</strong>),
        son/daughter/ward of <strong>{guardian}</strong>
        {p.dob ? <>, Date of Birth <strong>{p.dob}</strong></> : null}, is a bonafide student of{' '}
        <strong>{c.school_name}</strong> currently enrolled in <strong>{cls}</strong>.
      </p>
      {p.reason && <p>This certificate is issued for the purpose of: <strong>{p.reason}</strong>.</p>}
    </div>
  )
}

export default function CertificatePrint() {
  const { id } = useParams()
  const [c, setC] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api(`/certificates/${id}`).then(setC).catch((e) => setErr(e.message)) }, [id])

  if (err) return <div className="mx-auto max-w-2xl p-6"><Alert msg={{ err: true, text: err }} /></div>
  if (!c) return <div className="mx-auto max-w-2xl p-6"><Skeleton rows={7} /></div>

  const verifyUrl = `${window.location.origin}/verify/certificate/${c.qr_hash}`

  return (
    <main className="mx-auto my-4 max-w-2xl px-3.5 sm:my-6 sm:px-4 print:my-0 print:px-0">
      <div className="card space-y-6 !border-2 p-5 sm:p-8">
        <header className="border-b border-[var(--navy-border)] pb-4 text-center">
          {c.school_logo && <img src={c.school_logo} alt="" className="mx-auto mb-2 h-16 object-contain" />}
          <h1 className="text-2xl font-bold text-navy">{c.school_name}</h1>
          {(c.school_address || c.school_phone) && (
            <p className="mt-0.5 text-xs text-muted">{[c.school_address, c.school_phone].filter(Boolean).join(' · ')}</p>
          )}
          <p className="mt-3 inline-block rounded-full border border-navy/30 px-4 py-1 text-xs font-bold uppercase tracking-widest text-navy">
            {TITLES[c.type] || c.type}
          </p>
        </header>

        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted">
          <span>Serial No.: <strong className="font-mono text-ink">{c.serial_no}</strong></span>
          <span>Date of Issue: <strong className="text-ink">{c.issued_on}</strong></span>
        </div>

        <CertificateBody c={c} />

        <div className="flex flex-wrap items-end justify-between gap-6 pt-8">
          <div className="flex items-center gap-3">
            <QrCode value={verifyUrl} size={76} />
            <div className="text-[11px] text-muted">
              <p className="font-semibold text-ink">Scan to verify</p>
              <p className="font-mono">{c.qr_hash.slice(0, 12)}…</p>
            </div>
          </div>

          <div className="flex gap-4 text-center text-xs text-muted sm:gap-8">
            <div className="w-24 border-t border-navy/40 pt-1.5 sm:w-28">Office Clerk</div>
            <div className="w-28 border-t border-navy/40 pt-1.5 font-semibold text-ink sm:w-32">Principal</div>
          </div>
        </div>

        <button type="button" className="btn w-full print:hidden" onClick={() => window.print()}>
          <IconPrint className="h-4 w-4" /> Print certificate
        </button>
      </div>
    </main>
  )
}

export function VerifyCertificate() {
  const { qrHash } = useParams()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    fetch(`/api/verify/certificate/${encodeURIComponent(qrHash || '')}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || 'Invalid certificate')
        return j
      })
      .then(setData)
      .catch((e) => setErr(e.message))
  }, [qrHash])

  return (
    <main className="mx-auto my-12 max-w-md px-4">
      <div className="card space-y-4 p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-bold text-navy">Certificate Verification</h1>
          {data && <Badge tone="success">Verified Authentic</Badge>}
        </div>
        {err && <Alert msg={{ err: true, text: err }} />}
        {!data && !err && <Skeleton rows={4} />}
        {data && (
          <dl className="space-y-2 text-sm">
            <div><dt className="text-xs text-muted">School</dt><dd className="font-bold text-navy">{data.school_name}</dd></div>
            <div><dt className="text-xs text-muted">Certificate</dt><dd className="font-semibold">{TITLES[data.type] || data.type} ({data.serial_no})</dd></div>
            <div><dt className="text-xs text-muted">Student</dt><dd className="font-semibold">{data.student_name} · Adm. {data.admission_no}</dd></div>
            <div><dt className="text-xs text-muted">Class</dt><dd>{[data.class_name, data.section].filter(Boolean).join(' ') || '—'}</dd></div>
            <div><dt className="text-xs text-muted">Issued On</dt><dd>{data.issued_on}</dd></div>
          </dl>
        )}
        <p className="pt-2 text-center text-xs text-muted">
          <Link to="/login" className="underline">School ERP Sign in</Link>
        </p>
      </div>
    </main>
  )
}
