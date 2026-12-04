import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { Alert, ConfirmModal, EmptyState, Field, Modal, PageHeader } from '../components/ui'

function parseCsv(text) {
  const rows = []
  let cur = [], v = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"' && text[i + 1] === '"') { v += '"'; i++ } else if (c === '"') q = false; else v += c }
    else if (c === '"') q = true
    else if (c === ',') { cur.push(v); v = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; cur.push(v); v = ''; if (cur.some((x) => x.trim())) rows.push(cur); cur = [] }
    else v += c
  }
  cur.push(v); if (cur.some((x) => x.trim())) rows.push(cur)
  const [head, ...body] = rows
  const keys = head.map((h) => h.trim().toLowerCase())
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').trim()])))
}

const empty = { admission_no: '', name: '', class_id: '', roll_no: '', guardian_name: '', guardian_phone: '', blood_group: '', dob: '', rfid_tag: '', photo: '' }

function toPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const k = Math.min(1, 200 / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k))
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(url)
      resolve(c.toDataURL('image/jpeg', 0.82))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image file')) }
    img.src = url
  })
}

export default function Students() {
  const [classes, setClasses] = useState([])
  const [filter, setFilter] = useState('')
  const [list, setList] = useState([])
  const [form, setForm] = useState(null)
  const [confirmDel, setConfirmDel] = useState(null)
  const [msg, setMsg] = useState(null)
  const [newClass, setNewClass] = useState({ name: '', section: '' })

  const load = useCallback(() => {
    api('/classes').then(setClasses)
    api(`/students${filter ? `?classId=${filter}` : ''}`).then(setList)
  }, [filter])
  useEffect(() => { load() }, [load])

  async function save(e) {
    e.preventDefault()
    try {
      await api(form.id ? `/students/${form.id}` : '/students', { method: form.id ? 'PUT' : 'POST', body: form })
      setForm(null); setMsg({ text: 'Student saved.' }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function remove() {
    if (!confirmDel) return
    await api(`/students/${confirmDel.id}`, { method: 'DELETE' })
    setConfirmDel(null); setMsg({ text: 'Student removed. Past attendance is kept.' }); load()
  }
  async function importCsv(e) {
    const file = e.target.files[0]
    if (!file) return
    try {
      const rows = parseCsv(await file.text())
      const r = await api('/students/import', { method: 'POST', body: { rows } })
      setMsg({ err: r.errors.length > 0, text: `Added ${r.added}, updated ${r.updated}.${r.errors.length ? ' Problems: ' + r.errors.slice(0, 5).join('; ') : ''}` })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
    e.target.value = ''
  }
  async function addClass(e) {
    e.preventDefault()
    try { await api('/classes', { method: 'POST', body: newClass }); setNewClass({ name: '', section: '' }); setMsg({ text: 'Class added.' }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  return (
    <div className="space-y-5">
      <PageHeader
        title="Students & classes"
        subtitle={`${list.length} student${list.length === 1 ? '' : 's'} shown`}
        actions={
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
            <label className="btn btn-alt cursor-pointer">
              Import CSV
              <input type="file" accept=".csv,text/csv" className="sr-only" onChange={importCsv} />
            </label>
            <button type="button" className="btn btn-saf" onClick={() => setForm({ ...empty, class_id: filter })}>Add student</button>
          </div>
        }
      />

      <Alert msg={msg} />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card flex flex-wrap items-end gap-3">
          <Field id="f" label="Filter by class" className="min-w-48 flex-1">
            <select id="f" className="inp" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">All classes</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
            </select>
          </Field>
          <p className="w-full text-xs text-muted">CSV header: admission_no, name, class, section, roll_no, guardian_name, guardian_phone. Existing admission numbers are updated.</p>
        </div>

        <form onSubmit={addClass} className="card grid grid-cols-[1fr_5.5rem] items-end gap-3 sm:flex sm:flex-wrap" aria-label="Add class">
          <Field id="cn" label="New class" className="sm:min-w-36 sm:flex-1">
            <input id="cn" className="inp" placeholder="e.g. Class VII" value={newClass.name} onChange={(e) => setNewClass({ ...newClass, name: e.target.value })} required />
          </Field>
          <Field id="cs" label="Section" className="sm:w-28">
            <input id="cs" className="inp" placeholder="A" value={newClass.section} onChange={(e) => setNewClass({ ...newClass, section: e.target.value })} />
          </Field>
          <button className="btn btn-alt col-span-2 w-full sm:w-auto">Add class</button>
        </form>
      </div>

      {!list.length ? (
        <EmptyState
          title="No students yet"
          body="Add your first student or import a CSV file to populate this class."
          action={<button type="button" className="btn btn-saf" onClick={() => setForm({ ...empty, class_id: filter })}>Add student</button>}
        />
      ) : (
        <>
          {/* Mobile stacked cards */}
          <ul className="space-y-2.5 md:hidden">
            {list.map((s) => (
              <li key={s.id} className="card space-y-2 !p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink">{s.name}</p>
                    <p className="text-xs text-muted">Adm. {s.admission_no} · Roll {s.roll_no ?? '-'} · {s.class_name} {s.section}</p>
                  </div>
                  <div className="flex shrink-0 gap-1.5 text-xs">
                    <button type="button" className="rounded-lg bg-surface-2/80 px-2.5 py-1.5 font-semibold text-navy underline" onClick={() => setForm(s)}>Edit</button>
                    <button type="button" className="rounded-lg bg-red-50 px-2.5 py-1.5 font-semibold text-danger underline" onClick={() => setConfirmDel(s)}>Remove</button>
                  </div>
                </div>
                {(s.guardian_name || s.guardian_phone) && (
                  <p className="text-xs text-muted">Guardian: {s.guardian_name} {s.guardian_phone}</p>
                )}
              </li>
            ))}
          </ul>

          {/* Desktop table */}
          <div className="card hidden overflow-x-auto p-0 md:block">
            <table className="w-full text-sm">
              <thead><tr><th>Roll</th><th>Adm. no.</th><th>Name</th><th>Class</th><th>Guardian</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id}>
                    <td className="text-muted">{s.roll_no ?? ''}</td>
                    <td>{s.admission_no}</td>
                    <td className="font-semibold text-ink">{s.name}</td>
                    <td>{s.class_name} {s.section}</td>
                    <td className="text-muted">{s.guardian_name} {s.guardian_phone}</td>
                    <td className="whitespace-nowrap text-right">
                      <button type="button" className="mr-3 font-medium text-navy underline" onClick={() => setForm(s)}>Edit</button>
                      <button type="button" className="font-medium text-danger underline" onClick={() => setConfirmDel(s)}>Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit student' : 'Add student'} maxWidth="max-w-lg">
        {form && (
          <form onSubmit={save} className="grid gap-3 sm:grid-cols-2" aria-label="Student form">
            <Field id="an" label="Admission no. *"><input id="an" className="inp" value={form.admission_no} onChange={set('admission_no')} required /></Field>
            <Field id="nm" label="Name *"><input id="nm" className="inp" value={form.name} onChange={set('name')} required /></Field>
            <Field id="cl" label="Class">
              <select id="cl" className="inp" value={form.class_id || ''} onChange={set('class_id')}>
                <option value="">None</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
              </select>
            </Field>
            <Field id="rn" label="Roll no."><input id="rn" type="number" className="inp" value={form.roll_no || ''} onChange={set('roll_no')} /></Field>
            <Field id="gn" label="Guardian name"><input id="gn" className="inp" value={form.guardian_name || ''} onChange={set('guardian_name')} /></Field>
            <Field id="gp" label="Guardian phone"><input id="gp" type="tel" className="inp" value={form.guardian_phone || ''} onChange={set('guardian_phone')} /></Field>
            <Field id="bg" label="Blood group">
              <select id="bg" className="inp" value={form.blood_group || ''} onChange={set('blood_group')}>
                <option value="">—</option>
                {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </Field>
            <Field id="dob" label="Date of birth"><input id="dob" type="date" className="inp" value={form.dob || ''} onChange={set('dob')} /></Field>
            <Field id="rfid" label="RFID / Biometric tag" className="sm:col-span-2"><input id="rfid" className="inp font-mono" value={form.rfid_tag || ''} onChange={set('rfid_tag')} placeholder="Optional card UID (falls back to admission no.)" /></Field>
            <Field id="sphoto" label="ID card photo" className="sm:col-span-2">
              <div className="flex items-center gap-3">
                {form.photo && <img src={form.photo} alt="" className="h-12 w-12 rounded-lg border object-cover" />}
                <input
                  id="sphoto"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={async (e) => {
                    const f = e.target.files?.[0]; e.target.value = ''
                    if (f) setForm((cur) => ({ ...cur, photo: '' })) || toPhoto(f).then((p) => setForm((cur) => ({ ...cur, photo: p }))).catch((err) => setMsg({ err: true, text: err.message }))
                  }}
                />
                {form.photo && <button type="button" className="text-xs text-danger underline" onClick={() => setForm((cur) => ({ ...cur, photo: null }))}>Remove</button>}
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-2 pt-2 sm:col-span-2 sm:flex sm:justify-end">
              <button type="button" className="btn btn-alt" onClick={() => setForm(null)}>Cancel</button>
              <button className="btn btn-saf">Save student</button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmModal
        open={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        onConfirm={remove}
        title="Remove student"
        message={confirmDel ? `Remove ${confirmDel.name} from the active list? Past attendance records are kept.` : ''}
        confirmLabel="Remove"
        danger
      />
    </div>
  )
}
