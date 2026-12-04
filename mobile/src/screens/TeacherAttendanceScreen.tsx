import React, { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import type { AttendanceStatus, SchoolClass, StudentAttendanceRow } from '../../../shared/types'
import { erpApi, todayIST } from '../api'
import {
  cacheAttendanceSheet,
  cacheClasses,
  enqueueAttendance,
  flushAttendanceQueue,
  getCachedAttendanceSheet,
  getCachedClasses,
  getQueuedAttendance,
} from '../offlineQueue'

const STATUSES: { key: AttendanceStatus; label: string; bg: string }[] = [
  { key: 'P', label: 'P', bg: '#15803d' },
  { key: 'A', label: 'A', bg: '#b91c1c' },
  { key: 'L', label: 'L', bg: '#d97706' },
]

export function TeacherAttendanceScreen() {
  const [date] = useState(todayIST())
  const [classes, setClasses] = useState<SchoolClass[]>([])
  const [classId, setClassId] = useState<number | null>(null)
  const [students, setStudents] = useState<StudentAttendanceRow[]>([])
  const [marks, setMarks] = useState<Record<number, AttendanceStatus>>({})
  const [pendingCount, setPendingCount] = useState(0)
  const [offlineNotice, setOfflineNotice] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refreshQueueCount = useCallback(async () => {
    const q = await getQueuedAttendance()
    setPendingCount(q.length)
  }, [])

  useEffect(() => {
    ;(async () => {
      await refreshQueueCount()
      try {
        const list = await erpApi.getClasses()
        setClasses(list)
        await cacheClasses(list)
        if (list[0]) setClassId(list[0].id)
        setOfflineNotice(false)
      } catch {
        const cached = await getCachedClasses()
        setClasses(cached)
        if (cached[0]) setClassId(cached[0].id)
        setOfflineNotice(true)
      }
    })()
  }, [refreshQueueCount])

  useEffect(() => {
    if (!classId) return
    ;(async () => {
      setBusy(true)
      try {
        const sheet = await erpApi.getAttendance(classId, date)
        setStudents(sheet.students)
        await cacheAttendanceSheet(classId, date, sheet)
        const next: Record<number, AttendanceStatus> = {}
        sheet.students.forEach((s) => {
          next[s.id] = s.status || 'P'
        })
        setMarks(next)
        setOfflineNotice(false)
      } catch {
        const cached = await getCachedAttendanceSheet(classId, date)
        if (cached) {
          setStudents(cached.students)
          const next: Record<number, AttendanceStatus> = {}
          cached.students.forEach((s) => {
            next[s.id] = s.status || 'P'
          })
          setMarks(next)
        } else {
          setStudents([])
        }
        setOfflineNotice(true)
      } finally {
        setBusy(false)
      }
    })()
  }, [classId, date])

  async function saveAttendance() {
    if (!classId || !students.length) return
    const records = students.map((s) => ({ studentId: s.id, status: marks[s.id] || 'P' }))
    setBusy(true)
    setStatusMsg(null)
    try {
      await erpApi.saveAttendance(classId, date, records)
      setOfflineNotice(false)
      setStatusMsg(`Saved attendance for ${records.length} students.`)
    } catch {
      await enqueueAttendance(classId, date, records)
      await refreshQueueCount()
      setOfflineNotice(true)
      setStatusMsg('Offline: attendance queued locally and will sync when back online.')
    } finally {
      setBusy(false)
    }
  }

  async function syncPending() {
    setBusy(true)
    const out = await flushAttendanceQueue()
    await refreshQueueCount()
    setStatusMsg(
      out.remaining === 0
        ? `Synced ${out.synced} queued attendance batch(es).`
        : `Synced ${out.synced}; ${out.remaining} still pending.`,
    )
    setBusy(false)
  }

  function markAllPresent() {
    const next: Record<number, AttendanceStatus> = {}
    students.forEach((s) => {
      next[s.id] = 'P'
    })
    setMarks(next)
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading}>Daily Attendance ({date})</Text>

      {offlineNotice && (
        <View style={styles.warnBanner}>
          <Text style={styles.warnText}>Offline mode — using cached roster &amp; local queue.</Text>
        </View>
      )}

      {pendingCount > 0 && (
        <View style={styles.syncRow}>
          <Text style={styles.syncText}>{pendingCount} offline batch(es) waiting to sync</Text>
          <TouchableOpacity style={styles.syncBtn} onPress={syncPending} disabled={busy}>
            <Text style={styles.syncBtnText}>Sync now</Text>
          </TouchableOpacity>
        </View>
      )}

      {statusMsg && (
        <View style={styles.infoBanner}>
          <Text style={styles.infoText}>{statusMsg}</Text>
        </View>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.classStrip}>
        {classes.map((c) => {
          const active = c.id === classId
          return (
            <TouchableOpacity
              key={c.id}
              style={[styles.classPill, active && styles.classPillActive]}
              onPress={() => setClassId(c.id)}
            >
              <Text style={[styles.classPillText, active && styles.classPillTextActive]}>
                {c.name} {c.section}
              </Text>
            </TouchableOpacity>
          )
        })}
      </ScrollView>

      {students.length > 0 && (
        <TouchableOpacity style={styles.markAllBtn} onPress={markAllPresent}>
          <Text style={styles.markAllText}>Mark all present (P)</Text>
        </TouchableOpacity>
      )}

      {busy && !students.length ? (
        <ActivityIndicator size="large" color="#0f2742" style={{ marginTop: 24 }} />
      ) : (
        students.map((s) => (
          <View key={s.id} style={styles.studentRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.studentName}>{s.name}</Text>
              <Text style={styles.studentMeta}>
                Roll {s.roll_no ?? '—'} · Adm {s.admission_no}
              </Text>
            </View>
            <View style={styles.toggleGroup}>
              {STATUSES.map((st) => {
                const selected = marks[s.id] === st.key
                return (
                  <TouchableOpacity
                    key={st.key}
                    style={[styles.toggleBtn, selected && { backgroundColor: st.bg, borderColor: st.bg }]}
                    onPress={() => setMarks((prev) => ({ ...prev, [s.id]: st.key }))}
                  >
                    <Text style={[styles.toggleLabel, selected && { color: '#fff' }]}>{st.label}</Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          </View>
        ))
      )}

      {students.length > 0 && (
        <TouchableOpacity style={styles.saveBtn} onPress={saveAttendance} disabled={busy}>
          <Text style={styles.saveBtnText}>{busy ? 'Saving…' : 'Save Attendance'}</Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 36 },
  heading: { fontSize: 18, fontWeight: '700', color: '#0f2742', marginBottom: 10 },
  warnBanner: { backgroundColor: '#fef3c7', borderRadius: 10, padding: 10, marginBottom: 10 },
  warnText: { color: '#92400e', fontSize: 12, fontWeight: '600' },
  syncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#e0f2fe',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  syncText: { color: '#075985', fontSize: 12, fontWeight: '600', flex: 1 },
  syncBtn: { backgroundColor: '#0f2742', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  syncBtnText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  infoBanner: { backgroundColor: '#dcfce7', borderRadius: 10, padding: 10, marginBottom: 10 },
  infoText: { color: '#166534', fontSize: 13 },
  classStrip: { marginBottom: 12 },
  classPill: {
    borderWidth: 1,
    borderColor: '#cfd6e2',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginRight: 8,
    backgroundColor: '#fff',
  },
  classPillActive: { backgroundColor: '#0f2742', borderColor: '#0f2742' },
  classPillText: { color: '#0f2742', fontWeight: '600', fontSize: 13 },
  classPillTextActive: { color: '#fff' },
  markAllBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#0f2742',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginBottom: 12,
  },
  markAllText: { color: '#0f2742', fontSize: 12, fontWeight: '600' },
  studentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#e2e6ee',
  },
  studentName: { fontSize: 15, fontWeight: '600', color: '#111827' },
  studentMeta: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  toggleGroup: { flexDirection: 'row', gap: 6 },
  toggleBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#d1d5db',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f9fafb',
  },
  toggleLabel: { fontWeight: '700', fontSize: 13, color: '#374151' },
  saveBtn: {
    backgroundColor: '#f59e0b',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 14,
  },
  saveBtnText: { color: '#1b1305', fontSize: 15, fontWeight: '700' },
})
