/**
 * Registry entity create (Object Manager → New Object).
 * Seeds standard system fields and optionally creates crm_schema table.
 */
import { query } from '../db/pool.js'
import { clearComputedFieldMetaCache } from '../computed/fieldMeta.js'
import { ensureAutoNumberCounter } from '../computed/applyAutoNumber.js'
import { buildAutoNumberFieldOptions } from '../computed/autoNumberFormat.js'
import {
  clearCrmStorageCache,
  quoteIdent,
  resolveCrmStorageConfig,
} from './crmStorage.js'
import { clearRecordRelationsCache } from '../adapters/records/relations.js'
import { applyDdlActions, planEntityDdlSync } from './ddlSync.js'
import {
  applyUniqueIndexActions,
  planUniqueIndexActions,
} from './uniqueGroups.js'
import { readShareAcrossLocations } from './entityMeta.js'

export interface RegistryEntityCreateInput {
  apiName: string
  label: string
  note?: string | null
  icon?: string | null
  singleton?: boolean
  hidden?: boolean
  displayTemplate?: string | null
  group?: string | null
  /**
   * `junction` seeds only Id + created_at — M2M join rows also get the two FK
   * fields from createM2MRegistryField (e.g. item_id, related_item_id).
   * Default `full` seeds Name (Auto Number) and the rest for business objects.
   */
  systemFieldProfile?: 'full' | 'junction'
}

