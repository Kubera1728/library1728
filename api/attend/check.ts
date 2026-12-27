import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const CANONICAL_QR_ORIGIN = 'https://ekalibrary.xyz';
const ATTEND_COOLDOWN_SECONDS = 60;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_FAILURES = 8;

function getScanTokenSecret(): string {
  const configured = pickEnv(
    'ATTEND_SCAN_SECRET',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_ANON_KEY',
    'VITE_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY'
  );
  return crypto
    .createHash('sha256')
    .update(configured ? `eka-scan-v1:${configured}` : 'eka-scan-v1:default-ephemeral')
    .digest('hex');
}

function verifyScanToken(
  token: string,
  expectedLibraryId: string
): { valid: boolean; reason?: 'missing' | 'invalid' | 'expired' } {
  const clean = String(token || '').trim();
  if (!clean) return { valid: false, reason: 'missing' };
  const parts = clean.split('.');
  if (parts.length !== 2) return { valid: false, reason: 'invalid' };
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return { valid: false, reason: 'invalid' };

  const expectedSig = crypto
    .createHmac('sha256', getScanTokenSecret())
    .update(payloadB64)
    .digest('base64url');
  if (!timingSafeEqualStr(sigB64, expectedSig)) {
    return { valid: false, reason: 'invalid' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      libId?: string;
      exp?: number;
    };
    if (!parsed?.libId || String(parsed.libId) !== String(expectedLibraryId)) {
      return { valid: false, reason: 'invalid' };
    }
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return { valid: false, reason: 'expired' };
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'invalid' };
  }
}

const CHECK_IN_EARLY_GRACE_MINUTES = 15;

const LIB_COLS_FULL =
  'id, name, location, venue_type, slug, library_code, qr_code, attendance_code, attendance_passcode_hash';
const LIB_COLS_NO_LIB_CODE =
  'id, name, location, slug, qr_code, attendance_code, attendance_passcode_hash';
const LIB_COLS_MINIMAL = 'id, name, location';
const LIB_FIELDS = ['id', 'slug', 'library_code', 'qr_code', 'attendance_code'] as const;

const STUDENT_COLS =
  'id, library_id, name, phone, seat_number, shift, subscription_start, subscription_end, is_active, student_pin, notes';
const STUDENT_COLS_WITH_SHIFT_ID = `${STUDENT_COLS}, shift_id`;
const SHIFT_COLS = 'id, library_id, name, timing, is_active';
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

function getIstMinutesOfDay(date: Date = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    let h = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
    if (!Number.isFinite(h) || h === 24) h = 0;
    const m = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10) || 0;
    return h * 60 + m;
  } catch {
    const ist = new Date(date.getTime() + 330 * 60 * 1000);
    return ist.getUTCHours() * 60 + ist.getUTCMinutes();
  }
}

function formatClockLabel(totalMinutes: number, padHour = true): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const hStr = padHour ? String(h12).padStart(2, '0') : String(h12);
  return `${hStr}:${String(m).padStart(2, '0')} ${suffix}`;
}

interface ShiftToken {
  hour: number;
  min: number;
  meridiem: string;
}

