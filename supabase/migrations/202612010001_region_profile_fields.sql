-- Region profile: Address / Logo / Phone / Email / Note on public.app_regions,
-- registry fields for PLATFORM `regions`, and default Block / Compact / Page
-- layouts so region records open on the layout-driven record page.

ALTER TABLE public.app_regions
  ADD COLUMN IF NOT EXISTS address jsonb,
  ADD COLUMN IF NOT EXISTS logo uuid REFERENCES public.files (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS note text;

-- Visible like users / roles so Object Manager can edit region layouts.
UPDATE public.entities
SET hidden = false,
    updated_at = now()
WHERE api_name = 'regions'
  AND hidden = true;

-- ---------------------------------------------------------------------------
-- Registry fields
-- ---------------------------------------------------------------------------
INSERT INTO public.fields (
  id, entity_id, api_name, label, field_type, interface,
  options, display_options, required, readonly, hidden, sort,
  is_system, is_unique, is_indexed
) VALUES
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddd0013'::uuid,
    'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
    'address',
    'Address',
    'JSON',
    'address',
    '{}'::jsonb,
    '{}'::jsonb,
    false,
    false,
    false,
    30,
    true,
    false,
    false
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddd0014'::uuid,
    'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
    'logo',
    'Logo',
    'UUID',
    'file-image',
    jsonb_build_object(
      'files', jsonb_build_object(
        'columns', '[]'::jsonb,
        'display', 'thumbnail',
        'multiple', false,
        'allowedMimeTypes', jsonb_build_array('image/')
      )
    ),
    '{}'::jsonb,
    false,
    false,
    false,
    40,
    true,
    false,
    false
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddd0015'::uuid,
    'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
    'phone',
    'Phone',
    'STRING',
    'input',
    '{}'::jsonb,
    '{}'::jsonb,
    false,
    false,
    false,
    50,
    true,
    false,
    false
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddd0016'::uuid,
    'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
    'email',
    'Email',
    'STRING',
    'input',
    '{}'::jsonb,
    '{}'::jsonb,
    false,
    false,
    false,
    60,
    true,
    false,
    false
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddd0017'::uuid,
    'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
    'note',
    'Note',
    'STRING',
    'textarea',
    '{}'::jsonb,
    '{}'::jsonb,
    false,
    false,
    false,
    70,
    true,
    false,
    false
  )
ON CONFLICT (entity_id, api_name) DO UPDATE SET
  label = EXCLUDED.label,
  field_type = EXCLUDED.field_type,
  interface = EXCLUDED.interface,
  options = EXCLUDED.options,
  sort = EXCLUDED.sort,
  is_system = EXCLUDED.is_system,
  updated_at = now();

-- logo → files (metadata; physical FK on app_regions.logo above)
INSERT INTO public.relations (
  entity_id, field_id, kind, related_entity_id, meta
)
SELECT
  f.entity_id,
  f.id,
  'M2O',
  'cccccccc-cccc-4ccc-8ccc-cccccccc0004'::uuid,
  '{"one_collection":"files","on_delete":"SET NULL"}'::jsonb
FROM public.fields f
WHERE f.entity_id = 'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid
  AND f.api_name = 'logo'
ON CONFLICT (field_id) DO UPDATE SET
  kind = EXCLUDED.kind,
  related_entity_id = EXCLUDED.related_entity_id,
  meta = EXCLUDED.meta,
  updated_at = now();

