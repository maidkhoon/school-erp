import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'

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

const empty = { admission_no: '', name: '', class_id: '', roll_no: '', guardian_name: '', guardian_phone: '' }

export default function Students() {
  const [classes, setClasses] = useState([])
  const [filter, setFilter] = useState('')
  const [list, setList] = useState([])
  const [form, setForm] = useState(null)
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
      setForm(null); setMsg({ text: 'Saved.' }); load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function remove(s) {
    if (!confirm(`Remove ${s.name}? Past attendance is kept.`)) return
    await api(`/students/${s.id}`, { method: 'DELETE' }); load()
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
    try { await api('/classes', { method: 'POST', body: newClass }); setNewClass({ name: '', section: '' }); load() } catch (x) { setMsg({ err: true, text: x.message }) }
  }
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  return (
    <div className="space-y-5">
      {msg && <p role={msg.err ? 'alert' : 'status'} className={`card text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p>}

      <div className="card flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="f" className="text-sm font-semibold">Class</label>
          <select id="f" className="inp mt-1" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All classes</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
          </select>
        </div>
        <button className="btn" onClick={() => setForm({ ...empty, class_id: filter })}>Add student</button>
        <label className="btn btn-alt cursor-pointer">Import CSV<input type="file" accept=".csv,text/csv" className="sr-only" onChange={importCsv} /></label>
        <p className="w-full text-xs text-navy/60">CSV header: admission_no, name, class, section, roll_no, guardian_name, guardian_phone. Existing admission numbers are updated.</p>
      </div>

      <form onSubmit={addClass} className="card flex flex-wrap items-end gap-3">
        <div><label htmlFor="cn" className="text-sm font-semibold">New class</label><input id="cn" className="inp mt-1" placeholder="e.g. Class VII" value={newClass.name} onChange={(e) => setNewClass({ ...newClass, name: e.target.value })} required /></div>
        <div><label htmlFor="cs" className="text-sm font-semibold">Section</label><input id="cs" className="inp mt-1" placeholder="A (optional)" value={newClass.section} onChange={(e) => setNewClass({ ...newClass, section: e.target.value })} /></div>
        <button className="btn btn-alt">Add class</button>
      </form>

      {form && (
        <form onSubmit={save} className="card grid gap-3 sm:grid-cols-2" aria-label="Student form">
          <div><label htmlFor="an" className="text-sm font-semibold">Admission no. *</label><input id="an" className="inp mt-1" value={form.admission_no} onChange={set('admission_no')} required /></div>
          <div><label htmlFor="nm" className="text-sm font-semibold">Name *</label><input id="nm" className="inp mt-1" value={form.name} onChange={set('name')} required /></div>
          <div><label htmlFor="cl" className="text-sm font-semibold">Class</label>
            <select id="cl" className="inp mt-1" value={form.class_id || ''} onChange={set('class_id')}><option value="">None</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}</select></div>
          <div><label htmlFor="rn" className="text-sm font-semibold">Roll no.</label><input id="rn" type="number" className="inp mt-1" value={form.roll_no || ''} onChange={set('roll_no')} /></div>
          <div><label htmlFor="gn" className="text-sm font-semibold">Guardian name</label><input id="gn" className="inp mt-1" value={form.guardian_name || ''} onChange={set('guardian_name')} /></div>
          <div><label htmlFor="gp" className="text-sm font-semibold">Guardian phone</label><input id="gp" type="tel" className="inp mt-1" value={form.guardian_phone || ''} onChange={set('guardian_phone')} /></div>
          <div className="flex gap-2 sm:col-span-2"><button className="btn btn-saf">Save</button><button type="button" className="btn btn-alt" onClick={() => setForm(null)}>Cancel</button></div>
        </form>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><th>Roll</th><th>Adm. no.</th><th>Name</th><th>Class</th><th>Guardian</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id}>
                <td>{s.roll_no ?? ''}</td><td>{s.admission_no}</td><td className="font-medium">{s.name}</td>
                <td>{s.class_name} {s.section}</td><td>{s.guardian_name} {s.guardian_phone}</td>
                <td className="whitespace-nowrap"><button className="mr-2 underline" onClick={() => setForm(s)}>Edit</button><button className="text-red-700 underline" onClick={() => remove(s)}>Remove</button></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan="6" className="text-navy/60">No students yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
