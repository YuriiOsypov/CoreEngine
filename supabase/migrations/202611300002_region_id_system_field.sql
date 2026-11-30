-- System field region_id on full-profile objects (session context stamp / filter).

INSERT INTO public.fields (
  entity_id, api_name, label, field_type, interface,
  options, display_options, required, readonly, hidden, sort,
  is_system, is_unique, is_indexed
)
SELECT
  e.id,
  'region_id',
  'Region',
  'UUID',
  'select-dropdown-m2o',
  '{}'::jsonb,
  '{}'::jsonb,
  false,
  true,
  false,
  36,
  true,
  false,
  true
FROM public.entities e
JOIN public.fields uc
  ON uc.entity_id = e.id
 AND uc.api_name = 'user_created'
WHERE e.deleted_at IS NULL
ON CONFLICT (entity_id, api_name) DO NOTHING;

-- Typed crm_schema tables that already have user_created.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    WHERE c.table_schema = 'crm_schema'
      AND c.column_name = 'user_created'
  LOOP
    EXECUTE format(
      'ALTER TABLE crm_schema.%I ADD COLUMN IF NOT EXISTS region_id text',
      r.table_name
    );
  END LOOP;
END $$;
