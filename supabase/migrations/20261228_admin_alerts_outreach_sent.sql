-- ============================================================================
-- Migration: Ekā Admin Alerts Manual WhatsApp Outreach Tracking
-- File: supabase/migrations/20261228_admin_alerts_outreach_sent.sql
--
-- Safe & Idempotent:
--   • Uses ALTER TABLE ... ADD COLUMN IF NOT EXISTS
--   • Uses CREATE INDEX IF NOT EXISTS for fast IST date-window reads
--   • Zero impact on existing Library or Gym student/member records
-- ============================================================================

-- 1. Add optional outreach tracking & renewal date columns on public.students
DO $$
BEGIN
  IF to_regclass('public.students') IS NOT NULL THEN
    ALTER TABLE public.students
      ADD COLUMN IF NOT EXISTS admission_wa_sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS renewal_wa_sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS last_renewed_at DATE;
  END IF;
END
$$;

-- 2. Low-egress indexes for Admin Alerts IST window filtering
DO $$
BEGIN
  IF to_regclass('public.students') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_students_created_at_active
      ON public.students (created_at DESC)
      WHERE is_active = true;

    CREATE INDEX IF NOT EXISTS idx_students_last_renewed_at
      ON public.students (last_renewed_at DESC)
      WHERE last_renewed_at IS NOT NULL;
  END IF;
END
$$;
