/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const ATTEND_COOLDOWN_SECONDS = 60;
export const DEFAULT_GEOFENCE_RADIUS_M = 150;
export const MIN_GEOFENCE_RADIUS_M = 30;
export const MAX_GEOFENCE_RADIUS_M = 2000;

/**
 * Produces a URL-safe slug for single-Library QR links (/attend?lib=<slug>).
 */
export function slugifyLibraryName(input: string): string {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/**
 * Validates and sanitizes an identifier used for library lookup (id, slug, or attendance_code).
 */
export function sanitizeLibraryLookupKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
}

/**
 * Canonical public domain for all generated/exported Ekā Library QR codes.
 * DNS/Vercel checklist if https://ekalibrary.xyz fails to load:
 *  1. Assign ekalibrary.xyz & www.ekalibrary.xyz in Vercel Project -> Settings -> Domains.
 *  2. Verify DNS A record (@ -> 76.76.21.21) and CNAME (www -> cname.vercel-dns.com).
 *  3. Confirm active SSL/TLS certificate (no pending/invalid warning in Vercel).
 *  4. Confirm the latest commit is deployed to the Production environment.
 */
export const CANONICAL_QR_ORIGIN = 'https://ekalibrary.xyz';

/**
 * Builds the canonical single-Library attendance URL pointing to https://ekalibrary.xyz/attend?lib=<library_code>.
 * When `options.fromQr` is true (printable QR & 1-up A4 PDF), appends `&src=qr` so scanning with a
 * phone camera opens the 4-digit PIN screen directly without opening the in-built camera scanner again.
 * WhatsApp receipt links omit `src=qr` so they always open the in-built Ekā camera scanner first.
 * Never emits *.vercel.app or temporary preview origins.
 */
export function buildSingleLibraryAttendUrl(
  baseOrigin: string | undefined,
  librarySlugOrId: string,
  options?: { fromQr?: boolean }
): string {
  const rawOrigin = String(baseOrigin || '').trim().replace(/\/+$/, '');
  const isBlockedOrigin =
    !rawOrigin ||
    /vercel\.app/i.test(rawOrigin) ||
    /\.run\.app/i.test(rawOrigin) ||
    /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(rawOrigin);
  const safeOrigin = isBlockedOrigin ? CANONICAL_QR_ORIGIN : rawOrigin;
  const cleanLib = sanitizeLibraryLookupKey(librarySlugOrId);
  if (!cleanLib) {
    return `${safeOrigin}/attend`;
  }
  const suffix = options?.fromQr ? '&src=qr' : '';
  return `${safeOrigin}/attend?lib=${encodeURIComponent(cleanLib)}${suffix}`;
}

/**
 * Builds the compact first-party scanner URL (https://ekalibrary.xyz/s/<library_code>)
 * used inside manual WhatsApp messages for Libraries.
 * Always resolves to the in-built Ekā camera scanner (never bypasses scanning).
 */
export function buildShortScannerUrl(
  baseOrigin: string | undefined,
  librarySlugOrId: string
): string {
  const rawOrigin = String(baseOrigin || '').trim().replace(/\/+$/, '');
  const isBlockedOrigin =
    !rawOrigin ||
    /vercel\.app/i.test(rawOrigin) ||
    /\.run\.app/i.test(rawOrigin) ||
    /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(rawOrigin);
  const safeOrigin = isBlockedOrigin ? CANONICAL_QR_ORIGIN : rawOrigin;
  const cleanLib = sanitizeLibraryLookupKey(librarySlugOrId);
  if (!cleanLib) {
    return `${safeOrigin}/attend`;
  }
  return `${safeOrigin}/s/${encodeURIComponent(cleanLib)}`;
}

/**
 * Haversine great-circle distance in meters between two WGS84 coordinates.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/**
 * Validates optional latitude / longitude coordinate pairs.
 */
export function isValidCoordinatePair(
  lat: unknown,
  lng: unknown
): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Formats an ISO timestamp as a concise IST 12-hour clock label (e.g., "08:15 AM").
 */
export function formatIstTimeLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
      .format(dt)
      .toUpperCase();
  } catch {
    return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
  }
}

/**
 * Computes remaining duplicate-tap cooldown seconds based on the latest event timestamp.
 */
export function getRemainingCooldownSeconds(
  lastActionIso: string | null | undefined,
  nowMs: number = Date.now(),
  cooldownSeconds: number = ATTEND_COOLDOWN_SECONDS
): number {
  if (!lastActionIso) return 0;
  const lastMs = new Date(lastActionIso).getTime();
  if (!Number.isFinite(lastMs)) return 0;
  const elapsedSec = Math.floor((nowMs - lastMs) / 1000);
  if (elapsedSec < 0) return 0;
  return Math.max(0, cooldownSeconds - elapsedSec);
}

/**
 * Returns the last 4 numeric digits of a phone number string.
 */
export function getPhoneLast4(phone: string | null | undefined): string {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : digits;
}

/**
 * Extracts explicit roll/code digits or normalized seat/id tokens for matching
 * against Student Code / Roll No. / Seat No. / last 4 phone digits.
 */
export function matchesStudentIdentifier(
  student: {
    id?: string;
    seat_number?: string;
    phone?: string;
    notes?: string;
    student_pin?: string;
  },
  rawIdentifier: string
): boolean {
  const clean = String(rawIdentifier || '').trim();
  if (!clean) return false;
  const upper = clean.toUpperCase();
  const digitsOnly = clean.replace(/\D/g, '');

  // 1. Exact student ID match
  if (student.id && student.id.trim().toUpperCase() === upper) {
    return true;
  }

  // 2. Last 4 digits of phone number
  const phoneDigits = String(student.phone || '').replace(/\D/g, '');
  if (digitsOnly.length === 4 && phoneDigits.length >= 4 && phoneDigits.slice(-4) === digitsOnly) {
    return true;
  }

  // 3. Full phone number match (10+ digits)
  if (digitsOnly.length >= 10 && phoneDigits.slice(-10) === digitsOnly.slice(-10)) {
    return true;
  }

  // 4. Seat label match (e.g., "A-12", "12", "A12")
  const normSeat = (val: string) =>
    String(val || '')
      .trim()
      .toUpperCase()
      .replace(/^SEAT\s*#?/, '')
      .replace(/^#/, '')
      .replace(/[-\s]+/g, '');
  const seatNorm = normSeat(student.seat_number || '');
  const idNorm = normSeat(upper);
  if (seatNorm && idNorm) {
    if (seatNorm === idNorm) return true;
    const seatDigits = seatNorm.replace(/^[A-Z]+/, '');
    if (/^\d+$/.test(idNorm) && seatDigits && parseInt(seatDigits, 10) === parseInt(idNorm, 10)) {
      return true;
    }
  }

  // 5. Optional [ROLL:XXX] or [CODE:XXX] tag inside notes
  const rollMatch = String(student.notes || '').match(/\[(?:ROLL|CODE):([^\]]+)\]/i);
  if (rollMatch && rollMatch[1].trim().toUpperCase() === upper) {
    return true;
  }

  return false;
}
