import type { IncomingMessage, ServerResponse } from 'node:http';
import { createClient } from '@supabase/supabase-js';

const CANONICAL_QR_ORIGIN = 'https://ekalibrary.xyz';

const LOOKUP_COLUMNS_FULL =
  'id, name, location, slug, library_code, qr_code, attendance_code, attendance_passcode_hash, latitude, longitude, geofence_radius_m';
const LOOKUP_COLUMNS_NO_LIB_CODE =
  'id, name, location, slug, qr_code, attendance_code, attendance_passcode_hash, latitude, longitude, geofence_radius_m';
const LOOKUP_COLUMNS_MINIMAL = 'id, name, location';

const LOOKUP_FIELDS = ['id', 'slug', 'library_code', 'qr_code', 'attendance_code'] as const;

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

function escapeIlikeLiteral(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function sanitizeLibKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
}

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42703') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('column') && msg.includes('does not exist');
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
  const code = sanitizeLibKey(
    row.qr_code || row.library_code || row.slug || row.id || ''
  );
  const hasLibraryPasscode =
    typeof row.has_library_passcode === 'boolean'
      ? row.has_library_passcode
      : Boolean(row.attendance_passcode_hash);
  const hasGeofence =
    typeof row.has_geofence === 'boolean'
      ? row.has_geofence
      : hasCoords && Boolean(rawRadius);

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

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = statusCode;
  res.end(JSON.stringify(body));
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const parsedUrl = new URL(req.url || '/api/attend/library', CANONICAL_QR_ORIGIN);
  const rawLib = (
    parsedUrl.searchParams.get('lib') ||
    parsedUrl.searchParams.get('libraryId') ||
    ''
  ).trim();
  const libKey = sanitizeLibKey(rawLib);

  if (!libKey) {
    sendJson(res, 400, { error: 'Library link is missing the lib parameter.' });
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
  const usingServiceRole = Boolean(serviceRoleKey);

  if (!supabaseUrl || !activeKey || !supabaseUrl.startsWith('http')) {
    console.error('[attend/library lookup] Missing Supabase server env', {
      lib: libKey,
      hasUrl: Boolean(supabaseUrl),
      usingServiceRole,
      hasAnonKey: Boolean(anonKey),
    });
    sendJson(res, 500, { error: 'Library lookup service is not configured on the server.' });
    return;
  }

  const sb = createClient(supabaseUrl, activeKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const diag: Record<string, unknown> = {
    lib: libKey,
    usingServiceRole,
    attempts: [] as Array<Record<string, unknown>>,
  };

  try {
    // 1. Prefer safe public SECURITY DEFINER RPC if deployed
    const rpcRes = await sb.rpc('get_public_attend_library', { p_lib: libKey });
    if (!rpcRes.error) {
      const rpcRow = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
      if (rpcRow?.id) {
        sendJson(res, 200, { library: toPublicLibraryInfo(rpcRow) });
        return;
      }
      (diag.attempts as Array<Record<string, unknown>>).push({
        source: 'rpc:get_public_attend_library',
        result: 'empty',
      });
    } else {
      (diag.attempts as Array<Record<string, unknown>>).push({
        source: 'rpc:get_public_attend_library',
        code: rpcRes.error.code,
        message: rpcRes.error.message,
      });
    }

    // 2. Direct table lookup using safe column fallback list
    let selectCols = LOOKUP_COLUMNS_FULL;
    const escaped = escapeIlikeLiteral(libKey);

    for (const column of LOOKUP_FIELDS) {
      let queryRes = await sb
        .from('libraries')
        .select(selectCols)
        .ilike(column, escaped)
        .limit(1);

      // If select column list itself failed because an optional column is absent, step down cleanly
      if (queryRes.error && isMissingColumnError(queryRes.error)) {
        (diag.attempts as Array<Record<string, unknown>>).push({
          column,
          selectStep: selectCols === LOOKUP_COLUMNS_FULL ? 'full' : 'fallback',
          code: queryRes.error.code,
          message: queryRes.error.message,
        });

        if (selectCols === LOOKUP_COLUMNS_FULL) {
          selectCols = LOOKUP_COLUMNS_NO_LIB_CODE;
          queryRes = await sb
            .from('libraries')
            .select(selectCols)
            .ilike(column, escaped)
            .limit(1);
        }
        if (queryRes.error && isMissingColumnError(queryRes.error)) {
          selectCols = LOOKUP_COLUMNS_MINIMAL;
          queryRes = await sb
            .from('libraries')
            .select(selectCols)
            .ilike(column, escaped)
            .limit(1);
        }
      }

      if (queryRes.error) {
        (diag.attempts as Array<Record<string, unknown>>).push({
          column,
          code: queryRes.error.code,
          message: queryRes.error.message,
          hint: queryRes.error.hint,
        });
        continue;
      }

      const row = Array.isArray(queryRes.data) ? queryRes.data[0] : null;
      if (row) {
        sendJson(res, 200, { library: toPublicLibraryInfo(row) });
        return;
      }

      (diag.attempts as Array<Record<string, unknown>>).push({
        column,
        result: '0 rows',
      });
    }

    // TEMPORARY DIAGNOSTIC LOG — confirms RLS block vs column mismatch vs missing row
    console.error('[attend/library lookup] NOT_FOUND', JSON.stringify(diag));
    sendJson(res, 404, { error: 'Library not found for this QR code.' });
  } catch (err: any) {
    console.error('[attend/library lookup] UNEXPECTED_ERROR', {
      lib: libKey,
      usingServiceRole,
      message: err?.message || String(err),
    });
    sendJson(res, 500, { error: 'Unable to load library details.' });
  }
}
