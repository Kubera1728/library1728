-- ============================================================================
-- Ekā Daily Membership Expiry Check Cron Job (09:00 AM IST = 03:30 UTC)
-- Uses pg_cron + pg_net to invoke the `daily-expiry-check` Edge Function.
--
-- Prerequisite (run once in Supabase SQL Editor to store secrets in Vault):
--   SELECT vault.create_secret('https://<PROJECT_REF>.supabase.co', 'project_url');
--   SELECT vault.create_secret('<YOUR_SUPABASE_SERVICE_ROLE_KEY>', 'service_role_key');
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.invoke_eka_daily_expiry_check()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_project_url TEXT;
  v_service_role_key TEXT;
BEGIN
  SELECT decrypted_secret INTO v_project_url
  FROM vault.decrypted_secrets
  WHERE name = 'project_url'
  LIMIT 1;

  SELECT decrypted_secret INTO v_service_role_key
  FROM vault.decrypted_secrets
  WHERE name = 'service_role_key'
  LIMIT 1;

  IF v_project_url IS NULL OR v_project_url = '' THEN
    v_project_url := current_setting('app.settings.supabase_url', true);
  END IF;

  IF v_service_role_key IS NULL OR v_service_role_key = '' THEN
    v_service_role_key := current_setting('app.settings.service_role_key', true);
  END IF;

  IF v_project_url IS NULL OR v_project_url = '' OR v_service_role_key IS NULL OR v_service_role_key = '' THEN
    RAISE NOTICE 'Skipping daily-expiry-check: Vault secrets project_url / service_role_key are not configured.';
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := rtrim(v_project_url, '/') || '/functions/v1/daily-expiry-check',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_service_role_key
    ),
    body := jsonb_build_object('source', 'pg_cron', 'timezone', 'Asia/Kolkata')
  );
END;
$$;

DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  SELECT jobid INTO v_job_id
  FROM cron.job
  WHERE jobname = 'eka-daily-expiry-check-ist'
  LIMIT 1;

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;

  -- Runs every day at 03:30 UTC (09:00 AM IST)
  PERFORM cron.schedule(
    'eka-daily-expiry-check-ist',
    '30 3 * * *',
    'SELECT public.invoke_eka_daily_expiry_check();'
  );
END $$;
