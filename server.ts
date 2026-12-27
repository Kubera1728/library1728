import 'dotenv/config';
import dns from 'node:dns';
import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import QRCode from 'qrcode';
import { buildCanonicalSeatLabels, buildMasterQrPdfDocument } from './src/lib/masterQrPdfBuilder.ts';
import {
  encodeSeatQrPayload,
  formatSeatBadgeNumber,
  generateSeatQrPngBytes,
  generateSeatQrSvg,
  normalizeSeatLabel,
} from './src/lib/seatQrGenerator.ts';
import {
  getIstDateTimeParts,
  resolveEffectiveShiftString,
  validateStudentShiftTiming,
} from './src/lib/shiftTiming.ts';
import {
  ATTEND_COOLDOWN_SECONDS,
  DEFAULT_GEOFENCE_RADIUS_M,
  MAX_GEOFENCE_RADIUS_M,
  MIN_GEOFENCE_RADIUS_M,
  buildSingleLibraryAttendUrl,
  formatIstTimeLabel,
  getPhoneLast4,
  getRemainingCooldownSeconds,
  haversineDistanceMeters,
  isValidCoordinatePair,
  matchesStudentIdentifier,
  sanitizeLibraryLookupKey,
  slugifyLibraryName,
} from './src/lib/attendanceHelpers.ts';

dns.setDefaultResultOrder('ipv4first');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const DATA_DIR = path.resolve(__dirname, '.studylingo-data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

interface ServerAttendanceRecord {
  id: string;
  library_id: string;
  student_id: string;
  student_name: string;
  seat_number: string;
  shift: string;
  date: string;
  check_in_time: string | null;
  check_out_time: string | null;
  duration_minutes: number | null;
  status: 'checked_in' | 'checked_out' | 'absent';
  qr_payload: string;
  created_at?: string;
}

interface ServerStore {
  libraries: any[];
  students: any[];
  logins: any[];
  shifts: any[];
  attendance: ServerAttendanceRecord[];
  attendanceActivationDates: Record<string, string>;
  seatQrReferences?: Record<string, any[]>;
  feePayments?: any[];
}

const DEFAULT_STORE: ServerStore = {
  libraries: [],
  students: [],
  logins: [{ code: 'ADMIN-MASTER', role: 'admin', reference_id: null, is_active: true }],
  shifts: [],
  attendance: [],
  attendanceActivationDates: {},
  seatQrReferences: {},
  feePayments: [],
};

const STRICT_STUDENT_PIN_REGEX = /^[1-9]\d{3}$/;

function isValidStudentPin(pin: unknown): boolean {
  return STRICT_STUDENT_PIN_REGEX.test(String(pin || '').trim());
}

function generateServerFourDigitPin(usedCodes: Set<string>): string {
  for (let i = 0; i < 2000; i++) {
    const candidate = String(Math.floor(1000 + Math.random() * 9000));
    if (!usedCodes.has(candidate)) {
      usedCodes.add(candidate);
      return candidate;
    }
  }
  for (let n = 1000; n <= 9999; n++) {
    const candidate = String(n);
    if (!usedCodes.has(candidate)) {
      usedCodes.add(candidate);
      return candidate;
    }
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

function migrateLegacyStudentLoginsInStore(store: ServerStore): boolean {
  let changed = false;
  const usedCodes = new Set<string>();

  for (const login of store.logins) {
    if (login?.role !== 'student' || isValidStudentPin(login.code)) {
      if (login?.code) usedCodes.add(String(login.code).trim().toUpperCase());
    }
  }

  for (const login of store.logins) {
    if (login?.role === 'student') {
      const clean = String(login.code || '').trim();
      if (!isValidStudentPin(clean)) {
        const nextPin = generateServerFourDigitPin(usedCodes);
        login.code = nextPin;
        login.student_pin = nextPin;
        changed = true;
      } else {
        if (login.code !== clean) {
          login.code = clean;
          changed = true;
        }
        if (login.student_pin !== clean) {
          login.student_pin = clean;
          changed = true;
        }
      }
    }
  }

  const studentPinByRef = new Map<string, string>();
  for (const login of store.logins) {
    if (login?.role === 'student' && login.reference_id && isValidStudentPin(login.code)) {
      studentPinByRef.set(String(login.reference_id), String(login.code));
    }
  }

  for (const stu of store.students) {
    const linkedPin = studentPinByRef.get(String(stu?.id || ''));
    if (linkedPin && stu.student_pin !== linkedPin) {
      stu.student_pin = linkedPin;
      changed = true;
    }
  }

  return changed;
}

function loadServerStore(): ServerStore {
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const loaded: ServerStore = {
        libraries: Array.isArray(parsed.libraries) ? parsed.libraries : [],
        students: Array.isArray(parsed.students) ? parsed.students : [],
        logins:
          Array.isArray(parsed.logins) && parsed.logins.length > 0
            ? parsed.logins
            : [...DEFAULT_STORE.logins],
        shifts: Array.isArray(parsed.shifts) ? parsed.shifts : [],
        attendance: Array.isArray(parsed.attendance) ? parsed.attendance : [],
        attendanceActivationDates:
          parsed.attendanceActivationDates && typeof parsed.attendanceActivationDates === 'object'
            ? parsed.attendanceActivationDates
            : {},
        seatQrReferences:
          parsed.seatQrReferences && typeof parsed.seatQrReferences === 'object'
            ? parsed.seatQrReferences
            : {},
        feePayments: Array.isArray(parsed.feePayments) ? parsed.feePayments : [],
      };
      if (migrateLegacyStudentLoginsInStore(loaded)) {
        try {
          if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true });
          }
          fs.writeFileSync(STORE_FILE, JSON.stringify(loaded, null, 2), 'utf8');
        } catch {
          // ignore initial write error
        }
      }
      return loaded;
    }
  } catch (err) {
    console.warn('Could not load persisted store.json, initializing fresh store:', err);
  }
  return {
    libraries: [],
    students: [],
    logins: [...DEFAULT_STORE.logins],
    shifts: [],
    attendance: [],
    attendanceActivationDates: {},
    feePayments: [],
  };
}

let serverStore: ServerStore = loadServerStore();

function persistServerStore(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STORE_FILE, JSON.stringify(serverStore, null, 2), 'utf8');
  } catch (err) {
    console.warn('Failed to persist store.json:', err);
  }
}

const sseClients = new Set<Response>();

function broadcastAttendanceEvent(payload: {
  type: 'record_saved' | 'record_deleted' | 'purged' | 'cleared';
  libraryId?: string;
  studentId?: string;
  recordId?: string;
}): void {
  const frame = `event: attendance\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

/**
 * Canonical public domain for all generated/exported Ekā Library QR codes.
 * Never emit *.vercel.app or preview URLs.
 * If https://ekalibrary.xyz fails to load, verify in Vercel & DNS:
 *  1. Assign ekalibrary.xyz & www.ekalibrary.xyz in Vercel -> Settings -> Domains.
 *  2. Verify DNS A record (@ -> 76.76.21.21) and CNAME (www -> cname.vercel-dns.com).
 *  3. Confirm active SSL certificate with no warnings.
 *  4. Confirm the latest build is deployed to Production.
 */
const PRODUCTION_QR_BASE_ORIGIN = 'https://ekalibrary.xyz';

function isPreviewOrLocalHost(urlOrHost: string): boolean {
  const lower = urlOrHost.toLowerCase();
  return (
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('.run.app') ||
    lower.includes('.vercel.app') ||
    lower.includes('0.0.0.0')
  );
}

function resolveRequestBaseOrigin(_req: Request, _explicitOrigin?: string): string {
  // Always return the canonical production domain so QR stickers and PDFs never embed *.vercel.app
  return PRODUCTION_QR_BASE_ORIGIN;
}

function getPublicSupabaseEnv(): { VITE_SUPABASE_URL: string; VITE_SUPABASE_ANON_KEY: string } {
  const url = (
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ''
  ).trim();
  const anonKey = (
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
    process.env.VITE_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  return {
    VITE_SUPABASE_URL: url,
    VITE_SUPABASE_ANON_KEY: anonKey,
  };
}

function injectPublicEnvIntoHtml(html: string): string {
  const publicEnv = getPublicSupabaseEnv();
  const serialized = JSON.stringify(publicEnv).replace(/</g, '\\u003c');
  const scriptTag = `<script>window.__STUDYLINGO_ENV__=${serialized};</script>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `  ${scriptTag}\n  </head>`);
  }
  return `${scriptTag}\n${html}`;
}

function getServerSupabaseClient(req?: Request) {
  const headerUrl = req ? String(req.headers['x-supabase-url'] || '').trim() : '';
  const headerKey = req ? String(req.headers['x-supabase-key'] || '').trim() : '';
  const runtimeEnv = getPublicSupabaseEnv();
  const url = (headerUrl || runtimeEnv.VITE_SUPABASE_URL).trim();
  const key = (headerKey || runtimeEnv.VITE_SUPABASE_ANON_KEY).trim();
  if (!url || !key || !url.startsWith('http')) return null;
  try {
    return createClient(url, key, { auth: { persistSession: false } });
  } catch {
    return null;
  }
}

/**
 * Server-only Supabase client that prefers SUPABASE_SERVICE_ROLE_KEY for /attend library lookup
 * (bypasses RLS safely on the backend; never exposed to client code or window.__STUDYLINGO_ENV__).
 */
