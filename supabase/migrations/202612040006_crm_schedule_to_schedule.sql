-- Rename clinic objects crm_schedule* → schedule / schedule_template.
-- Typed tables, registry api_name, layouts, relations, role matrix.
-- Idempotent. Do not rewrite shipped history (20261018*).

DO $$
DECLARE
  r record;
BEGIN
  -- Tables
  IF to_regclass('crm_schema.crm_schedule_template') IS NOT NULL
     AND to_regclass('crm_schema.schedule_template') IS NULL THEN
    ALTER TABLE crm_schema.crm_schedule_template RENAME TO schedule_template;
  END IF;

  IF to_regclass('crm_schema.crm_schedule') IS NOT NULL
     AND to_regclass('crm_schema.schedule') IS NULL THEN
    ALTER TABLE crm_schema.crm_schedule RENAME TO schedule;
  END IF;

  -- Indexes prefixed with old table names
  FOR r IN
    SELECT n.nspname AS schemaname, i.relname AS indexname, t.relname AS tablename
    FROM pg_class t
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_index ix ON ix.indrelid = t.oid
    JOIN pg_class i ON i.oid = ix.indexrelid
    WHERE n.nspname = 'crm_schema'
      AND t.relname IN ('schedule', 'schedule_template')
      AND (
        i.relname LIKE 'crm_schedule\_%' ESCAPE '\'
        OR i.relname LIKE 'crm_schedule_template\_%' ESCAPE '\'
      )
  LOOP
    IF r.tablename = 'schedule_template' AND r.indexname LIKE 'crm_schedule_template_%' THEN
      EXECUTE format(
        'ALTER INDEX %I.%I RENAME TO %I',
        r.schemaname,
        r.indexname,
        regexp_replace(r.indexname, '^crm_schedule_template_', 'schedule_template_')
      );
    ELSIF r.tablename = 'schedule' AND r.indexname LIKE 'crm_schedule_%'
         AND r.indexname NOT LIKE 'crm_schedule_template_%' THEN
      EXECUTE format(
        'ALTER INDEX %I.%I RENAME TO %I',
        r.schemaname,
        r.indexname,
        regexp_replace(r.indexname, '^crm_schedule_', 'schedule_')
      );
    END IF;
  END LOOP;

  -- Constraints
  FOR r IN
    SELECT n.nspname AS schemaname, c.conname, t.relname AS tablename
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'crm_schema'
      AND t.relname IN ('schedule', 'schedule_template')
      AND (
        c.conname LIKE 'crm_schedule\_%' ESCAPE '\'
        OR c.conname LIKE 'crm_schedule_template\_%' ESCAPE '\'
      )
  LOOP
    IF r.tablename = 'schedule_template' AND r.conname LIKE 'crm_schedule_template_%' THEN
      EXECUTE format(
        'ALTER TABLE %I.%I RENAME CONSTRAINT %I TO %I',
        r.schemaname,
        r.tablename,
        r.conname,
        regexp_replace(r.conname, '^crm_schedule_template_', 'schedule_template_')
      );
    ELSIF r.tablename = 'schedule' AND r.conname LIKE 'crm_schedule_%'
         AND r.conname NOT LIKE 'crm_schedule_template_%' THEN
      EXECUTE format(
        'ALTER TABLE %I.%I RENAME CONSTRAINT %I TO %I',
        r.schemaname,
        r.tablename,
        r.conname,
        regexp_replace(r.conname, '^crm_schedule_', 'schedule_')
      );
    END IF;
  END LOOP;
END $$;

-- Registry entities (keep UUIDs)
UPDATE public.entities
SET api_name = 'schedule_template',
    label = CASE
      WHEN label IN ('Schedule template', 'Crm schedule template', 'CRM Schedule Template')
        THEN 'Schedule template'
      ELSE COALESCE(NULLIF(BTRIM(label), ''), 'Schedule template')
    END,
    updated_at = now()
WHERE api_name = 'crm_schedule_template'
  AND deleted_at IS NULL;

UPDATE public.entities
SET api_name = 'schedule',
    label = CASE
      WHEN label IN ('Schedule slot', 'Crm schedule', 'CRM Schedule', 'Schedule')
        THEN 'Schedule'
      ELSE COALESCE(NULLIF(BTRIM(label), ''), 'Schedule')
    END,
    updated_at = now()
