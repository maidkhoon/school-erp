import { useCallback, useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { api, getBranding } from '../api'
import { useAuth } from '../App'

// Progress card: skills scored 0-10. Teacher rates 'school' skills, parent rates 'home' skills (a different list).

const SCORES = Array.from({ length: 11 }, (_, i) => i)

// Loads one student's card for a term and keeps the editable draft. Only skills of category `edit` can be changed.
function useCard(studentId, edit) {
  const [term, setTerm] = useState('')
  const [d, setD] = useState(null)
  const [vals, setVals] = useState({})
  const [atype, setAtype] = useState('')
  const [msg, setMsg] = useState(null)
  const load = useCallback((t) => {
    if (!studentId) return
    api(`/progress/students/${studentId}/card${t ? `?term=${encodeURIComponent(t)}` : ''}`).then((c) => {
      setD(c); setAtype(c.assessmentType || ''); setTerm((cur) => cur || c.term || 'Term 1')
      setVals(Object.fromEntries(c.skills.map((s) => [s.id, { score: s.score ?? '', notes: s.notes ?? '' }])))
    }).catch((e) => setMsg({ err: true, text: e.message }))
  }, [studentId])
  useEffect(() => { setD(null); setTerm(''); setMsg(null); load('') }, [load])
  const pick = (t) => { const v = t.trim().slice(0, 40); if (v && v !== term) { setTerm(v); setMsg(null); load(v) } }
  async function save() {
    setMsg(null)
    const ratings = d.skills.filter((s) => s.category === edit).map((s) => ({ skillId: s.id, score: vals[s.id]?.score === '' ? null : Number(vals[s.id]?.score), notes: vals[s.id]?.notes }))
    if (!ratings.length) return
    const body = { term, ratings }
    if (edit === 'school' && atype) body.assessmentType = atype
    try { await api(`/progress/students/${studentId}/ratings`, { method: 'PUT', body }); setMsg({ text: 'Saved.' }); load(term) } catch (e) { setMsg({ err: true, text: e.message }) }
  }
  return { term, d, vals, setVals, msg, pick, save, atype, setAtype }
}

function TermBox({ term, terms = [], pick }) {
  const [t, setT] = useState(term)
  useEffect(() => setT(term), [term])
  return (
    <div>
      <label htmlFor="pterm" className="text-sm font-semibold">Term / period</label>
      <input id="pterm" className="inp mt-1 w-44" list="pterms" maxLength={40} value={t} onChange={(e) => setT(e.target.value)} onBlur={() => pick(t)} onKeyDown={(e) => e.key === 'Enter' && pick(t)} />
      <datalist id="pterms">{terms.map((x) => <option key={x} value={x} />)}</datalist>
    </div>
  )
}

function Skills({ title, hint, skills, vals, setVals, editable }) {
  if (!skills.length) return null
  return (
    <div className="card space-y-2">
      <h3 className="font-serif text-base text-navy">{title}</h3>
      <p className="text-xs text-navy/70">{hint}</p>
      <table className="w-full text-sm">
        <thead><tr><th className="text-left">Skill</th><th className="w-24">Score /10</th><th className="text-left">Note</th></tr></thead>
        <tbody>{skills.map((s) => (
          <tr key={s.id} className="border-t border-navy/10 align-top">
            <td className="py-1.5">{s.name}</td>
            {editable ? (<>
              <td className="py-1"><select aria-label={`${s.name} score`} className="inp" value={vals[s.id]?.score ?? ''} onChange={(e) => setVals((v) => ({ ...v, [s.id]: { ...v[s.id], score: e.target.value } }))}><option value="">-</option>{SCORES.map((n) => <option key={n} value={n}>{n}</option>)}</select></td>
              <td className="py-1"><input aria-label={`${s.name} note`} className="inp" maxLength={300} value={vals[s.id]?.notes ?? ''} onChange={(e) => setVals((v) => ({ ...v, [s.id]: { ...v[s.id], notes: e.target.value } }))} /></td>
            </>) : (<>
              <td className="py-1.5 text-center font-semibold">{s.score ?? '-'}</td>
              <td className="py-1.5 text-navy/80">{s.notes || ''}</td>
            </>)}
          </tr>))}</tbody>
      </table>
    </div>
  )
}

const Msg = ({ msg }) => msg ? <p role={msg.err ? 'alert' : 'status'} className={`text-sm ${msg.err ? 'text-red-700' : 'text-forest'}`}>{msg.text}</p> : null
const ATYPE = { FA: 'Formative Assessment (FA)', SA: 'Summative Assessment (SA)' }
const printLink = (id, term) => `/progress-card/${id}?term=${encodeURIComponent(term)}`

// ---- parent tab (inside Parent.jsx): teacher's scores and the parent's home scores side by side ----
export function ParentProgress({ id }) {
  const { d, term, vals, setVals, msg, pick, save } = useCard(id, 'home')
  if (!d) return <Msg msg={msg} />
  const school = d.skills.filter((s) => s.category === 'school'), home = d.skills.filter((s) => s.category === 'home')
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-end gap-3">
        <TermBox term={term} terms={d.terms} pick={pick} />
        <a className="btn btn-alt" href={printLink(id, term)} target="_blank" rel="noreferrer">Print progress card</a>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Skills title={`At school (rated by the teacher)${d.assessmentType ? ` · ${d.assessmentType}` : ''}`} hint="Scores out of 10 given by the class teacher." skills={school} vals={vals} setVals={setVals} />
        <Skills title="At home (rated by you)" hint="Rate your child from 0 to 10 for this term, then save." skills={home} vals={vals} setVals={setVals} editable />
      </div>
      <div className="flex items-center gap-3"><button className="btn" onClick={save}>Save home scores</button><Msg msg={msg} /></div>
    </div>
  )
}