function getServerAdminSupabaseClient(req?: Request): {
  client: ReturnType<typeof createClient> | null;
  usingServiceRole: boolean;
  hasUrl: boolean;
} {
  const headerUrl = req ? String(req.headers['x-supabase-url'] || '').trim() : '';
  const runtimeEnv = getPublicSupabaseEnv();
  const url = (process.env.SUPABASE_URL || runtimeEnv.VITE_SUPABASE_URL || headerUrl).trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const headerKey = req ? String(req.headers['x-supabase-key'] || '').trim() : '';
  const fallbackKey = (headerKey || runtimeEnv.VITE_SUPABASE_ANON_KEY).trim();
  const key = serviceRoleKey || fallbackKey;
  if (!url || !key || !url.startsWith('http')) {
    return { client: null, usingServiceRole: Boolean(serviceRoleKey), hasUrl: Boolean(url) };
  }
  try {
    return {
      client: createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      }),
      usingServiceRole: Boolean(serviceRoleKey),
      hasUrl: true,
    };
  } catch {
    return { client: null, usingServiceRole: Boolean(serviceRoleKey), hasUrl: true };
  }
}

async function resolveLibraryAndSeatsForQr(
  libraryId: string,
  req: Request,
  fallbackLibrary?: any,
  providedSeatLabels?: string[]
) {
  let library =
    serverStore.libraries.find((l) => l.id === libraryId) || fallbackLibrary || null;
  let libStudents = serverStore.students.filter((s) => s.library_id === libraryId);
  const storedRefsMap = new Map<string, any>();

  const existingServerRefs = serverStore.seatQrReferences?.[libraryId];
  if (Array.isArray(existingServerRefs)) {
    for (const r of existingServerRefs) {
      if (r?.seat_label) storedRefsMap.set(normalizeSeatLabel(r.seat_label), r);
    }
  }

  const sb = getServerSupabaseClient(req);
  if (sb) {
    try {
      const [libRes, stuRes, qrRes] = await Promise.all([
        sb.from('libraries').select('*').eq('id', libraryId).maybeSingle(),
        sb.from('students').select('id, name, seat_number, is_active').eq('library_id', libraryId),
        sb.from('seat_qr_codes').select('*').eq('library_id', libraryId),
      ]);
      if (!libRes.error && libRes.data) {
        library = libRes.data;
      }
      if (!stuRes.error && Array.isArray(stuRes.data)) {
        libStudents = stuRes.data;
      }
      if (!qrRes.error && Array.isArray(qrRes.data)) {
        for (const r of qrRes.data) {
          if (r?.seat_label) storedRefsMap.set(normalizeSeatLabel(r.seat_label), r);
        }
      }
    } catch {
      // Fallback cleanly to serverStore / fallbackLibrary if Supabase is unavailable
    }
  }

  if (!library) {
    library = {
      id: libraryId,
      name: 'Ekā Library',
      location: 'Study Hall',
      total_seats: 50,
    };
  }

  const extraSeats = [
    ...libStudents.map((s: any) => String(s?.seat_number || '')),
    ...(Array.isArray(providedSeatLabels) ? providedSeatLabels : []),
  ].filter(Boolean);

  const seatLabels = buildCanonicalSeatLabels(Number(library.total_seats) || 50, extraSeats);

  return { library, libStudents, seatLabels, storedRefsMap };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/config/public', (_req: Request, res: Response) => {
    const publicEnv = getPublicSupabaseEnv();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      supabaseUrl: publicEnv.VITE_SUPABASE_URL,
      supabaseAnonKey: publicEnv.VITE_SUPABASE_ANON_KEY,
    });
  });

  // =========================================================================
  // Real-Time Attendance Stream (Server-Sent Events) & Persistent Backend API
  // =========================================================================
  app.get('/api/attendance/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write('event: connected\ndata: {"ok":true}\n\n');
    sseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(':\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  app.get('/api/attendance/library/:libraryId', (req: Request, res: Response) => {
    const libraryId = (req.params.libraryId || '').trim();
    const dateFilter = String(req.query.date || '').trim();
    const records = serverStore.attendance
      .filter((r) => {
        if (r.library_id !== libraryId) return false;
        if (dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter) && r.date !== dateFilter) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ta = new Date(a.check_in_time || a.created_at || a.date).getTime();
        const tb = new Date(b.check_in_time || b.created_at || b.date).getTime();
        return tb - ta;
      });
    res.json({
      records,
      activationDate: serverStore.attendanceActivationDates[libraryId] || null,
    });
  });

  app.get('/api/attendance/student/:studentId', (req: Request, res: Response) => {
    const studentId = (req.params.studentId || '').trim();
    const records = serverStore.attendance
      .filter((r) => r.student_id === studentId && r.status !== 'absent')
      .sort((a, b) => {
        const ta = new Date(a.check_in_time || a.created_at || a.date).getTime();
        const tb = new Date(b.check_in_time || b.created_at || b.date).getTime();
        return tb - ta;
      });
    res.json({ records });
  });

  const verifyAdminOverrideCode = async (
    req: Request,
    libraryId: string,
    codeRaw: unknown
  ): Promise<boolean> => {
    const code = String(codeRaw || '').trim().toUpperCase();
    if (!code || isValidStudentPin(code)) return false;

    const matchingLocal = serverStore.logins.find((l) => {
      if (l?.is_active === false) return false;
      const stored = String(l.code || '').trim().toUpperCase();
      if (stored !== code) return false;
      if (l.role === 'admin') return true;
      if (l.role === 'owner' && (!libraryId || l.reference_id === libraryId)) return true;
      return false;
    });
    if (matchingLocal) return true;

    const sb = getServerSupabaseClient(req);
    if (sb) {
      try {
        const { data } = await sb
          .from('all_logins')
          .select('code, role, reference_id, is_active')
          .ilike('code', code)
          .eq('is_active', true)
          .limit(1);
        const matchRow = Array.isArray(data) ? data[0] : data;
        if (matchRow) {
          if (matchRow.role === 'admin') return true;
          if (matchRow.role === 'owner' && (!libraryId || matchRow.reference_id === libraryId)) {
            return true;
          }
        }
      } catch {
        // Ignore transient Supabase query failures
      }
    }

    return false;
  };

  const verifyMasterAdminOnlyCode = async (
    req: Request,
    codeRaw: unknown
  ): Promise<boolean> => {
    const code = String(codeRaw || '').trim().toUpperCase();
    if (!code || isValidStudentPin(code)) return false;

    const matchingLocal = serverStore.logins.find(
      (l) =>
        l?.is_active !== false &&
        l.role === 'admin' &&
        String(l.code || '').trim().toUpperCase() === code
    );
    if (matchingLocal) return true;

    const sb = getServerSupabaseClient(req);
    if (sb) {
      try {
        const { data } = await sb
          .from('all_logins')
          .select('code, role, is_active')
          .ilike('code', code)
          .eq('role', 'admin')
          .eq('is_active', true)
          .limit(1);
        const matchRow = Array.isArray(data) ? data[0] : data;
        if (matchRow?.role === 'admin') return true;
      } catch {
        // Ignore transient Supabase query failures
      }
    }

    return false;
  };

  app.post('/api/attendance/record', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, any>;
    const adminOverride = Boolean(body.adminOverride);
    const ownerCode = String(body.ownerCode || '').trim().toUpperCase();
    const passedShifts = Array.isArray(body.libraryShifts) ? body.libraryShifts : [];

    const record: ServerAttendanceRecord = {
      id: String(body.id || '').trim(),
      library_id: String(body.library_id || '').trim(),
      student_id: String(body.student_id || '').trim(),
      student_name: String(body.student_name || '').trim(),
      seat_number: String(body.seat_number || '').trim(),
      shift: String(body.shift || '').trim(),
      date: String(body.date || '').trim(),
      check_in_time: body.check_in_time ? String(body.check_in_time) : null,
      check_out_time: body.check_out_time ? String(body.check_out_time) : null,
      duration_minutes:
        typeof body.duration_minutes === 'number' && Number.isFinite(body.duration_minutes)
          ? body.duration_minutes
          : null,
      status: body.status,
      qr_payload: String(body.qr_payload || ''),
      created_at: body.created_at ? String(body.created_at) : undefined,
    };

    if (!record.id || !record.library_id || !record.student_id || !record.date) {
      res.status(400).json({ error: 'Invalid attendance record payload.' });
      return;
    }

    if (!['checked_in', 'checked_out', 'absent'].includes(record.status)) {
      res.status(400).json({ error: 'Invalid attendance status.' });
      return;
    }

    const isAuthorizedAdmin = adminOverride
      ? await verifyAdminOverrideCode(req, record.library_id, ownerCode)
      : false;
    if (adminOverride && !isAuthorizedAdmin) {
      res.status(403).json({
        error: 'Admin authorization required to override shift attendance.',
        code: 'ADMIN_OVERRIDE_FORBIDDEN',
      });
      return;
    }

    const existingSession =
      record.status === 'checked_out'
        ? serverStore.attendance.find((r) => r.id === record.id)
        : undefined;

    if (!isAuthorizedAdmin && record.status !== 'absent') {
      const storeShifts = serverStore.shifts.filter((s) => s.library_id === record.library_id);
      const mergedShifts = [...storeShifts, ...passedShifts];
      const timingValidation = validateStudentShiftTiming(
        record.shift,
        new Date(),
        record.status === 'checked_out',
        mergedShifts,
        existingSession?.date || record.date
      );
      if (!timingValidation.valid) {
        res.status(403).json({
          error: timingValidation.reason,
          code: 'SHIFT_EXPIRED',
        });
        return;
      }
    }

    const normalizeShiftKey = (s: string | null | undefined) => (s || '').trim().toLowerCase();
    const incomingShiftKey = normalizeShiftKey(record.shift);

    // 1. Strict Duplicate & Multi-Scan Prevention for Check-In
    if (record.status === 'checked_in') {
      const existingSameDayShift = serverStore.attendance.find(
        (r) =>
          r.student_id === record.student_id &&
          r.date === record.date &&
          r.status !== 'absent' &&
          (r.status === 'checked_in' || normalizeShiftKey(r.shift) === incomingShiftKey)
      );

      if (existingSameDayShift) {
        res.status(409).json({
          error: 'Attendance for this shift has already been recorded or completed today.',
          code: 'DUPLICATE_ATTENDANCE',
        });
        return;
      }

      serverStore.attendance = [
        record,
        ...serverStore.attendance.filter(
          (r) =>
            !(
              r.student_id === record.student_id &&
              r.date === record.date &&
              r.status === 'absent'
            )
        ),
      ];
    } else if (record.status === 'checked_out') {
      const idx = serverStore.attendance.findIndex((r) => r.id === record.id);
      if (idx !== -1) {
        if (serverStore.attendance[idx].status === 'checked_out') {
          res.status(409).json({
            error: 'Attendance for this shift has already been recorded or completed today.',
            code: 'DUPLICATE_ATTENDANCE',
          });
          return;
        }
        serverStore.attendance[idx] = { ...serverStore.attendance[idx], ...record };
      } else {
        const duplicateCompleted = serverStore.attendance.find(
          (r) =>
            r.student_id === record.student_id &&
            r.date === record.date &&
            r.status === 'checked_out' &&
            normalizeShiftKey(r.shift) === incomingShiftKey
        );
        if (duplicateCompleted) {
          res.status(409).json({
            error: 'Attendance for this shift has already been recorded or completed today.',
            code: 'DUPLICATE_ATTENDANCE',
          });
          return;
        }
        serverStore.attendance = [record, ...serverStore.attendance];
      }
    } else {
      // Absent log: never overwrite an existing check-in/check-out for that student and date
      const hasRealAttendance = serverStore.attendance.some(
        (r) =>
          r.student_id === record.student_id &&
          r.date === record.date &&
          r.status !== 'absent'
      );
      if (hasRealAttendance) {
        res.json({
          ok: true,
          skipped: true,
          activationDate: serverStore.attendanceActivationDates[record.library_id] || null,
        });
        return;
      }
      const idx = serverStore.attendance.findIndex((r) => r.id === record.id);
      if (idx !== -1) {
        serverStore.attendance[idx] = { ...serverStore.attendance[idx], ...record };
      } else {
        serverStore.attendance = [record, ...serverStore.attendance];
      }
    }

    if (record.status !== 'absent' && record.date) {
      const existingAct = serverStore.attendanceActivationDates[record.library_id];
      if (!existingAct || record.date < existingAct) {
        serverStore.attendanceActivationDates[record.library_id] = record.date;
      }
    }

    persistServerStore();
    broadcastAttendanceEvent({
      type: 'record_saved',
      libraryId: record.library_id,
      studentId: record.student_id,
      recordId: record.id,
    });

    res.json({
      ok: true,
      record,
      activationDate: serverStore.attendanceActivationDates[record.library_id] || null,
    });
  });

  app.delete('/api/attendance/:id', async (req: Request, res: Response) => {
    const recordId = decodeURIComponent(req.params.id || '').trim();
    const libraryId = String(req.body?.libraryId || req.query?.libraryId || '').trim();
    const ownerCode = String(req.body?.ownerCode || req.query?.ownerCode || '')
      .trim()
      .toUpperCase();

    if (!recordId) {
      res.status(400).json({ error: 'Attendance record ID required.' });
      return;
    }

    const existing = serverStore.attendance.find((r) => r.id === recordId);
    const effectiveLibraryId = libraryId || existing?.library_id || '';
    const isAuthorized = await verifyAdminOverrideCode(req, effectiveLibraryId, ownerCode);
    if (!isAuthorized) {
      res.status(403).json({
        error: 'Admin authorization required to clear attendance records.',
        code: 'ADMIN_OVERRIDE_FORBIDDEN',
      });
      return;
    }

    if (existing) {
      serverStore.attendance = serverStore.attendance.filter((r) => r.id !== recordId);
      persistServerStore();
      broadcastAttendanceEvent({
        type: 'record_deleted',
        libraryId: existing.library_id,
        studentId: existing.student_id,
        recordId,
      });
    }

    res.json({ ok: true, deleted: Boolean(existing) });
  });

  app.post('/api/attendance/purge-pre-activation', (req: Request, res: Response) => {
    const { libraryId, activationDate } = (req.body || {}) as {
      libraryId?: string;
      activationDate?: string;
    };
    if (!libraryId || !activationDate) {
      res.status(400).json({ error: 'libraryId and activationDate required.' });
      return;
    }

    const existingAct = serverStore.attendanceActivationDates[libraryId];
    if (!existingAct || activationDate < existingAct) {
      serverStore.attendanceActivationDates[libraryId] = activationDate;
    }

    const prevLen = serverStore.attendance.length;
    serverStore.attendance = serverStore.attendance.filter(
      (r) => !(r.library_id === libraryId && r.status === 'absent' && r.date < activationDate)
    );
    if (serverStore.attendance.length !== prevLen || !existingAct) {
      persistServerStore();
      broadcastAttendanceEvent({ type: 'purged', libraryId });
    }
    res.json({ ok: true });
  });

  // Central cross-device store endpoints (backs local/preview deployments seamlessly across devices)
  app.get('/api/store/bootstrap', (_req: Request, res: Response) => {
    res.json(serverStore);
  });

  app.get('/api/store/library/:id', (req: Request, res: Response) => {
    const id = (req.params.id || '').trim();
    const library = serverStore.libraries.find((l) => l.id === id) || null;
    res.json({ library });
  });

  app.get('/api/store/student/:id', (req: Request, res: Response) => {
    const id = (req.params.id || '').trim();
    const student = serverStore.students.find((s) => s.id === id) || null;
    res.json({ student });
  });

  app.get('/api/store/verify-code/:code', (req: Request, res: Response) => {
    const cleanCode = decodeURIComponent(req.params.code || '').trim().toUpperCase();
    const login =
      serverStore.logins.find((l) => {
        if (l.is_active === false) return false;
        const stored = String(l.code || '').trim().toUpperCase();
        if (l.role === 'student') {
          return isValidStudentPin(cleanCode) && isValidStudentPin(stored) && stored === cleanCode;
        }
        return stored === cleanCode;
      }) || null;
    res.json({ login });
  });

  app.post('/api/store/sync', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      libraries?: any[];
      students?: any[];
      logins?: any[];
      shifts?: any[];
      feePayments?: any[];
      attendanceActivationDates?: Record<string, string>;
      replaceAll?: boolean;
      deleteLibraryId?: string;
      deleteStudentId?: string;
      deleteShiftId?: string;
      deleteLoginCode?: string;
    };

    if (body.replaceAll) {
      if (Array.isArray(body.libraries)) serverStore.libraries = body.libraries;
      if (Array.isArray(body.students)) serverStore.students = body.students;
      if (Array.isArray(body.logins) && body.logins.length > 0) serverStore.logins = body.logins;
      if (Array.isArray(body.shifts)) serverStore.shifts = body.shifts;
      if (Array.isArray(body.feePayments)) serverStore.feePayments = body.feePayments;
      if (body.attendanceActivationDates) {
        serverStore.attendanceActivationDates = {
          ...serverStore.attendanceActivationDates,
          ...body.attendanceActivationDates,
        };
      }
      persistServerStore();
      res.json({ ok: true });
      return;
    }

    const upsertByKey = (list: any[], items: any[], key: string) => {
      const map = new Map<string, any>();
      for (const existing of list) {
        if (existing?.[key] !== undefined) map.set(String(existing[key]), existing);
      }
      for (const incoming of items) {
        if (incoming?.[key] !== undefined) {
          const k = String(incoming[key]);
          map.set(k, { ...(map.get(k) || {}), ...incoming });
        }
      }
      return Array.from(map.values());
    };

    if (Array.isArray(body.libraries)) {
      serverStore.libraries = upsertByKey(serverStore.libraries, body.libraries, 'id');
    }
    if (Array.isArray(body.students)) {
      serverStore.students = upsertByKey(serverStore.students, body.students, 'id');
    }
    if (Array.isArray(body.logins)) {
      serverStore.logins = upsertByKey(
        serverStore.logins,
        body.logins.map((l) => ({ ...l, code: String(l.code || '').trim().toUpperCase() })),
        'code'
      );
    }
    if (Array.isArray(body.shifts)) {
      serverStore.shifts = upsertByKey(serverStore.shifts, body.shifts, 'id');
    }
    if (Array.isArray(body.feePayments)) {
      serverStore.feePayments = upsertByKey(serverStore.feePayments || [], body.feePayments, 'id');
    }
    if (body.attendanceActivationDates) {
      for (const [libId, dt] of Object.entries(body.attendanceActivationDates)) {
        const prev = serverStore.attendanceActivationDates[libId];
        if (!prev || dt < prev) {
          serverStore.attendanceActivationDates[libId] = dt;
        }
      }
    }

    if (body.deleteLibraryId) {
      const id = body.deleteLibraryId;
      serverStore.libraries = serverStore.libraries.filter((l) => l.id !== id);
      serverStore.students = serverStore.students.filter((s) => s.library_id !== id);
      serverStore.logins = serverStore.logins.filter((l) => l.reference_id !== id);
      serverStore.shifts = serverStore.shifts.filter((s) => s.library_id !== id);
      serverStore.attendance = serverStore.attendance.filter((a) => a.library_id !== id);
      serverStore.feePayments = (serverStore.feePayments || []).filter((f) => f.library_id !== id);
    }
    if (body.deleteStudentId) {
      const id = body.deleteStudentId;
      serverStore.students = serverStore.students.filter((s) => s.id !== id);
      serverStore.logins = serverStore.logins.filter((l) => l.reference_id !== id);
      serverStore.feePayments = (serverStore.feePayments || []).filter((f) => f.student_id !== id);
    }
    if (body.deleteShiftId) {
      serverStore.shifts = serverStore.shifts.filter((s) => s.id !== body.deleteShiftId);
    }
    if (body.deleteLoginCode) {
      const c = body.deleteLoginCode.trim().toUpperCase();
      serverStore.logins = serverStore.logins.filter(
        (l) => String(l.code || '').trim().toUpperCase() !== c
      );
    }

    migrateLegacyStudentLoginsInStore(serverStore);
    persistServerStore();
    res.json({ ok: true });
  });

  app.post('/api/store/clear', (_req: Request, res: Response) => {
    serverStore = {
      libraries: [],
      students: [],
      logins: [...DEFAULT_STORE.logins],
      shifts: [],
      attendance: [],
      attendanceActivationDates: {},
      seatQrReferences: {},
      feePayments: [],
    };
    persistServerStore();
    broadcastAttendanceEvent({ type: 'cleared' });
    res.json({ ok: true });
  });

  // =========================================================================
  // Custom Level-H Center-Badge QR & Master PDF Backend API (Supabase-Synced)
  // =========================================================================
  app.post('/api/qr/sync', (req: Request, res: Response) => {
    const libraryId = String(req.body?.libraryId || '').trim();
    const refs = Array.isArray(req.body?.qrReferences) ? req.body.qrReferences : [];
    if (!libraryId) {
      res.status(400).json({ error: 'libraryId is required' });
      return;
    }
    if (!serverStore.seatQrReferences) {
      serverStore.seatQrReferences = {};
    }
    serverStore.seatQrReferences[libraryId] = refs;
    persistServerStore();
    res.json({ ok: true, count: refs.length });
  });

  app.get('/api/qr/seat/:libraryId/:seatLabel', (req: Request, res: Response) => {
    const libraryId = decodeURIComponent(req.params.libraryId || '').trim();
    const rawSeat = decodeURIComponent(req.params.seatLabel || '').trim();
    if (!libraryId || !rawSeat) {
      res.status(400).json({ error: 'libraryId and seatLabel are required' });
      return;
    }
    const cleanSeat = normalizeSeatLabel(rawSeat.replace(/\.(svg|png)$/i, ''));
    const formatQuery = String(req.query.format || '').toLowerCase();
    const isPng = formatQuery === 'png' || rawSeat.toLowerCase().endsWith('.png');
    const isJson = formatQuery === 'json';
    const size = Math.min(640, Math.max(160, Number(req.query.size) || 300));
    const baseOrigin = resolveRequestBaseOrigin(
      req,
      typeof req.query.origin === 'string' ? req.query.origin : undefined
    );

    if (isJson) {
      const badgeNumber = formatSeatBadgeNumber(cleanSeat);
      const qrPayload = encodeSeatQrPayload(libraryId, cleanSeat, baseOrigin);
      const svg = generateSeatQrSvg(libraryId, cleanSeat, { size, baseOrigin });
      res.json({
        libraryId,
        seatLabel: cleanSeat,
        badgeNumber,
        errorCorrection: 'H',
        qrPayload,
        qrImageUrl: `/api/qr/seat/${encodeURIComponent(libraryId)}/${encodeURIComponent(cleanSeat)}?format=svg`,
        svgDataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
      });
      return;
    }

    if (isPng) {
      const pngBytes = generateSeatQrPngBytes(
        libraryId,
        cleanSeat,
        { size, baseOrigin },
        (raw) => zlib.deflateSync(raw)
      );
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(Buffer.from(pngBytes));
      return;
    }

    const svg = generateSeatQrSvg(libraryId, cleanSeat, { size, baseOrigin });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(svg);
  });

  app.get('/api/qr/library/:libraryId', async (req: Request, res: Response) => {
    try {
      const libraryId = decodeURIComponent(req.params.libraryId || '').trim();
      if (!libraryId) {
        res.status(400).json({ error: 'libraryId is required' });
        return;
      }
      const baseOrigin = resolveRequestBaseOrigin(
        req,
        typeof req.query.origin === 'string' ? req.query.origin : undefined
      );
      const { library, seatLabels, storedRefsMap } =
        await resolveLibraryAndSeatsForQr(libraryId, req);

      const seats = seatLabels.map((seatLabel) => {
        const stored = storedRefsMap.get(seatLabel);
        const canonicalPayload = encodeSeatQrPayload(libraryId, seatLabel, baseOrigin);
        return {
          seatLabel,
          badgeNumber: stored?.badge_number || formatSeatBadgeNumber(seatLabel),
          qrPayload: canonicalPayload,
          errorCorrection: 'H' as const,
          qrImageUrl:
            stored?.qr_image_url ||
            `/api/qr/seat/${encodeURIComponent(libraryId)}/${encodeURIComponent(seatLabel)}?format=svg`,
        };
      });

      res.json({
        library,
        totalSeats: seats.length,
        seats,
      });
    } catch (err: any) {
      console.error('Error building library QR roster:', err);
      res.status(500).json({ error: err?.message || 'Failed to load library QR roster' });
    }
  });

  const handleMasterQrPdfRequest = async (req: Request, res: Response, libraryIdInput: string) => {
    try {
      const libraryId = libraryIdInput.trim();
      if (!libraryId) {
        res.status(400).json({ error: 'libraryId is required' });
        return;
      }
      const body = (req.body || {}) as {
        library?: any;
        seatLabels?: string[];
        baseOrigin?: string;
      };
      const baseOrigin = resolveRequestBaseOrigin(
        req,
        body.baseOrigin || (typeof req.query.origin === 'string' ? req.query.origin : undefined)
      );

      const { library, seatLabels } = await resolveLibraryAndSeatsForQr(
        libraryId,
        req,
        body.library,
        body.seatLabels
      );

      const { doc, filename } = await buildMasterQrPdfDocument({
        library,
        seatLabels,
        batchSize: 12,
        renderSeatPng: (seatLabel) =>
          generateSeatQrPngBytes(
            library.id,
            seatLabel,
            { size: 320, baseOrigin },
            (raw) => zlib.deflateSync(raw)
          ),
      });

      const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(pdfBuffer);
    } catch (err: any) {
      console.error('Error generating Master QR PDF:', err);
      res.status(500).json({ error: err?.message || 'Failed to generate Master QR PDF' });
    }
  };

  app.get('/api/qr/master-pdf/:libraryId', (req: Request, res: Response) => {
    void handleMasterQrPdfRequest(req, res, decodeURIComponent(req.params.libraryId || ''));
  });

  app.post('/api/qr/master-pdf', (req: Request, res: Response) => {
    const libId = String(req.body?.libraryId || req.body?.library?.id || '');
    void handleMasterQrPdfRequest(req, res, libId);
  });

  // =========================================================================
  // Single Library QR Attendance Portal (/attend) — Low-Egress & Guardrailed
  // =========================================================================
  const ATTEND_LIB_PUBLIC_COLUMNS =
    'id, name, location, slug, library_code, qr_code, attendance_code, attendance_passcode_hash, subscription_status, subscription_expiry, venue_type';
  const ATTEND_LIB_NO_LIB_CODE_COLUMNS =
    'id, name, location, slug, qr_code, attendance_code, attendance_passcode_hash, subscription_status, subscription_expiry';
  const ATTEND_LIB_SAFE_FALLBACK_COLUMNS =
    'id, name, location, subscription_status, subscription_expiry';
  const ATTEND_STUDENT_COLUMNS =
    'id, library_id, name, phone, seat_number, shift, subscription_start, subscription_end, is_active, student_pin, notes';
  const ATTEND_SHIFT_COLUMNS = 'id, library_id, name, timing, is_active';
  const ATTEND_LOG_COLUMNS =
    'id, library_id, student_id, student_name, seat_number, shift, date, check_in_time, check_out_time, duration_minutes, status, qr_payload, created_at';

  const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
  const RATE_LIMIT_MAX_FAILURES = 8;
  const attendFailureBuckets = new Map<string, number[]>();

  function getClientIpKey(req: Request): string {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return (forwarded || req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
  }

  function pruneAndCheckRateLimit(bucketKey: string): { limited: boolean; retryAfterSeconds: number } {
    const now = Date.now();
    const recent = (attendFailureBuckets.get(bucketKey) || []).filter(
      (ts) => now - ts < RATE_LIMIT_WINDOW_MS
    );
    if (recent.length === 0) {
      attendFailureBuckets.delete(bucketKey);
      return { limited: false, retryAfterSeconds: 0 };
    }
    attendFailureBuckets.set(bucketKey, recent);
    if (recent.length >= RATE_LIMIT_MAX_FAILURES) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
      return { limited: true, retryAfterSeconds };
    }
    return { limited: false, retryAfterSeconds: 0 };
  }

  function recordAttendFailure(bucketKey: string): void {
    const now = Date.now();
    const recent = (attendFailureBuckets.get(bucketKey) || []).filter(
      (ts) => now - ts < RATE_LIMIT_WINDOW_MS
    );
    recent.push(now);
    attendFailureBuckets.set(bucketKey, recent);
    if (attendFailureBuckets.size > 5000) {
      for (const [key, list] of attendFailureBuckets.entries()) {
        if (list.every((ts) => now - ts >= RATE_LIMIT_WINDOW_MS)) {
          attendFailureBuckets.delete(key);
        }
      }
    }
  }

  function clearAttendFailures(bucketKey: string): void {
    attendFailureBuckets.delete(bucketKey);
  }

  function hashAttendancePasscode(plain: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
    return `scrypt$${salt}$${derived}`;
  }

  function verifyAttendancePasscode(plain: string, storedHash: string | null | undefined): boolean {
    if (!storedHash) return true;
    const parts = String(storedHash).split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, hexDigest] = parts;
    if (!salt || !hexDigest) return false;
    try {
      const expected = Buffer.from(hexDigest, 'hex');
      const actual = crypto.scryptSync(plain, salt, expected.length);
      if (expected.length !== actual.length) return false;
      return crypto.timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }

  function timingSafeStringEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  function isExitedStudentRow(stu: any): boolean {
    if (!stu) return true;
    if (stu.is_active === false) return true;
    return /\[EXITED(?::[^\]]*)?\]/i.test(String(stu.notes || ''));
  }

  function toPublicLibraryInfo(lib: any, baseOrigin: string) {
    const key = sanitizeLibraryLookupKey(lib.qr_code || lib.library_code || lib.slug || lib.id);
    const hasLibraryPasscode =
      typeof lib.has_library_passcode === 'boolean'
        ? lib.has_library_passcode
        : Boolean(lib.attendance_passcode_hash);
    return {
      id: String(lib.id),
      name: String(lib.name || 'Ekā Library'),
      location: String(lib.location || ''),
      venueType: String(lib.venue_type || 'library').trim().toLowerCase() === 'gym' ? 'gym' : 'library',
      slug: lib.slug ? String(lib.slug) : null,
      qrCode: lib.qr_code ? String(lib.qr_code) : null,
      attendanceCode: lib.attendance_code ? String(lib.attendance_code) : null,
      hasLibraryPasscode,
      attendUrl: buildSingleLibraryAttendUrl(baseOrigin, key),
    };
  }

  async function resolveLibraryBySlugOrId(
    req: Request,
    rawLib: string,
    options?: { logDiagnostics?: boolean }
  ): Promise<any | null> {
    const key = sanitizeLibraryLookupKey(String(rawLib || '').trim());
    if (!key) return null;
    const keyLower = key.toLowerCase();
    const escapedKey = key.replace(/[\\%_]/g, (ch) => `\\${ch}`);

    const { client: sb, usingServiceRole, hasUrl } = getServerAdminSupabaseClient(req);
    const diagAttempts: Array<Record<string, unknown>> = [];

    if (sb) {
      try {
        // 1. Try safe SECURITY DEFINER public RPC first if available
        const rpcRes = await (sb as any).rpc('get_public_attend_library', { p_lib: key });
        if (!rpcRes.error) {
          const rpcRow = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
          if (rpcRow?.id) {
            return {
              ...rpcRow,
              // Normalize boolean flags returned by RPC into fields expected by toPublicLibraryInfo
              attendance_passcode_hash: rpcRow.has_library_passcode ? '__rpc_set__' : null,
            };
          }
          diagAttempts.push({ source: 'rpc:get_public_attend_library', result: '0 rows' });
        } else {
          diagAttempts.push({
            source: 'rpc:get_public_attend_library',
            code: rpcRes.error.code,
            message: rpcRes.error.message,
          });
        }

        // 2. Direct table lookup matching id, slug, library_code, qr_code, attendance_code
        const isMissingCol = (err: any) => {
          if (!err) return false;
          if (err.code === '42703') return true;
          const msg = String(err.message || '').toLowerCase();
          return msg.includes('column') && msg.includes('does not exist');
        };

        let selectCols = ATTEND_LIB_PUBLIC_COLUMNS;
        const lookupColumns: Array<'id' | 'slug' | 'library_code' | 'qr_code' | 'attendance_code'> = [
          'id',
          'slug',
          'library_code',
          'qr_code',
          'attendance_code',
        ];

        for (const col of lookupColumns) {
          let res = await (sb as any)
            .from('libraries')
            .select(selectCols)
            .ilike(col, escapedKey)
            .limit(1);

          if (res.error && isMissingCol(res.error)) {
            diagAttempts.push({
              column: col,
              selectStep: selectCols === ATTEND_LIB_PUBLIC_COLUMNS ? 'full' : 'fallback',
              code: res.error.code,
              message: res.error.message,
            });
            if (selectCols === ATTEND_LIB_PUBLIC_COLUMNS) {
              selectCols = ATTEND_LIB_NO_LIB_CODE_COLUMNS;
              res = await (sb as any)
                .from('libraries')
                .select(selectCols)
                .ilike(col, escapedKey)
                .limit(1);
            }
            if (res.error && isMissingCol(res.error)) {
              selectCols = ATTEND_LIB_SAFE_FALLBACK_COLUMNS;
              res = await (sb as any)
                .from('libraries')
                .select(selectCols)
                .ilike(col, escapedKey)
                .limit(1);
            }
          }

          if (res.error) {
            diagAttempts.push({
              column: col,
              code: res.error.code,
              message: res.error.message,
              hint: res.error.hint,
            });
            continue;
          }

          const row = Array.isArray(res.data) ? res.data[0] : null;
          if (row) return row;
          diagAttempts.push({ column: col, result: '0 rows' });
        }
      } catch (err: any) {
        diagAttempts.push({ exception: err?.message || String(err) });
      }
    } else {
      diagAttempts.push({
        source: 'supabase_client',
        error: hasUrl ? 'missing_key' : 'missing_url_and_key',
      });
    }

    const localMatch =
      serverStore.libraries.find((l) => {
        if (!l) return false;
        const candidates = [l.id, l.slug, l.library_code, l.qr_code, l.attendance_code];
        return candidates.some(
          (val) => typeof val === 'string' && val.trim().toLowerCase() === keyLower
        );
      }) || null;

    if (!localMatch && options?.logDiagnostics) {
      // TEMPORARY DIAGNOSTIC LOG — shows exact Supabase error/result for lib
      console.error(
        '[attend/library lookup] NOT_FOUND',
        JSON.stringify({
          lib: key,
          usingServiceRole,
          hasUrl,
          serverStoreLibrariesCount: serverStore.libraries.length,
          attempts: diagAttempts,
        })
      );
    }

    return localMatch;
  }

  function verifyStudentPinOrHash(inputPin: string, storedValue: string | null | undefined): boolean {
    const cleanInput = String(inputPin || '').trim();
    const cleanStored = String(storedValue || '').trim();
    if (!cleanInput || !cleanStored) return false;
    if (cleanStored.startsWith('scrypt$')) {
      return verifyAttendancePasscode(cleanInput, cleanStored);
    }
    return timingSafeStringEqual(cleanInput, cleanStored);
  }

  async function findStudentAndTodayLogs(
    req: Request,
    libraryId: string,
    pin: string,
    todayIst: string
  ): Promise<{
    student: any | null;
    errorCode?: 'INVALID_PIN' | 'DUPLICATE_PIN';
    matchError?: string;
    todayLogs: ServerAttendanceRecord[];
  }> {
    let libStudents: any[] = [];
    let todayLogs: ServerAttendanceRecord[] = [];
    const { client: sb } = getServerAdminSupabaseClient(req);

    if (sb) {
      try {
        const stuRes = await (sb as any)
          .from('students')
          .select(ATTEND_STUDENT_COLUMNS)
          .eq('library_id', libraryId);
        if (!stuRes.error && Array.isArray(stuRes.data)) {
          libStudents = stuRes.data;
        }
      } catch {
        // Fallback below
      }
    }
    if (libStudents.length === 0) {
      libStudents = serverStore.students.filter((s) => s.library_id === libraryId);
    }

    const activeCandidates = libStudents.filter((s) => !isExitedStudentRow(s));

    // Fetch legacy student PINs from all_logins for any active student missing students.student_pin
    const loginPinMap = new Map<string, string>();
    for (const loginRow of serverStore.logins) {
      if (loginRow?.role === 'student' && loginRow?.is_active !== false && loginRow?.reference_id) {
        const val = String(loginRow.student_pin || loginRow.code || '').trim();
        if (val) loginPinMap.set(String(loginRow.reference_id), val);
      }
    }

    const missingPinIds = activeCandidates
      .filter((s) => !String(s.student_pin || '').trim())
      .map((s) => s.id);
    if (missingPinIds.length > 0 && sb) {
      try {
        const { data, error } = await (sb as any)
          .from('all_logins')
          .select('reference_id, code')
          .eq('role', 'student')
          .eq('is_active', true)
          .in('reference_id', missingPinIds);
        if (error) {
          console.error('[attend] all_logins query error', {
            libraryId,
            code: error.code,
            message: error.message,
          });
        } else if (Array.isArray(data)) {
          for (const row of data) {
            const val = String(row.code || '').trim();
            if (row.reference_id && val) {
              loginPinMap.set(String(row.reference_id), val);
            }
          }
        }
      } catch {
        // Ignore transient failure
      }
    }

    // Match library_id + PIN (supports both scrypt$ hashed and plain-text/trimmed legacy PINs)
    const matchedStudents = activeCandidates.filter((candidate) => {
      const storedPin = String(candidate.student_pin || loginPinMap.get(String(candidate.id)) || '').trim();
      return verifyStudentPinOrHash(pin, storedPin);
    });

    if (matchedStudents.length === 0) {
      return {
        student: null,
        errorCode: 'INVALID_PIN',
        matchError: 'Invalid 4-digit passcode. Please check your PIN and try again.',
        todayLogs: [],
      };
    }

    if (matchedStudents.length > 1) {
      return {
        student: null,
        errorCode: 'DUPLICATE_PIN',
        matchError:
          'Duplicate passcode found in this library. Please ask the library owner to reset your 4-digit PIN.',
        todayLogs: [],
      };
    }

    const matchedStudent = matchedStudents[0];

    // Low-egress query: explicit columns, filtered by library_id + student_id + IST today
    if (sb) {
      try {
        const logRes = await (sb as any)
          .from('attendance_logs')
          .select(ATTEND_LOG_COLUMNS)
          .eq('library_id', libraryId)
          .eq('student_id', matchedStudent.id)
          .eq('date', todayIst);
        if (!logRes.error && Array.isArray(logRes.data)) {
          todayLogs = logRes.data as ServerAttendanceRecord[];
        }
      } catch {
        // Fallback below
      }
    }

    const storeLogs = serverStore.attendance.filter(
      (r) =>
        r.library_id === libraryId &&
        r.student_id === matchedStudent.id &&
        r.date === todayIst
    );
    const mergedMap = new Map<string, ServerAttendanceRecord>();
    for (const r of [...todayLogs, ...storeLogs]) {
      if (!r?.id) continue;
      const existing = mergedMap.get(r.id);
      if (!existing) {
        mergedMap.set(r.id, r);
      } else if (r.check_out_time && !existing.check_out_time) {
        mergedMap.set(r.id, r);
      }
    }
    todayLogs = Array.from(mergedMap.values()).filter((r) => r.status !== 'absent');
    todayLogs.sort((a, b) => {
      const ta = new Date(a.check_out_time || a.check_in_time || a.created_at || 0).getTime();
      const tb = new Date(b.check_out_time || b.check_in_time || b.created_at || 0).getTime();
      return tb - ta;
    });

    return { student: matchedStudent, todayLogs };
  }

  function buildPreviewFromLogs(student: any, todayLogs: ServerAttendanceRecord[], todayIst: string) {
    const openSession =
      todayLogs.find((r) => r.status === 'checked_in' && !r.check_out_time) || null;
    const latestLog = todayLogs[0] || null;
    const lastActionTime = latestLog
      ? latestLog.check_out_time || latestLog.check_in_time || latestLog.created_at || null
      : null;
    const cooldownSeconds = getRemainingCooldownSeconds(lastActionTime, Date.now(), ATTEND_COOLDOWN_SECONDS);
    const subEnd = String(student.subscription_end || '').trim();
    const subscriptionExpired = Boolean(subEnd && subEnd < todayIst);

    return {
      openSession,
      preview: {
        studentId: String(student.id),
        name: String(student.name || 'Student'),
        seatNumber: String(student.seat_number || ''),
        shift: String(student.shift || 'Standard'),
        phoneLast4: getPhoneLast4(student.phone),
        isCheckedInToday: Boolean(openSession),
        checkInTime: openSession?.check_in_time || null,
        checkInLabel: formatIstTimeLabel(openSession?.check_in_time || null),
        lastActionTime,
        nextAction: (openSession ? 'check_out' : 'check_in') as 'check_in' | 'check_out',
        cooldownSeconds,
        subscriptionExpired,
        subscriptionEnd: subEnd,
      },
    };
  }

  app.get('/api/attend/library', async (req: Request, res: Response) => {
    try {
      const rawLib = String(req.query.lib || req.query.libraryId || '').trim();
      if (!rawLib) {
        res.status(400).json({ error: 'Library link is missing the lib parameter.' });
        return;
      }
      const library = await resolveLibraryBySlugOrId(req, rawLib, { logDiagnostics: true });
      if (!library) {
        res.status(404).json({ error: 'Library not found for this QR code.' });
        return;
      }
      if (String(library.venue_type || 'library').trim().toLowerCase() === 'gym') {
        res.status(403).json({
          code: 'ATTENDANCE_DISABLED_FOR_GYM',
          error: 'Attendance QR check-in is disabled for gym venues.',
        });
        return;
      }
      const baseOrigin = resolveRequestBaseOrigin(
        req,
        typeof req.query.origin === 'string' ? req.query.origin : undefined
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ library: toPublicLibraryInfo(library, baseOrigin) });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Unable to load library details.' });
    }
  });

  app.post('/api/attend/lookup', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawLib = String(body.lib || body.libraryId || '').trim();
    const pin = String(body.pin || '').trim();
    const libraryPasscode = String(body.libraryPasscode || '').trim().slice(0, 32);

    if (!rawLib || !/^\d{4}$/.test(pin)) {
      res.status(400).json({
        error: 'Enter your valid 4-digit passcode (PIN).',
      });
      return;
    }

    const rateKey = `${getClientIpKey(req)}::${sanitizeLibraryLookupKey(rawLib).toLowerCase()}`;
    const rate = pruneAndCheckRateLimit(rateKey);
    if (rate.limited) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        retryAfterSeconds: rate.retryAfterSeconds,
        error: `Too many failed attempts. Please wait ${rate.retryAfterSeconds}s and try again.`,
      });
      return;
    }

    try {
      const library = await resolveLibraryBySlugOrId(req, rawLib);
      if (!library) {
        res.status(404).json({ error: 'Library not found for this QR link.' });
        return;
      }
      if (String(library.venue_type || 'library').trim().toLowerCase() === 'gym') {
        res.status(403).json({
          code: 'ATTENDANCE_DISABLED_FOR_GYM',
          error: 'Attendance QR check-in is disabled for gym venues.',
        });
        return;
      }

      if (
        library.attendance_passcode_hash &&
        library.attendance_passcode_hash !== '__rpc_set__' &&
        !verifyAttendancePasscode(libraryPasscode, library.attendance_passcode_hash)
      ) {
        recordAttendFailure(rateKey);
        res.status(403).json({
          code: 'INVALID_LIBRARY_PASSCODE',
          error: 'Invalid Library Entry Passcode. Check the board at the entrance.',
        });
        return;
      }

      const todayIst = getIstDateTimeParts(new Date()).dateKey;
      const { student, errorCode, matchError, todayLogs } = await findStudentAndTodayLogs(
        req,
        library.id,
        pin,
        todayIst
      );

      if (!student) {
        if (errorCode === 'DUPLICATE_PIN') {
          res.status(409).json({
            code: 'DUPLICATE_PIN',
            error: matchError || 'Duplicate passcode found. Ask the library owner to reset your PIN.',
          });
          return;
        }
        recordAttendFailure(rateKey);
        res.status(401).json({
          code: 'INVALID_PIN',
          error: matchError || 'Invalid 4-digit passcode. Please try again.',
        });
        return;
      }

      clearAttendFailures(rateKey);
      const { preview } = buildPreviewFromLogs(student, todayLogs, todayIst);
      const baseOrigin = resolveRequestBaseOrigin(req);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        library: toPublicLibraryInfo(library, baseOrigin),
        student: preview,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Unable to verify passcode.' });
    }
  });

  const SCAN_TOKEN_TTL_SECONDS = 180;

  function getServerScanTokenSecret(): string {
    const configured = (
      process.env.ATTEND_SCAN_SECRET ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      ''
    ).trim();
    return crypto
      .createHash('sha256')
      .update(configured ? `eka-scan-v1:${configured}` : 'eka-scan-v1:default-ephemeral')
      .digest('hex');
  }

  function extractLibCodeFromScannedPayload(rawPayload: string): string {
    const trimmed = String(rawPayload || '').trim();
    if (!trimmed) return '';
    try {
      const parsed = new URL(trimmed);
      const param =
        parsed.searchParams.get('lib') ||
        parsed.searchParams.get('libraryId') ||
        parsed.searchParams.get('library_id') ||
        parsed.searchParams.get('code') ||
        '';
      if (param.trim()) return sanitizeLibraryLookupKey(param);
    } catch {
      // not a full URL
    }
    if (trimmed.includes('lib=') || trimmed.includes('libraryId=') || trimmed.includes('code=')) {
      const qs = trimmed.includes('?') ? trimmed.split('?')[1] : trimmed;
      try {
        const params = new URLSearchParams(qs);
        const param =
          params.get('lib') ||
          params.get('libraryId') ||
          params.get('library_id') ||
          params.get('code') ||
          '';
        if (param.trim()) return sanitizeLibraryLookupKey(param);
      } catch {
        // fall through
      }
    }
    return sanitizeLibraryLookupKey(trimmed);
  }

  function signServerScanToken(libraryId: string): { token: string; expiresAt: number } {
    const expiresAt = Date.now() + SCAN_TOKEN_TTL_SECONDS * 1000;
    const payloadB64 = Buffer.from(
      JSON.stringify({
        libId: String(libraryId),
        exp: expiresAt,
        n: crypto.randomBytes(6).toString('hex'),
      }),
      'utf8'
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', getServerScanTokenSecret())
      .update(payloadB64)
      .digest('base64url');
    return { token: `${payloadB64}.${sig}`, expiresAt };
  }

  function verifyServerScanToken(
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
      .createHmac('sha256', getServerScanTokenSecret())
      .update(payloadB64)
      .digest('base64url');
    if (!timingSafeStringEqual(sigB64, expectedSig)) {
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

  app.post('/api/attend/verify-scan', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawLib = String(body.lib || body.libraryId || '').trim();
    const libKey = sanitizeLibraryLookupKey(rawLib);
    const scannedPayload = String(body.scannedPayload || body.qrPayload || '').trim();
    const source = String(body.source || '').trim().toLowerCase();

    if (!libKey || !scannedPayload) {
      res.status(400).json({
        code: 'QR_MISSING',
        error: 'Scan the official Library QR code to unlock attendance check-in.',
      });
      return;
    }

    if (source === 'qr_direct') {
      let hasQrSrc = false;
      try {
        const parsed = new URL(scannedPayload);
        const s = (parsed.searchParams.get('src') || parsed.searchParams.get('source') || '')
          .trim()
          .toLowerCase();
        hasQrSrc = s === 'qr';
      } catch {
        const qs = scannedPayload.includes('?') ? scannedPayload.split('?')[1] : scannedPayload;
        const params = new URLSearchParams(qs);
        const s = (params.get('src') || params.get('source') || '').trim().toLowerCase();
        hasQrSrc = s === 'qr';
      }
      if (!hasQrSrc) {
        res.status(400).json({
          code: 'QR_PARAM_REQUIRED',
          error: 'Please scan the official printed Library QR code to open check-in directly.',
        });
        return;
      }
    }

    try {
      const library = await resolveLibraryBySlugOrId(req, rawLib);
      if (!library) {
        res.status(404).json({ error: 'Library not found for this QR link.' });
        return;
      }
      if (String(library.venue_type || 'library').trim().toLowerCase() === 'gym') {
        res.status(403).json({
          code: 'ATTENDANCE_DISABLED_FOR_GYM',
          error: 'Attendance QR check-in is disabled for gym venues.',
        });
        return;
      }

      const scannedCode = extractLibCodeFromScannedPayload(scannedPayload).toLowerCase();
      const acceptedCodes = new Set(
        [
          libKey,
          library.id,
          library.slug,
          library.library_code,
          library.qr_code,
          library.attendance_code,
        ]
          .map((v) => sanitizeLibraryLookupKey(String(v || '')).toLowerCase())
          .filter(Boolean)
      );

      if (!scannedCode || !acceptedCodes.has(scannedCode)) {
        res.status(400).json({
          code: 'QR_MISMATCH',
          error: `This QR code does not match ${String(library.name || 'this library')}. Please scan the official Library QR at the entrance.`,
        });
        return;
      }

      const { token, expiresAt } = signServerScanToken(String(library.id));
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        scanToken: token,
        expiresAt,
        ttlSeconds: SCAN_TOKEN_TTL_SECONDS,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Unable to verify scanned QR code.' });
    }
  });

  app.post('/api/attend/check', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawLib = String(body.lib || body.libraryId || '').trim();
    const pin = String(body.pin || '').trim();
    const libraryPasscode = String(body.libraryPasscode || '').trim().slice(0, 32);
    const scanToken = String(body.scanToken || '').trim();

    if (!rawLib || !/^\d{4}$/.test(pin)) {
      res.status(400).json({
        error: 'Enter your valid 4-digit passcode (PIN).',
      });
      return;
    }

    const rateKey = `${getClientIpKey(req)}::${sanitizeLibraryLookupKey(rawLib).toLowerCase()}`;
    const rate = pruneAndCheckRateLimit(rateKey);
    if (rate.limited) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        retryAfterSeconds: rate.retryAfterSeconds,
        error: `Too many failed attempts. Please wait ${rate.retryAfterSeconds}s and try again.`,
      });
      return;
    }

    try {
      const library = await resolveLibraryBySlugOrId(req, rawLib);
      if (!library) {
        res.status(404).json({ error: 'Library not found for this QR link.' });
        return;
      }
      if (String(library.venue_type || 'library').trim().toLowerCase() === 'gym') {
        res.status(403).json({
          code: 'ATTENDANCE_DISABLED_FOR_GYM',
          error: 'Attendance QR check-in is disabled for gym venues.',
        });
        return;
      }

      const scanCheck = verifyServerScanToken(scanToken, String(library.id));
      if (!scanCheck.valid) {
        res.status(403).json({
          code: scanCheck.reason === 'expired' ? 'SCAN_EXPIRED' : 'SCAN_REQUIRED',
          error:
            scanCheck.reason === 'expired'
              ? 'Your QR scan session expired. Please scan the Library QR code again.'
              : 'Please scan the official Library QR code with the Ekā camera scanner first.',
        });
        return;
      }

      if (
        library.attendance_passcode_hash &&
        library.attendance_passcode_hash !== '__rpc_set__' &&
        !verifyAttendancePasscode(libraryPasscode, library.attendance_passcode_hash)
      ) {
        recordAttendFailure(rateKey);
        res.status(403).json({
          code: 'INVALID_LIBRARY_PASSCODE',
          error: 'Invalid Library Entry Passcode.',
        });
        return;
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const todayIst = getIstDateTimeParts(now).dateKey;

      const { student, errorCode, matchError, todayLogs } = await findStudentAndTodayLogs(
        req,
        library.id,
        pin,
        todayIst
      );

      if (!student) {
        if (errorCode === 'DUPLICATE_PIN') {
          res.status(409).json({
            code: 'DUPLICATE_PIN',
            error: matchError || 'Duplicate passcode found. Ask the library owner to reset your PIN.',
          });
          return;
        }
        recordAttendFailure(rateKey);
        res.status(401).json({
          code: 'INVALID_PIN',
          error: matchError || 'Invalid 4-digit passcode. Please try again.',
        });
        return;
      }

      clearAttendFailures(rateKey);

      const { openSession, preview } = buildPreviewFromLogs(student, todayLogs, todayIst);

      if (preview.cooldownSeconds > 0) {
        res.status(429).json({
          code: 'COOLDOWN_ACTIVE',
          retryAfterSeconds: preview.cooldownSeconds,
          error: `Please wait ${preview.cooldownSeconds}s before tapping again.`,
        });
        return;
      }

      const baseOrigin = resolveRequestBaseOrigin(req);
      const singleQrPayload = buildSingleLibraryAttendUrl(
        baseOrigin,
        library.slug || library.id
      );

      let updatedRecord: ServerAttendanceRecord;
      let action: 'check_in' | 'check_out';
      let shiftWindow: string | null = null;

      if (openSession) {
        // Unrestricted Check-Out: never block closing an open session today after shift end time.
        action = 'check_out';
        const checkInMs = openSession.check_in_time
          ? new Date(openSession.check_in_time).getTime()
          : now.getTime();
        const durationMinutes = Math.max(1, Math.round((now.getTime() - checkInMs) / 60000));
        updatedRecord = {
          ...openSession,
          check_out_time: nowIso,
          duration_minutes: durationMinutes,
          status: 'checked_out',
          qr_payload: openSession.qr_payload || singleQrPayload,
        };
      } else {
        // Check-In: enforce membership expiry + IST shift-time window strictly.
        if (preview.subscriptionExpired) {
          res.status(403).json({
            code: 'SUBSCRIPTION_EXPIRED',
            error: `Your membership expired on ${preview.subscriptionEnd}. Please renew at the library desk.`,
          });
          return;
        }

        let libShifts: any[] = [];
        const { client: adminSb } = getServerAdminSupabaseClient(req);
        if (adminSb) {
          try {
            const shRes = await (adminSb as any)
              .from('shifts')
              .select(ATTEND_SHIFT_COLUMNS)
              .eq('library_id', library.id);
            if (!shRes.error && Array.isArray(shRes.data)) {
              libShifts = shRes.data;
            }
          } catch {
            // Fallback to serverStore shifts
          }
        }
        if (libShifts.length === 0) {
          libShifts = serverStore.shifts.filter((s) => s.library_id === library.id);
        }

        const shiftId = (student as any).shift_id ?? null;
        const shiftValidation = validateStudentShiftTiming(
          String(student.shift || ''),
          now,
          false,
          libShifts,
          todayIst,
          shiftId
        );
        const liveShiftLabel = resolveEffectiveShiftString(
          String(student.shift || ''),
          libShifts,
          shiftId
        );
        shiftWindow = shiftValidation.shiftWindow || null;
        if (!shiftValidation.valid) {
          res.status(403).json({
            code: 'OUTSIDE_SHIFT',
            shiftName: liveShiftLabel || String(student.shift || 'Assigned Shift'),
            shiftWindow: shiftValidation.shiftWindow,
            error: shiftValidation.reason,
          });
          return;
        }

        action = 'check_in';
        updatedRecord = {
          id: `att_${library.id}_${student.id}_${todayIst}_${Date.now().toString(36)}`,
          library_id: library.id,
          student_id: student.id,
          student_name: String(student.name || 'Student'),
          seat_number: String(student.seat_number || ''),
          shift: liveShiftLabel || String(student.shift || 'Standard'),
          date: todayIst,
          check_in_time: nowIso,
          check_out_time: null,
          duration_minutes: null,
          status: 'checked_in',
          qr_payload: singleQrPayload,
          created_at: nowIso,
        };
      }

      // Persist in central serverStore
      const existingIdx = serverStore.attendance.findIndex((r) => r.id === updatedRecord.id);
      if (existingIdx >= 0) {
        serverStore.attendance[existingIdx] = updatedRecord;
      } else {
        serverStore.attendance.unshift(updatedRecord);
      }
      if (!serverStore.attendanceActivationDates[library.id]) {
        serverStore.attendanceActivationDates[library.id] = todayIst;
      }
      persistServerStore();

      // Persist to Supabase if configured (explicit columns, no SELECT *)
      const sb = getServerSupabaseClient(req);
      if (sb) {
        try {
          if (action === 'check_out') {
            await sb
              .from('attendance_logs')
              .update({
                check_out_time: updatedRecord.check_out_time,
                duration_minutes: updatedRecord.duration_minutes,
                status: 'checked_out',
              })
              .eq('id', updatedRecord.id);
          } else {
            await sb.from('attendance_logs').upsert(updatedRecord, { onConflict: 'id' });
          }
        } catch {
          // Store fallback already persisted
        }
      }

      broadcastAttendanceEvent({
        type: 'record_saved',
        libraryId: library.id,
        studentId: student.id,
        recordId: updatedRecord.id,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        action,
        studentName: updatedRecord.student_name,
        seatNumber: updatedRecord.seat_number,
        shift: updatedRecord.shift,
        shiftWindow,
        date: updatedRecord.date,
        checkInTime: updatedRecord.check_in_time,
        checkOutTime: updatedRecord.check_out_time,
        checkInLabel: formatIstTimeLabel(updatedRecord.check_in_time),
        checkOutLabel: formatIstTimeLabel(updatedRecord.check_out_time),
        durationMinutes: updatedRecord.duration_minutes,
        cooldownSeconds: ATTEND_COOLDOWN_SECONDS,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Unable to save attendance record.' });
    }
  });

  app.patch('/api/library/:libraryId/attendance-settings', async (req: Request, res: Response) => {
    const libraryId = decodeURIComponent(req.params.libraryId || '').trim();
    const body = (req.body || {}) as Record<string, unknown>;
    const authCode = String(body.authCode || body.ownerCode || '').trim();

    if (!libraryId) {
      res.status(400).json({ error: 'libraryId is required.' });
      return;
    }

    const authorized = await verifyMasterAdminOnlyCode(req, authCode);
    if (!authorized) {
      res.status(403).json({
        error: 'Admin authorization required. Library owners have read-only QR access.',
      });
      return;
    }

    const patch: Record<string, any> = {};

    if (typeof body.slug === 'string') {
      const cleaned = body.slug.trim() ? slugifyLibraryName(body.slug) : null;
      patch.slug = cleaned;
    }

    if (typeof body.qrCode === 'string') {
      const cleanedQr = body.qrCode.trim()
        ? body.qrCode.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
        : null;
      patch.qr_code = cleanedQr;
    }

    if (typeof body.attendanceCode === 'string') {
      const cleanedCode = body.attendanceCode
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 24);
      patch.attendance_code = cleanedCode || null;
    }

    if (body.clearPasscode === true) {
      patch.attendance_passcode_hash = null;
    } else if (typeof body.attendancePasscode === 'string' && body.attendancePasscode.trim()) {
      const plain = body.attendancePasscode.trim();
      if (plain.length < 4 || plain.length > 16) {
        res.status(400).json({ error: 'Library passcode must be 4–16 characters.' });
        return;
      }
      patch.attendance_passcode_hash = hashAttendancePasscode(plain);
    }

    // Update local store fallback
    const localIdx = serverStore.libraries.findIndex((l) => l.id === libraryId);
    if (localIdx >= 0) {
      serverStore.libraries[localIdx] = { ...serverStore.libraries[localIdx], ...patch };
      persistServerStore();
    }

    let updatedLib = localIdx >= 0 ? serverStore.libraries[localIdx] : null;
    let dbWarning: string | undefined;

    const sb = getServerSupabaseClient(req);
    if (sb) {
      try {
        const { data, error } = await sb
          .from('libraries')
          .update(patch)
          .eq('id', libraryId)
          .select(ATTEND_LIB_PUBLIC_COLUMNS)
          .maybeSingle();
        if (error) {
          dbWarning =
            'Saved locally. Run the latest SQL migration to persist slug and entry passcode in Supabase.';
        } else if (data) {
          updatedLib = data;
        }
      } catch {
        dbWarning = 'Saved locally. Unable to sync settings to Supabase right now.';
      }
    }

    if (!updatedLib) {
      updatedLib = { id: libraryId, name: 'Library', location: '', ...patch };
    }

    const baseOrigin = resolveRequestBaseOrigin(req);
    res.json({
      ok: true,
      warning: dbWarning,
      library: toPublicLibraryInfo(updatedLib, baseOrigin),
    });
  });

  app.get('/api/qr/single-library/:libraryId', async (req: Request, res: Response) => {
    try {
      const libraryId = decodeURIComponent(req.params.libraryId || '').trim();
      const lib = await resolveLibraryBySlugOrId(req, libraryId);
      const baseOrigin = resolveRequestBaseOrigin(
        req,
        typeof req.query.origin === 'string' ? req.query.origin : undefined
      );
      const key = sanitizeLibraryLookupKey(lib?.slug || lib?.id || libraryId);
      const attendUrl = buildSingleLibraryAttendUrl(baseOrigin, key);
      const format = String(req.query.format || 'svg').toLowerCase();
      const size = Math.min(1024, Math.max(200, Number(req.query.size) || 480));

      if (format === 'json') {
        const dataUrl = await QRCode.toDataURL(attendUrl, {
          errorCorrectionLevel: 'H',
          margin: 2,
          width: size,
          color: { dark: '#0f172a', light: '#ffffff' },
        });
        res.json({
          libraryId: lib?.id || libraryId,
          slug: lib?.slug || null,
          attendUrl,
          dataUrl,
        });
        return;
      }

      if (format === 'png') {
        const pngBuffer = await QRCode.toBuffer(attendUrl, {
          type: 'png',
          errorCorrectionLevel: 'H',
          margin: 2,
          width: size,
          color: { dark: '#0f172a', light: '#ffffff' },
        });
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.send(pngBuffer);
        return;
      }

      const svg = await QRCode.toString(attendUrl, {
        type: 'svg',
        errorCorrectionLevel: 'H',
        margin: 2,
        width: size,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(svg);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Unable to generate library QR code.' });
    }
  });

  // =========================================================================
  // Cloud/Server Fallback Receipt Storage & Public Delivery API
  // =========================================================================
  const RECEIPTS_DIR = path.join(DATA_DIR, 'receipts');

  app.post('/api/receipts/upload', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        pngDataUrl?: string;
        fileName?: string;
        meta?: Record<string, string>;
      };
      const rawDataUrl = String(body.pngDataUrl || '');
      const match = rawDataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({ error: 'Valid base64 PNG data URL is required.' });
        return;
      }

      if (!fs.existsSync(RECEIPTS_DIR)) {
        fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
      }

      const id = `rcp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const safeFileName =
        String(body.fileName || `${id}.png`).replace(/[^a-zA-Z0-9._-]+/g, '_') || `${id}.png`;
      const buffer = Buffer.from(match[1], 'base64');

      fs.writeFileSync(path.join(RECEIPTS_DIR, `${id}.png`), buffer);
      fs.writeFileSync(
        path.join(RECEIPTS_DIR, `${id}.json`),
        JSON.stringify({
          id,
          fileName: safeFileName,
          meta: body.meta || {},
          createdAt: new Date().toISOString(),
        }),
        'utf8'
      );

      res.json({
        id,
        fileUrl: `/api/receipts/file/${id}.png`,
        viewerPath: `/receipt?id=${encodeURIComponent(id)}`,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Could not save receipt image.' });
    }
  });

  app.get('/api/receipts/file/:fileId', (req: Request, res: Response) => {
    const cleanId = String(req.params.fileId || '')
      .replace(/\.png$/i, '')
      .replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId) {
      res.status(400).send('Invalid receipt ID');
      return;
    }
    const pngPath = path.join(RECEIPTS_DIR, `${cleanId}.png`);
    if (!fs.existsSync(pngPath)) {
      res.status(404).send('Receipt not found');
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${cleanId}.png"`);
    }
    res.sendFile(pngPath);
  });

  app.get('/api/receipts/meta/:id', (req: Request, res: Response) => {
    const cleanId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId) {
      res.status(400).json({ error: 'Invalid receipt ID' });
      return;
    }
    const metaPath = path.join(RECEIPTS_DIR, `${cleanId}.json`);
    if (!fs.existsSync(metaPath)) {
      res.status(404).json({ error: 'Receipt metadata not found' });
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      res.json(parsed);
    } catch {
      res.status(500).json({ error: 'Failed to parse receipt metadata' });
    }
  });

  app.post('/api/receipts/short', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        id?: string;
        receiptData?: Record<string, unknown>;
      };
      const cleanId = String(body.id || '')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);
      if (!cleanId || !body.receiptData || typeof body.receiptData !== 'object') {
        res.status(400).json({ error: 'Valid receipt ID and receiptData payload are required.' });
        return;
      }

      if (!fs.existsSync(RECEIPTS_DIR)) {
        fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
      }

      const payload = {
        id: cleanId,
        receiptData: body.receiptData,
        createdAt: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(RECEIPTS_DIR, `${cleanId}.json`), JSON.stringify(payload), 'utf8');
      res.json({ ok: true, id: cleanId });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Could not save short receipt.' });
    }
  });

  app.get('/api/receipts/short/:id', (req: Request, res: Response) => {
    const cleanId = String(req.params.id || '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    if (!cleanId) {
      res.status(400).json({ error: 'Invalid receipt ID' });
      return;
    }
    const jsonPath = path.join(RECEIPTS_DIR, `${cleanId}.json`);
    if (!fs.existsSync(jsonPath)) {
      res.status(404).json({ error: 'Short receipt not found' });
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      if (!parsed || typeof parsed.receiptData !== 'object') {
        res.status(404).json({ error: 'Short receipt payload not found' });
        return;
      }
      res.json(parsed);
    } catch {
      res.status(500).json({ error: 'Failed to read short receipt' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.get('*', async (req: Request, res: Response, next) => {
      try {
        const rawHtml = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).send(
          injectPublicEnvIntoHtml(transformed)
        );
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distPath, 'index.html');
    const cachedProdHtml = fs.existsSync(indexHtmlPath)
      ? fs.readFileSync(indexHtmlPath, 'utf8')
      : '';
    app.use(express.static(distPath, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      const html = cachedProdHtml || (fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '');
      if (!html) {
        res.status(404).send('Build output not found.');
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(injectPublicEnvIntoHtml(html));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
