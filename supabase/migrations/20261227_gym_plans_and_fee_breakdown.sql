-- ============================================================================
-- Migration: Ekā Gym Plan Builder ("Make Your Own Plan") & Receipt Fee Breakdown
-- File: supabase/migrations/20261227_gym_plans_and_fee_breakdown.sql
--
-- Safe & Idempotent:
--   • Uses CREATE TABLE IF NOT EXISTS / ALTER TABLE ... ADD COLUMN IF NOT EXISTS
--   • Does NOT modify or delete any Library tables, students, seats, shifts, or attendance logs
--   • Low-egress composite index on (venue_id, is_active, created_at)
-- ============================================================================

-- 1. Create public.gym_plans table (Gym Mode only, linked by venue_id -> libraries.id)
CREATE TABLE IF NOT EXISTS public.gym_plans (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General Access',
  duration_days INTEGER NOT NULL DEFAULT 30,
  bonus_days INTEGER NOT NULL DEFAULT 0,
  total_sessions INTEGER,
  registration_fee INTEGER NOT NULL DEFAULT 0,
  registration_new_only BOOLEAN NOT NULL DEFAULT true,
  plan_fee INTEGER NOT NULL DEFAULT 0,
  addon_fee INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Ensure safe CHECK constraints on public.gym_plans (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'gym_plans_category_check'
      AND conrelid = 'public.gym_plans'::regclass
  ) THEN
    ALTER TABLE public.gym_plans
      ADD CONSTRAINT gym_plans_category_check
      CHECK (
        category IN (
          'General Access',
          'Personal Training (PT)',
          'Combo (General + PT)',
          'Strength Only',
          'Cardio Only'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'gym_plans_duration_positive_check'
      AND conrelid = 'public.gym_plans'::regclass
  ) THEN
    ALTER TABLE public.gym_plans
      ADD CONSTRAINT gym_plans_duration_positive_check
      CHECK (duration_days > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'gym_plans_nonnegative_amounts_check'
      AND conrelid = 'public.gym_plans'::regclass
  ) THEN
    ALTER TABLE public.gym_plans
      ADD CONSTRAINT gym_plans_nonnegative_amounts_check
      CHECK (
        bonus_days >= 0
        AND registration_fee >= 0
        AND plan_fee >= 0
        AND addon_fee >= 0
        AND (total_sessions IS NULL OR total_sessions >= 0)
      );
  END IF;
END
$$;

-- 3. Optional FK to public.libraries(id) if not already added
DO $$
BEGIN
  IF to_regclass('public.libraries') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM pg_constraint
       WHERE conname = 'gym_plans_venue_id_fkey'
         AND conrelid = 'public.gym_plans'::regclass
     ) THEN
    ALTER TABLE public.gym_plans
      ADD CONSTRAINT gym_plans_venue_id_fkey
      FOREIGN KEY (venue_id) REFERENCES public.libraries(id) ON DELETE CASCADE;
  END IF;
END
$$;

-- 4. Index for fast venue-scoped low-egress reads
CREATE INDEX IF NOT EXISTS idx_gym_plans_venue_active
  ON public.gym_plans (venue_id, is_active, created_at);

-- 5. Grants & RLS policy matching existing Ekā Supabase setup
GRANT ALL ON TABLE public.gym_plans TO anon, authenticated;
ALTER TABLE public.gym_plans ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'gym_plans'
      AND policyname = 'Allow public all access on gym_plans'
  ) THEN
    CREATE POLICY "Allow public all access on gym_plans"
      ON public.gym_plans
      FOR ALL
      TO anon, authenticated
      USING (true)
      WITH CHECK (true);
  END IF;
END
$$;

-- 6. Safely add itemized Gym fee breakdown columns to public.fee_payments (if table exists)
DO $$
BEGIN
  IF to_regclass('public.fee_payments') IS NOT NULL THEN
    ALTER TABLE public.fee_payments
      ADD COLUMN IF NOT EXISTS registration_fee INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS plan_fee INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS addon_fee INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS bonus_days INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_sessions INTEGER,
      ADD COLUMN IF NOT EXISTS plan_name TEXT;
  END IF;
END
$$;