export interface RegistryEntityRow {
  id: string
  apiName: string
  label: string
  icon: string | null
  singleton: boolean
  group: string | null
  displayTemplate: string | null
  backendTarget: string
  backendConfig: Record<string, unknown>
  hidden: boolean
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function normalizeApiName(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
}

function assertApiName(apiName: string): void {
  if (!/^[a-z][a-z0-9_]*$/.test(apiName)) {
    throw new Error(
      `Invalid object apiName "${apiName}": use snake_case starting with a letter`,
    )
  }
  if (apiName.length > 63) {
    throw new Error(`Invalid object apiName "${apiName}": max 63 characters`)
  }
}

interface SystemFieldSeed {
  apiName: string
  label: string
  fieldType: string
  interface: string
  readonly: boolean
  hidden: boolean
  sort: number
  isUnique?: boolean
  isIndexed?: boolean
}

/** Schedule templates keep Status (published / draft / archived) for slot generation. */
const SCHEDULE_TEMPLATE_API_NAME = 'schedule_template'

/**
 * Full-profile objects that stay global: no system `region_id`.
 * Documents are shared setup data, not region-scoped business rows.
 * Other objects can opt in via `backend_config.shareAcrossLocations`.
 */
const REGIONLESS_FULL_PROFILE_ENTITIES = new Set([
  'profile',
  'doc_template',
  'doc_template_snapshot',
  'doc_value',
  'doc_value_set',
])

/** Document / hardcoded global objects — always regionless. */
export function isRegionlessFullProfileEntity(apiName: string): boolean {
  return REGIONLESS_FULL_PROFILE_ENTITIES.has(
    String(apiName || '')
      .trim()
      .toLowerCase(),
  )
}

/** True when system `region_id` must not be seeded for this object. */
export function shouldOmitLocationSystemField(
  apiName: string,
  backendConfig?: Record<string, unknown> | null,
): boolean {
  if (isRegionlessFullProfileEntity(apiName)) return true
  return readShareAcrossLocations(backendConfig ?? {})
}

const SYSTEM_FIELDS: SystemFieldSeed[] = [
  {
    apiName: 'id',
    label: 'Id',
    fieldType: 'UUID',
    interface: 'input',
    readonly: true,
    hidden: false,
    sort: 0,
  },
  {
    apiName: 'name',
    label: 'Name',
    fieldType: 'STRING',
    interface: 'input',
    readonly: true,
    hidden: false,
    sort: 1,
    isUnique: true,
    isIndexed: true,
  },
  {
    apiName: 'is_deleted',
    label: 'Is Deleted',
    fieldType: 'BOOLEAN',
    interface: 'boolean',
    readonly: true,
    hidden: true,
    sort: 10,
    isIndexed: true,
  },
  {
    apiName: 'is_active',
    label: 'Is Active',
    fieldType: 'BOOLEAN',
    interface: 'boolean',
    readonly: false,
    hidden: false,
    sort: 15,
  },
  {
    apiName: 'user_created',
    label: 'User Created',
    fieldType: 'UUID',
    interface: 'select-dropdown-m2o',
    readonly: true,
    hidden: false,
    sort: 30,
  },
  {
    apiName: 'owner_id',
    label: 'Owner',
    fieldType: 'UUID',
    interface: 'select-dropdown-m2o',
    readonly: true,
    hidden: false,
    sort: 35,
    isIndexed: true,
  },
  {
    apiName: 'location_id',
    label: 'Location',
    fieldType: 'UUID',
    interface: 'select-dropdown-m2o',
    readonly: true,
    hidden: false,
    sort: 36,
    isIndexed: true,
  },
  {
    apiName: 'date_created',
    label: 'Date Created',
    fieldType: 'DATETIME',
    interface: 'datetime',
    readonly: true,
    hidden: false,
    sort: 40,
  },
  {
    apiName: 'user_updated',
    label: 'User Updated',
    fieldType: 'UUID',
    interface: 'select-dropdown-m2o',
    readonly: true,
    hidden: false,
    sort: 50,
  },
  {
    apiName: 'date_updated',
    label: 'Date Updated',
    fieldType: 'DATETIME',
    interface: 'datetime',
    readonly: true,
    hidden: false,
    sort: 60,
  },
]

/** Lean M2M junction system fields (FKs are added separately). */
const JUNCTION_SYSTEM_FIELDS: SystemFieldSeed[] = [
  {
    apiName: 'id',
    label: 'Id',
    fieldType: 'UUID',
    interface: 'input',
    readonly: true,
    hidden: true,
    sort: 0,
  },
  {
    apiName: 'created_at',
    label: 'Created At',
    fieldType: 'DATETIME',
    interface: 'datetime',
    readonly: true,
    hidden: true,
    sort: 40,
  },
]

/** Status stays only on schedule templates. */
const STATUS_FIELD: SystemFieldSeed = {
  apiName: 'status',
  label: 'Status',
  fieldType: 'STRING',
  interface: 'select-dropdown',
  readonly: false,
  hidden: false,
  sort: 10,
}

/**
 * Objects whose `name` is user-authored (not auto-numbered / not read-only).
 * Doc templates and value sets are titled by admins in Setup.
 */
const MANUAL_NAME_ENTITIES = new Set(['doc_template', 'doc_value_set'])

/** System api_names stripped from legacy junctions (replaced by lean profile). */
const JUNCTION_STRIP_SYSTEM_FIELDS = [
  'name',
  'status',
  'sort',
  'is_deleted',
  'is_active',
  'user_created',
  'owner_id',
  'region_id',
  'user_updated',
  'date_created',
  'date_updated',
] as const

function statusFieldOptions(): Record<string, unknown> {
  return {
    choices: [
      { text: 'Published', value: 'published' },
      { text: 'Draft', value: 'draft' },
      { text: 'Archived', value: 'archived' },
    ],
    default: 'published',
  }
}

function booleanFieldOptions(defaultValue: boolean): Record<string, unknown> {
  return { default: defaultValue }
}

function systemFieldsFor(
  apiName: string,
  profile: 'full' | 'junction',
  options?: { omitRegion?: boolean },
): SystemFieldSeed[] {
  if (profile === 'junction') return JUNCTION_SYSTEM_FIELDS
  const fields =
    apiName === SCHEDULE_TEMPLATE_API_NAME
      ? [
          ...SYSTEM_FIELDS.filter((field) => field.apiName !== 'is_deleted'),
          STATUS_FIELD,
        ]
      : SYSTEM_FIELDS
  if (options?.omitRegion) {
    return fields.filter((field) => field.apiName !== 'location_id')
  }
  return fields
}

function nameFieldOptions(): Record<string, unknown> {
  return buildAutoNumberFieldOptions({
    displayFormat: '{0000}',
    startingNumber: 1,
  })
}

function mapEntityRow(row: Record<string, unknown>): RegistryEntityRow {
  return {
    id: String(row.id),
    apiName: String(row.api_name),
    label: String(row.label ?? row.api_name),
    icon: row.icon ? String(row.icon) : null,
    singleton: Boolean(row.singleton),
    group: row.entity_group ? String(row.entity_group) : null,
    displayTemplate: row.display_template ? String(row.display_template) : null,
    backendTarget: String(row.backend_target ?? 'SUPABASE'),
    backendConfig: asObject(row.backend_config),
    hidden: Boolean(row.hidden),
  }
}

/**
 * User FKs that behave as Lookup (M2O → users): audit actors + sharing owner.
 * Needed for reverse related lists and Display Template labels (Activity log,
 * grids, System block).
 */
const USER_LOOKUP_FIELDS = [
  'user_created',
  'user_updated',
  'owner_id',
] as const

const LOCATION_LOOKUP_FIELDS = ['location_id'] as const

/**
 * Ensure `user_created` / `user_updated` / `owner_id` have real M2O relation
 * rows → `users` so reverse related lists and M2O labels resolve correctly.
 */
async function ensureAuditUserLookupRelations(entityId: string): Promise<void> {
  const usersEntity = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.entities
     WHERE api_name = 'users' AND deleted_at IS NULL
     LIMIT 1`,
  )
  const usersId = usersEntity[0]?.id
  if (!usersId) return

  for (const fieldApiName of USER_LOOKUP_FIELDS) {
    const fieldRows = await query<{ id: string }>(
      `SELECT id::text AS id
       FROM public.fields
       WHERE entity_id = $1::uuid AND api_name = $2
       LIMIT 1`,
      [entityId, fieldApiName],
    )
    const fieldId = fieldRows[0]?.id
    if (!fieldId) continue

    const existing = await query<{ id: string; meta: unknown }>(
      `SELECT id::text AS id, meta
       FROM public.relations
       WHERE field_id = $1::uuid
       LIMIT 1`,
      [fieldId],
    )
    const meta = {
      ...(existing[0]?.meta && typeof existing[0].meta === 'object'
        ? (existing[0].meta as Record<string, unknown>)
        : {}),
      one_collection: 'users',
      on_delete: 'SET NULL',
    }

    if (existing[0]) {
      await query(
        `UPDATE public.relations
         SET kind = 'M2O',
             related_entity_id = $2::uuid,
             junction_entity_id = NULL,
             meta = $3::jsonb,
             updated_at = now()
         WHERE id = $1::uuid`,
        [existing[0].id, usersId, JSON.stringify(meta)],
      )
      continue
    }

    await query(
      `INSERT INTO public.relations (
         entity_id, field_id, kind, related_entity_id, junction_entity_id, meta
       ) VALUES (
         $1::uuid, $2::uuid, 'M2O', $3::uuid, NULL, $4::jsonb
       )`,
      [entityId, fieldId, usersId, JSON.stringify(meta)],
    )
  }

  clearRecordRelationsCache()
}

/**
 * Ensure `location_id` has a real M2O relation → `location` (Display Template labels).
 */
async function ensureLocationLookupRelations(entityId: string): Promise<void> {
  const locationsEntity = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.entities
     WHERE api_name = 'location' AND deleted_at IS NULL
     LIMIT 1`,
  )
  const locationsId = locationsEntity[0]?.id
  if (!locationsId) return

