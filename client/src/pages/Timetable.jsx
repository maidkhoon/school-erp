import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../App'
import { Alert, EmptyState, Field, PageHeader } from '../components/ui'

const DAYS = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday']]

export default function Timetable() {
  const { user } = useAuth()
  const admin = user.role === 'admin'
  const student = user.role === 'student'
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [mine, setMine] = useState(user.role === 'teacher')
  const [teachers, setTeachers] = useState([])
  const [slots, setSlots] = useState([])
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    if (student) return
    api('/classes').then((c) => { setClasses(c); if (c[0]) setClassId(String(c[0].id)) })
    if (admin) api('/timetable/teachers').then(setTeachers).catch(() => {})
  }, [admin, student])

  const load = useCallback(() => {
    if (student) return api('/timetable').then(setSlots).catch((e) => setMsg({ err: true, text: e.message }))
    if (mine) return api('/timetable?mine=1').then(setSlots).catch((e) => setMsg({ err: true, text: e.message }))
    if (classId) return api(`/timetable?classId=${classId}`).then(setSlots).catch((e) => setMsg({ err: true, text: e.message }))
  }, [student, mine, classId])
  useEffect(() => { load() }, [load])

  function addSlot() {
    setSlots([...slots, { day_of_week: 1, period_no: 1, start_time: '09:00', end_time: '09:45', subject: '', teacher_id: '' }])
  }

  async function save() {
    setMsg(null)
    try {
      await api('/timetable', {
        method: 'PUT',
        body: {
          classId: Number(classId),
          slots: slots.map((s) => ({
            dayOfWeek: Number(s.day_of_week),
            periodNo: Number(s.period_no),
            startTime: s.start_time,
            endTime: s.end_time,
            subject: s.subject,
            teacherId: s.teacher_id || null,
          })),
        },
      })
      setMsg({ text: 'Timetable saved.' })
      load()
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  const update = (idx, key, val) => setSlots(slots.map((s, i) => (i === idx ? { ...s, [key]: val } : s)))

  return (
    <div className="space-y-5">
      <PageHeader title="Timetable" subtitle={admin ? 'Manage weekly class periods and teacher assignments.' : 'Weekly period schedule.'} />
      <Alert msg={msg} />

      {!student && (
        <div className="card flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
          {!mine && (
            <Field id="ttc" label="Class" className="w-full sm:w-auto sm:min-w-48">
              <select id="ttc" className="inp" value={classId} onChange={(e) => setClassId(e.target.value)}>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name} {c.section}</option>)}
              </select>
            </Field>
          )}
          {user.role === 'teacher' && (
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <button type="button" className={`btn ${mine ? '' : 'btn-alt'}`} onClick={() => setMine(true)}>My schedule</button>
              <button type="button" className={`btn ${!mine ? '' : 'btn-alt'}`} onClick={() => setMine(false)}>By class</button>
            </div>
          )}
          {admin && classId && (
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <button type="button" className="btn btn-alt" onClick={addSlot}>Add period</button>
              <button type="button" className="btn btn-saf" onClick={save}>Save timetable</button>
            </div>
          )}
        </div>
      )}

      {admin && !mine && classId && (
        <div className="card space-y-3">
          <h3 className="text-base font-bold text-navy">Edit slots</h3>
          {slots.map((s, idx) => (
            <div key={idx} className="grid grid-cols-2 gap-2.5 border-b border-[var(--navy-border)] pb-3 sm:grid-cols-6 sm:items-end">
              <Field id={`d${idx}`} label="Day">
                <select id={`d${idx}`} className="inp" value={s.day_of_week} onChange={(e) => update(idx, 'day_of_week', e.target.value)}>
                  {DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field id={`p${idx}`} label="Period">
                <input id={`p${idx}`} type="number" min="1" max="12" className="inp" value={s.period_no} onChange={(e) => update(idx, 'period_no', e.target.value)} />
              </Field>
              <Field id={`st${idx}`} label="Time">
                <input id={`st${idx}`} className="inp" value={s.start_time || ''} onChange={(e) => update(idx, 'start_time', e.target.value)} placeholder="09:00" />
              </Field>
              <Field id={`sb${idx}`} label="Subject">
                <input id={`sb${idx}`} className="inp" value={s.subject} onChange={(e) => update(idx, 'subject', e.target.value)} placeholder="Maths" />
              </Field>
              <Field id={`tc${idx}`} label="Teacher" className="col-span-2 sm:col-span-1">
                <select id={`tc${idx}`} className="inp" value={s.teacher_id || ''} onChange={(e) => update(idx, 'teacher_id', e.target.value)}>
                  <option value="">Any</option>
                  {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </Field>
              <button type="button" className="btn btn-danger col-span-2 !min-h-10 !text-xs sm:col-span-1" onClick={() => setSlots(slots.filter((_, i) => i !== idx))}>Remove</button>
            </div>
          ))}
          {!slots.length && <p className="text-sm text-muted">No periods added yet. Click &quot;Add period&quot; above.</p>}
        </div>
      )}

      {(!admin || mine) && (
        slots.length === 0 ? <EmptyState title="No timetable entries" body="Periods added for this schedule will appear here." /> : (
          <div className="space-y-3">
            {DAYS.map(([d, label]) => {
              const list = slots.filter((s) => s.day_of_week === d)
              if (!list.length) return null
              return (
                <div key={d} className="card space-y-2">
                  <h3 className="text-sm font-bold text-navy">{label}</h3>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {list.map((s) => (
                      <div key={s.id} className="rounded-xl border border-[var(--navy-border)] p-3 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-navy">Period {s.period_no} · {s.subject}</span>
                          {s.start_time && <span className="text-xs text-muted">{s.start_time}</span>}
                        </div>
                        <p className="text-xs text-muted">
                          {s.class_name ? `${s.class_name} ${s.section || ''}` : s.teacher_name || ''}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )
      )}
    </div>
  )
}
