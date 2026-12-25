import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const CANONICAL_QR_ORIGIN = 'https://ekalibrary.xyz';
const ATTEND_COOLDOWN_SECONDS = 60;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_FAILURES = 8;

const LIB_COLS_FULL =
  'id, name, location, slug, library_code, qr_code, attendance_code, attendance_passcode_hash, latitude, longitude, geofence_radius_m';
const LIB_COLS_NO_LIB_CODE =
  'id, name, location, slug, qr_code, attendance_code, attendance_passcode_hash, latitude, longitude, geofence_radius_m';
const LIB_COLS_MINIMAL = 'id, name, location';
const LIB_FIELDS = ['id', 'slug', 'library_code', 'qr_code', 'attendance_code'] as const;

const STUDENT_COLS =
  'id, library_id, name, phone, seat_number, shift, subscription_start, subscription_end, is_active, student_pin, notes';
const LOG_COLS =
  'id, library_id, student_id, student_name, seat_number, shift, date, check_in_time, check_out_time, duration_minutes, status, qr_payload, created_at';

const failureBuckets = new Map<string, number[]>();

function pickEnv(...keys: string[]): string {
  for (const key of keys) {
    const val = (process.env[key] || '').trim();
    if (val) return val;
  }
  return '';
}

function getHeader(req: IncomingMessage, name: string): string {
  const val = req.headers[name.toLowerCase()];
  if (Array.isArray(val)) return String(val[0] || '').trim();
  return String(val || '').trim();
}

function getClientIp(req: IncomingMessage): string {
  const forwarded = getHeader(req, 'x-forwarded-for').split(',')[0].trim();
  return (forwarded || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = statusCode;
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const preParsed = (req as { body?: unknown }).body;
  if (preParsed && typeof preParsed === 'object' && !Array.isArray(preParsed)) {
    return preParsed as Record<string, unknown>;
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function sanitizeLibKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
}

function escapeIlikeLiteral(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42703') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('column') && msg.includes('does not exist');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyStoredPinOrHash(inputPin: string, storedValue: string | null | undefined): boolean {
  const cleanInput = String(inputPin || '').trim();
  const cleanStored = String(storedValue || '').trim();
  if (!cleanInput || !cleanStored) return false;
  if (cleanStored.startsWith('scrypt$')) {
    const parts = cleanStored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hexDigest] = parts;
    if (!salt || !hexDigest) return false;
    try {
      const expected = Buffer.from(hexDigest, 'hex');
      const actual = crypto.scryptSync(cleanInput, salt, expected.length);
      if (expected.length !== actual.length) return false;
      return crypto.timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }
  return timingSafeEqualStr(cleanInput, cleanStored);
}

function getIstDateKey(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function formatIstTimeLabel(iso: string | null | undefined): string | null {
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

function isExitedStudent(stu: Record<string, any>): boolean {
  if (!stu) return true;
  if (stu.is_active === false) return true;
  return /\[EXITED(?::[^\]]*)?\]/i.test(String(stu.notes || ''));
}

function isValidCoordPair(lat: unknown, lng: unknown): boolean {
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

function toPublicLibraryInfo(row: Record<string, any>) {
  const hasCoords = isValidCoordPair(row.latitude, row.longitude);
  const rawRadius =
    typeof row.geofence_radius_m === 'number' && Number.isFinite(row.geofence_radius_m)
      ? Math.min(2000, Math.max(30, Math.round(row.geofence_radius_m)))
      : null;
  const code = sanitizeLibKey(row.qr_code || row.library_code || row.slug || row.id || '');
  const hasLibraryPasscode =
    typeof row.has_library_passcode === 'boolean'
      ? row.has_library_passcode
      : Boolean(row.attendance_passcode_hash);
  const hasGeofence =
    typeof row.has_geofence === 'boolean' ? row.has_geofence : hasCoords && Boolean(rawRadius);
  return {
    id: String(row.id),
    name: String(row.name || 'Ekā Library'),
    location: String(row.location || ''),
    slug: row.slug ? String(row.slug) : null,
    qrCode: row.qr_code ? String(row.qr_code) : null,
    attendanceCode: row.attendance_code ? String(row.attendance_code) : null,
    hasLibraryPasscode,
    hasGeofence,
    geofenceRadiusM: hasGeofence && rawRadius ? rawRadius : null,
    attendUrl: code
      ? `${CANONICAL_QR_ORIGIN}/attend?lib=${encodeURIComponent(code)}`
      : `${CANONICAL_QR_ORIGIN}/attend`,
  };
}

function checkRateLimit(bucketKey: string): { limited: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const recent = (failureBuckets.get(bucketKey) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (recent.length === 0) {
    failureBuckets.delete(bucketKey);
    return { limited: false, retryAfterSeconds: 0 };
  }
  failureBuckets.set(bucketKey, recent);
  if (recent.length >= RATE_LIMIT_MAX_FAILURES) {
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - recent[0])) / 1000)),
    };
  }
  return { limited: false, retryAfterSeconds: 0 };
}