  for (const fieldApiName of LOCATION_LOOKUP_FIELDS) {
    const fieldRows = await query<{ id: string }>(
      `SELECT id::text AS id
       FROM public.fields
       WHERE entity_id = $1::uuid AND api_name = $2
       LIMIT 1`,
      [entityId, fieldApiName],
    )
    const fieldId = fieldRows[0]?.id
    if (!fieldId) continue

    await query(
      `UPDATE public.fields
       SET interface = 'select-dropdown-m2o',
           updated_at = now()
       WHERE id = $1::uuid
         AND COALESCE(interface, '') <> 'select-dropdown-m2o'`,
      [fieldId],
    )

    const existing = await query<{ id: string; meta: unknown }>(
      `SELECT id::text AS id, meta
       FROM public.relations
       WHERE field_id = $1::uuid
       LIMIT 1`,
      [fieldId],
    )
    const meta = {
      ...(existing[0]?.meta && typeof existing[0].meta === 'object'
        ? (existing[0].meta as Record<string, unknown>)
        : {}),
      one_collection: 'location',
      on_delete: 'SET NULL',
    }

    if (existing[0]) {
      await query(
        `UPDATE public.relations
         SET kind = 'M2O',
             related_entity_id = $2::uuid,
             junction_entity_id = NULL,
             meta = $3::jsonb,
             updated_at = now()
         WHERE id = $1::uuid`,
        [existing[0].id, locationsId, JSON.stringify(meta)],
      )
      continue
    }

    await query(
      `INSERT INTO public.relations (
         entity_id, field_id, kind, related_entity_id, junction_entity_id, meta
       ) VALUES (
         $1::uuid, $2::uuid, 'M2O', $3::uuid, NULL, $4::jsonb
       )`,
      [entityId, fieldId, locationsId, JSON.stringify(meta)],
    )
  }

