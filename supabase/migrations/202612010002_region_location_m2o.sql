-- Region → Location (M2O). Each operational region (clinic site) points at a
-- catalog Location used by ScheduleEngine public booking.

ALTER TABLE public.app_regions
  ADD COLUMN IF NOT EXISTS location uuid;

CREATE INDEX IF NOT EXISTS app_regions_location_idx
  ON public.app_regions (location)
  WHERE location IS NOT NULL;

-- Registry field (idempotent if Object Manager already created it)
INSERT INTO public.fields (
  id, entity_id, api_name, label, field_type, interface,
  options, display_options, required, readonly, hidden, sort,
  is_system, is_unique, is_indexed
) VALUES (
  'dddddddd-dddd-4ddd-8ddd-dddddddd0018'::uuid,
  'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
  'location',
  'Location',
  'UUID',
  'select-dropdown-m2o',
  '{}'::jsonb,
  '{}'::jsonb,
  false,
  false,
  false,
  25,
  true,
  false,
  true
)
ON CONFLICT (entity_id, api_name) DO UPDATE SET
  label = EXCLUDED.label,
  field_type = EXCLUDED.field_type,
  interface = EXCLUDED.interface,
  sort = EXCLUDED.sort,
  is_system = true,
  is_indexed = true,
  updated_at = now();

-- M2O relation → clinic `location` entity (created by pack / Object Manager)
INSERT INTO public.relations (
  entity_id, field_id, kind, related_entity_id, meta
)
SELECT
  f.entity_id,
  f.id,
  'M2O',
  loc.id,
  jsonb_build_object(
    'one_collection', 'location',
    'on_delete', 'SET NULL'
  )
FROM public.fields f
JOIN public.entities loc ON loc.api_name = 'location' AND loc.deleted_at IS NULL
WHERE f.entity_id = 'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid
  AND f.api_name = 'location'
ON CONFLICT (field_id) DO UPDATE SET
  kind = EXCLUDED.kind,
  related_entity_id = EXCLUDED.related_entity_id,
  meta = EXCLUDED.meta,
  updated_at = now();

-- ---------------------------------------------------------------------------
-- Ensure Region Block + Compact layouts expose Location (idempotent)
-- ---------------------------------------------------------------------------
UPDATE public.layout_settings
SET payload = jsonb_set(
  payload,
  '{sections,0,groups,0,fields}',
  (
    SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
    FROM (
      SELECT elem
      FROM jsonb_array_elements(
        COALESCE(payload #> '{sections,0,groups,0,fields}', '[]'::jsonb)
      ) AS t(elem)
      WHERE elem->>'field' IS DISTINCT FROM 'location'
      UNION ALL
      SELECT jsonb_build_object(
        'id', 'field_location',
        'field', 'location',
        'label', 'Location',
        'component', 'AutoComplete',
        'relatedCollection', 'location',
        'span', 6
      )
    ) patched
  ),
  true
),
updated_at = now()
WHERE id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003'::uuid
  AND entity_api_name = 'regions';

UPDATE public.layout_settings
SET payload = jsonb_set(
  jsonb_set(
    payload,
    '{fields}',
    (
      SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
      FROM (
        SELECT elem
        FROM jsonb_array_elements(COALESCE(payload #> '{fields}', '[]'::jsonb)) AS t(elem)
        WHERE elem->>'field' IS DISTINCT FROM 'location'
        UNION ALL
        SELECT jsonb_build_object(
          'id', 'field_location',
          'field', 'location',
          'label', 'Location',
          'component', 'AutoComplete',
          'relatedCollection', 'location'
        )
      ) patched
    ),
    true
  ),
  '{sections,0,groups,0,fields}',
  (
    SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
    FROM (
      SELECT elem
      FROM jsonb_array_elements(
        COALESCE(payload #> '{sections,0,groups,0,fields}', '[]'::jsonb)
      ) AS t(elem)
      WHERE elem->>'field' IS DISTINCT FROM 'location'
      UNION ALL
      SELECT jsonb_build_object(
        'id', 'field_location',
        'field', 'location',
        'label', 'Location',
        'component', 'AutoComplete',
        'relatedCollection', 'location'
      )
    ) patched
  ),
  true
),
updated_at = now()
WHERE id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0004'::uuid
  AND entity_api_name = 'regions';
