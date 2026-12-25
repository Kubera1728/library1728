-- Migration: Single Library QR Attendance Portal (/attend) & Low-Egress Indexes
-- Date: 2026-12-24
-- Notes:
--   - Uses existing column names in Ekā: attendance_logs(date, check_in_time, check_out_time).
--   - If your deployed table uses attendance_date / checked_out_at, map those column names in your view/query.
--   - No WhatsApp automation / broadcast queue tables are added.

ALTER TABLE public.libraries
  ADD COLUMN IF NOT EXISTS slug TEXT,
  ADD COLUMN IF NOT EXISTS qr_code TEXT,
  ADD COLUMN IF NOT EXISTS attendance_code TEXT,
  ADD COLUMN IF NOT EXISTS attendance_passcode_hash TEXT,
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS geofence_radius_m INTEGER;

-- Ensure optional URL slugs and qr_code values are unique case-insensitively when set
CREATE UNIQUE INDEX IF NOT EXISTS idx_libraries_unique_slug
  ON public.libraries (lower(trim(slug)))
  WHERE slug IS NOT NULL AND length(trim(slug)) > 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_libraries_unique_qr_code
  ON public.libraries (lower(trim(qr_code)))
  WHERE qr_code IS NOT NULL AND length(trim(qr_code)) > 0;

-- Low-egress lookup indexes for live daily IST attendance queries
CREATE INDEX IF NOT EXISTS idx_attendance_logs_lib_date
  ON public.attendance_logs (library_id, date);

-- Fast check for an open session today (check_out_time IS NULL)
CREATE INDEX IF NOT EXISTS idx_attendance_logs_open_session
  ON public.attendance_logs (library_id, student_id, date)
  WHERE check_out_time IS NULL AND status = 'checked_in';