function recordFailure(bucketKey: string): void {
  const now = Date.now();
  const recent = (failureBuckets.get(bucketKey) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  recent.push(now);
  failureBuckets.set(bucketKey, recent);
}

async function resolveLibrary(sb: any, libKey: string): Promise<Record<string, any> | null> {
  const rpcRes = await sb.rpc('get_public_attend_library', { p_lib: libKey });
  if (!rpcRes.error) {
    const rpcRow = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
    if (rpcRow?.id) {
      return {
        ...rpcRow,
        attendance_passcode_hash: rpcRow.has_library_passcode ? '__rpc_set__' : null,
      };
    }
  }

  let selectCols = LIB_COLS_FULL;
  const escaped = escapeIlikeLiteral(libKey);
  for (const col of LIB_FIELDS) {
    let queryRes = await sb.from('libraries').select(selectCols).ilike(col, escaped).limit(1);
    if (queryRes.error && isMissingColumnError(queryRes.error)) {
      if (selectCols === LIB_COLS_FULL) {
        selectCols = LIB_COLS_NO_LIB_CODE;
        queryRes = await sb.from('libraries').select(selectCols).ilike(col, escaped).limit(1);
      }
      if (queryRes.error && isMissingColumnError(queryRes.error)) {
        selectCols = LIB_COLS_MINIMAL;
        queryRes = await sb.from('libraries').select(selectCols).ilike(col, escaped).limit(1);
      }
    }
    if (!queryRes.error && Array.isArray(queryRes.data) && queryRes.data[0]) {
      return queryRes.data[0];
    }
  }
  return null;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const body = await readJsonBody(req);
  const rawLib = String(body.lib || body.libraryId || '').trim();
  const libKey = sanitizeLibKey(rawLib);
  const pin = String(body.pin || '').trim();
  const libraryPasscode = String(body.libraryPasscode || '').trim().slice(0, 32);

  if (!libKey || !/^\d{4}$/.test(pin)) {
    sendJson(res, 400, { error: 'Enter your valid 4-digit passcode (PIN).' });
    return;
  }

  const rateKey = `${getClientIp(req)}::${libKey.toLowerCase()}`;
  const rate = checkRateLimit(rateKey);
  if (rate.limited) {
    sendJson(res, 429, {
      code: 'RATE_LIMITED',
      retryAfterSeconds: rate.retryAfterSeconds,
      error: `Too many failed attempts. Please wait ${rate.retryAfterSeconds}s and try again.`,
    });
    return;
  }

  const supabaseUrl =
    pickEnv(
      'SUPABASE_URL',
      'VITE_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_URL',
      'VITE_PUBLIC_SUPABASE_URL'
    ) || getHeader(req, 'x-supabase-url');
  const serviceRoleKey = pickEnv('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey =
    pickEnv(
      'SUPABASE_ANON_KEY',
      'VITE_SUPABASE_ANON_KEY',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      'VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY',
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY',
      'VITE_PUBLIC_SUPABASE_ANON_KEY',
      'SUPABASE_PUBLISHABLE_KEY'
    ) || getHeader(req, 'x-supabase-key');
  const activeKey = serviceRoleKey || anonKey;

  if (!supabaseUrl || !activeKey || !supabaseUrl.startsWith('http')) {
    sendJson(res, 500, { error: 'Attendance service is not configured on the server.' });
    return;
  }

  const sb = createClient(supabaseUrl, activeKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const library = await resolveLibrary(sb, libKey);
    if (!library) {
      sendJson(res, 404, { error: 'Library not found for this QR code.' });
      return;
    }

    // If library has a hashed passcode configured, verify it strictly (never skip when set)
    if (library.attendance_passcode_hash) {
      if (library.attendance_passcode_hash === '__rpc_set__') {
        // Re-fetch hash directly only if service role is available
        if (serviceRoleKey) {
          const hRes = await sb
            .from('libraries')
            .select('attendance_passcode_hash')
            .eq('id', library.id)
            .maybeSingle();
          if (
            hRes.data?.attendance_passcode_hash &&
            !verifyStoredPinOrHash(libraryPasscode, hRes.data.attendance_passcode_hash)
          ) {
            recordFailure(rateKey);
            sendJson(res, 403, {
              code: 'INVALID_LIBRARY_PASSCODE',
              error: 'Invalid Library Entry Passcode.',
            });
            return;
          }
        }
      } else if (!verifyStoredPinOrHash(libraryPasscode, library.attendance_passcode_hash)) {
        recordFailure(rateKey);
        sendJson(res, 403, {
          code: 'INVALID_LIBRARY_PASSCODE',
          error: 'Invalid Library Entry Passcode.',
        });
        return;
      }
    }

    // Fetch active students in this library (explicit columns)
    const stuRes = await sb
      .from('students')
      .select(STUDENT_COLS)
      .eq('library_id', library.id);
    if (stuRes.error) {
      console.error('[attend/lookup] students query error', {
        lib: libKey,
        libraryId: library.id,
        code: stuRes.error.code,
        message: stuRes.error.message,
      });
      sendJson(res, 500, { error: 'Unable to check student records right now.' });
      return;
    }

    const activeStudents = (Array.isArray(stuRes.data) ? stuRes.data : []).filter(
      (s) => !isExitedStudent(s)
    );

    // Also pull student PINs from all_logins for legacy rows missing students.student_pin
    const missingPinIds = activeStudents
      .filter((s) => !String(s.student_pin || '').trim())
      .map((s) => s.id);
    const loginPinMap = new Map<string, string>();
    if (missingPinIds.length > 0) {
      const loginRes = await sb
        .from('all_logins')
        .select('reference_id, code')
        .eq('role', 'student')
        .eq('is_active', true)
        .in('reference_id', missingPinIds);
      if (loginRes.error) {
        console.error('[attend/lookup] all_logins query error', {
          lib: libKey,
          libraryId: library.id,
          code: loginRes.error.code,
          message: loginRes.error.message,
        });
      } else if (Array.isArray(loginRes.data)) {
        for (const row of loginRes.data) {
          const val = String(row.code || '').trim();
          if (row.reference_id && val) {
            loginPinMap.set(String(row.reference_id), val);
          }
        }
      }
    }

    const matched = activeStudents.filter((stu) => {
      const stored = String(stu.student_pin || loginPinMap.get(String(stu.id)) || '').trim();
      return verifyStoredPinOrHash(pin, stored);
    });

    if (matched.length === 0) {
      recordFailure(rateKey);
      sendJson(res, 401, {
        code: 'INVALID_PIN',
        error: 'Invalid 4-digit passcode. Please check your PIN and try again.',
      });
      return;
    }

    if (matched.length > 1) {
      sendJson(res, 409, {
        code: 'DUPLICATE_PIN',
        error:
          'Duplicate passcode found in this library. Please ask the library owner to reset your 4-digit PIN.',
      });
      return;
    }

    failureBuckets.delete(rateKey);
    const student = matched[0];
    const todayIst = getIstDateKey(new Date());

    const logRes = await sb
      .from('attendance_logs')
      .select(LOG_COLS)
      .eq('library_id', library.id)
      .eq('student_id', student.id)
      .eq('date', todayIst);

    const todayLogs = (Array.isArray(logRes.data) ? logRes.data : [])
      .filter((r) => r.status !== 'absent')
      .sort((a, b) => {
        const ta = new Date(a.check_out_time || a.check_in_time || a.created_at || 0).getTime();
        const tb = new Date(b.check_out_time || b.check_in_time || b.created_at || 0).getTime();
        return tb - ta;
      });

    const openSession =
      todayLogs.find((r) => r.status === 'checked_in' && !r.check_out_time) || null;
    const latestLog = todayLogs[0] || null;
    const lastActionTime = latestLog
      ? latestLog.check_out_time || latestLog.check_in_time || latestLog.created_at || null
      : null;
    const elapsedSec = lastActionTime
      ? Math.floor((Date.now() - new Date(lastActionTime).getTime()) / 1000)
      : ATTEND_COOLDOWN_SECONDS;
    const cooldownSeconds =
      lastActionTime && elapsedSec >= 0 ? Math.max(0, ATTEND_COOLDOWN_SECONDS - elapsedSec) : 0;

    const subEnd = String(student.subscription_end || '').trim();
    const subscriptionExpired = Boolean(subEnd && subEnd < todayIst);
    const phoneDigits = String(student.phone || '').replace(/\D/g, '');

    sendJson(res, 200, {
      library: toPublicLibraryInfo(library),
      student: {
        studentId: String(student.id),
        name: String(student.name || 'Student'),
        seatNumber: String(student.seat_number || ''),
        shift: String(student.shift || 'Standard'),
        phoneLast4: phoneDigits.length >= 4 ? phoneDigits.slice(-4) : phoneDigits,
        isCheckedInToday: Boolean(openSession),
        checkInTime: openSession?.check_in_time || null,
        checkInLabel: formatIstTimeLabel(openSession?.check_in_time || null),
        lastActionTime,
        nextAction: openSession ? 'check_out' : 'check_in',
        cooldownSeconds,
        subscriptionExpired,
        subscriptionEnd: subEnd,
      },
    });
  } catch (err: any) {
    console.error('[attend/lookup] unexpected error', {
      lib: libKey,
      message: err?.message || String(err),
    });
    sendJson(res, 500, { error: 'Unable to verify passcode right now. Please try again.' });
  }
}
