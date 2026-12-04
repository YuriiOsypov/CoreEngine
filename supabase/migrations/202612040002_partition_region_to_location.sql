-- Step 2 of Region↔Location swap: partition regions → locations.
-- Catalog is still "area" (renamed to region in 202612040003).
-- Idempotent. Ops: exclusive locks while renaming indexes on large tables.

-- ---------------------------------------------------------------------------
-- public.app_regions → app_locations
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.app_regions') IS NOT NULL
     AND to_regclass('public.app_locations') IS NULL THEN
    ALTER TABLE public.app_regions RENAME TO app_locations;
  END IF;
END $$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT i.relname AS indexname
    FROM pg_class i
    JOIN pg_namespace n ON n.oid = i.relnamespace
    WHERE n.nspname = 'public'
      AND i.relname LIKE 'app_regions\_%'
  LOOP
    EXECUTE format(
      'ALTER INDEX public.%I RENAME TO %I',
      r.indexname,
      regexp_replace(r.indexname, '^app_regions_', 'app_locations_')
    );
  END LOOP;
END $$;

-- app_users.region_id → location_id, access_all_regions → access_all_locations
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_users'
      AND column_name = 'region_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_users'
      AND column_name = 'location_id'
  ) THEN
    ALTER TABLE public.app_users RENAME COLUMN region_id TO location_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_users'
      AND column_name = 'access_all_regions'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_users'
      AND column_name = 'access_all_locations'
  ) THEN
    ALTER TABLE public.app_users RENAME COLUMN access_all_regions TO access_all_locations;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class i
    JOIN pg_namespace n ON n.oid = i.relnamespace
    WHERE n.nspname = 'public' AND i.relname = 'app_users_region_id_idx'
  ) THEN
    ALTER INDEX public.app_users_region_id_idx RENAME TO app_users_location_id_idx;
  END IF;
END $$;

COMMENT ON COLUMN public.app_users.access_all_locations IS
  'Explicit grant to skip location stamp/filter. Not implied by admin. Audited on change.';

-- ---------------------------------------------------------------------------
-- crm_schema.*.region_id → location_id
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  old_idx text;
  new_idx text;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    WHERE c.table_schema = 'crm_schema'
      AND c.column_name = 'region_id'
  LOOP
    -- Skip if already renamed
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'crm_schema'
        AND table_name = r.table_name
        AND column_name = 'location_id'
    ) THEN
      CONTINUE;
    END IF;

    EXECUTE format(
      'ALTER TABLE crm_schema.%I RENAME COLUMN region_id TO location_id',
      r.table_name
    );

    -- Standalone region_id index
    old_idx := r.table_name || '_region_id_idx';
    new_idx := r.table_name || '_location_id_idx';
    IF EXISTS (
      SELECT 1 FROM pg_class i
      JOIN pg_namespace n ON n.oid = i.relnamespace
      WHERE n.nspname = 'crm_schema' AND i.relname = old_idx
    ) THEN
      EXECUTE format('ALTER INDEX crm_schema.%I RENAME TO %I', old_idx, new_idx);
    END IF;
  END LOOP;

  -- Rename _rgn_* composite indexes → _loc_*
  FOR r IN
    SELECT i.relname AS indexname
    FROM pg_class i
    JOIN pg_namespace n ON n.oid = i.relnamespace
    WHERE n.nspname = 'crm_schema'
      AND i.relname LIKE '%\_rgn\_%'
  LOOP
    EXECUTE format(
      'ALTER INDEX crm_schema.%I RENAME TO %I',
      r.indexname,
      replace(r.indexname, '_rgn_', '_loc_')
    );
  END LOOP;
END $$;

-- Unique indexes: rebuild leading column name region_id → location_id in definition
-- (indexes already lead with the column; renaming the column updates them in PG.
--  No DROP/CREATE needed for simple column renames.)

-- business_records JSON key
DO $$
BEGIN
  IF to_regclass('public.business_records') IS NOT NULL THEN
    UPDATE public.business_records
       SET data = (data - 'region_id') || jsonb_build_object('location_id', data->>'region_id')
     WHERE data ? 'region_id'
       AND NOT (data ? 'location_id');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Registry: entity regions → locations; field region_id → location_id
-- ---------------------------------------------------------------------------
UPDATE public.entities
SET api_name = 'location',
    label = 'Location',
    updated_at = now()
WHERE api_name = 'regions'
  AND deleted_at IS NULL;

UPDATE public.fields
SET api_name = 'location_id',
    label = 'Location',
    updated_at = now()
WHERE api_name = 'region_id';

-- Relations meta one_collection regions → location
UPDATE public.relations
SET meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('one_collection', 'location'),
    updated_at = now()
WHERE COALESCE(meta->>'one_collection', '') = 'regions';

-- layout_settings for partition entity
UPDATE public.layout_settings
SET entity_api_name = 'location',
    payload = replace(
      replace(
        replace(payload::text, '"entity": "regions"', '"entity": "location"'),
        '"relatedCollection": "regions"',
        '"relatedCollection": "location"'
      ),
      '"field": "region_id"',
      '"field": "location_id"'
    )::jsonb,
    updated_at = now()
WHERE entity_api_name = 'regions';

-- Any other layouts still referencing region_id / regions collection
UPDATE public.layout_settings
SET payload = replace(
  replace(
    replace(payload::text, '"relatedCollection": "regions"', '"relatedCollection": "location"'),
    '"field": "region_id"',
    '"field": "location_id"'
  ),
  '"field":"region_id"',
  '"field":"location_id"'
)::jsonb,
    updated_at = now()
WHERE payload::text LIKE '%region_id%'
   OR payload::text LIKE '%"regions"%';

-- backend_config.shareAcrossRegions → shareAcrossLocations on entities
UPDATE public.entities
SET backend_config =
      (COALESCE(backend_config, '{}'::jsonb) - 'shareAcrossRegions' - 'share_across_regions' - 'sharedAcrossRegions')
      || jsonb_build_object(
           'shareAcrossLocations',
           COALESCE(
             backend_config->'shareAcrossRegions',
             backend_config->'share_across_regions',
             backend_config->'sharedAcrossRegions',
             'false'::jsonb
           )
         ),
    updated_at = now()
WHERE deleted_at IS NULL
  AND (
    backend_config ? 'shareAcrossRegions'
    OR backend_config ? 'share_across_regions'
    OR backend_config ? 'sharedAcrossRegions'
  );

UPDATE public.role_permissions
SET entity_api_name = 'location'
WHERE entity_api_name = 'regions';
