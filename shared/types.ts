export type UserRole = 'super_admin' | 'admin' | 'accountant' | 'teacher' | 'parent'

export interface SchoolSummary {
  id: number | null
  name: string | null
  slug: string | null
  logo?: string | null
  brandColor?: string | null
  address?: string | null
  phone?: string | null
}

export interface ErpUser {
  id: number
  name: string
  username: string
  role: UserRole
  school_id: number | null
  school: SchoolSummary
}

export interface LoginResponse {
  token: string
  user: ErpUser
}

export interface SchoolClass {
  id: number
  name: string
  section: string
}

export type AttendanceStatus = 'P' | 'A' | 'L'

export interface StudentAttendanceRow {
  id: number
  admission_no: string
  name: string
  roll_no: number | null
  guardian_name?: string | null
  guardian_phone?: string | null
  status: AttendanceStatus | null
}

export interface AttendanceSheetResponse {
  date: string
  students: StudentAttendanceRow[]
}

export interface AttendanceRecordInput {
  studentId: number
  status: AttendanceStatus
}

export interface ParentChild {
  id: number
  admission_no: string
  name: string
  roll_no: number | null
  class_name: string | null
  section: string | null
}

export interface FeeCharge {
  id: number
  label: string
  amount: number
  due_date: string | null
}

export interface FeePayment {
  id: number
  receipt_no: number
  amount: number
  mode: string
  paid_on: string
}

export interface ChildFeesResponse {
  charges: FeeCharge[]
  payments: FeePayment[]
  balance: number
  online: boolean
}

export interface RazorpayOrderResponse {
  orderId: string
  amount: number
  currency: 'INR'
  keyId: string
}

export interface RazorpayVerifyPayload {
  razorpay_order_id: string
  razorpay_payment_id: string
  razorpay_signature: string
}

export interface NoticeItem {
  id: number
  title: string
  body: string
  class_name?: string | null
  section?: string | null
  created_at: string
}

export interface ChildTransportResponse {
  assigned: boolean
  route_id?: number
  stop_name?: string | null
  route_name?: string
  vehicle_no?: string | null
  driver_name?: string | null
  driver_phone?: string | null
  stops?: string | null
  monthly_fee?: number
  latest?: {
    route_id: number
    lat: number
    lng: number
    speed: number | null
    heading: number | null
    recorded_at: string
  } | null
}