function extractShiftTokens(str: string): ShiftToken[] {
  const normalized = (str || '')
    .replace(/[\u2012-\u2015\u2212]/g, '-')
    .replace(/\b([ap])\s*\.\s*m\.?\b/gi, (_, ap: string) => `${ap.toUpperCase()}M`);
  const regex = /(?:\b(\d{1,2})[:.](\d{2})\s*(AM|PM)?\b|\b(\d{1,2})\s*(AM|PM)\b)/gi;
  const tokens: ShiftToken[] = [];
  for (const m of normalized.matchAll(regex)) {
    if (m[1] !== undefined) {
      tokens.push({
        hour: parseInt(m[1], 10),
        min: parseInt(m[2], 10),
        meridiem: (m[3] || '').toUpperCase(),
      });
    } else if (m[4] !== undefined) {
      tokens.push({
        hour: parseInt(m[4], 10),
        min: 0,
        meridiem: (m[5] || '').toUpperCase(),
      });
    }
  }
  if (tokens.length < 2) {
    const compact = normalized.match(
      /\b(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?\s*(?:-|to)\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/i
    );
    if (compact) {
      return [
        {
          hour: parseInt(compact[1], 10),
          min: compact[2] ? parseInt(compact[2], 10) : 0,
          meridiem: (compact[3] || '').toUpperCase(),
        },
        {
          hour: parseInt(compact[4], 10),
          min: compact[5] ? parseInt(compact[5], 10) : 0,
          meridiem: (compact[6] || '').toUpperCase(),
        },
      ];
    }
  }
  return tokens;
}

function normalizeShiftCore(str: string): string {
  return (str || '')
    .split('(')[0]
    .toLowerCase()
    .replace(/\b(shift|batch|slot|hours|hour|access)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveEffectiveShift(
  shiftStr: string,
  shifts: Array<{ id?: string; name?: string; timing?: string; is_active?: boolean }>,
  shiftId?: string | null
): string {
  const cleanShift = (shiftStr || '').trim();
  if (!shifts || shifts.length === 0) return cleanShift;

  const candidates = [
    ...shifts.filter((s) => s.is_active !== false),
    ...shifts.filter((s) => s.is_active === false),
  ];

  // 1. Live match by shift_id first (authoritative)
  const cleanShiftId = String(shiftId || '').trim();
  let matched: { id?: string; name?: string; timing?: string; is_active?: boolean } | undefined;
  if (cleanShiftId) {
    matched = candidates.find((sh) => String(sh.id || '').trim() === cleanShiftId);
  }

  // 2. Fallback to normalized shift name / core label (ALWAYS overrides stale embedded timings in student.shift)
  if (!matched && cleanShift) {
    const lowerShift = cleanShift.toLowerCase();
    const studentNameOnly = cleanShift.split('(')[0].trim().toLowerCase();
    const coreShift = normalizeShiftCore(cleanShift);

    matched = candidates.find(
      (sh) =>
        `${String(sh.name || '').trim().toLowerCase()} (${String(sh.timing || '').trim().toLowerCase()})` ===
        lowerShift
    );
    if (!matched && studentNameOnly) {
      matched = candidates.find(
        (sh) => String(sh.name || '').trim().toLowerCase() === studentNameOnly
      );
    }
    if (!matched && coreShift) {
      matched = candidates.find((sh) => normalizeShiftCore(String(sh.name || '')) === coreShift);
    }
    if (!matched && coreShift) {
      const subMatches = candidates
        .filter((sh) => {
          const shCore = normalizeShiftCore(String(sh.name || ''));
          return Boolean(shCore) && (coreShift.includes(shCore) || shCore.includes(coreShift));
        })
        .sort(
          (a, b) =>
            normalizeShiftCore(String(b.name || '')).length -
            normalizeShiftCore(String(a.name || '')).length
        );
      matched = subMatches[0];
    }
  }

  if (matched?.timing && extractShiftTokens(matched.timing).length >= 2) {
    return `${matched.name} (${matched.timing})`;
  }
  return cleanShift;
}

function validateCheckInShiftWindow(
  shiftStr: string,
  now: Date,
  shifts: Array<{ id?: string; name?: string; timing?: string; is_active?: boolean }>,
  shiftId?: string | null
): {
  valid: boolean;
  shiftWindow: string | null;
  effectiveShift: string;
  currentTimeLabel: string;
  reason: string;
} {
  const cleanShift = (shiftStr || '').trim();
  const effective = resolveEffectiveShift(cleanShift, shifts, shiftId);
  const lower = effective.toLowerCase();
  const tokens = extractShiftTokens(effective);
  const nowMin = getIstMinutesOfDay(now);
  const currentTimeLabel = formatClockLabel(nowMin, false);
  const shiftLabel = cleanShift.split('(')[0].trim() || 'assigned shift';

  let startMin = 0;
  let endMin = 1440;
  let is24Hour = false;
  let isOvernight = false;
  let displayWindow: string | null = null;

  if (tokens.length >= 2) {
    const toMin = (tok: ShiftToken, inferred?: string) => {
      let hour = tok.hour;
      const min = Math.min(59, Math.max(0, tok.min));
      const mer = tok.meridiem || inferred || '';
      if (mer === 'PM' && hour < 12) hour += 12;
      if (mer === 'AM' && hour === 12) hour = 0;
      return Math.max(0, Math.min(1440, hour * 60 + min));
    };
    const [sTok, eTok] = tokens;
    let sMer = sTok.meridiem;
    let eMer = eTok.meridiem;
    if (!sMer && eMer === 'PM' && sTok.hour >= 1 && sTok.hour <= 11) {
      sMer = sTok.hour < eTok.hour && sTok.hour <= 6 && !lower.includes('morning') ? 'PM' : 'AM';
    }
    if (!sMer && !eMer && eTok.hour < sTok.hour && eTok.hour >= 1 && eTok.hour <= 11 && !lower.includes('night')) {
      eMer = 'PM';
    }
    startMin = toMin(sTok, sMer);
    endMin = toMin(eTok, eMer);
    if (startMin > 0 && endMin === 0 && (eMer === 'AM' || eTok.meridiem === 'AM')) endMin = 1440;
    if (startMin === endMin) {
      is24Hour = true;
      displayWindow = `${formatClockLabel(startMin)} - ${formatClockLabel(endMin)}`;
    } else {
      isOvernight = endMin < startMin;
      displayWindow = `${formatClockLabel(startMin)} - ${endMin === 1440 ? '12:00 AM' : formatClockLabel(endMin)}`;
    }
  } else if (
    /\b24\s*(?:hr|hrs|hour|hours|\/\s*7|x\s*7)\b/i.test(effective) ||
    lower.includes('24-hour') ||
    lower.includes('24/7') ||
    lower.includes('24x7')
  ) {
    is24Hour = true;
    displayWindow = '24 Hours Open Access';
  } else if (lower.includes('full day') || lower.includes('all day') || /\bday\b/i.test(lower)) {
    startMin = 7 * 60;
    endMin = 19 * 60;
    displayWindow = '07:00 AM - 07:00 PM';
  } else if (lower.includes('morning')) {
    startMin = 6 * 60;
    endMin = 14 * 60;
    displayWindow = '06:00 AM - 02:00 PM';
  } else if (lower.includes('afternoon')) {
    startMin = 12 * 60;
    endMin = 19 * 60;
    displayWindow = '12:00 PM - 07:00 PM';
  } else if (lower.includes('evening')) {
    startMin = 13 * 60;
    endMin = 22 * 60 + 30;
    displayWindow = '01:00 PM - 10:30 PM';
  } else if (lower.includes('night')) {
    startMin = 20 * 60;
    endMin = 7 * 60;
    isOvernight = true;
    displayWindow = '08:00 PM - 07:00 AM';
  } else {
    return { valid: true, shiftWindow: null, effectiveShift: effective, currentTimeLabel, reason: 'Shift schedule verified.' };
  }

  if (is24Hour) {
    return { valid: true, shiftWindow: displayWindow, effectiveShift: effective, currentTimeLabel, reason: '24-hour shift active.' };
  }

  if (!isOvernight) {
    const allowedStart = Math.max(0, startMin - CHECK_IN_EARLY_GRACE_MINUTES);
    if (nowMin >= endMin) {
      return {
        valid: false,
        shiftWindow: displayWindow,
        effectiveShift: effective,
        currentTimeLabel,
        reason: `Check-in is only allowed during your ${shiftLabel} (${displayWindow} IST). Current time is ${currentTimeLabel} IST.`,
      };
    }
    if (nowMin < allowedStart) {
      return {
        valid: false,
        shiftWindow: displayWindow,
        effectiveShift: effective,
        currentTimeLabel,
        reason: `Check-in opens 15 minutes before your ${shiftLabel} (${displayWindow} IST). Current time is ${currentTimeLabel} IST.`,
      };
    }
    return { valid: true, shiftWindow: displayWindow, effectiveShift: effective, currentTimeLabel, reason: 'Shift verified.' };
  }

  const allowedNightStart = (startMin - CHECK_IN_EARLY_GRACE_MINUTES + 1440) % 1440;
  if (nowMin >= allowedNightStart || nowMin < endMin) {
    return { valid: true, shiftWindow: displayWindow, effectiveShift: effective, currentTimeLabel, reason: 'Overnight shift verified.' };
  }
  return {
    valid: false,
    shiftWindow: displayWindow,
    effectiveShift: effective,
    currentTimeLabel,
    reason: `Check-in is only allowed during your ${shiftLabel} (${displayWindow} IST). Current time is ${currentTimeLabel} IST.`,
  };
}

function isExitedStudent(stu: Record<string, any>): boolean {
  if (!stu) return true;
  if (stu.is_active === false) return true;
  return /\[EXITED(?::[^\]]*)?\]/i.test(String(stu.notes || ''));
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
  const scanToken = String(body.scanToken || '').trim();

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
    if (String(library.venue_type || '').trim().toLowerCase() === 'gym') {
      sendJson(res, 403, {
        code: 'ATTENDANCE_DISABLED_FOR_GYM',
        error: 'Attendance QR check-in is disabled for gym venues.',
      });
      return;
    }

    const scanCheck = verifyScanToken(scanToken, String(library.id));
    if (!scanCheck.valid) {
      sendJson(res, 403, {
        code: scanCheck.reason === 'expired' ? 'SCAN_EXPIRED' : 'SCAN_REQUIRED',
        error:
          scanCheck.reason === 'expired'
            ? 'Your QR scan session expired. Please scan the Library QR code again.'
            : 'Please scan the official Library QR code with the Ekā camera scanner first.',
      });
      return;
    }

    if (library.attendance_passcode_hash) {
      if (library.attendance_passcode_hash === '__rpc_set__') {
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

    let stuRes: { data: any[] | null; error: any } = await sb
      .from('students')
      .select(STUDENT_COLS_WITH_SHIFT_ID)
      .eq('library_id', library.id);
    if (stuRes.error && /shift_id|column/i.test(String(stuRes.error.message || ''))) {
      stuRes = await sb
        .from('students')
        .select(STUDENT_COLS)
        .eq('library_id', library.id);
    }
    if (stuRes.error) {
      sendJson(res, 500, { error: 'Unable to check student records right now.' });
      return;
    }

    const activeStudents = (Array.isArray(stuRes.data) ? stuRes.data : []).filter(
      (s) => !isExitedStudent(s)
    );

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
        console.error('[attend/check] all_logins query error', {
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
    const now = new Date();
    const nowIso = now.toISOString();
    const todayIst = getIstDateKey(now);

    const subEnd = String(student.subscription_end || '').trim();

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
      ? Math.floor((now.getTime() - new Date(lastActionTime).getTime()) / 1000)
      : ATTEND_COOLDOWN_SECONDS;
    const cooldownSeconds =
      lastActionTime && elapsedSec >= 0 ? Math.max(0, ATTEND_COOLDOWN_SECONDS - elapsedSec) : 0;

    if (cooldownSeconds > 0) {
      sendJson(res, 429, {
        code: 'COOLDOWN_ACTIVE',
        retryAfterSeconds: cooldownSeconds,
        error: `Please wait ${cooldownSeconds}s before tapping again.`,
      });
      return;
    }

    const code = sanitizeLibKey(library.qr_code || library.library_code || library.slug || library.id);
    const qrPayload = `${CANONICAL_QR_ORIGIN}/attend?lib=${encodeURIComponent(code)}`;

    let action: 'check_in' | 'check_out';
    let updated: Record<string, any>;
    let shiftWindow: string | null = null;

    if (openSession) {
      // Unrestricted Check-Out: allow closing an open session today even after shift end time.
      action = 'check_out';
      const checkInMs = openSession.check_in_time
        ? new Date(openSession.check_in_time).getTime()
        : now.getTime();
      const durationMinutes = Math.max(1, Math.round((now.getTime() - checkInMs) / 60000));
      updated = {
        ...openSession,
        check_out_time: nowIso,
        duration_minutes: durationMinutes,
        status: 'checked_out',
        qr_payload: openSession.qr_payload || qrPayload,
      };
      const upRes = await sb
        .from('attendance_logs')
        .update({
          check_out_time: updated.check_out_time,
          duration_minutes: updated.duration_minutes,
          status: 'checked_out',
        })
        .eq('id', updated.id);
      if (upRes.error) {
        sendJson(res, 500, { error: 'Could not save check-out time. Please try again.' });
        return;
      }
    } else {
      // Check-In: enforce membership expiry + IST shift-time window strictly.
      if (subEnd && subEnd < todayIst) {
        sendJson(res, 403, {
          code: 'SUBSCRIPTION_EXPIRED',
          error: `Your membership expired on ${subEnd}. Please renew at the library desk.`,
        });
        return;
      }

      const shiftsRes = await sb
        .from('shifts')
        .select(SHIFT_COLS)
        .eq('library_id', library.id);
      const libShifts = !shiftsRes.error && Array.isArray(shiftsRes.data) ? shiftsRes.data : [];
      const shiftCheck = validateCheckInShiftWindow(
        String(student.shift || ''),
        now,
        libShifts,
        (student as any).shift_id
      );
      shiftWindow = shiftCheck.shiftWindow;

      if (!shiftCheck.valid) {
        sendJson(res, 403, {
          code: 'OUTSIDE_SHIFT',
          shiftName: shiftCheck.effectiveShift || String(student.shift || 'Assigned Shift'),
          shiftWindow: shiftCheck.shiftWindow,
          currentTimeLabel: shiftCheck.currentTimeLabel,
          error: shiftCheck.reason,
        });
        return;
      }

      action = 'check_in';
      updated = {
        id: `att_${library.id}_${student.id}_${todayIst}_${Date.now().toString(36)}`,
        library_id: library.id,
        student_id: student.id,
        student_name: String(student.name || 'Student'),
        seat_number: String(student.seat_number || ''),
        shift: shiftCheck.effectiveShift || String(student.shift || 'Standard'),
        date: todayIst,
        check_in_time: nowIso,
        check_out_time: null,
        duration_minutes: null,
        status: 'checked_in',
        qr_payload: qrPayload,
        created_at: nowIso,
      };
      const insRes = await sb.from('attendance_logs').upsert(updated, { onConflict: 'id' });
      if (insRes.error) {
        sendJson(res, 500, { error: 'Could not save check-in time. Please try again.' });
        return;
      }
    }

    sendJson(res, 200, {
      ok: true,
      action,
      studentName: updated.student_name,
      seatNumber: updated.seat_number,
      shift: updated.shift,
      shiftWindow,
      date: updated.date,
      checkInTime: updated.check_in_time,
      checkOutTime: updated.check_out_time,
      checkInLabel: formatIstTimeLabel(updated.check_in_time),
      checkOutLabel: formatIstTimeLabel(updated.check_out_time),
      durationMinutes: updated.duration_minutes,
      cooldownSeconds: ATTEND_COOLDOWN_SECONDS,
    });
  } catch (err: any) {
    console.error('[attend/check] unexpected error', {
      lib: libKey,
      message: err?.message || String(err),
    });
    sendJson(res, 500, { error: 'Unable to record attendance right now. Please try again.' });
  }
}