// ---- teacher/admin page ----
function ManageSkills() {
  const [skills, setSkills] = useState([])
  const [name, setName] = useState('')
  const [cat, setCat] = useState('school')
  const [msg, setMsg] = useState(null)
  const load = () => api('/progress/skills?all=1').then(setSkills)
  useEffect(() => { load() }, [])
  const run = (p) => p.then(() => { setMsg(null); load() }).catch((e) => setMsg({ err: true, text: e.message }))
  return (
    <details className="card">
      <summary className="cursor-pointer text-sm font-semibold">Manage skills</summary>
      <div className="mt-3 space-y-3">
        {['school', 'home'].map((c) => (
          <div key={c}><h4 className="text-sm font-semibold">{c === 'school' ? 'School skills (teacher rates)' : 'Home skills (parent rates)'}</h4>
            <ul className="mt-1 flex flex-wrap gap-2">{skills.filter((s) => s.category === c).map((s) => (
              <li key={s.id} className={`flex items-center gap-2 rounded-full border border-navy/30 px-3 py-1 text-sm ${s.active ? '' : 'opacity-50'}`}>{s.name}
                <button className="text-xs underline" onClick={() => run(api(`/progress/skills/${s.id}`, { method: 'PUT', body: { active: !s.active } }))}>{s.active ? 'hide' : 'show'}</button></li>))}</ul></div>
        ))}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(api('/progress/skills', { method: 'POST', body: { name, category: cat } }).then(() => setName(''))) }}>
          <div><label htmlFor="sk" className="text-sm font-semibold">New skill</label><input id="sk" className="inp mt-1" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <select aria-label="Skill list" className="inp w-auto" value={cat} onChange={(e) => setCat(e.target.value)}><option value="school">School</option><option value="home">Home</option></select>
          <button className="btn">Add</button>
        </form>
        <Msg msg={msg} />
      </div>
    </details>
  )
}

export default function Progress() {
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [students, setStudents] = useState([])
  const [studentId, setStudentId] = useState('')
  useEffect(() => { api('/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) }) }, [])
  useEffect(() => {
    setStudents([]); setStudentId('')
    if (classId) api(`/students?classId=${classId}`).then((s) => { setStudents(s); if (s[0]) setStudentId(String(s[0].id)) })
  }, [classId])
  const { d, term, vals, setVals, msg, pick, save, atype, setAtype } = useCard(studentId, 'school')
  const teacher = useAuth().user.role === 'teacher'
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3">
        <div><label htmlFor="pc" className="text-sm font-semibold">Class</label>
          <select id="pc" className="inp mt-1" value={classId} onChange={(e) => setClassId(e.target.value)}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}</select></div>
        <div><label htmlFor="ps" className="text-sm font-semibold">Student</label>
          <select id="ps" className="inp mt-1" value={studentId} onChange={(e) => setStudentId(e.target.value)}>{students.map((s) => <option key={s.id} value={s.id}>{s.roll_no ? `${s.roll_no}. ` : ''}{s.name}</option>)}</select></div>
        {d && <TermBox term={term} terms={d.terms} pick={pick} />}
        {d && (teacher
          ? <div><label htmlFor="pat" className="text-sm font-semibold">Assessment type</label><select id="pat" className="inp mt-1" value={atype} onChange={(e) => setAtype(e.target.value)}><option value="">- choose -</option><option value="FA">FA · Formative</option><option value="SA">SA · Summative</option></select></div>
          : d.assessmentType && <p className="text-sm">Assessment: <b>{d.assessmentType}</b> (set by the class teacher)</p>)}
        {d && <a className="btn btn-alt" href={printLink(studentId, term)} target="_blank" rel="noreferrer">Print progress card</a>}
      </div>
      {!studentId && <p className="card text-sm">No students in this class yet.</p>}
      {d && (<>
        <Skills title="School skills (you rate)" hint="Give each skill a score from 0 to 10 for this term. Leave '-' to skip." skills={d.skills.filter((s) => s.category === 'school')} vals={vals} setVals={setVals} editable />
        <div className="flex items-center gap-3"><button className="btn" onClick={save}>Save school scores</button><Msg msg={msg} /></div>
        <Skills title="Home skills (rated by the parent)" hint="Read only. The parent fills this from their login before the meeting." skills={d.skills.filter((s) => s.category === 'home')} vals={vals} setVals={setVals} />
      </>)}
      {!d && <Msg msg={msg} />}
      <ManageSkills />
    </div>
  )
}

// ---- student login: own card, read only ----
export function StudentProgress() {
  const [id, setId] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api('/progress/me').then((m) => (m.studentId ? setId(m.studentId) : setErr('No student is linked to this login.'))).catch((e) => setErr(e.message)) }, [])
  const { d, term, vals, setVals, pick } = useCard(id, null)
  if (err) return <p className="card text-sm">{err}</p>
  if (!d) return <p>Loading…</p>
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-end gap-3"><TermBox term={term} terms={d.terms} pick={pick} /><a className="btn btn-alt" href={printLink(id, term)} target="_blank" rel="noreferrer">Print progress card</a></div>
      <div className="grid gap-3 md:grid-cols-2">
        <Skills title={`At school${d.assessmentType ? ` · ${d.assessmentType}` : ''}`} hint="Rated by your teacher." skills={d.skills.filter((s) => s.category === 'school')} vals={vals} setVals={setVals} />
        <Skills title="At home" hint="Rated by your parent." skills={d.skills.filter((s) => s.category === 'home')} vals={vals} setVals={setVals} />
      </div>
    </div>
  )
}

