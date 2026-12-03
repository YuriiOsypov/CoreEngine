-- Refuse appointments where ends_at <= starts_at (tstzrange / EXCLUDE would
-- raise a data exception). Idempotent; skips when appointment table is absent.

DO $$
BEGIN
  IF to_regclass('crm_schema.appointment') IS NULL THEN
    RAISE NOTICE 'appointment_ends_after_starts: crm_schema.appointment missing — skip';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'crm_schema'
      AND table_name = 'appointment'
      AND column_name IN ('starts_at', 'ends_at')
    HAVING COUNT(*) = 2
  ) THEN
    RAISE NOTICE 'appointment_ends_after_starts: required columns missing — skip';
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM crm_schema.appointment
    WHERE starts_at IS NOT NULL
      AND ends_at IS NOT NULL
      AND ends_at <= starts_at
  ) THEN
    RAISE EXCEPTION
      'appointment_ends_after_starts: rows with ends_at <= starts_at — fix those appointments then re-run registry:migrate';
  END IF;

  BEGIN
    ALTER TABLE crm_schema.appointment
      ADD CONSTRAINT appointment_ends_after_starts
      CHECK (
        starts_at IS NULL
        OR ends_at IS NULL
        OR ends_at > starts_at
      );
  EXCEPTION
    WHEN duplicate_object THEN
      NULL;
  END;
END $$;