  clearRecordRelationsCache()
}

async function seedSystemFields(
  entityId: string,
  apiName: string,
  profile: 'full' | 'junction' = 'full',
): Promise<void> {
  const configRows = await query<{ backend_config: unknown }>(
    `SELECT backend_config
     FROM public.entities
     WHERE id = $1::uuid
     LIMIT 1`,
    [entityId],
  )
  const backendConfig = asObject(configRows[0]?.backend_config)
  const omitRegion = shouldOmitLocationSystemField(apiName, backendConfig)
  const fields = systemFieldsFor(apiName, profile, { omitRegion })
  const manualName = MANUAL_NAME_ENTITIES.has(apiName)
  for (const field of fields) {
    const options =
      field.apiName === 'status'
        ? statusFieldOptions()
        : field.apiName === 'is_deleted'
          ? booleanFieldOptions(false)
          : field.apiName === 'is_active'
            ? booleanFieldOptions(true)
            : field.apiName === 'name' && !manualName
              ? nameFieldOptions()
              : {}
    const isName = field.apiName === 'name'
    const readonly = isName && manualName ? false : field.readonly
    const inserted = await query<{ id: string }>(
      isName
        ? `INSERT INTO public.fields (
             entity_id, api_name, label, field_type, interface,
             options, display_options, required, readonly, hidden, sort,
             is_system, is_unique, is_indexed
           ) VALUES (
             $1::uuid, $2, $3, $4, $5,
             $6::jsonb, '{}'::jsonb, false, $7, $8, $9,
             true, $10, $11
           )
           ON CONFLICT (entity_id, api_name) DO UPDATE SET
             label = COALESCE(NULLIF(BTRIM(public.fields.label), ''), EXCLUDED.label),
             is_system = true,
             readonly = EXCLUDED.readonly,
             options = CASE
               WHEN $12::boolean THEN EXCLUDED.options
               WHEN public.fields.options IS NOT NULL
                 AND public.fields.options <> '{}'::jsonb
               THEN public.fields.options
               ELSE EXCLUDED.options
             END,
             updated_at = now()
           RETURNING id::text AS id`
        : `INSERT INTO public.fields (
             entity_id, api_name, label, field_type, interface,
             options, display_options, required, readonly, hidden, sort,
             is_system, is_unique, is_indexed
           ) VALUES (
             $1::uuid, $2, $3, $4, $5,
             $6::jsonb, '{}'::jsonb, false, $7, $8, $9,
             true, $10, $11
           )
           ON CONFLICT (entity_id, api_name) DO NOTHING
           RETURNING id::text AS id`,
      isName
        ? [
            entityId,
            field.apiName,
            field.label,
            field.fieldType,
            field.interface,
            JSON.stringify(options),
            readonly,
            field.hidden,
            field.sort,
            Boolean(field.isUnique),
            Boolean(field.isIndexed || field.isUnique),
            manualName,
          ]
        : [
            entityId,
            field.apiName,
            field.label,
            field.fieldType,
            field.interface,
            JSON.stringify(options),
            readonly,
            field.hidden,
            field.sort,
            Boolean(field.isUnique),
            Boolean(field.isIndexed || field.isUnique),
          ],
    )
    if (isName && !manualName) {
      const fieldId =
        inserted[0]?.id ??
        (
          await query<{ id: string }>(
            `SELECT id::text AS id FROM public.fields
             WHERE entity_id = $1::uuid AND api_name = 'name'
             LIMIT 1`,
            [entityId],
          )
        )[0]?.id
      if (fieldId) {
        await ensureAutoNumberCounter(fieldId, 1)
      }
    }
  }

  if (profile === 'full') {
    await ensureAuditUserLookupRelations(entityId)
    if (omitRegion) {
      await query(
        `DELETE FROM public.fields
         WHERE entity_id = $1::uuid AND api_name = 'location_id'`,
        [entityId],
      )
    } else {
      await ensureLocationLookupRelations(entityId)
    }
  }
}

