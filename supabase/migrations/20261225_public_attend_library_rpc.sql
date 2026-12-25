-- Migration: Safe public /attend library lookup RPC & optional library_code column
-- Date: 2026-12-25
-- Returns ONLY non-sensitive public fields (never hashes or exact GPS coordinates).

ALTER TABLE public.libraries
  ADD COLUMN IF NOT EXISTS library_code TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_libraries_unique_library_code
  ON public.libraries (lower(trim(library_code)))
  WHERE library_code IS NOT NULL AND length(trim(library_code)) > 0;

CREATE OR REPLACE FUNCTION public.get_public_attend_library(p_lib TEXT)
RETURNS TABLE (
  id TEXT,
  name TEXT,
  location TEXT,
  slug TEXT,
  library_code TEXT,
  qr_code TEXT,
  attendance_code TEXT,
  has_library_passcode BOOLEAN,
  has_geofence BOOLEAN,
  geofence_radius_m INTEGER
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    l.id::TEXT,
    l.name::TEXT,
    COALESCE(l.location, '')::TEXT,
    l.slug::TEXT,
    l.library_code::TEXT,
    l.qr_code::TEXT,
    l.attendance_code::TEXT,
    (l.attendance_passcode_hash IS NOT NULL AND length(trim(l.attendance_passcode_hash)) > 0) AS has_library_passcode,
    (l.latitude IS NOT NULL AND l.longitude IS NOT NULL AND l.geofence_radius_m IS NOT NULL) AS has_geofence,
    l.geofence_radius_m::INTEGER
  FROM public.libraries l
  WHERE
    lower(trim(l.id::TEXT)) = lower(trim(p_lib))
    OR lower(trim(COALESCE(l.slug, ''))) = lower(trim(p_lib))
    OR lower(trim(COALESCE(l.library_code, ''))) = lower(trim(p_lib))
    OR lower(trim(COALESCE(l.qr_code, ''))) = lower(trim(p_lib))
    OR lower(trim(COALESCE(l.attendance_code, ''))) = lower(trim(p_lib))
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_attend_library(TEXT) TO anon, authenticated;

-- Optional alternative if you prefer querying the table directly with an anon key:
-- CREATE POLICY "Allow public read of libraries for attend"
--   ON public.libraries FOR SELECT TO anon, authenticated USING (true);