-- ---------------------------------------------------------------------------
-- Default Block Layout (entity / full)
-- ---------------------------------------------------------------------------
INSERT INTO public.layout_settings (
  id, entity_api_name, group_key, sub_group, role_id, payload
)
VALUES (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003'::uuid,
  'regions',
  'entity',
  'full',
  NULL,
  jsonb_build_object(
    'name', 'Region',
    'entity', 'regions',
    'version', 1,
    'actions', '[]'::jsonb,
    'systemInfo', jsonb_build_object('enabled', false, 'collapsed', true),
    'sections', jsonb_build_array(
      jsonb_build_object(
        'id', 'main',
        'title', 'Region',
        'columns', 12,
        'groups', jsonb_build_array(
          jsonb_build_object(
            'id', 'group_general',
            'title', 'General',
            'collapsed', false,
            'inlineLabels', false,
            'fields', jsonb_build_array(
              jsonb_build_object(
                'id', 'field_name',
                'field', 'name',
                'label', 'Name',
                'component', 'InputText',
                'span', 6
              ),
              jsonb_build_object(
                'id', 'field_is_active',
                'field', 'is_active',
                'label', 'Active',
                'component', 'ToggleSwitch',
                'span', 6
              ),
              jsonb_build_object(
                'id', 'field_location',
                'field', 'location',
                'label', 'Location',
                'component', 'AutoComplete',
                'relatedCollection', 'location',
                'span', 6
              ),
              jsonb_build_object(
                'id', 'field_logo',
                'field', 'logo',
                'label', 'Logo',
                'component', 'Files',
                'relatedCollection', 'files',
                'files', jsonb_build_object(
                  'columns', '[]'::jsonb,
                  'display', 'thumbnail',
                  'multiple', false,
                  'previewSize', 'md',
                  'allowedMimeTypes', jsonb_build_array('image/')
                ),
                'span', 12
              )
            )
          ),
          jsonb_build_object(
            'id', 'group_contact',
            'title', 'Contact',
            'collapsed', false,
            'inlineLabels', false,
            'fields', jsonb_build_array(
              jsonb_build_object(
                'id', 'field_phone',
                'field', 'phone',
                'label', 'Phone',
                'component', 'InputText',
                'span', 6
              ),
              jsonb_build_object(
                'id', 'field_email',
                'field', 'email',
                'label', 'Email',
                'component', 'InputText',
                'span', 6
              ),
              jsonb_build_object(
                'id', 'field_address',
                'field', 'address',
                'label', 'Address',
                'component', 'Address',
                'span', 12
              )
            )
          ),
          jsonb_build_object(
            'id', 'group_notes',
            'title', 'Notes',
            'collapsed', false,
            'inlineLabels', false,
            'fields', jsonb_build_array(
              jsonb_build_object(
                'id', 'field_note',
                'field', 'note',
                'label', 'Note',
                'component', 'Textarea',
                'span', 12
              )
            )
          )
        )
      )
    ),
    '__meta', jsonb_build_object(
      'settingId', 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003',
      'role', NULL,
      'name', 'Region',
      'status', 'published'
    )
  )
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.layout_settings_id_map (setting_id, layout_setting_id)
VALUES (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003'::uuid
)
ON CONFLICT (setting_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Default Compact Layout (entity / compact) — Highlights header
-- ---------------------------------------------------------------------------
INSERT INTO public.layout_settings (
  id, entity_api_name, group_key, sub_group, role_id, payload
)
VALUES (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeee0004'::uuid,
  'regions',
  'entity',
  'compact',
  NULL,
  jsonb_build_object(
    'name', 'Region',
    'entity', 'regions',
    'version', 1,
    'actions', '[]'::jsonb,
    'fields', jsonb_build_array(
      jsonb_build_object(
        'id', 'field_name',
        'field', 'name',
        'label', 'Name',
        'component', 'InputText'
      ),
      jsonb_build_object(
        'id', 'field_location',
        'field', 'location',
        'label', 'Location',
        'component', 'AutoComplete',
        'relatedCollection', 'location'
      ),
      jsonb_build_object(
        'id', 'field_phone',
        'field', 'phone',
        'label', 'Phone',
        'component', 'InputText'
      ),
      jsonb_build_object(
        'id', 'field_email',
        'field', 'email',
        'label', 'Email',
        'component', 'InputText'
      )
    ),
    'relatedCounts', '[]'::jsonb,
    'sections', jsonb_build_array(
      jsonb_build_object(
        'id', 'main',
        'title', 'Region',
        'columns', 12,
        'groups', jsonb_build_array(
          jsonb_build_object(
            'id', 'group_general',
            'title', 'General',
            'collapsed', false,
            'inlineLabels', true,
            'fields', jsonb_build_array(
              jsonb_build_object(
                'id', 'field_name',
                'field', 'name',
                'label', 'Name',
                'component', 'InputText'
              ),
              jsonb_build_object(
                'id', 'field_location',
                'field', 'location',
                'label', 'Location',
                'component', 'AutoComplete',
                'relatedCollection', 'location'
              ),
              jsonb_build_object(
                'id', 'field_phone',
                'field', 'phone',
                'label', 'Phone',
                'component', 'InputText'
              ),
              jsonb_build_object(
                'id', 'field_email',
                'field', 'email',
                'label', 'Email',
                'component', 'InputText'
              )
            )
          )
        )
      )
    ),
    '__meta', jsonb_build_object(
      'settingId', 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0004',
      'role', NULL,
      'name', 'Region',
      'status', 'published'
    )
  )
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.layout_settings_id_map (setting_id, layout_setting_id)
VALUES (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeee0004',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeee0004'::uuid
)
ON CONFLICT (setting_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Default Page Layout (RecordPage / full) → Block Layout above
-- ---------------------------------------------------------------------------
INSERT INTO public.layout_settings (
  id, entity_api_name, group_key, sub_group, role_id, payload
)
VALUES (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeee0005'::uuid,
  'regions',
  'RecordPage',
  'full',
  NULL,
  jsonb_build_object(
    'name', 'Region',
    'entity', 'regions',
    'version', 1,
    'pageLayoutId', 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003',
    'sidebarEnabled', false,
    'mainSize', 50,
    'listDetailPanel', NULL,
    'regions', jsonb_build_array(
      jsonb_build_object(
        'id', 'region_header',
        'key', 'header',
        'title', 'Header',
        'components', jsonb_build_array(
          jsonb_build_object(
            'id', 'cmp_highlights',
            'type', 'highlights',
            'label', 'Highlights',
            'compactView', 'inline',
            'compactLayoutId', 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0004',
            'actionLayoutId', NULL,
            'visibleActionButtons', 5
          )
        )
      ),
      jsonb_build_object(
        'id', 'region_main',
        'key', 'main',
        'title', 'Main',
        'components', jsonb_build_array(
          jsonb_build_object(
            'id', 'cmp_detail',
            'type', 'detail',
            'label', 'Record Detail',
            'pageLayoutId', 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003'
          )
        )
      ),
      jsonb_build_object(
        'id', 'region_sidebar',
        'key', 'sidebar',
        'title', 'Sidebar',
        'components', '[]'::jsonb
      )
    ),
    '__meta', jsonb_build_object(
      'settingId', 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0005',
      'role', NULL,
      'name', 'Region',
      'status', 'published'
    )
  )
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.layout_settings_id_map (setting_id, layout_setting_id)
VALUES (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeee0005',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeee0005'::uuid
)
ON CONFLICT (setting_id) DO NOTHING;
