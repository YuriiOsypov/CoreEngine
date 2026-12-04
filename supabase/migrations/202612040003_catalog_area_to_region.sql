-- Step 3 of Region↔Location swap: catalog area → region.
-- Partition is already locations / location_id (202612040002).
-- Idempotent.

DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('crm_schema.area') IS NOT NULL
     AND to_regclass('crm_schema.region') IS NULL THEN
    ALTER TABLE crm_schema.area RENAME TO region;
  END IF;

  FOR r IN
    SELECT i.relname AS indexname
    FROM pg_class t
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_index ix ON ix.indrelid = t.oid
    JOIN pg_class i ON i.oid = ix.indexrelid
    WHERE n.nspname = 'crm_schema'
      AND t.relname = 'region'
      AND i.relname LIKE 'area\_%'
  LOOP
    EXECUTE format(
      'ALTER INDEX crm_schema.%I RENAME TO %I',
      r.indexname,
      regexp_replace(r.indexname, '^area_', 'region_')
    );
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'crm_schema' AND table_name = 'service'
      AND column_name = 'area_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'crm_schema' AND table_name = 'service'
      AND column_name = 'region_id'
  ) THEN
    ALTER TABLE crm_schema.service RENAME COLUMN area_id TO region_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'crm_schema' AND table_name = 'appointment'
      AND column_name = 'area_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'crm_schema' AND table_name = 'appointment'
      AND column_name = 'region_id'
  ) THEN
    ALTER TABLE crm_schema.appointment RENAME COLUMN area_id TO region_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class i
    JOIN pg_namespace n ON n.oid = i.relnamespace
    WHERE n.nspname = 'crm_schema' AND i.relname = 'service_area_id_idx'
  ) THEN
    ALTER INDEX crm_schema.service_area_id_idx RENAME TO service_region_id_idx;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class i
    JOIN pg_namespace n ON n.oid = i.relnamespace
    WHERE n.nspname = 'crm_schema' AND i.relname = 'appointment_area_id_idx'
  ) THEN
    ALTER INDEX crm_schema.appointment_area_id_idx RENAME TO appointment_region_id_idx;
  END IF;

  -- app_locations.area → region (catalog pointer)
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_locations'
      AND column_name = 'area'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_locations'
      AND column_name = 'region'
  ) THEN
    ALTER TABLE public.app_locations RENAME COLUMN area TO region;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class i
    JOIN pg_namespace n ON n.oid = i.relnamespace
    WHERE n.nspname = 'public' AND i.relname = 'app_locations_area_idx'
  ) THEN
    ALTER INDEX public.app_locations_area_idx RENAME TO app_locations_region_idx;
  END IF;
END $$;

UPDATE public.entities
SET api_name = 'region',
    label = 'Region',
    updated_at = now()
WHERE api_name = 'area'
  AND deleted_at IS NULL;

UPDATE public.fields f
SET api_name = 'region_id',
    label = 'Region',
    updated_at = now()
FROM public.entities e
WHERE f.entity_id = e.id
  AND e.api_name IN ('service', 'appointment')
  AND e.deleted_at IS NULL
  AND f.api_name = 'area_id';

UPDATE public.relations r
SET meta = COALESCE(r.meta, '{}'::jsonb) || jsonb_build_object('one_collection', 'region'),
    updated_at = now()
WHERE COALESCE(r.meta->>'one_collection', '') = 'area';

UPDATE public.fields
SET api_name = 'region',
    label = 'Region',
    updated_at = now()
WHERE id = 'dddddddd-dddd-4ddd-8ddd-dddddddd0018'::uuid
  AND api_name = 'area';

UPDATE public.relations r
SET meta = COALESCE(r.meta, '{}'::jsonb) || jsonb_build_object('one_collection', 'region'),
    updated_at = now()
WHERE r.field_id = 'dddddddd-dddd-4ddd-8ddd-dddddddd0018'::uuid;

UPDATE public.layout_settings
SET payload = replace(
  replace(payload::text, '"field": "area"', '"field": "region"'),
  '"relatedCollection": "area"',
  '"relatedCollection": "region"'
)::jsonb,
    updated_at = now()
WHERE entity_api_name = 'location'
  AND id IN (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003'::uuid,
    'eeeeeeee-eeee-4eee-8eee-eeeeeeee0004'::uuid
  );

UPDATE public.layout_settings
SET entity_api_name = 'region',
    updated_at = now()
WHERE entity_api_name = 'area';
