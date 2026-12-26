import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const SCAN_TOKEN_TTL_SECONDS = 180; // 3-minute short-lived scan verification window

const LIB_COLS_FULL =
  'id, name, location, slug, library_code, qr_code, attendance_code, venue_type';
const LIB_COLS_NO_LIB_CODE =
  'id, name, location, slug, qr_code, attendance_code';
const LIB_COLS_MINIMAL = 'id, name, location';
const LIB_FIELDS = ['id', 'slug', 'library_code', 'qr_code', 'attendance_code'] as const;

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

function extractLibCodeFromQrPayload(rawPayload: string): string {
  const trimmed = String(rawPayload || '').trim();
  if (!trimmed) return '';

  // Try parsing as full URL (e.g. https://ekalibrary.xyz/attend?lib=lib_pratap_440)
  try {
    const parsed = new URL(trimmed);
    const param =
      parsed.searchParams.get('lib') ||
      parsed.searchParams.get('libraryId') ||
      parsed.searchParams.get('library_id') ||
      parsed.searchParams.get('code') ||
      '';
    if (param.trim()) return sanitizeLibKey(param);
  } catch {
    // Not a full URL — try relative URL / query string / bare code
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
      if (param.trim()) return sanitizeLibKey(param);
    } catch {
      // fall through to bare code
    }
  }

  return sanitizeLibKey(trimmed);
}
function hasDirectQrVerificationFlag(rawPayload: string): boolean {
  const trimmed = String(rawPayload || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const src = (parsed.searchParams.get('src') || parsed.searchParams.get('source') || '')
      .trim()
      .toLowerCase();
    return src === 'qr';
  } catch {
    if (!trimmed.includes('src=') && !trimmed.includes('source=')) return false;
    const qs = trimmed.includes('?') ? trimmed.split('?')[1] : trimmed;
    try {
      const params = new URLSearchParams(qs);
      const src = (params.get('src') || params.get('source') || '').trim().toLowerCase();
      return src === 'qr';
    } catch {
      return false;
    }
  }
}

export const _testOnly = { extractLibCodeFromQrPayload, hasDirectQrVerificationFlag };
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

function signScanToken(libraryId: string, ttlSeconds: number = SCAN_TOKEN_TTL_SECONDS): {
  token: string;
  expiresAt: number;
} {
  const expiresAt = Date.now() + ttlSeconds * 1000;
  const payloadObj = {
    libId: String(libraryId),
    exp: expiresAt,
    n: crypto.randomBytes(6).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getScanTokenSecret())
    .update(payloadB64)
    .digest('base64url');
  return { token: `${payloadB64}.${sig}`, expiresAt };
}

async function resolveLibrary(sb: any, libKey: string): Promise<Record<string, any> | null> {
  const rpcRes = await sb.rpc('get_public_attend_library', { p_lib: libKey });
  if (!rpcRes.error) {
    const rpcRow = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
    if (rpcRow?.id) {
      return rpcRow as Record<string, any>;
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
      return queryRes.data[0] as Record<string, any>;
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
  const scannedPayload = String(body.scannedPayload || body.qrPayload || '').trim();
  const source = String(body.source || '').trim().toLowerCase();

  if (!libKey || !scannedPayload) {
    sendJson(res, 400, {
      code: 'QR_MISSING',
      error: 'Scan the official Library QR code to unlock attendance check-in.',
    });
    return;
  }

  if (source === 'qr_direct' && !hasDirectQrVerificationFlag(scannedPayload)) {
    sendJson(res, 400, {
      code: 'QR_PARAM_REQUIRED',
      error: 'Please scan the official printed Library QR code to open check-in directly.',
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
    sendJson(res, 500, { error: 'Attendance verification service is not configured.' });
    return;
  }

  const sb = createClient(supabaseUrl, activeKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const library = await resolveLibrary(sb, libKey);
    if (!library) {
      sendJson(res, 404, { error: 'Library not found for this QR link.' });
      return;
    }

    if (String(library.venue_type || 'library').trim().toLowerCase() === 'gym') {
      sendJson(res, 403, {
        code: 'ATTENDANCE_DISABLED_FOR_GYM',
        error: 'Attendance QR check-in is disabled for gym venues.',
      });
      return;
    }

    const scannedCode = extractLibCodeFromQrPayload(scannedPayload).toLowerCase();
    const acceptedCodes = new Set(
      [
        libKey,
        library.id,
        library.slug,
        library.library_code,
        library.qr_code,
        library.attendance_code,
      ]
        .map((v) => sanitizeLibKey(String(v || '')).toLowerCase())
        .filter(Boolean)
    );

    if (!scannedCode || !acceptedCodes.has(scannedCode)) {
      sendJson(res, 400, {
        code: 'QR_MISMATCH',
        error: `This QR code does not match ${String(library.name || 'this library')}. Please scan the official Library QR at the entrance.`,
      });
      return;
    }

    const { token, expiresAt } = signScanToken(String(library.id), SCAN_TOKEN_TTL_SECONDS);
    sendJson(res, 200, {
      ok: true,
      scanToken: token,
      expiresAt,
      ttlSeconds: SCAN_TOKEN_TTL_SECONDS,
    });
  } catch (err: any) {
    console.error('[attend/verify-scan] error', err?.message || String(err));
    sendJson(res, 500, { error: 'Unable to verify scanned QR code. Please try again.' });
  }
}
