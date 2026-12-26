/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type UserRole = 'admin' | 'owner' | 'student';
export type VenueType = 'library' | 'gym';

export function normalizeVenueType(raw?: string | null): VenueType {
  return String(raw || '').trim().toLowerCase() === 'gym' ? 'gym' : 'library';
}

export interface LoginRecord {
  id?: string;
  code: string;
  student_pin?: string;
  role: UserRole;
  reference_id: string | null;
  is_active: boolean;
  created_at?: string;
}

export interface Library {
  id: string;
  name: string;
  location: string;
  total_seats: number;
  owner_name: string;
  contact_phone: string;
  venue_type?: VenueType;
  subscription_status: 'active' | 'inactive' | 'expiring_soon' | 'expired' | string;
  subscription_expiry: string; // YYYY-MM-DD
  slug?: string | null;
  qr_code?: string | null;
  attendance_code?: string | null;
  /** Server-side scrypt hash only; never returned to public /attend clients */
  attendance_passcode_hash?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  geofence_radius_m?: number | null;
  created_at?: string;
}

export interface PublicAttendLibraryInfo {
  id: string;
  name: string;
  location: string;
  venueType?: VenueType;
  slug: string | null;
  qrCode: string | null;
  attendanceCode: string | null;
  hasLibraryPasscode: boolean;
  attendUrl: string;
}

export interface AttendStudentPreview {
  studentId: string;
  name: string;
  seatNumber: string;
  shift: string;
  phoneLast4: string;
  isCheckedInToday: boolean;
  checkInTime: string | null;
  checkInLabel: string | null;
  lastActionTime: string | null;
  nextAction: 'check_in' | 'check_out';
  cooldownSeconds: number;
  subscriptionExpired: boolean;
  subscriptionEnd: string;
}

export interface AttendCheckResponse {
  ok: boolean;
  action: 'check_in' | 'check_out';
  studentName: string;
  seatNumber: string;
  shift: string;
  shiftWindow?: string | null;
  date: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  checkInLabel: string | null;
  checkOutLabel: string | null;
  durationMinutes: number | null;
  cooldownSeconds: number;
}

export interface Student {
  id: string;
  library_id: string;
  name: string;
  phone: string;
  seat_number: string;
  shift: string;
  subscription_start: string; // YYYY-MM-DD
  subscription_end: string;   // YYYY-MM-DD
  is_active: boolean;
  student_pin?: string;
  notes?: string;
  admission_wa_sent_at?: string | null;
  renewal_wa_sent_at?: string | null;
  last_renewed_at?: string | null;
  created_at?: string;
}

export interface Shift {
  id: string;
  library_id: string;
  name: string;
  timing: string;
  fee: number;
  is_active?: boolean;
  created_at?: string;
}

export type GymPlanCategory =
  | 'General Access'
  | 'Personal Training (PT)'
  | 'Combo (General + PT)'
  | 'Strength Only'
  | 'Cardio Only';

export const GYM_PLAN_CATEGORIES: GymPlanCategory[] = [
  'General Access',
  'Personal Training (PT)',
  'Combo (General + PT)',
  'Strength Only',
  'Cardio Only',
];

export interface GymPlan {
  id: string;
  venue_id: string;
  name: string;
  category: GymPlanCategory;
  duration_days: number;
  bonus_days: number;
  total_sessions?: number | null;
  registration_fee: number;
  registration_new_only: boolean;
  plan_fee: number;
  addon_fee: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface BroadcastRequest {
  id: string;
  library_id: string;
  library_name: string;
  message: string;
  status: 'pending' | 'sent' | 'archived';
  created_at: string;
}

export interface AttendanceRecord {
  id: string;
  library_id: string;
  student_id: string;
  student_name: string;
  seat_number: string;
  shift: string;
  date: string; // YYYY-MM-DD
  check_in_time: string | null; // ISO timestamp (null when absent)
  check_out_time: string | null;
  duration_minutes: number | null;
  status: 'checked_in' | 'checked_out' | 'absent';
  qr_payload: string;
  created_at?: string;
}

export interface AuthSession {
  code: string;
  role: 'admin' | 'owner';
  reference_id: string | null;
  library?: Library | null;
}

export interface SeatQrReference {
  id: string;
  library_id: string;
  seat_label: string;
  badge_number: string;
  qr_payload: string;
  error_correction: 'H';
  qr_image_url: string;
  updated_at?: string;
}

export interface FeePayment {
  id: string;
  library_id: string;
  student_id: string;
  month_key: string; // YYYY-MM
  amount: number;
  total_fee?: number;
  discount?: number;
  paid_amount?: number;
  due_amount?: number;
  registration_fee?: number;
  plan_fee?: number;
  addon_fee?: number;
  bonus_days?: number;
  total_sessions?: number | null;
  plan_name?: string;
  payment_mode?: string;
  receipt_type?: 'Admission' | 'Renewal';
  status: 'paid' | 'due';
  payment_date: string | null; // YYYY-MM-DD
  created_at?: string;
  updated_at?: string;
}
