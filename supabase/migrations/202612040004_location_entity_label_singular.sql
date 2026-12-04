-- Singular api_name + label for PLATFORM location entity.
-- Idempotent for DBs that already ran an earlier locations/Locations rename.

UPDATE public.entities
SET api_name = 'location',
    label = 'Location',
    updated_at = now()
WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccc0007'
  AND deleted_at IS NULL
  AND (
    api_name IS DISTINCT FROM 'location'
    OR label IS DISTINCT FROM 'Location'
  );

UPDATE public.relations
SET meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('one_collection', 'location'),
    updated_at = now()
WHERE COALESCE(meta->>'one_collection', '') IN ('locations', 'regions');

UPDATE public.layout_settings
SET entity_api_name = 'location',
    payload = replace(
      replace(payload::text, '"relatedCollection": "locations"', '"relatedCollection": "location"'),
      '"entity": "locations"',
      '"entity": "location"'
    )::jsonb,
    updated_at = now()
WHERE entity_api_name IN ('locations', 'regions')
   OR payload::text LIKE '%"locations"%';
