import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, todayIST } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, PageHeader, Tabs } from '../components/ui'
import { Barcode, QrCode } from '../components/QrCode'
import { IconPrint } from '../components/Icons'

const TYPES = [
  ['BONAFIDE', 'Bonafide Certificate'],
  ['TC', 'Transfer Certificate (TC)'],
  ['CHARACTER', 'Character Certificate'],
]

function IssueCertificates() {
  const admin = useAuth().user.role === 'admin'
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [students, setStudents] = useState([])
  const [certs, setCerts] = useState([])
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState({
    studentId: '',
    type: 'BONAFIDE',
    issuedOn: todayIST(),
    fatherOrGuardian: '',
    dob: '',
    reason: '',
    conduct: 'Good',
    remarks: '',
  })

  const loadCerts = useCallback(() => api('/certificates').then(setCerts).catch(() => {}), [])
  useEffect(() => {
    loadCerts()
    api('/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) })
  }, [loadCerts])

  useEffect(() => {
    if (!classId) return
    api(`/students?classId=${classId}`).then((list) => {
      setStudents(list)
      if (list[0]) {
        setForm((f) => ({
          ...f,
          studentId: String(list[0].id),
          fatherOrGuardian: list[0].guardian_name || '',
          dob: list[0].dob || '',
        }))
      }
    }).catch(() => setStudents([]))
  }, [classId])

  function onSelectStudent(sid) {
    const st = students.find((s) => String(s.id) === sid)
    setForm((f) => ({
      ...f,
      studentId: sid,
      fatherOrGuardian: st?.guardian_name || '',
      dob: st?.dob || '',
    }))
  }

  async function issue(e) {
    e.preventDefault()
    setMsg(null)
    try {
      const c = await api('/certificates', {
        method: 'POST',
        body: {
          studentId: Number(form.studentId),
          type: form.type,
          issuedOn: form.issuedOn,
          payload: {
            fatherOrGuardian: form.fatherOrGuardian,
            dob: form.dob,
            reason: form.reason,
            conduct: form.conduct,
            remarks: form.remarks,
          },
        },
      })
      setMsg({ text: `Certificate ${c.serial_no} issued.` })
      loadCerts()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <Alert msg={msg} />
      {admin && (
        <form onSubmit={issue} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Issue certificate">
          <h3 className="text-base font-bold text-navy sm:col-span-2 lg:col-span-3">Issue certificate</h3>
          <Field id="cc" label="Class">
            <select id="cc" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
            </select>
          </Field>
          <Field id="cs" label="Student *">
            <select id="cs" className="inp" value={form.studentId} onChange={(e) => onSelectStudent(e.target.value)} required>
              {students.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.admission_no})</option>)}
            </select>
          </Field>
          <Field id="ct" label="Certificate type">
            <select id="ct" className="inp" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field id="cd" label="Issue date">
            <input id="cd" type="date" className="inp" value={form.issuedOn} onChange={(e) => setForm({ ...form, issuedOn: e.target.value })} required />
          </Field>
          <Field id="cg" label="Father / Guardian name">
            <input id="cg" className="inp" value={form.fatherOrGuardian} onChange={(e) => setForm({ ...form, fatherOrGuardian: e.target.value })} />
          </Field>
          <Field id="cdob" label="Date of birth">
            <input id="cdob" type="date" className="inp" value={form.dob} onChange={(e) => setForm({ ...form, dob: e.target.value })} />
          </Field>
          <Field id="ccond" label="Conduct">
            <input id="ccond" className="inp" value={form.conduct} onChange={(e) => setForm({ ...form, conduct: e.target.value })} />
          </Field>
          <Field id="creas" label="Reason / purpose" className="sm:col-span-2">
            <input id="creas" className="inp" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Higher studies / Passport / Scholarship" />
          </Field>
          <div className="sm:col-span-2 lg:col-span-3">
            <button className="btn btn-saf" disabled={!form.studentId}>Issue certificate</button>
          </div>
        </form>
      )}

      {!certs.length ? (
        <EmptyState title="No certificates issued yet" body="Issued TC, Bonafide, and Character certificates appear here." />
      ) : (
        <>
          <ul className="space-y-2.5 md:hidden">
            {certs.map((c) => (
              <li key={c.id} className="card space-y-2.5 !p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{c.student_name} <span className="text-xs font-normal text-muted">({c.admission_no})</span></p>
                    <p className="font-mono text-xs text-navy">{c.serial_no} · {c.issued_on}</p>
                  </div>
                  <Badge tone="brand">{c.type}</Badge>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Link to={`/certificate/${c.id}`} target="_blank" className="btn btn-alt !min-h-9 !text-xs">Print A4</Link>
                  <Link to={`/verify/certificate/${c.qr_hash}`} target="_blank" className="btn btn-alt !min-h-9 !text-xs">Verify</Link>
                </div>
              </li>
            ))}
          </ul>

          <div className="card hidden overflow-x-auto p-0 md:block">
            <table className="w-full text-sm">
              <thead><tr><th>Serial no.</th><th>Type</th><th>Student</th><th>Issued on</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {certs.map((c) => (
                  <tr key={c.id}>
                    <td className="font-mono font-semibold text-navy">{c.serial_no}</td>
                    <td><Badge tone="brand">{c.type}</Badge></td>
                    <td className="font-semibold text-ink">{c.student_name} <span className="text-xs font-normal text-muted">({c.admission_no})</span></td>
                    <td>{c.issued_on}</td>
                    <td className="whitespace-nowrap text-right">
                      <Link to={`/certificate/${c.id}`} target="_blank" className="mr-3 font-medium text-navy underline">Print A4</Link>
                      <Link to={`/verify/certificate/${c.qr_hash}`} target="_blank" className="font-medium text-muted underline">Verify</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function IdCards() {
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [mode, setMode] = useState('students') // 'students' | 'staff'
  const [data, setData] = useState(null)

  useEffect(() => { api('/classes').then(setClasses) }, [])
  useEffect(() => {
    api(`/certificates/id-cards${classId ? `?classId=${classId}` : ''}`).then(setData).catch(() => {})
  }, [classId])

  const school = data?.school
  const list = mode === 'students' ? (data?.students || []) : (data?.staff || [])

  return (
    <div className="space-y-4">
      <div className="card flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between print:hidden">
        <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end">
          <Field id="idm" label="Card batch">
            <select id="idm" className="inp" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="students">Students</option>
              <option value="staff">Staff</option>
            </select>
          </Field>
          {mode === 'students' && (
            <Field id="idc" label="Class">
              <select id="idc" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
                <option value="">All classes</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
              </select>
            </Field>
          )}
        </div>
        <button type="button" className="btn btn-saf w-full sm:w-auto" disabled={!list.length} onClick={() => window.print()}>
          <IconPrint className="h-4 w-4" /> Print ID cards ({list.length})
        </button>
      </div>

      {!list.length ? (
        <EmptyState title="No ID cards to print" body="Add students or staff first." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-2 print:gap-3">
          {list.map((p) => (
            <article
              key={p.id}
              className="flex flex-col justify-between overflow-hidden rounded-xl border-2 border-navy bg-white text-ink shadow-xs break-inside-avoid"
              style={{ minHeight: '54mm' }}
            >
              <div className="flex items-center gap-2 bg-navy px-3 py-2 text-white">
                {school?.logo && <img src={school.logo} alt="" className="h-7 w-7 rounded bg-white object-contain p-0.5" />}
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold leading-tight">{school?.name}</p>
                  {school?.phone && <p className="truncate text-[10px] opacity-80">{school.phone}</p>}
                </div>
              </div>

              <div className="flex flex-1 items-center gap-3 p-3">
                {p.photo ? (
                  <img src={p.photo} alt={p.name} className="h-16 w-14 shrink-0 rounded-lg border border-navy/20 object-cover" />
                ) : (
                  <div className="flex h-16 w-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-navy/30 bg-surface-2 text-[10px] text-muted">
                    Photo
                  </div>
                )}
                <div className="min-w-0 flex-1 text-xs space-y-0.5">
                  <p className="truncate text-sm font-bold text-navy">{p.name}</p>
                  {mode === 'students' ? (
                    <>
                      <p><b>Class:</b> {p.class_name || '-'} {p.section || ''} {p.roll_no ? `· Roll ${p.roll_no}` : ''}</p>
                      <p><b>Adm No:</b> {p.admission_no}</p>
                      {p.guardian_phone && <p><b>Phone:</b> {p.guardian_phone}</p>}
                    </>
                  ) : (
                    <>
                      <p><b>Role:</b> {p.designation || 'Staff'}</p>
                      {p.phone && <p><b>Phone:</b> {p.phone}</p>}
                    </>
                  )}
                  {p.blood_group && <p><b>Blood:</b> <span className="font-bold text-danger">{p.blood_group}</span></p>}
                </div>
                <QrCode value={mode === 'students' ? `STU:${p.admission_no}` : `STF:${p.id}`} size={52} />
              </div>

              <div className="flex items-center justify-between border-t border-navy/10 bg-surface-2/50 px-3 py-1">
                {mode === 'students' ? <Barcode value={p.admission_no} height={18} /> : <span className="text-[10px] text-muted">Staff ID #{p.id}</span>}
                <span className="text-[9px] font-semibold uppercase tracking-wider text-muted">Identity Card</span>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Certificates() {
  const admin = useAuth().user.role === 'admin'
  const [tab, setTab] = useState('certificates')
  const tabs = [['certificates', 'Certificates'], ...(admin ? [['idcards', 'Batch ID cards']] : [])]
  return (
    <div className="space-y-5">
      <div className="print:hidden">
        <PageHeader title="Certificates & ID cards" subtitle="Issue verified TC, Bonafide, and Character certificates, and print batch CR80/A4 ID cards." />
        <Tabs items={tabs} value={tab} onChange={setTab} label="Certificate sections" />
      </div>
      {tab === 'certificates' && <IssueCertificates />}
      {tab === 'idcards' && <IdCards />}
    </div>
  )
}
