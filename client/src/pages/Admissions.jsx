import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { Alert, Badge, EmptyState, Field, Modal, PageHeader } from '../components/ui'

const TONE = { enquiry: 'neutral', applied: 'warn', admitted: 'success', rejected: 'danger' }

export default function Admissions() {
  const [list, setList] = useState([])
  const [classes, setClasses] = useState([])
  const [msg, setMsg] = useState(null)
  const [form, setForm] = useState({ applicantName: '', classId: '', guardianName: '', guardianPhone: '', previousSchool: '', notes: '', status: 'enquiry' })
  const [admit, setAdmit] = useState(null) // { row, admissionNo, classId, rollNo }

  const load = useCallback(() => {
    api('/admissions').then(setList)
    api('/classes').then(setClasses)
  }, [])
  useEffect(() => { load() }, [load])

  async function create(e) {
    e.preventDefault()
    try {
      await api('/admissions', { method: 'POST', body: form })
      setForm({ applicantName: '', classId: '', guardianName: '', guardianPhone: '', previousSchool: '', notes: '', status: 'enquiry' })
      setMsg({ text: 'Application added.' })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function setStatus(id, status) {
    try { await api(`/admissions/${id}`, { method: 'PUT', body: { status } }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function submitAdmit(e) {
    e.preventDefault()
    try {
      await api(`/admissions/${admit.row.id}/admit`, {
        method: 'POST',
        body: { admissionNo: admit.admissionNo, classId: admit.classId || null, rollNo: admit.rollNo || null },
      })
      setAdmit(null)
      setMsg({ text: 'Student admitted and added to the student directory.' })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Admissions" subtitle="Track enquiries and applications, then admit students in one click." />
      <Alert msg={msg} />

      <form onSubmit={create} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="New admission enquiry">
        <h3 className="text-base font-bold text-navy sm:col-span-2 lg:col-span-3">New enquiry / application</h3>
        <Field id="aname" label="Student name *"><input id="aname" className="inp" value={form.applicantName} onChange={(e) => setForm({ ...form, applicantName: e.target.value })} required /></Field>
        <Field id="acls" label="Applying for class">
          <select id="acls" className="inp" value={form.classId} onChange={(e) => setForm({ ...form, classId: e.target.value })}>
            <option value="">Select class</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
          </select>
        </Field>
        <Field id="ast" label="Stage">
          <select id="ast" className="inp" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="enquiry">Enquiry</option>
            <option value="applied">Applied</option>
          </select>
        </Field>
        <Field id="agn" label="Guardian name"><input id="agn" className="inp" value={form.guardianName} onChange={(e) => setForm({ ...form, guardianName: e.target.value })} /></Field>
        <Field id="agp" label="Guardian phone"><input id="agp" type="tel" className="inp" value={form.guardianPhone} onChange={(e) => setForm({ ...form, guardianPhone: e.target.value })} /></Field>
        <Field id="aprev" label="Previous school"><input id="aprev" className="inp" value={form.previousSchool} onChange={(e) => setForm({ ...form, previousSchool: e.target.value })} /></Field>
        <Field id="anotes" label="Notes" className="sm:col-span-2 lg:col-span-3"><input id="anotes" className="inp" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <div className="sm:col-span-2 lg:col-span-3"><button className="btn btn-saf">Save application</button></div>
      </form>

      {!list.length ? <EmptyState title="No applications yet" body="Add enquiries or admission forms above." /> : (
        <div className="space-y-3">
          {list.map((a) => (
            <div key={a.id} className="card flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-navy">{a.applicant_name}</span>
                  <Badge tone={TONE[a.status]}>{a.status}</Badge>
                  {a.class_name && <span className="text-xs text-muted">{a.class_name} {a.section}</span>}
                </div>
                <p className="text-xs text-muted">
                  {[a.guardian_name, a.guardian_phone, a.previous_school].filter(Boolean).join(' · ') || 'No guardian info'}
                </p>
                {a.notes && <p className="mt-1 text-xs text-ink">{a.notes}</p>}
              </div>
              {a.status !== 'admitted' && (
                <div className="flex flex-wrap gap-2">
                  {a.status === 'enquiry' && <button type="button" className="btn btn-alt !min-h-9 !text-xs" onClick={() => setStatus(a.id, 'applied')}>Mark applied</button>}
                  {a.status !== 'rejected' && (
                    <button type="button" className="btn btn-saf !min-h-9 !text-xs" onClick={() => setAdmit({ row: a, admissionNo: '', classId: a.class_id ? String(a.class_id) : '', rollNo: '' })}>
                      Admit student
                    </button>
                  )}
                  {a.status !== 'rejected' && <button type="button" className="btn btn-danger !min-h-9 !text-xs" onClick={() => setStatus(a.id, 'rejected')}>Reject</button>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={!!admit} onClose={() => setAdmit(null)} title={`Admit ${admit?.row?.applicant_name || ''}`} maxWidth="max-w-sm">
        {admit && (
          <form onSubmit={submitAdmit} className="space-y-3">
            <Field id="adm-no" label="Admission number *"><input id="adm-no" className="inp" value={admit.admissionNo} onChange={(e) => setAdmit({ ...admit, admissionNo: e.target.value })} required autoFocus /></Field>
            <Field id="adm-cls" label="Class">
              <select id="adm-cls" className="inp" value={admit.classId} onChange={(e) => setAdmit({ ...admit, classId: e.target.value })}>
                <option value="">None</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
              </select>
            </Field>
            <Field id="adm-roll" label="Roll number"><input id="adm-roll" type="number" className="inp" value={admit.rollNo} onChange={(e) => setAdmit({ ...admit, rollNo: e.target.value })} /></Field>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="btn btn-alt" onClick={() => setAdmit(null)}>Cancel</button>
              <button className="btn btn-saf">Confirm admission</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  )
}
