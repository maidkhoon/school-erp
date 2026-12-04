import { useCallback, useEffect, useState } from 'react'
import { api, streamSse } from '../api'
import { Alert, Badge, EmptyState, Field, PageHeader } from '../components/ui'

export default function Transport() {
  const [routes, setRoutes] = useState([])
  const [assigns, setAssigns] = useState([])
  const [students, setStudents] = useState([])
  const [msg, setMsg] = useState(null)
  const [nr, setNr] = useState({ name: '', vehicleNo: '', driverName: '', driverPhone: '', stops: '', monthlyFee: '0' })
  const [na, setNa] = useState({ studentId: '', routeId: '', stopName: '' })
  const [gps, setGps] = useState({ routeId: '', lat: '', lng: '', speed: '' })
  const [live, setLive] = useState(null)

  const load = useCallback(() => {
    api('/transport/routes').then((r) => {
      setRoutes(r)
      if (r[0]) {
        setNa((x) => (x.routeId ? x : { ...x, routeId: String(r[0].id) }))
        setGps((x) => (x.routeId ? x : { ...x, routeId: String(r[0].id) }))
      }
    })
    api('/transport/assignments').then(setAssigns)
    api('/students').then((s) => { setStudents(s); if (s[0] && !na.studentId) setNa((x) => ({ ...x, studentId: String(s[0].id) })) })
  }, [na.routeId, na.studentId])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!gps.routeId) { setLive(null); return undefined }
    return streamSse(`/transport/routes/${gps.routeId}/live?stream=1`, (data) => setLive(data))
  }, [gps.routeId])

  function useDeviceGps() {
    if (!navigator.geolocation) return setMsg({ err: true, text: 'Geolocation not supported in this browser.' })
    navigator.geolocation.getCurrentPosition(
      (pos) => setGps((g) => ({
        ...g,
        lat: pos.coords.latitude.toFixed(6),
        lng: pos.coords.longitude.toFixed(6),
        speed: pos.coords.speed != null ? Math.round(pos.coords.speed * 3.6).toString() : g.speed,
      })),
      (err) => setMsg({ err: true, text: err.message || 'Location permission denied.' }),
    )
  }
  async function sendPing(e) {
    e.preventDefault()
    try {
      const p = await api('/transport/ping', {
        method: 'POST',
        body: { routeId: gps.routeId, lat: gps.lat, lng: gps.lng, speed: gps.speed || null },
      })
      setLive(p)
      setMsg({ text: 'Live GPS location broadcast to parents.' })
    } catch (x) { setMsg({ err: true, text: x.message }) }
  }

  async function addRoute(e) {
    e.preventDefault()
    try { await api('/transport/routes', { method: 'POST', body: nr }); setNr({ name: '', vehicleNo: '', driverName: '', driverPhone: '', stops: '', monthlyFee: '0' }); setMsg({ text: 'Route added.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function assign(e) {
    e.preventDefault()
    try { await api('/transport/assign', { method: 'PUT', body: na }); setNa((x) => ({ ...x, stopName: '' })); setMsg({ text: 'Student assigned to route.' }); load() }
    catch (x) { setMsg({ err: true, text: x.message }) }
  }
  async function unassign(studentId) {
    await api(`/transport/assign/${studentId}`, { method: 'DELETE' })
    load()
  }
  async function delRoute(id) {
    await api(`/transport/routes/${id}`, { method: 'DELETE' })
    load()
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Transport" subtitle="Manage bus routes, vehicles, drivers, and student stop assignments." />
      <Alert msg={msg} />

      <form onSubmit={addRoute} className="card grid gap-3 sm:grid-cols-3" aria-label="Add transport route">
        <h3 className="text-base font-bold text-navy sm:col-span-3">Add route</h3>
        <Field id="rn" label="Route name *"><input id="rn" className="inp" value={nr.name} onChange={(e) => setNr({ ...nr, name: e.target.value })} placeholder="Route 1 · North" required /></Field>
        <Field id="rv" label="Vehicle no."><input id="rv" className="inp" value={nr.vehicleNo} onChange={(e) => setNr({ ...nr, vehicleNo: e.target.value })} /></Field>
        <Field id="rfee" label="Monthly fee (₹)"><input id="rfee" type="number" min="0" className="inp" value={nr.monthlyFee} onChange={(e) => setNr({ ...nr, monthlyFee: e.target.value })} /></Field>
        <Field id="rdn" label="Driver name"><input id="rdn" className="inp" value={nr.driverName} onChange={(e) => setNr({ ...nr, driverName: e.target.value })} /></Field>
        <Field id="rdp" label="Driver phone"><input id="rdp" type="tel" className="inp" value={nr.driverPhone} onChange={(e) => setNr({ ...nr, driverPhone: e.target.value })} /></Field>
        <Field id="rst" label="Stops"><input id="rst" className="inp" value={nr.stops} onChange={(e) => setNr({ ...nr, stops: e.target.value })} placeholder="Stop A, Stop B" /></Field>
        <div className="sm:col-span-3"><button className="btn btn-saf">Add route</button></div>
      </form>

      {routes.length === 0 ? <EmptyState title="No routes yet" body="Create a transport route above." /> : (
        <div className="grid gap-3 sm:grid-cols-2">
          {routes.map((r) => (
            <div key={r.id} className="card space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-navy">{r.name}</h3>
                <Badge tone="brand">{r.students_count} students</Badge>
              </div>
              <p className="text-xs text-muted">{[r.vehicle_no, r.driver_name, r.driver_phone].filter(Boolean).join(' · ') || 'No vehicle details'}</p>
              {r.stops && <p className="text-xs text-ink">Stops: {r.stops}</p>}
              <div className="flex items-center justify-between pt-1 text-xs">
                <span className="font-semibold">₹{r.monthly_fee}/month</span>
                <button type="button" className="text-danger underline" onClick={() => delRoute(r.id)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {routes.length > 0 && (
        <section className="card space-y-3" aria-label="Live bus GPS broadcast">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-navy">Live bus GPS broadcast</h3>
              <p className="text-xs text-muted">Broadcast route coordinates live via SSE stream to assigned parents.</p>
            </div>
            {live && (
              <a
                href={`https://www.openstreetmap.org/?mlat=${live.lat}&mlon=${live.lng}#map=15/${live.lat}/${live.lng}`}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-semibold text-navy underline"
              >
                Last ping: {Number(live.lat).toFixed(4)}, {Number(live.lng).toFixed(4)}
                {live.speed != null ? ` (${live.speed} km/h)` : ''} ↗
              </a>
            )}
          </div>
          <form onSubmit={sendPing} className="grid gap-3 sm:grid-cols-5 sm:items-end">
            <Field id="gr" label="Route">
              <select id="gr" className="inp" value={gps.routeId} onChange={(e) => setGps({ ...gps, routeId: e.target.value })}>
                {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </Field>
            <Field id="glat" label="Latitude"><input id="glat" type="number" step="any" className="inp font-mono" value={gps.lat} onChange={(e) => setGps({ ...gps, lat: e.target.value })} placeholder="31.38" required /></Field>
            <Field id="glng" label="Longitude"><input id="glng" type="number" step="any" className="inp font-mono" value={gps.lng} onChange={(e) => setGps({ ...gps, lng: e.target.value })} placeholder="77.15" required /></Field>
            <Field id="gspd" label="Speed (km/h)"><input id="gspd" type="number" step="any" className="inp" value={gps.speed} onChange={(e) => setGps({ ...gps, speed: e.target.value })} /></Field>
            <div className="flex gap-2">
              <button type="button" className="btn btn-alt" onClick={useDeviceGps}>My GPS</button>
              <button className="btn btn-saf">Send ping</button>
            </div>
          </form>
        </section>
      )}

      {routes.length > 0 && students.length > 0 && (
        <form onSubmit={assign} className="card grid gap-3 sm:grid-cols-4 sm:items-end" aria-label="Assign student to route">
          <Field id="as" label="Student">
            <select id="as" className="inp" value={na.studentId} onChange={(e) => setNa({ ...na, studentId: e.target.value })}>
              {students.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.admission_no})</option>)}
            </select>
          </Field>
          <Field id="ar" label="Route">
            <select id="ar" className="inp" value={na.routeId} onChange={(e) => setNa({ ...na, routeId: e.target.value })}>
              {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field id="astop" label="Pickup stop"><input id="astop" className="inp" value={na.stopName} onChange={(e) => setNa({ ...na, stopName: e.target.value })} placeholder="Main Chowk" /></Field>
          <button className="btn">Assign student</button>
        </form>
      )}

      {assigns.length > 0 && (
        <>
          <ul className="space-y-2.5 md:hidden">
            {assigns.map((a) => (
              <li key={a.student_id} className="card flex items-center justify-between gap-3 !p-3.5">
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{a.student_name} <span className="text-xs font-normal text-muted">({a.class_name} {a.section})</span></p>
                  <p className="text-xs text-muted">{a.route_name}{a.stop_name ? ` · Stop: ${a.stop_name}` : ''}</p>
                </div>
                <button type="button" className="shrink-0 text-xs font-semibold text-danger underline" onClick={() => unassign(a.student_id)}>Remove</button>
              </li>
            ))}
          </ul>

          <div className="card hidden overflow-x-auto p-0 md:block">
            <table className="w-full text-sm">
              <thead><tr><th>Student</th><th>Class</th><th>Route</th><th>Stop</th><th><span className="sr-only">Action</span></th></tr></thead>
              <tbody>
                {assigns.map((a) => (
                  <tr key={a.student_id}>
                    <td className="font-semibold text-ink">{a.student_name}</td>
                    <td>{a.class_name} {a.section}</td>
                    <td>{a.route_name}</td>
                    <td className="text-muted">{a.stop_name || '—'}</td>
                    <td className="text-right"><button type="button" className="text-xs text-danger underline" onClick={() => unassign(a.student_id)}>Remove</button></td>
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