// ---- printable card (own tab, no app chrome; use the browser's print / save as PDF) ----
export function ProgressPrint() {
  const { studentId } = useParams()
  const [sp] = useSearchParams()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api(`/progress/students/${studentId}/card${sp.get('term') ? `?term=${encodeURIComponent(sp.get('term'))}` : ''}`).then(setD).catch((e) => setErr(e.message)) }, [studentId, sp])
  if (err) return <p role="alert" className="p-8 text-center text-red-700">{err}</p>
  if (!d) return <p className="p-8 text-center">Loading…</p>
  const { student: st } = d
  const b = getBranding()
  const table = (title, list) => {
    const scored = list.filter((s) => s.score != null)
    const avg = scored.length ? (scored.reduce((t, s) => t + s.score, 0) / scored.length).toFixed(1) : '-'
    return (
      <section>
        <h2 className="mb-1 font-serif text-base text-navy">{title}</h2>
        <table className="w-full text-sm">
          <thead><tr><th className="text-left">Skill</th><th className="w-40" /><th className="w-16">Score</th><th className="text-left">Note</th></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id} className="border-t border-navy/10">
                <td className="py-1">{s.name}</td>
                <td><div className="h-2 rounded bg-navy/10" aria-hidden="true"><div className="h-2 rounded bg-navy" style={{ width: `${(s.score ?? 0) * 10}%` }} /></div></td>
                <td className="text-center font-medium">{s.score ?? '-'} / 10</td>
                <td className="text-xs text-navy/80">{s.notes || ''}</td>
              </tr>))}
            <tr className="border-t border-navy/30 font-semibold"><td>Average</td><td /><td className="text-center">{avg}</td><td /></tr>
          </tbody>
        </table>
      </section>
    )
  }
  return (
    <main className="mx-auto my-6 max-w-2xl px-4">
      <div className="card space-y-4 !border-2">
        <header className="text-center">
          {b.logo && <img src={b.logo} alt="" className="mx-auto mb-2 h-16 object-contain" />}
          <h1 className="font-serif text-xl font-semibold text-navy">{d.school}</h1>
          {(b.address || b.phone) && <p className="text-xs text-navy/70">{[b.address, b.phone].filter(Boolean).join(' · ')}</p>}
          <p className="text-sm uppercase tracking-widest text-navy/70">Progress card · {d.term || 'No term yet'}{d.assessmentType ? ` · ${ATYPE[d.assessmentType]}` : ''}</p>
        </header>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
          <div><dt className="inline text-navy/70">Name: </dt><dd className="inline font-medium">{st.name}</dd></div>
          <div><dt className="inline text-navy/70">Admission no.: </dt><dd className="inline">{st.admission_no}</dd></div>
          <div><dt className="inline text-navy/70">Class: </dt><dd className="inline">{st.class_name} {st.section}</dd></div>
          <div><dt className="inline text-navy/70">Roll no.: </dt><dd className="inline">{st.roll_no ?? '-'}</dd></div>
        </dl>
        {table('At school (rated by the teacher)', d.skills.filter((s) => s.category === 'school'))}
        {table('At home (rated by the parent)', d.skills.filter((s) => s.category === 'home'))}
        <div className="grid grid-cols-3 gap-4 pt-8 text-center text-xs text-navy/70"><div className="border-t border-navy/40 pt-1">Class teacher</div><div className="border-t border-navy/40 pt-1">Parent</div><div className="border-t border-navy/40 pt-1">Principal</div></div>
        <p className="text-xs text-navy/60">Scores are out of 10. Skills not rated for this term show "-".</p>
        <button className="btn w-full print:hidden" onClick={() => window.print()}>Print</button>
      </div>
    </main>
  )
}
