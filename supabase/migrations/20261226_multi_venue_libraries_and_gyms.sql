-- ============================================================================
-- Migration: Ekā Multi-Venue SaaS (Libraries + Gyms)
-- File: supabase/migrations/20261226_multi_venue_libraries_and_gyms.sql
--
-- Safe & Idempotent:
--   • Uses ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS
--   • Preserves ALL existing Library rows, students, seats, shifts & attendance logs
--   • Existing rows default automatically to venue_type = 'library'
--   • Blocks Gym venues (venue_type = 'gym') from resolving in /attend QR RPC
-- ============================================================================

-- 1. Add venue_type column to public.libraries (existing rows default to 'library')
ALTER TABLE public.libraries
  ADD COLUMN IF NOT EXISTS venue_type TEXT NOT NULL DEFAULT 'library';

-- 2. Backfill any null legacy rows defensively
UPDATE public.libraries
SET venue_type = 'library'
WHERE venue_type IS NULL
   OR trim(venue_type) = '';

-- 3. Safely add CHECK constraint allowing only 'library' or 'gym'
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'libraries_venue_type_check'
      AND conrelid = 'public.libraries'::regclass
  ) THEN
    ALTER TABLE public.libraries
      ADD CONSTRAINT libraries_venue_type_check
      CHECK (venue_type IN ('library', 'gym'));
  END IF;
END
$$;

-- 4. Index for fast venue filtering (low-egress Admin directory & /attend lookups)
CREATE INDEX IF NOT EXISTS idx_libraries_venue_type
  ON public.libraries (venue_type);

-- 5. Ensure optional library_code column exists for canonical /attend URLs
ALTER TABLE public.libraries
  ADD COLUMN IF NOT EXISTS library_code TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_libraries_unique_library_code
  ON public.libraries (lower(trim(library_code)))
  WHERE library_code IS NOT NULL AND length(trim(library_code)) > 0;

-- 6. Update safe public /attend lookup RPC:
--    • Returns venue_type alongside non-sensitive public fields (no passcode hashes)
--    • Explicitly excludes Gyms so /attend QR check-in only serves Libraries
DROP FUNCTION IF EXISTS public.get_public_attend_library(TEXT);

CREATE OR REPLACE FUNCTION public.get_public_attend_library(p_lib TEXT)
RETURNS TABLE (
  id TEXT,
  name TEXT,
  location TEXT,
  venue_type TEXT,
  slug TEXT,
  library_code TEXT,
  qr_code TEXT,
  attendance_code TEXT,
  has_library_passcode BOOLEAN
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    l.id::TEXT,
    l.name::TEXT,
    COALESCE(l.location, '')::TEXT,
    COALESCE(NULLIF(lower(trim(l.venue_type)), ''), 'library')::TEXT AS venue_type,
    l.slug::TEXT,
    l.library_code::TEXT,
    l.qr_code::TEXT,
    l.attendance_code::TEXT,
    (l.attendance_passcode_hash IS NOT NULL AND length(trim(l.attendance_passcode_hash)) > 0) AS has_library_passcode
  FROM public.libraries l
  WHERE
    COALESCE(NULLIF(lower(trim(l.venue_type)), ''), 'library') = 'library'
    AND (
      lower(trim(l.id::TEXT)) = lower(trim(p_lib))
      OR lower(trim(COALESCE(l.slug, ''))) = lower(trim(p_lib))
      OR lower(trim(COALESCE(l.library_code, ''))) = lower(trim(p_lib))
      OR lower(trim(COALESCE(l.qr_code, ''))) = lower(trim(p_lib))
      OR lower(trim(COALESCE(l.attendance_code, ''))) = lower(trim(p_lib))
    )
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_attend_library(TEXT) TO anon, authenticated;

-- 7. Ensure RLS policies do not block read-only access to public library metadata
--    (No destructive policy drops; only creates a read policy if RLS is already enabled
--     and you opt to query public.libraries directly with the anon key.)
--    NOTE: Keep SUPABASE_SERVICE_ROLE_KEY strictly server-side in Vercel env vars.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'libraries'
      AND c.relrowsecurity = true
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'libraries'
      AND policyname = 'eka_libraries_select_all'
  ) THEN
    CREATE POLICY eka_libraries_select_all
      ON public.libraries
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;
END
$$;
