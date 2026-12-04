import AsyncStorage from '@react-native-async-storage/async-storage'
import type {
  AttendanceRecordInput,
  AttendanceSheetResponse,
  SchoolClass,
} from '../../shared/types'
import { erpApi } from './api'

const CLASSES_KEY = 'ftas_cache_classes'
const SHEET_PREFIX = 'ftas_cache_sheet_'
const QUEUE_KEY = 'ftas_offline_att_queue'

export interface QueuedAttendance {
  id: string
  classId: number
  date: string
  records: AttendanceRecordInput[]
  queuedAt: string
}

export async function cacheClasses(list: SchoolClass[]): Promise<void> {
  await AsyncStorage.setItem(CLASSES_KEY, JSON.stringify(list))
}

export async function getCachedClasses(): Promise<SchoolClass[]> {
  const raw = await AsyncStorage.getItem(CLASSES_KEY)
  return raw ? (JSON.parse(raw) as SchoolClass[]) : []
}

export async function cacheAttendanceSheet(
  classId: number,
  date: string,
  sheet: AttendanceSheetResponse,
): Promise<void> {
  await AsyncStorage.setItem(`${SHEET_PREFIX}${classId}_${date}`, JSON.stringify(sheet))
}

export async function getCachedAttendanceSheet(
  classId: number,
  date: string,
): Promise<AttendanceSheetResponse | null> {
  const raw = await AsyncStorage.getItem(`${SHEET_PREFIX}${classId}_${date}`)
  return raw ? (JSON.parse(raw) as AttendanceSheetResponse) : null
}

export async function getQueuedAttendance(): Promise<QueuedAttendance[]> {
  const raw = await AsyncStorage.getItem(QUEUE_KEY)
  return raw ? (JSON.parse(raw) as QueuedAttendance[]) : []
}

export async function enqueueAttendance(
  classId: number,
  date: string,
  records: AttendanceRecordInput[],
): Promise<QueuedAttendance[]> {
  const current = await getQueuedAttendance()
  const filtered = current.filter((x) => !(x.classId === classId && x.date === date))
  const next: QueuedAttendance[] = [
    ...filtered,
    { id: `${classId}-${date}-${Date.now()}`, classId, date, records, queuedAt: new Date().toISOString() },
  ]
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(next))
  return next
}

export async function flushAttendanceQueue(): Promise<{ synced: number; remaining: number }> {
  const queue = await getQueuedAttendance()
  if (!queue.length) return { synced: 0, remaining: 0 }

  const remaining: QueuedAttendance[] = []
  let synced = 0
  for (const item of queue) {
    try {
      await erpApi.saveAttendance(item.classId, item.date, item.records)
      synced += 1
    } catch {
      remaining.push(item)
    }
  }
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(remaining))
  return { synced, remaining: remaining.length }
}
