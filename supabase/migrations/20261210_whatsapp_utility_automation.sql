-- ============================================================================
-- Ekā WhatsApp Cloud API Utility Automation Schema
-- Table: public.whatsapp_logs + Query Indexes + RLS + Realtime
-- Note: public.libraries.id and public.students.id are TEXT primary keys.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.whatsapp_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  library_id TEXT NOT NULL,
  member_id TEXT,
  phone TEXT NOT NULL,
  template_name TEXT NOT NULL CHECK (
    template_name IN (
      'eka_admission_welcome',
      'eka_fee_renewal',
      'eka_expiry_reminder',
      'eka_schedule_notice',
      'eka_timing_update'
    )
  ),
  event_type TEXT NOT NULL CHECK (
    event_type IN ('admission', 'renewal', 'expiry', 'broadcast')
  ),
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  meta_message_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_logs_library_created
  ON public.whatsapp_logs (library_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_logs_member
  ON public.whatsapp_logs (member_id);

CREATE INDEX IF NOT EXISTS idx_whatsapp_logs_event_status_created
  ON public.whatsapp_logs (event_type, status, created_at DESC);

-- Speed up daily IST expiry check queries on public.students
CREATE INDEX IF NOT EXISTS idx_students_subscription_end_active
  ON public.students (subscription_end)
  WHERE is_active = true;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON TABLE public.whatsapp_logs TO anon, authenticated;
GRANT ALL ON TABLE public.whatsapp_logs TO service_role;

ALTER TABLE public.whatsapp_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read access on whatsapp_logs" ON public.whatsapp_logs;
CREATE POLICY "Allow read access on whatsapp_logs"
  ON public.whatsapp_logs
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "Service role full access on whatsapp_logs" ON public.whatsapp_logs;
CREATE POLICY "Service role full access on whatsapp_logs"
  ON public.whatsapp_logs
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.whatsapp_logs;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