WHERE api_name = 'crm_schedule'
  AND deleted_at IS NULL;

-- Relations meta.one_collection
UPDATE public.relations
SET meta = COALESCE(meta, '{}'::jsonb)
  || jsonb_build_object('one_collection', 'schedule_template'),
    updated_at = now()
WHERE COALESCE(meta->>'one_collection', '') = 'crm_schedule_template';

UPDATE public.relations
SET meta = COALESCE(meta, '{}'::jsonb)
  || jsonb_build_object('one_collection', 'schedule'),
    updated_at = now()
WHERE COALESCE(meta->>'one_collection', '') = 'crm_schedule';

-- Layout settings entity key + JSON payloads
UPDATE public.layout_settings
SET entity_api_name = 'schedule_template',
    payload = replace(
      replace(
        replace(payload::text, '"entity": "crm_schedule_template"', '"entity": "schedule_template"'),
        '"relatedCollection": "crm_schedule_template"',
        '"relatedCollection": "schedule_template"'
      ),
      '"collection": "crm_schedule_template"',
      '"collection": "schedule_template"'
    )::jsonb,
    updated_at = now()
WHERE entity_api_name = 'crm_schedule_template';

UPDATE public.layout_settings
SET entity_api_name = 'schedule',
    payload = replace(
      replace(
        replace(
          replace(payload::text, '"entity": "crm_schedule"', '"entity": "schedule"'),
          '"relatedCollection": "crm_schedule"',
          '"relatedCollection": "schedule"'
        ),
        '"relatedCollection": "crm_schedule_template"',
        '"relatedCollection": "schedule_template"'
      ),
      '"collection": "crm_schedule"',
      '"collection": "schedule"'
    )::jsonb,
    updated_at = now()
WHERE entity_api_name = 'crm_schedule';

UPDATE public.layout_settings
SET payload = replace(
  replace(
    replace(
      replace(payload::text, '"relatedCollection": "crm_schedule_template"', '"relatedCollection": "schedule_template"'),
      '"relatedCollection": "crm_schedule"',
      '"relatedCollection": "schedule"'
    ),
    '"collection": "crm_schedule_template"',
    '"collection": "schedule_template"'
  ),
  '"collection": "crm_schedule"',
  '"collection": "schedule"'
)::jsonb,
    updated_at = now()
WHERE payload::text LIKE '%crm_schedule%';

-- Navigation JSON (app navigation / favorites may embed collection ids)
DO $$
BEGIN
  IF to_regclass('public.navigation') IS NOT NULL THEN
    UPDATE public.navigation
    SET payload = replace(
      replace(payload::text, '"collection": "crm_schedule_template"', '"collection": "schedule_template"'),
      '"collection": "crm_schedule"',
      '"collection": "schedule"'
    )::jsonb,
        updated_at = now()
    WHERE payload::text LIKE '%crm_schedule%';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_navigation'
      AND column_name = 'payload'
  ) THEN
    EXECUTE $q$
      UPDATE public.app_navigation
      SET payload = replace(
            replace(payload::text, '"collection": "crm_schedule_template"', '"collection": "schedule_template"'),
            '"collection": "crm_schedule"',
            '"collection": "schedule"'
          )::jsonb,
          updated_at = now()
      WHERE payload::text LIKE '%crm_schedule%'
    $q$;
  END IF;
END $$;

UPDATE public.role_permissions
SET entity_api_name = 'schedule_template'
WHERE entity_api_name = 'crm_schedule_template';

UPDATE public.role_permissions
SET entity_api_name = 'schedule'
WHERE entity_api_name = 'crm_schedule';

-- JSONB business_records envelope (legacy storage; table may be absent)
DO $$
BEGIN
  IF to_regclass('public.business_records') IS NOT NULL THEN
    EXECUTE $q$
      UPDATE public.business_records
      SET entity_api_name = 'schedule_template',
          updated_at = now()
      WHERE entity_api_name = 'crm_schedule_template'
    $q$;
    EXECUTE $q$
      UPDATE public.business_records
      SET entity_api_name = 'schedule',
          updated_at = now()
      WHERE entity_api_name = 'crm_schedule'
    $q$;
  END IF;
END $$;
