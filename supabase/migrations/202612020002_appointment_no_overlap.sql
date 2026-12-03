-- Prevent double-booking the same practitioner across booking API and UI.
-- Requires btree_gist for equality on text practitioner_id alongside tstzrange.
-- Partial: soft-deleted and canceled rows do not block the slot.
-- Local Supabase-style Postgres often demotes `postgres` (not superuser); CREATE
-- EXTENSION needs supabase_admin — see docs/upgrading.md / docs/hasura notes.

DO $ext$
BEGIN
  CREATE EXTENSION IF NOT EXISTS btree_gist;
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
  WHEN OTHERS THEN
    -- e.g. SQLSTATE 42501 "permission denied for language c"
    IF SQLSTATE = '42501' THEN
      NULL;
    ELSE
      RAISE;
    END IF;
END
$ext$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') THEN
    RAISE EXCEPTION
      'appointment_no_overlap: extension btree_gist missing — create it as a superuser (local: psql -U supabase_admin -c "CREATE EXTENSION IF NOT EXISTS btree_gist"), then re-run registry:migrate';
  END IF;

  IF to_regclass('crm_schema.appointment') IS NULL THEN
    RAISE NOTICE 'appointment_no_overlap: crm_schema.appointment missing — skip';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'crm_schema'
      AND table_name = 'appointment'
      AND column_name IN ('practitioner_id', 'starts_at', 'ends_at')
    HAVING COUNT(*) = 3
  ) THEN
    RAISE NOTICE 'appointment_no_overlap: required columns missing — skip';
    RETURN;
  END IF;

  -- Drop soft conflicts first only if we can add the constraint later.
  BEGIN
    ALTER TABLE crm_schema.appointment
      ADD CONSTRAINT appointment_practitioner_no_overlap
      EXCLUDE USING gist (
        practitioner_id WITH =,
        tstzrange(starts_at, ends_at, '[)') WITH &&
      )
      WHERE (
        COALESCE(is_deleted, false) = false
        AND COALESCE(status, '') NOT IN ('canceled', 'cancelled')
        AND practitioner_id IS NOT NULL
        AND starts_at IS NOT NULL
        AND ends_at IS NOT NULL
      );
  EXCEPTION
    WHEN duplicate_object THEN
      NULL; -- already applied
    WHEN exclusion_violation THEN
      RAISE EXCEPTION
        'appointment_no_overlap: existing overlapping non-canceled appointments — dedupe then re-run migrate';
    WHEN unique_violation THEN
      RAISE EXCEPTION
        'appointment_no_overlap: existing overlapping non-canceled appointments — dedupe then re-run migrate';
  END;
END $$;
