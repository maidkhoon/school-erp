import type {
  AttendanceRecordInput,
  AttendanceSheetResponse,
  ChildFeesResponse,
  ChildTransportResponse,
  LoginResponse,
  NoticeItem,
  ParentChild,
  RazorpayOrderResponse,
  RazorpayVerifyPayload,
  SchoolClass,
  ErpUser,
} from './types'

export interface ErpClientConfig {
  baseUrl: string
  getToken: () => Promise<string | null> | string | null
  setToken?: (token: string | null) => Promise<void> | void
  onUnauthorized?: () => void
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export function createErpClient(cfg: ErpClientConfig) {
  const root = cfg.baseUrl.replace(/\/$/, '')

  async function request<T>(
    path: string,
    opts: { method?: string; body?: unknown } = {},
  ): Promise<T> {
    const token = await cfg.getToken()
    const res = await fetch(`${root}${path}`, {
      method: opts.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    })
    const data = await res.json().catch(() => ({}))
    if (res.status === 401 && path !== '/auth/login') {
      await cfg.setToken?.(null)
      cfg.onUnauthorized?.()
    }
    if (!res.ok) {
      throw new ApiError(data?.error || `Request failed (${res.status})`, res.status)
    }
    return data as T
  }

  return {
    request,
    async login(school: string, username: string, password: string): Promise<LoginResponse> {
      const out = await request<LoginResponse>('/auth/login', {
        method: 'POST',
        body: { school, username, password },
      })
      await cfg.setToken?.(out.token)
      return out
    },
    me: () => request<{ user: ErpUser }>('/auth/me'),
    registerPushToken: (token: string, platform?: string) =>
      request<{ ok: boolean }>('/auth/push-token', {
        method: 'POST',
        body: { token, platform },
      }),
    removePushToken: (token: string) =>
      request<{ ok: boolean }>('/auth/push-token', {
        method: 'DELETE',
        body: { token },
      }),
    getClasses: () => request<SchoolClass[]>('/classes'),
    getAttendance: (classId: number, date: string) =>
      request<AttendanceSheetResponse>(`/attendance?classId=${classId}&date=${date}`),
    saveAttendance: (classId: number, date: string, records: AttendanceRecordInput[]) =>
      request<{ ok: boolean }>('/attendance', {
        method: 'PUT',
        body: { classId, date, records },
      }),
    getParentChildren: () => request<ParentChild[]>('/parent/children'),
    getChildFees: (studentId: number) =>
      request<ChildFeesResponse>(`/parent/children/${studentId}/fees`),
    createFeeOrder: (studentId: number, amount?: number) =>
      request<RazorpayOrderResponse>(`/parent/children/${studentId}/fees/order`, {
        method: 'POST',
        body: amount !== undefined ? { amount } : {},
      }),
    verifyFeePayment: (studentId: number, payload: RazorpayVerifyPayload) =>
      request<{ ok: boolean; status: string }>(`/parent/children/${studentId}/fees/verify`, {
        method: 'POST',
        body: payload,
      }),
    getChildTransport: (studentId: number) =>
      request<ChildTransportResponse>(`/parent/children/${studentId}/transport`),
    getNotices: () => request<NoticeItem[]>('/notices'),
  }
}
