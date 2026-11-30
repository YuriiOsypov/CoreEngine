-- Region as Lookup (M2O → PLATFORM regions), same pattern as owner_id → users.

-- ---------------------------------------------------------------------------
-- PLATFORM entity: regions (backed by public.app_regions)
-- ---------------------------------------------------------------------------
INSERT INTO public.entities (
  id, api_name, label, icon, singleton, entity_group, display_template,
  backend_target, backend_config, hidden
) VALUES (
  'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
  'regions',
  'Regions',
  'map',
  false,
  'Platform',
  '{{name}}',
  'PLATFORM',
  '{"internal":true}'::jsonb,
  true
)
ON CONFLICT (api_name) DO UPDATE SET
  label = EXCLUDED.label,
  icon = EXCLUDED.icon,
  display_template = EXCLUDED.display_template,
  backend_target = EXCLUDED.backend_target,
  backend_config = EXCLUDED.backend_config,
  hidden = EXCLUDED.hidden,
  updated_at = now(),
  deleted_at = NULL;

INSERT INTO public.fields (
  id, entity_id, api_name, label, field_type, interface,
  options, display_options, required, readonly, hidden, sort,
  is_system, is_unique, is_indexed
) VALUES
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddd0010'::uuid,
    'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
    'id',
    'Id',
    'UUID',
    'input',
    '{}'::jsonb,
    '{}'::jsonb,
    false,
    true,
    true,
    0,
    true,
    true,
    false
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddd0011'::uuid,
    'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
    'name',
    'Name',
    'STRING',
    'input',
    '{}'::jsonb,
    '{}'::jsonb,
    true,
    false,
    false,
    10,
    true,
    false,
    true
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddd0012'::uuid,
    'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
    'is_active',
    'Active',
    'BOOLEAN',
    'boolean',
    '{}'::jsonb,
    '{}'::jsonb,
    false,
    false,
    false,
    20,
    true,
    false,
    false
  )
ON CONFLICT (entity_id, api_name) DO NOTHING;

-- ---------------------------------------------------------------------------
-- region_id: Lookup UI (like owner_id)
-- ---------------------------------------------------------------------------
UPDATE public.fields
SET interface = 'select-dropdown-m2o',
    updated_at = now()
WHERE api_name = 'region_id'
  AND COALESCE(interface, '') <> 'select-dropdown-m2o';

INSERT INTO public.relations (
  entity_id,
  field_id,
  kind,
  related_entity_id,
  junction_entity_id,
  meta
)
SELECT
  f.entity_id,
  f.id,
  'M2O',
  rg.id,
  NULL,
  jsonb_build_object(
    'one_collection', 'regions',
    'on_delete', 'SET NULL'
  )
FROM public.fields f
JOIN public.entities e
  ON e.id = f.entity_id
 AND e.deleted_at IS NULL
JOIN public.entities rg
  ON rg.api_name = 'regions'
 AND rg.deleted_at IS NULL
WHERE f.api_name = 'region_id'
  AND NOT EXISTS (
    SELECT 1
    FROM public.relations r
    WHERE r.field_id = f.id
  )
ON CONFLICT (field_id) DO NOTHING;

UPDATE public.relations r
SET kind = 'M2O',
    related_entity_id = rg.id,
    junction_entity_id = NULL,
    meta = COALESCE(r.meta, '{}'::jsonb) || jsonb_build_object(
      'one_collection', 'regions',
      'on_delete', COALESCE(r.meta->>'on_delete', 'SET NULL')
    ),
    updated_at = now()
FROM public.fields f
JOIN public.entities rg
  ON rg.api_name = 'regions'
 AND rg.deleted_at IS NULL
WHERE r.field_id = f.id
  AND f.api_name = 'region_id';