/** Prefer seeded Default region; else first active region (fail closed). */
export async function resolveDefaultLocationIdForBackfill(): Promise<string> {
  const preferred = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_locations
     WHERE lower(name) = 'default' AND is_active = true
     LIMIT 1`,
  )
  if (preferred[0]?.id) return preferred[0].id
  const any = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_locations
     WHERE is_active = true
     ORDER BY name ASC
     LIMIT 1`,
  )
  if (!any[0]?.id) {
    throw new Error(
      'No active region available to backfill NULL region_id rows',
    )
  }
  return any[0].id
}

/**
 * Stamp NULL region_id rows to Default after Share between regions is turned off.
 * Without this, scoped users never see rows created while the object was shared.
 */
export async function backfillNullLocationIdsForEntity(
  entityApiName: string,
  backendConfig: unknown,
): Promise<number> {
  const apiName = String(entityApiName || '')
    .trim()
    .toLowerCase()
  if (!apiName) return 0
  const locationId = await resolveDefaultLocationIdForBackfill()
  const storage = resolveCrmStorageConfig(backendConfig, apiName)

  if (storage.storage === 'typed') {
    const table = storage.table || apiName
    const cols = await query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = $1
         AND table_name = $2
         AND column_name = 'location_id'
       LIMIT 1`,
      [storage.schema, table],
    )
    if (!cols[0]) return 0
    const updated = await query<{ id: string }>(
      `UPDATE ${quoteIdent(storage.schema)}.${quoteIdent(table)}
       SET location_id = $1
       WHERE location_id IS NULL
       RETURNING record_id::text AS id`,
      [locationId],
    )
    return updated.length
  }

  const updated = await query<{ id: string }>(
    `UPDATE public.business_records
     SET location_id = $1,
         data = jsonb_set(
           COALESCE(data, '{}'::jsonb),
           '{location_id}',
           to_jsonb($1::text),
           true
         )
     WHERE entity_api_name = $2
       AND (
         location_id IS NULL
         OR NULLIF(BTRIM(data->>'location_id'), '') IS NULL
       )
     RETURNING id::text AS id`,
    [locationId, apiName],
  )
  return updated.length
}

/**
 * Align system `region_id` with Setup → Share between regions.
 * Does not DROP the physical column (data safety); unique indexes are rebuilt.
 * Turning share off re-seeds the field and backfills NULL region_id → Default.
 */
export async function syncEntityLocationFieldForShareFlag(
  entityApiName: string,
  shareAcrossLocations: boolean,
): Promise<void> {
  const apiName = String(entityApiName || '')
    .trim()
    .toLowerCase()
  if (!apiName) return

  if (isRegionlessFullProfileEntity(apiName) && !shareAcrossLocations) {
    throw new Error(
      `Object "${apiName}" is always shared across regions (no region_id)`,
    )
  }

  const rows = await query<{ id: string; backend_config: unknown }>(
    `SELECT id::text AS id, backend_config
     FROM public.entities
     WHERE api_name = $1 AND deleted_at IS NULL
     LIMIT 1`,
    [apiName],
  )
  const entity = rows[0]
  if (!entity) throw new Error(`Entity not found: ${apiName}`)

  const omitRegion =
    shareAcrossLocations || isRegionlessFullProfileEntity(apiName)

  if (omitRegion) {
    await query(
      `DELETE FROM public.fields
       WHERE entity_id = $1::uuid AND api_name = 'location_id'`,
      [entity.id],
    )
  } else {
    const regionField = SYSTEM_FIELDS.find((f) => f.apiName === 'location_id')
    if (regionField) {
      await query(
        `INSERT INTO public.fields (
           entity_id, api_name, label, field_type, interface,
           options, display_options, required, readonly, hidden, sort,
           is_system, is_unique, is_indexed
         ) VALUES (
           $1::uuid, $2, $3, $4, $5,
           '{}'::jsonb, '{}'::jsonb, false, $6, $7, $8,
           true, false, $9
         )
         ON CONFLICT (entity_id, api_name) DO NOTHING`,
        [
          entity.id,
          regionField.apiName,
          regionField.label,
          regionField.fieldType,
          regionField.interface,
          regionField.readonly,
          regionField.hidden,
          regionField.sort,
          Boolean(regionField.isIndexed),
        ],
      )
    }
    await ensureLocationLookupRelations(entity.id)
    const ddl = await planEntityDdlSync(apiName, {
      includeFk: false,
      includeBackfill: false,
    })
    if (ddl.length) await applyDdlActions(ddl)
    // Rows created while shared have NULL region_id — stamp Default so scoped
    // users can see them again (mirrors upgrade migrate 202611300006).
    await backfillNullLocationIdsForEntity(apiName, entity.backend_config)
  }

  const unique = await planUniqueIndexActions(apiName)
  if (unique.length) await applyUniqueIndexActions(unique)

  await query(
    `UPDATE public.entities
     SET sync_version = sync_version + 1,
         updated_at = now()
     WHERE id = $1::uuid`,
    [entity.id],
  )

  clearCrmStorageCache()
  clearComputedFieldMetaCache()
  clearRecordRelationsCache()
}

/**
 * Create a registry object (+ system fields). When applyDdl is true, creates
 * crm_schema.<api_name> typed table.
 */
export async function createRegistryEntity(
  input: RegistryEntityCreateInput,
  options?: { applyDdl?: boolean },
): Promise<RegistryEntityRow> {
  const apiName = normalizeApiName(input.apiName)
  assertApiName(apiName)

  const label = String(input.label || apiName).trim() || apiName
  const profile = input.systemFieldProfile === 'junction' ? 'junction' : 'full'
  const defaultDisplayTemplate = profile === 'junction' ? '' : '{{name}}'
  const note =
    typeof input.note === 'string' && input.note.trim()
      ? input.note.trim()
      : null
  const backendConfig: Record<string, unknown> = {
    storage: 'typed',
    accountability: 'all',
  }
  if (note) backendConfig.note = note
  if (profile === 'junction') backendConfig.internal = true

  const existing = await query<{
    id: string
    deleted_at: string | null
    backend_target: string
  }>(
    `SELECT id::text AS id,
            deleted_at::text AS deleted_at,
            backend_target
     FROM public.entities
     WHERE api_name = $1
     LIMIT 1`,
    [apiName],
  )
  const existingRow = existing[0]
  if (existingRow && !existingRow.deleted_at) {
    throw new Error(
      `Object apiName "${apiName}" already exists. Open it from Object Manager or choose another API name.`,
    )
  }

  if (
    apiName === 'files' ||
    apiName === 'users' ||
    apiName === 'roles' ||
    apiName === 'setting' ||
    apiName.startsWith('_')
  ) {
    throw new Error(`Object apiName "${apiName}" is reserved`)
  }

  // Soft-deleted api_name: restore and refresh metadata so Object Manager
  // can recreate with the same name (UNIQUE(api_name) is global).
  if (existingRow?.deleted_at) {
    if (String(existingRow.backend_target || '').toUpperCase() === 'PLATFORM') {
      throw new Error(`Object apiName "${apiName}" is reserved`)
    }

    const restored = await query(
      `UPDATE public.entities
       SET label = $2,
           icon = $3,
           singleton = $4,
           entity_group = $5,
           display_template = COALESCE(
             NULLIF($6, ''),
             display_template,
             NULLIF($9, '')
           ),
           backend_config = $7::jsonb,
           hidden = $8,
           deleted_at = NULL,
           updated_at = now()
       WHERE id = $1::uuid
       RETURNING *`,
      [
        existingRow.id,
        label,
        input.icon?.trim() || null,
        Boolean(input.singleton),
        input.group?.trim() || null,
        input.displayTemplate?.trim() || '',
        JSON.stringify(backendConfig),
        Boolean(input.hidden),
        defaultDisplayTemplate,
      ],
    )
    const row = restored[0]
    if (!row) throw new Error('Failed to restore object')

    await seedSystemFields(String(row.id), apiName, profile)
    if (profile === 'junction') {
      await ensureLeanJunctionEntity(apiName, {
        applyDdl: options?.applyDdl !== false,
      })
    }
    clearCrmStorageCache()
    clearComputedFieldMetaCache()

    if (options?.applyDdl !== false) {
      const ddl = await planEntityDdlSync(apiName, {
        includeFk: true,
        includeBackfill: true,
      })
      await applyDdlActions(ddl)
      const unique = await planUniqueIndexActions(apiName)
      if (unique.length) await applyUniqueIndexActions(unique)
      clearCrmStorageCache()
    }

    return mapEntityRow(row)
  }

  const inserted = await query(
    `INSERT INTO public.entities (
       api_name, label, icon, singleton, entity_group, display_template,
       backend_target, backend_config, hidden
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       'SUPABASE', $7::jsonb, $8
     )
     RETURNING *`,
    [
      apiName,
      label,
      input.icon?.trim() || null,
      Boolean(input.singleton),
      input.group?.trim() || null,
      input.displayTemplate?.trim() || defaultDisplayTemplate,
      JSON.stringify(backendConfig),
      Boolean(input.hidden),
    ],
  )
  const row = inserted[0]
  if (!row) throw new Error('Failed to create object')

  await seedSystemFields(String(row.id), apiName, profile)

  clearCrmStorageCache()
  clearComputedFieldMetaCache()

  if (options?.applyDdl !== false) {
    const ddl = await planEntityDdlSync(apiName, {
      includeFk: true,
      includeBackfill: true,
    })
    await applyDdlActions(ddl)
    const unique = await planUniqueIndexActions(apiName)
    if (unique.length) await applyUniqueIndexActions(unique)
    clearCrmStorageCache()
  }

  return mapEntityRow(row)
}

/**
 * Ensure `name` is user-editable (no auto-number) for document-engine objects.
 * Safe to call on every documents pack apply.
 */
export async function ensureUserEditableNameField(
  entityApiName: string,
): Promise<void> {
  const apiName = normalizeApiName(entityApiName)
  if (!MANUAL_NAME_ENTITIES.has(apiName)) return

  await query(
    `UPDATE public.fields f
     SET readonly = false,
         options = '{}'::jsonb,
         updated_at = now()
     FROM public.entities e
     WHERE e.id = f.entity_id
       AND e.api_name = $1
       AND e.deleted_at IS NULL
       AND f.api_name = 'name'`,
    [apiName],
  )
  clearComputedFieldMetaCache()
}

/**
 * Soft-delete a registry object (sets deleted_at). Does not DROP crm_schema table.
 */
export async function deleteRegistryEntity(entityApiName: string): Promise<boolean> {
  const apiName = normalizeApiName(entityApiName)
  if (!apiName) throw new Error('entity apiName is required')

  const rows = await query<{
    id: string
    backend_target: string
    deleted_at: string | null
  }>(
    `SELECT id::text AS id, backend_target, deleted_at::text AS deleted_at
     FROM public.entities
     WHERE api_name = $1
     LIMIT 1`,
    [apiName],
  )
  const row = rows[0]
  if (!row) return false
  if (row.deleted_at) return true

  if (String(row.backend_target || '').toUpperCase() === 'PLATFORM') {
    throw new Error(`Refusing to delete PLATFORM object: ${apiName}`)
  }
  if (
    apiName === 'files' ||
    apiName === 'users' ||
    apiName === 'roles' ||
    apiName === 'setting' ||
    apiName.startsWith('_')
  ) {
    throw new Error(`Refusing to delete reserved object: ${apiName}`)
  }

  await query(
    `UPDATE public.entities
     SET deleted_at = now(), updated_at = now()
     WHERE id = $1::uuid AND deleted_at IS NULL`,
    [row.id],
  )

  clearCrmStorageCache()
  clearComputedFieldMetaCache()
  return true
}

/**
 * Lean M2M junction: keep Id + created_at (+ FK fields). Drop legacy system
 * columns like name/status/sort/is_deleted/audit that were seeded for normal objects.
 */
export async function ensureLeanJunctionEntity(
  entityApiName: string,
  options?: { applyDdl?: boolean },
): Promise<void> {
  const apiName = normalizeApiName(entityApiName)
  if (!apiName) return

  const entities = await query<{ id: string; backend_config: unknown }>(
    `SELECT id::text AS id, backend_config
     FROM public.entities
     WHERE api_name = $1 AND deleted_at IS NULL
     LIMIT 1`,
    [apiName],
  )
  const entity = entities[0]
  if (!entity) return

  await seedSystemFields(entity.id, apiName, 'junction')

  await query(
    `DELETE FROM public.fields
     WHERE entity_id = $1::uuid
       AND api_name = ANY($2::text[])`,
    [entity.id, [...JUNCTION_STRIP_SYSTEM_FIELDS]],
  )
  await query(
    `UPDATE public.entities
     SET display_template = CASE
           WHEN display_template IS NULL
             OR btrim(display_template) = ''
             OR display_template = '{{name}}'
           THEN NULL
           ELSE display_template
         END,
         backend_config = COALESCE(backend_config, '{}'::jsonb) || '{"internal": true}'::jsonb,
         hidden = true,
         updated_at = now()
     WHERE id = $1::uuid`,
    [entity.id],
  )

  clearCrmStorageCache()
  clearComputedFieldMetaCache()

  if (options?.applyDdl === false) return

  const storage = resolveCrmStorageConfig(entity.backend_config, apiName)
  if (storage.storage !== 'typed' || !storage.table) return

  const unique = await planUniqueIndexActions(apiName)
  if (unique.length) await applyUniqueIndexActions(unique)

  for (const column of JUNCTION_STRIP_SYSTEM_FIELDS) {
    await query(
      `ALTER TABLE ${quoteIdent(storage.schema)}.${quoteIdent(storage.table)}
       DROP COLUMN IF EXISTS ${quoteIdent(column)}`,
    )
  }

  await query(
    `ALTER TABLE ${quoteIdent(storage.schema)}.${quoteIdent(storage.table)}
     ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()`,
  )
}

/** @deprecated Use ensureLeanJunctionEntity */
export async function stripSystemNameFromJunctionEntity(
  entityApiName: string,
  options?: { applyDdl?: boolean },
): Promise<void> {
  return ensureLeanJunctionEntity(entityApiName, options)
}
