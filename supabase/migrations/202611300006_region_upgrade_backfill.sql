-- Upgrade path for Regions fail-closed:
-- 1) Ensure a seeded "Default" region exists.
-- 2) Backfill NULL crm_schema / business_records region_id → Default
--    (scoped users otherwise see zero legacy rows).
-- 3) Assign home region Default to users with neither region_id nor
--    access_all_regions.
-- 4) Grant access_all_regions to every existing platform-admin role user
--    (permanent until cleared in Setup → Users). Review after migrate —
--    see docs/upgrading.md.

-- Seed Default region (idempotent by lower(name)).
INSERT INTO public.app_regions (id, name, is_active, updated_at)
SELECT gen_random_uuid(), 'Default', true, now()
WHERE NOT EXISTS (
  SELECT 1 FROM public.app_regions WHERE lower(name) = 'default'
);

DO $$
DECLARE
  default_region_id uuid;
  default_region_text text;
  tbl record;
  updated_count bigint;
BEGIN
  SELECT id
  INTO default_region_id
  FROM public.app_regions
  WHERE lower(name) = 'default'
  ORDER BY updated_at ASC
  LIMIT 1;

  IF default_region_id IS NULL THEN
    SELECT id
    INTO default_region_id
    FROM public.app_regions
    WHERE is_active = true
    ORDER BY updated_at ASC
    LIMIT 1;
  END IF;

  IF default_region_id IS NULL THEN
    RAISE EXCEPTION
      'region upgrade backfill requires at least one app_regions row';
  END IF;

  default_region_text := default_region_id::text;

  -- Typed / promoted crm_schema.region_id columns.
  FOR tbl IN
    SELECT c.table_name
    FROM information_schema.columns c
    WHERE c.table_schema = 'crm_schema'
      AND c.column_name = 'region_id'
  LOOP
    EXECUTE format(
      'UPDATE crm_schema.%I
          SET region_id = %L
        WHERE region_id IS NULL
           OR BTRIM(region_id) = ''''',
      tbl.table_name,
      default_region_text
    );
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count > 0 THEN
      RAISE NOTICE 'region backfill: crm_schema.% updated % row(s)',
        tbl.table_name, updated_count;
    END IF;
  END LOOP;

  -- Legacy / opt-in JSONB storage.
  IF to_regclass('public.business_records') IS NOT NULL THEN
    UPDATE public.business_records
       SET data = data || jsonb_build_object('region_id', default_region_text)
     WHERE NOT (data ? 'region_id')
        OR NULLIF(BTRIM(data->>'region_id'), '') IS NULL;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count > 0 THEN
      RAISE NOTICE 'region backfill: business_records updated % row(s)',
        updated_count;
    END IF;
  END IF;

  -- Users with no home region and no all-regions grant → Default home.
  UPDATE public.app_users u
     SET region_id = default_region_id,
         updated_at = now()
   WHERE u.region_id IS NULL
     AND COALESCE(u.access_all_regions, false) = false;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count > 0 THEN
    RAISE NOTICE 'region backfill: assigned Default home region to % user(s)',
      updated_count;
  END IF;

  -- Platform admins: explicit all-regions so Setup / cross-site reports work
  -- after operators add more regions (still audited via Setup when changed later).
  -- Alias must not reuse a PL/pgSQL record name from the FOR loop above.
  UPDATE public.app_users u
     SET access_all_regions = true,
         updated_at = now()
    FROM public.app_roles ar
   WHERE u.role_id = ar.id
     AND ar.is_admin = true
     AND COALESCE(u.access_all_regions, false) = false;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count > 0 THEN
    RAISE NOTICE 'region backfill: granted access_all_regions to % admin user(s)',
      updated_count;
  END IF;
END $$;
