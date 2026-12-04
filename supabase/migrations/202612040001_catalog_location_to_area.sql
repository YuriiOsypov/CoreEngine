-- Step 1 of Region↔Location swap: clinic catalog location → area.
-- Frees the name "location" for the partition rename in 202612040002.
-- Idempotent.

DO $$
DECLARE
  r record;
BEGIN
  -- crm_schema.location → area
  IF to_regclass('crm_schema.location') IS NOT NULL
     AND to_regclass('crm_schema.area') IS NULL THEN
    ALTER TABLE crm_schema.location RENAME TO area;
  END IF;

  -- Rename indexes that still use location table name prefix
  FOR r IN
    SELECT i.relname AS indexname
    FROM pg_class t
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_index ix ON ix.indrelid = t.oid
    JOIN pg_class i ON i.oid = ix.indexrelid
    WHERE n.nspname = 'crm_schema'
      AND t.relname = 'area'
      AND i.relname LIKE 'location\_%'
  LOOP
    EXECUTE format(
      'ALTER INDEX crm_schema.%I RENAME TO %I',
      r.indexname,
      regexp_replace(r.indexname, '^location_', 'area_')
    );
  END LOOP;

  -- service.location_id → area_id
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'crm_schema' AND table_name = 'service'
      AND column_name = 'location_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'crm_schema' AND table_name = 'service'
      AND column_name = 'area_id'
  ) THEN
    ALTER TABLE crm_schema.service RENAME COLUMN location_id TO area_id;
  END IF;

  -- appointment.location_id → area_id
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'crm_schema' AND table_name = 'appointment'
      AND column_name = 'location_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'crm_schema' AND table_name = 'appointment'
      AND column_name = 'area_id'
  ) THEN
    ALTER TABLE crm_schema.appointment RENAME COLUMN location_id TO area_id;
  END IF;

  -- Rename single-column indexes on those FKs
  IF EXISTS (
    SELECT 1 FROM pg_class i
    JOIN pg_namespace n ON n.oid = i.relnamespace
    WHERE n.nspname = 'crm_schema' AND i.relname = 'service_location_id_idx'
  ) THEN
    ALTER INDEX crm_schema.service_location_id_idx RENAME TO service_area_id_idx;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class i
    JOIN pg_namespace n ON n.oid = i.relnamespace
    WHERE n.nspname = 'crm_schema' AND i.relname = 'appointment_location_id_idx'
  ) THEN
    ALTER INDEX crm_schema.appointment_location_id_idx RENAME TO appointment_area_id_idx;
  END IF;
END $$;

-- Registry entity location → area
UPDATE public.entities
SET api_name = 'area',
    label = 'Area',
    updated_at = now()
WHERE api_name = 'location'
  AND deleted_at IS NULL;

-- Fields location_id → area_id on service / appointment
UPDATE public.fields f
SET api_name = 'area_id',
    label = 'Area',
    updated_at = now()
FROM public.entities e
WHERE f.entity_id = e.id
  AND e.api_name IN ('service', 'appointment')
  AND e.deleted_at IS NULL
  AND f.api_name = 'location_id';

-- Relations meta one_collection location → area
UPDATE public.relations r
SET meta = COALESCE(r.meta, '{}'::jsonb) || jsonb_build_object('one_collection', 'area'),
    updated_at = now()
FROM public.entities e
WHERE r.related_entity_id = e.id
  AND e.api_name = 'area'
  AND e.deleted_at IS NULL
  AND COALESCE(r.meta->>'one_collection', '') = 'location';

UPDATE public.relations r
SET meta = COALESCE(r.meta, '{}'::jsonb) || jsonb_build_object('one_collection', 'area'),
    updated_at = now()
WHERE COALESCE(r.meta->>'one_collection', '') = 'location'
  AND EXISTS (
    SELECT 1 FROM public.entities e
    WHERE e.id = r.related_entity_id AND e.api_name = 'area' AND e.deleted_at IS NULL
  );

-- app_regions.location → area (catalog pointer; partition still named regions)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_regions'
      AND column_name = 'location'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_regions'
      AND column_name = 'area'
  ) THEN
    ALTER TABLE public.app_regions RENAME COLUMN location TO area;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class i
    JOIN pg_namespace n ON n.oid = i.relnamespace
    WHERE n.nspname = 'public' AND i.relname = 'app_regions_location_idx'
  ) THEN
    ALTER INDEX public.app_regions_location_idx RENAME TO app_regions_area_idx;
  END IF;
END $$;

-- PLATFORM regions field location → area
UPDATE public.fields
SET api_name = 'area',
    label = 'Area',
    updated_at = now()
WHERE id = 'dddddddd-dddd-4ddd-8ddd-dddddddd0018'::uuid
  AND api_name = 'location';

UPDATE public.relations r
SET meta = COALESCE(r.meta, '{}'::jsonb) || jsonb_build_object('one_collection', 'area'),
    updated_at = now()
WHERE r.field_id = 'dddddddd-dddd-4ddd-8ddd-dddddddd0018'::uuid;

-- Patch seeded region Block/Compact layouts: field location → area
UPDATE public.layout_settings
SET payload = replace(
  replace(payload::text, '"field": "location"', '"field": "area"'),
  '"relatedCollection": "location"',
  '"relatedCollection": "area"'
)::jsonb,
    updated_at = now()
WHERE entity_api_name = 'regions'
  AND id IN (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003'::uuid,
    'eeeeeeee-eeee-4eee-8eee-eeeeeeee0004'::uuid
  );

-- layout_settings entity_api_name for clinic catalog table
UPDATE public.layout_settings
SET entity_api_name = 'area',
    updated_at = now()
WHERE entity_api_name = 'location';
