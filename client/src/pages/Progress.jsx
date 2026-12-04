import { useCallback, useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { api, getBranding } from '../api'
import { useAuth } from '../App'
import { Alert, Badge, EmptyState, Field, PageHeader, Skeleton } from '../components/ui'
import { IconPrint } from '../components/Icons'

const SCORES = Array.from({ length: 11 }, (_, i) => i)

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
    <Field id="pterm" label="Term / period" className="w-full sm:w-44">
      <input id="pterm" className="inp" list="pterms" maxLength={40} value={t} onChange={(e) => setT(e.target.value)} onBlur={() => pick(t)} onKeyDown={(e) => e.key === 'Enter' && pick(t)} />
      <datalist id="pterms">{terms.map((x) => <option key={x} value={x} />)}</datalist>
    </Field>
  )
}

function Skills({ title, hint, skills, vals, setVals, editable }) {
  if (!skills.length) return null
  return (
    <div className="card space-y-3">
      <div>
        <h3 className="text-base font-bold text-navy">{title}</h3>
        <p className="text-xs text-muted">{hint}</p>
      </div>
      <div className="divide-y divide-[var(--navy-border)]">
        {skills.map((s) => (
          <div key={s.id} className="space-y-2 py-2.5 sm:grid sm:grid-cols-[1fr_6.5rem_1fr] sm:items-center sm:gap-2 sm:space-y-0">
            <div className="flex items-center justify-between gap-2 sm:contents">
              <p className="text-sm font-medium text-ink">{s.name}</p>
              {editable ? (
                <select
                  aria-label={`${s.name} score`}
                  className="inp !w-28 shrink-0 sm:!w-full"
                  value={vals[s.id]?.score ?? ''}
                  onChange={(e) => setVals((v) => ({ ...v, [s.id]: { ...v[s.id], score: e.target.value } }))}
                >
                  <option value="">-/10</option>
                  {SCORES.map((n) => <option key={n} value={n}>{n}/10</option>)}
                </select>
              ) : (
                <div><Badge tone={s.score != null ? 'brand' : 'neutral'}>{s.score ?? '-'} / 10</Badge></div>
              )}
            </div>
            {editable ? (
              <input
                aria-label={`${s.name} note`}
                className="inp"
                maxLength={300}
                placeholder="Optional note…"
                value={vals[s.id]?.notes ?? ''}
                onChange={(e) => setVals((v) => ({ ...v, [s.id]: { ...v[s.id], notes: e.target.value } }))}
              />
            ) : (
              <p className="text-sm text-muted">{s.notes || '—'}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

const ATYPE = { FA: 'Formative Assessment (FA)', SA: 'Summative Assessment (SA)' }
const printLink = (id, term) => `/progress-card/${id}?term=${encodeURIComponent(term)}`

export function ParentProgress({ id }) {
  const { d, term, vals, setVals, msg, pick, save } = useCard(id, 'home')
  if (!d) return <Alert msg={msg} />
  const school = d.skills.filter((s) => s.category === 'school'), home = d.skills.filter((s) => s.category === 'home')
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end justify-between gap-3">
        <TermBox term={term} terms={d.terms} pick={pick} />
        <a className="btn btn-alt" href={printLink(id, term)} target="_blank" rel="noreferrer">
          <IconPrint className="h-4 w-4" /> Print progress card
        </a>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Skills title={`At school (teacher)${d.assessmentType ? ` · ${d.assessmentType}` : ''}`} hint="Scores out of 10 given by the class teacher." skills={school} vals={vals} setVals={setVals} />
        <Skills title="At home (rated by you)" hint="Rate your child from 0 to 10 for this term, then save." skills={home} vals={vals} setVals={setVals} editable />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-saf" onClick={save}>Save home scores</button>
        <Alert msg={msg} />
      </div>
    </div>
  )
}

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
      <summary className="cursor-pointer text-sm font-bold text-navy">Manage skill list</summary>
      <div className="mt-4 space-y-4">
        {['school', 'home'].map((c) => (
          <div key={c}>
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted">{c === 'school' ? 'School skills (teacher rates)' : 'Home skills (parent rates)'}</h4>
            <ul className="mt-2 flex flex-wrap gap-2">
              {skills.filter((s) => s.category === c).map((s) => (
                <li key={s.id} className={`flex items-center gap-2 rounded-full border border-[var(--navy-border)] px-3 py-1 text-sm ${s.active ? 'bg-white' : 'bg-surface-2 opacity-55'}`}>
                  <span>{s.name}</span>
                  <button type="button" className="text-xs font-semibold text-navy underline" onClick={() => run(api(`/progress/skills/${s.id}`, { method: 'PUT', body: { active: !s.active } }))}>
                    {s.active ? 'hide' : 'show'}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(api('/progress/skills', { method: 'POST', body: { name, category: cat } }).then(() => setName(''))) }}>
          <Field id="sk" label="New skill" className="min-w-44 flex-1"><input id="sk" className="inp" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field id="skc" label="Category">
            <select id="skc" className="inp" value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="school">School</option>
              <option value="home">Home</option>
            </select>
          </Field>
          <button className="btn">Add</button>
        </form>
        <Alert msg={msg} />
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
    <div className="space-y-5">
      <PageHeader title="Progress card" subtitle="Score school skills out of 10 and review parent-rated home skills." />

      <div className="card grid gap-3 sm:flex sm:flex-wrap sm:items-end">
        <Field id="pc" label="Class" className="w-full sm:w-auto sm:min-w-36">
          <select id="pc" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
          </select>
        </Field>
        <Field id="ps" label="Student" className="w-full sm:min-w-44 sm:flex-1">
          <select id="ps" className="inp" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
            {students.map((s) => <option key={s.id} value={s.id}>{s.roll_no ? `${s.roll_no}. ` : ''}{s.name}</option>)}
          </select>
        </Field>
        {d && <TermBox term={term} terms={d.terms} pick={pick} />}
        {d && (teacher ? (
          <Field id="pat" label="Assessment type" className="w-full sm:w-auto">
            <select id="pat" className="inp" value={atype} onChange={(e) => setAtype(e.target.value)}>
              <option value="">- choose -</option>
              <option value="FA">FA · Formative</option>
              <option value="SA">SA · Summative</option>
            </select>
          </Field>
        ) : d.assessmentType && <Badge tone="brand">Assessment: {d.assessmentType}</Badge>)}
        {d && (
          <a className="btn btn-alt w-full sm:w-auto" href={printLink(studentId, term)} target="_blank" rel="noreferrer">
            <IconPrint className="h-4 w-4" /> Print card
          </a>
        )}
      </div>

      {!studentId && <EmptyState title="No students in this class" body="Select another class or add students first." />}
      {d && (
        <>
          <Skills title="School skills (you rate)" hint="Score each skill from 0 to 10 for this term. Leave '-/10' to skip." skills={d.skills.filter((s) => s.category === 'school')} vals={vals} setVals={setVals} editable />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-saf" onClick={save}>Save school scores</button>
            <Alert msg={msg} />
          </div>
          <Skills title="Home skills (rated by parent)" hint="Read only. The parent fills this from their portal." skills={d.skills.filter((s) => s.category === 'home')} vals={vals} setVals={setVals} />
        </>
      )}
      {!d && <Alert msg={msg} />}
      <ManageSkills />
    </div>
  )
}

export function StudentProgress() {
  const [id, setId] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api('/progress/me').then((m) => (m.studentId ? setId(m.studentId) : setErr('No student is linked to this login.'))).catch((e) => setErr(e.message)) }, [])
  const { d, term, vals, setVals, pick } = useCard(id, null)
  if (err) return <Alert msg={{ err: true, text: err }} />
  if (!d) return <Skeleton rows={5} />
  return (
    <div className="space-y-4">
      <PageHeader title="My progress card" subtitle="Scores given by your teacher and parents." />
      <div className="card flex flex-wrap items-end justify-between gap-3">
        <TermBox term={term} terms={d.terms} pick={pick} />
        <a className="btn btn-alt" href={printLink(id, term)} target="_blank" rel="noreferrer">
          <IconPrint className="h-4 w-4" /> Print card
        </a>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Skills title={`At school${d.assessmentType ? ` · ${d.assessmentType}` : ''}`} hint="Rated by your teacher." skills={d.skills.filter((s) => s.category === 'school')} vals={vals} setVals={setVals} />
        <Skills title="At home" hint="Rated by your parent." skills={d.skills.filter((s) => s.category === 'home')} vals={vals} setVals={setVals} />
      </div>
    </div>
  )
}

export function ProgressPrint() {
  const { studentId } = useParams()
  const [sp] = useSearchParams()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api(`/progress/students/${studentId}/card${sp.get('term') ? `?term=${encodeURIComponent(sp.get('term'))}` : ''}`).then(setD).catch((e) => setErr(e.message)) }, [studentId, sp])
  if (err) return <div className="mx-auto max-w-2xl p-6"><Alert msg={{ err: true, text: err }} /></div>
  if (!d) return <div className="mx-auto max-w-2xl p-6"><Skeleton rows={7} /></div>
  const { student: st } = d
  const b = getBranding()
  const table = (title, list) => {
    const scored = list.filter((s) => s.score != null)
    const avg = scored.length ? (scored.reduce((t, s) => t + s.score, 0) / scored.length).toFixed(1) : '-'
    return (
      <section>
        <h2 className="mb-1.5 text-base font-bold text-navy">{title}</h2>
        <table className="w-full text-sm">
          <thead><tr><th className="text-left">Skill</th><th className="w-36" /><th className="w-16">Score</th><th className="text-left">Note</th></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id}>
                <td className="py-1.5 font-medium">{s.name}</td>
                <td><div className="h-2 rounded-full bg-surface-2" aria-hidden="true"><div className="h-2 rounded-full bg-navy" style={{ width: `${(s.score ?? 0) * 10}%` }} /></div></td>
                <td className="text-center font-semibold">{s.score ?? '-'} / 10</td>
                <td className="text-xs text-muted">{s.notes || ''}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-[var(--navy-border)] font-bold"><td>Average</td><td /><td className="text-center">{avg}</td><td /></tr>
          </tbody>
        </table>
      </section>
    )
  }
  return (
    <main className="mx-auto my-6 max-w-2xl px-4 print:my-0 print:px-0">
      <div className="card space-y-5 !border-2 p-6">
        <header className="border-b border-[var(--navy-border)] pb-4 text-center">
          {b.logo && <img src={b.logo} alt="" className="mx-auto mb-2 h-16 object-contain" />}
          <h1 className="text-xl font-bold text-navy">{d.school}</h1>
          {(b.address || b.phone) && <p className="mt-0.5 text-xs text-muted">{[b.address, b.phone].filter(Boolean).join(' · ')}</p>}
          <p className="mt-2 text-xs font-bold uppercase tracking-widest text-navy">Progress card · {d.term || 'No term yet'}{d.assessmentType ? ` · ${ATYPE[d.assessmentType]}` : ''}</p>
        </header>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-xl bg-surface-2/60 p-3.5 text-sm">
          <div><dt className="inline text-muted">Name: </dt><dd className="inline font-semibold text-ink">{st.name}</dd></div>
          <div><dt className="inline text-muted">Admission no.: </dt><dd className="inline">{st.admission_no}</dd></div>
          <div><dt className="inline text-muted">Class: </dt><dd className="inline">{st.class_name} {st.section}</dd></div>
          <div><dt className="inline text-muted">Roll no.: </dt><dd className="inline">{st.roll_no ?? '-'}</dd></div>
        </dl>
        {table('At school (rated by teacher)', d.skills.filter((s) => s.category === 'school'))}
        {table('At home (rated by parent)', d.skills.filter((s) => s.category === 'home'))}
        <div className="grid grid-cols-3 gap-4 pt-8 text-center text-xs text-muted">
          <div className="border-t border-navy/40 pt-1.5">Class teacher</div>
          <div className="border-t border-navy/40 pt-1.5">Parent</div>
          <div className="border-t border-navy/40 pt-1.5">Principal</div>
        </div>
        <p className="text-xs text-muted">Scores are out of 10. Skills not rated for this term show "-".</p>
        <button type="button" className="btn w-full print:hidden" onClick={() => window.print()}>
          <IconPrint className="h-4 w-4" /> Print progress card
        </button>
      </div>
    </main>
  )
}
