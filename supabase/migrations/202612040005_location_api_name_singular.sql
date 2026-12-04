-- PLATFORM partition entity api_name: locations → location (singular).
-- Safe when 202612040002 already wrote api_name = location.

UPDATE public.entities
SET api_name = 'location',
    label = 'Location',
    updated_at = now()
WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccc0007'
  AND deleted_at IS NULL
  AND api_name IN ('locations', 'regions');

UPDATE public.relations
SET meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('one_collection', 'location'),
    updated_at = now()
WHERE COALESCE(meta->>'one_collection', '') IN ('locations', 'regions');

UPDATE public.layout_settings
SET entity_api_name = 'location',
    updated_at = now()
WHERE entity_api_name IN ('locations', 'regions');

UPDATE public.layout_settings
SET payload = replace(
  replace(
    replace(payload::text, '"relatedCollection": "locations"', '"relatedCollection": "location"'),
    '"entity": "locations"',
    '"entity": "location"'
  ),
  '"collection": "locations"',
  '"collection": "location"'
)::jsonb,
    updated_at = now()
WHERE payload::text LIKE '%"locations"%';

UPDATE public.role_permissions
SET entity_api_name = 'location'
WHERE entity_api_name IN ('locations', 'regions');
