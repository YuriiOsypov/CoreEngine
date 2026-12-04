import {
  aggregateRecords,
  createRecord,
  findManyRecords,
  findOneRecord,
  findOneRecordAuditSnapshot,
  hardDeleteRecord,
  OPEN_AUTOMATIONS_APPLIED_KEY,
  restoreRecord,
  runOpenRecordAutomations,
  softDeleteRecord,
  updateRecord,
} from '../adapters/recordsAdapter.js'
import { SYSTEM_RECORD_ACCESS } from '../adapters/records/types.js'
import { resolveCanonicalEntityApiName } from '../adapters/records/entityName.js'
import { listRecordFiles } from '../adapters/filesAdapter.js'
import { assertFileReadable, assertFilesReadable } from '../files/fileAccess.js'
import { rateLimitConsume } from '../auth/rateLimit.js'
import { writeAuditEntry, listRecordActivities, listRecordRevisions } from '../audit/auditService.js'
import { hardDeleteAfterAudit } from '../audit/hardDeleteAfterAudit.js'
import { auditAfterMutation } from '../audit/auditAfterMutation.js'
import {
  listConfigAudits,
  recordConfigAudit,
} from '../audit/configAuditService.js'
import {
  detectSchemaDrift,
  listEntitySyncStates,
  listSyncJobs,
  runSchemaDriftCheck,
  runSchemaSync,
} from '../sync/schemaSyncService.js'
import { getUserSetting, upsertUserSetting } from '../services/userSettingsService.js'
import { getOrgSetting, upsertOrgSetting } from '../services/orgSettingsService.js'
import {
  listRecentRecordViews,
  upsertRecentRecordView,
} from '../services/recentRecordsService.js'
import { loadItemGroupPriceTree } from '../services/itemGroupPriceTree.js'
import { listRoles } from '../services/rolesService.js'
import { listUsers } from '../adapters/usersAdapter.js'
import {
  requireAdminAccess,
  requireAuthenticatedUser,
  requireSelfOrAdmin,
} from '../auth/accessGuards.js'
import { resolveListVisibility } from '../auth/listVisibility.js'
import { actorIdFromMe, applyRolePreview } from '../auth/rolePreview.js'
import { listAvailableLocationIdsForMe } from '../auth/locationContext.js'
// Re-export for existing tests / callers.
export {
  requireAdminAccess,
  requireAuthenticatedUser,
  requireSelfOrAdmin,
} from '../auth/accessGuards.js'
import {
  assertIncludeDeletedAllowed,
  DEFAULT_LIST_LIMIT,
  resolveAuthorizedListLimit,
} from '../rest/listQueryPolicy.js'
import { listPresets } from '../adapters/presetsAdapter.js'
import {
  deleteDashboard,
  deletePanel,
  listDashboards,
  listPanels,
  upsertDashboard,
  upsertPanel,
} from '../adapters/dashboardsAdapter.js'
import { query } from '../db/pool.js'
import {
  authorizeLayoutSettingDelete,
  authorizeLayoutSettingUpsert,
} from '../auth/layoutSettingAccess.js'
import { upsertLayoutSettingRow } from '../schema/layoutSettings.js'
import {
  applyUniqueIndexActions,
  loadEntityUniqueGroups,
  planUniqueIndexActions,
  saveEntityUniqueGroups,
  setFieldIsUnique as writeFieldIsUnique,
  type EntityUniqueGroup,
} from '../schema/uniqueGroups.js'
import {
  loadEntityAutomations,
  saveEntityAutomations,
  stripAutomationsFromBackendConfig,
  type EntityRecordAutomation,
} from '../schema/recordAutomations.js'
import {
  createRegistryField,
  deleteRegistryField,
  toGraphQlField,
  updateRegistryField,
  type RegistryFieldInput,
} from '../schema/fieldRegistry.js'
import {
  createAppRole,
  createAppUser,
  deleteAppRole,
  listAppRolesAdmin,
  listAppUsersAdmin,
  setAppUserPassword,
  updateAppRole,
  updateAppUser,
  updateMyLocation,
} from '../services/userAdminService.js'
import { transferOwnedRecords } from '../services/ownerTransfer.js'
import {
  assertEntityPermission,
  fullAccessPermissionRow,
  isRoleAdmin,
  listPermissionEntities,
  listRolePermissions,
  readableEntityNames,
  replaceRolePermissions,
  resolveAppRoleId,
  visibleSchemaEntityNames,
} from '../services/rolePermissions.js'
import {
  applyFieldAccessToSchemaField,
  assertFieldEditable,
  assertReadableQuery,
  clampSensitivity,
  redactRecord,
  redactRecordForMe,
  resolveFieldAccess,
} from '../services/fieldSecurity.js'
import {
  assertOwnerAccessIfNeeded,
  parseFilterByUserRegion,
  parseInheritOwnerFrom,
  parseReadAlsoIf,
  parseReadAlsoIfSameRole,
  parseReadAlsoIfSameTeam,
  parseRowLevelSecurity,
  readFilterByUserRegion,
  readInheritOwnerFrom,
  readReadAlsoIf,
  readReadAlsoIfSameRole,
  readReadAlsoIfSameTeam,
  readRowLevelSecurity,
} from '../services/rowLevelSecurity.js'
import {
  createAppTeam,
  deleteAppTeam,
  listAppTeamsAdmin,
  replaceTeamMembers,
  updateAppTeam,
} from '../services/teamAdminService.js'
import {
  createAppLocation,
  deleteAppLocation,
  listAppLocationsAdmin,
  updateAppLocation,
  type CreateAppLocationInput,
  type UpdateAppLocationInput,
} from '../services/locationAdminService.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { clearCrmStorageCache } from '../schema/crmStorage.js'
import {
  serializeArchiveConfig,
  readArchiveConfig,
} from '../schema/archiveConfig.js'
import {
  parseAccountability,
  parseShareAcrossLocations,
  readDefaultFieldSensitivity,
  readInternal,
  readNote,
  readShareAcrossLocations,
  resolveEntityAccountability,
  updateEntityMeta,
  type EntityAccountability,
} from '../schema/entityMeta.js'
import {
  createRegistryEntity,
  deleteRegistryEntity,
  isRegionlessFullProfileEntity,
} from '../schema/entityRegistry.js'
import { generateScheduleSlots as generateScheduleSlotsService } from '../schedule/generateSlots.js'
import { SCHEDULE_SLOT_COLLECTION } from '../schedule/constants.js'
import {
  bulkUpdateRelatedFromAction,
  BulkUpdateRelatedError,
} from '../actions/bulkUpdateRelated.js'
import { bulkUpdateFilteredFromAction } from '../actions/bulkUpdateFiltered.js'
import {
  deleteScheduledTask,
  listFailedScheduledTaskRuns,
  listScheduledTaskRuns,
  listScheduledTasks,
  runScheduledTask,
  upsertScheduledTask,
} from '../tasks/taskService.js'
import {
  listFailedFlowDispatches,
  listFlowDispatches,
} from '../flows/flowDispatchLog.js'
import {
  deleteFlowTrigger,
  listFlowTriggers,
  upsertFlowTrigger,
} from '../flows/flowTriggersAdmin.js'
import { generateDocument } from '../documents/generateDocument.js'

export type GraphQlAuthContext = {
  authorization: string | null
  /** Admin-only View as role (`X-Role-Preview`); applied to ACL / field security. */
  rolePreview: string | null
  /** Client IP / forwarded key for public rate limits. */
  clientKey: string
}

function publicRateLimit(ctx: GraphQlAuthContext | undefined, bucket: string, limit: number) {
  const key = `${bucket}:${ctx?.clientKey || ctx?.authorization || 'anon'}`
  const result = rateLimitConsume(key, limit, 60_000)
  if (!result.ok) {
    throw new Error(`Rate limit exceeded; retry in ${result.retryAfterSec}s`)
  }
}

/** Org settings every user's UI needs (locale/company header, upload limits); others are admin-only. */
const USER_READABLE_ORG_SETTING_KEYS = new Set(['company_profile', 'files_upload'])
const NON_ADMIN_USER_LIST_LIMIT = 50

type LabelTranslation = { language?: string; label?: string }

function toIsoTimestamp(value: unknown): string | null {
  if (value == null) return null
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString()
  const text = String(value).trim()
  return text || null
}

function parseLabelTranslations(raw: unknown): LabelTranslation[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (row): row is LabelTranslation =>
      !!row && typeof row === 'object' && typeof (row as LabelTranslation).language === 'string',
  )
}

function pickLocalizedLabel(
  translations: LabelTranslation[],
  language: string | null | undefined,
  fallback: string,
): string {
  if (!language) return fallback
  const match = translations.find((row) => row.language === language && row.label?.trim())
  return match?.label?.trim() || fallback
}

function mapField(row: Record<string, unknown>, language?: string | null) {
  const labelTranslations = parseLabelTranslations(row.label_translations)
  const baseLabel = String(row.label ?? row.api_name)
  return {
    id: String(row.id),
    apiName: String(row.api_name),
    label: pickLocalizedLabel(labelTranslations, language, baseLabel),
    type: String(row.field_type),
    interface: String(row.interface),
    options: row.options ?? {},
    displayOptions: row.display_options ?? {},
    labelTranslations: labelTranslations.map((t) => ({
      language: String(t.language),
      label: String(t.label ?? ''),
    })),
    required: Boolean(row.required),
    readonly: Boolean(row.readonly),
    hidden: Boolean(row.hidden),
    sort: Number(row.sort ?? 0),
    isSystem: Boolean(row.is_system),
    isUnique: Boolean(row.is_unique),
    isIndexed: Boolean(row.is_indexed),
    sensitivity: clampSensitivity(row.sensitivity),
    restricted: false,
    writeRestricted: false,
    relationKind: row.relation_kind ? String(row.relation_kind) : null,
    relatedEntityApiName: row.related_entity_api_name
      ? String(row.related_entity_api_name)
      : null,
  }
}

async function loadFields(entityId: string, language?: string | null) {
  const rows = await query(
    `SELECT f.*,
            r.kind AS relation_kind,
            related.api_name AS related_entity_api_name
     FROM public.fields f
     LEFT JOIN public.relations r ON r.field_id = f.id
     LEFT JOIN public.entities related
       ON related.id = r.related_entity_id AND related.deleted_at IS NULL
     WHERE f.entity_id = $1
     ORDER BY f.sort ASC, f.api_name ASC`,
    [entityId],
  )
  return rows.map((row) => mapField(row, language))
}

async function loadRelations(entityId: string) {
  const rows = await query(
    `SELECT
       r.id,
       r.kind,
       r.meta,
       f.api_name AS field_api_name,
       related.api_name AS related_entity_api_name,
       junction.api_name AS junction_entity_api_name,
       COALESCE((
         SELECT array_agg(ae.api_name ORDER BY ae.api_name)
         FROM unnest(r.allowed_entity_ids) AS aid(id)
         JOIN public.entities ae ON ae.id = aid.id
       ), '{}') AS allowed_entity_api_names
     FROM public.relations r
     JOIN public.fields f ON f.id = r.field_id
     LEFT JOIN public.entities related
       ON related.id = r.related_entity_id AND related.deleted_at IS NULL
     LEFT JOIN public.entities junction ON junction.id = r.junction_entity_id
     WHERE r.entity_id = $1
     ORDER BY f.api_name ASC`,
    [entityId],
  )

  return rows.map((row) => ({
    id: String(row.id),
    kind: String(row.kind),
    fieldApiName: String(row.field_api_name),
    relatedEntityApiName: row.related_entity_api_name
      ? String(row.related_entity_api_name)
      : null,
    junctionEntityApiName: row.junction_entity_api_name
      ? String(row.junction_entity_api_name)
      : null,
    allowedEntityApiNames: Array.isArray(row.allowed_entity_api_names)
      ? row.allowed_entity_api_names.map(String)
      : [],
    meta: row.meta ?? {},
  }))
}

async function loadSyncState(entityId: string) {
  const rows = await query(
    `SELECT last_synced_version, last_synced_at, status, last_error
     FROM public.entity_sync_state
     WHERE entity_id = $1`,
    [entityId],
  )
  const row = rows[0]
  if (!row) return null
  return {
    lastSyncedVersion: row.last_synced_version == null ? null : Number(row.last_synced_version),
    lastSyncedAt: row.last_synced_at ? new Date(String(row.last_synced_at)).toISOString() : null,
    status: String(row.status),
    lastError: row.last_error ? String(row.last_error) : null,
  }
}

function mapEntityBase(row: Record<string, unknown>, language?: string | null) {
  const labelTranslations = parseLabelTranslations(row.label_translations)
  const baseLabel = String(row.label ?? row.api_name)
  const rawBackendConfig =
    row.backend_config && typeof row.backend_config === 'object'
      ? (row.backend_config as Record<string, unknown>)
      : {}
  // Never leak automation rules via JSON blob; Entity.automations is admin-gated.
  const backendConfig = stripAutomationsFromBackendConfig(rawBackendConfig)
  return {
    id: String(row.id),
    apiName: String(row.api_name),
    label: pickLocalizedLabel(labelTranslations, language, baseLabel),
    note: readNote(rawBackendConfig),
    icon: row.icon ? String(row.icon) : null,
    singleton: Boolean(row.singleton),
    group: row.entity_group ? String(row.entity_group) : null,
    displayTemplate: row.display_template ? String(row.display_template) : null,
    backendTarget: String(row.backend_target),
    backendConfig,
    labelTranslations: labelTranslations.map((t) => ({
      language: String(t.language),
      label: String(t.label ?? ''),
    })),
    hidden: Boolean(row.hidden),
    accountability: parseAccountability(backendConfig.accountability),
    defaultFieldSensitivity: readDefaultFieldSensitivity(backendConfig),
    rowLevelSecurity: readRowLevelSecurity(backendConfig),
    inheritOwnerFrom: readInheritOwnerFrom(backendConfig),
    rowLevelReadAlsoIf: readReadAlsoIf(backendConfig),
    rowLevelReadAlsoIfSameRole: readReadAlsoIfSameRole(backendConfig),
    rowLevelReadAlsoIfSameTeam: readReadAlsoIfSameTeam(backendConfig),
    rowLevelFilterByUserRegion: readFilterByUserRegion(backendConfig),
    shareAcrossLocations:
      readShareAcrossLocations(backendConfig) ||
      isRegionlessFullProfileEntity(String(row.api_name)),
    archive: readArchiveConfig(backendConfig),
    internal: readInternal(backendConfig),
    __language: language ?? null,
    __apiName: String(row.api_name),
  }
}

async function writeEntityAudit(options: {
  entityApiName: string
  recordId: string
  action: Parameters<typeof writeAuditEntry>[0]['action']
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  userId?: string | null
}): Promise<void> {
  const accountability: EntityAccountability = await resolveEntityAccountability(
    options.entityApiName,
  )
  if (accountability === null) return
  await writeAuditEntry({
    ...options,
    skipRevisions: accountability === 'activity',
  })
}

export const resolvers = {
  Query: {
    health: async (_: unknown, __: unknown, ctx: GraphQlAuthContext) => {
      publicRateLimit(ctx, 'gql-health', 60)
      const [entityRow] = await query<{ count: string }>(
        'SELECT count(*)::text AS count FROM public.entities',
      )
      const [translationRow] = await query<{ count: string }>(
        'SELECT count(*)::text AS count FROM public.translation_entries',
      )
      const [layoutRow] = await query<{ count: string }>(
        'SELECT count(*)::text AS count FROM public.layout_settings',
      )
      return {
        ok: true,
        service: 'crm-bff',
        registryEntities: Number(entityRow?.count ?? 0),
        translationEntries: Number(translationRow?.count ?? 0),
        layoutSettings: Number(layoutRow?.count ?? 0),
      }
    },

    languages: async (_: unknown, __: unknown, ctx: GraphQlAuthContext) => {
      publicRateLimit(ctx, 'gql-languages', 120)
      const rows = await query(
        `SELECT code, label, is_default, is_active, sort
         FROM public.supported_languages
         WHERE is_active = true
         ORDER BY sort ASC, code ASC`,
      )
      return rows.map((row) => ({
        code: String(row.code),
        label: String(row.label),
        isDefault: Boolean(row.is_default),
        isActive: Boolean(row.is_active),
        sort: Number(row.sort ?? 0),
      }))
    },

    translations: async (
      _: unknown,
      args: { language: string; namespace?: string | null; prefix?: string | null; limit?: number },
      ctx: GraphQlAuthContext,
    ) => {
      publicRateLimit(ctx, 'gql-translations', 30)
      const params: unknown[] = [args.language]
      const filters = ['language = $1']

      if (args.namespace) {
        params.push(args.namespace)
        filters.push(`namespace = $${params.length}`)
      }
      if (args.prefix) {
        params.push(`${args.prefix}%`)
        filters.push(`key LIKE $${params.length}`)
      }

      // Cap bulk pulls; still rate-limited above for anonymous scrapers.
      params.push(Math.min(Math.max(args.limit ?? 5000, 1), 10_000))
      const rows = await query(
        `SELECT key, language, value, namespace
         FROM public.translation_entries
         WHERE ${filters.join(' AND ')}
         ORDER BY key ASC
         LIMIT $${params.length}`,
        params,
      )
      return rows.map((row) => ({
        key: String(row.key),
        language: String(row.language),
        value: String(row.value),
        namespace: String(row.namespace),
      }))
    },

    translate: async (
      _: unknown,
      args: { key: string; language: string; fallback?: string | null },
      ctx: GraphQlAuthContext,
    ) => {
      publicRateLimit(ctx, 'gql-translate', 300)
      const rows = await query(
        `SELECT value
         FROM public.translation_entries
         WHERE key = $1 AND language = $2
         ORDER BY CASE namespace WHEN 'crm' THEN 0 ELSE 1 END
         LIMIT 1`,
        [args.key, args.language],
      )
      if (rows[0]?.value) return String(rows[0].value)
      return args.fallback ?? args.key
    },

    entities: async (
      _: unknown,
      args: { includeHidden?: boolean },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const visible = await visibleSchemaEntityNames(me)
      const rows = await query(
        `SELECT *
         FROM public.entities
         WHERE deleted_at IS NULL
           AND ($1::boolean OR hidden = false)
           AND ($2::text[] IS NULL OR api_name = ANY($2::text[]))
         ORDER BY api_name ASC`,
        [Boolean(args.includeHidden), visible ? [...visible] : null],
      )
      return rows.map((row) => ({ ...mapEntityBase(row), __me: me }))
    },

    entity: async (
      _: unknown,
      args: { apiName: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const visible = await visibleSchemaEntityNames(me)
      if (visible && !visible.has(String(args.apiName))) return null
      const rows = await query(
        `SELECT * FROM public.entities WHERE api_name = $1 AND deleted_at IS NULL LIMIT 1`,
        [args.apiName],
      )
      return rows[0] ? { ...mapEntityBase(rows[0]), __me: me } : null
    },

    entitySchema: async (
      _: unknown,
      args: { apiName: string; language?: string | null },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const visible = await visibleSchemaEntityNames(me)
      if (visible && !visible.has(String(args.apiName))) {
        throw new Error(`Entity not found: ${args.apiName}`)
      }
      const rows = await query(
        `SELECT * FROM public.entities WHERE api_name = $1 AND deleted_at IS NULL LIMIT 1`,
        [args.apiName],
      )
      if (!rows[0]) {
        throw new Error(`Entity not found: ${args.apiName}`)
      }
      return { ...mapEntityBase(rows[0], args.language), __me: me }
    },

    registrySnapshot: async (
      _: unknown,
      args: { includeHidden?: boolean },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const visible = await visibleSchemaEntityNames(me)
      const entities = await query(
        `SELECT *
         FROM public.entities
         WHERE deleted_at IS NULL
           AND ($1::boolean OR hidden = false)
           AND ($2::text[] IS NULL OR api_name = ANY($2::text[]))
         ORDER BY api_name ASC`,
        [args.includeHidden !== false, visible ? [...visible] : null],
      )
      if (entities.length === 0) return []

      const entityIds = entities.map((row) => String(row.id))
      const [fieldRows, relationRows] = await Promise.all([
        query(
          `SELECT *
           FROM public.fields
           WHERE entity_id = ANY($1::uuid[])
           ORDER BY sort ASC, api_name ASC`,
          [entityIds],
        ),
        query(
          `SELECT
             r.id,
             r.entity_id,
             r.kind,
             r.meta,
             f.api_name AS field_api_name,
             related.api_name AS related_entity_api_name,
             junction.api_name AS junction_entity_api_name,
             COALESCE((
               SELECT array_agg(ae.api_name ORDER BY ae.api_name)
               FROM unnest(r.allowed_entity_ids) AS aid(id)
               JOIN public.entities ae ON ae.id = aid.id
             ), '{}') AS allowed_entity_api_names
           FROM public.relations r
           JOIN public.fields f ON f.id = r.field_id
           LEFT JOIN public.entities related
             ON related.id = r.related_entity_id AND related.deleted_at IS NULL
           LEFT JOIN public.entities junction ON junction.id = r.junction_entity_id
           WHERE r.entity_id = ANY($1::uuid[])
           ORDER BY f.api_name ASC`,
          [entityIds],
        ),
      ])

      const fieldsByEntity = new Map<string, ReturnType<typeof mapField>[]>()
      for (const row of fieldRows) {
        const entityId = String(row.entity_id)
        const list = fieldsByEntity.get(entityId) ?? []
        list.push(mapField(row))
        fieldsByEntity.set(entityId, list)
      }

      const relationsByEntity = new Map<string, Array<Record<string, unknown>>>()
      for (const row of relationRows) {
        const entityId = String(row.entity_id)
        const list = relationsByEntity.get(entityId) ?? []
        list.push({
          id: String(row.id),
          kind: String(row.kind),
          fieldApiName: String(row.field_api_name),
          relatedEntityApiName: row.related_entity_api_name
            ? String(row.related_entity_api_name)
            : null,
          junctionEntityApiName: row.junction_entity_api_name
            ? String(row.junction_entity_api_name)
            : null,
          allowedEntityApiNames: Array.isArray(row.allowed_entity_api_names)
            ? row.allowed_entity_api_names.map(String)
            : [],
          meta: row.meta ?? {},
        })
        relationsByEntity.set(entityId, list)
      }

      return entities.map((row) => {
        const base = mapEntityBase(row)
        return {
          ...base,
          __me: me,
          __fields: fieldsByEntity.get(base.id) ?? [],
          __relations: relationsByEntity.get(base.id) ?? [],
        }
      })
    },

    layoutSettings: async (
      _: unknown,
      args: { entity?: string | null; groupKey?: string | null; subGroup?: string | null },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const visible = await visibleSchemaEntityNames(me)
      const params: unknown[] = []
      const filters: string[] = []
      if (args.entity) {
        const rawEntity = String(args.entity)
        // Navigation / report-folder namespaces are not registry entities.
        const isMetaNamespace =
          rawEntity === 'crm_navigation' || rawEntity === '_report_folder'
        const entity = isMetaNamespace
          ? rawEntity
          : await resolveCanonicalEntityApiName(rawEntity)
        if (visible && !visible.has(entity) && !isMetaNamespace) return []
        params.push(entity)
        filters.push(`entity_api_name = $${params.length}`)
      } else if (visible) {
        // Business layouts must be for a readable entity. App meta rows
        // (navigation, report folders) use synthetic api names — keep them.
        params.push([...visible])
        const visibleIdx = params.length
        params.push(['crm_navigation', '_report_folder'])
        const metaIdx = params.length
        filters.push(
          `(entity_api_name = ANY($${visibleIdx}::text[]) OR group_key = 'app' OR entity_api_name = ANY($${metaIdx}::text[]))`,
        )
      }
      if (args.groupKey) {
        params.push(args.groupKey)
        filters.push(`group_key = $${params.length}`)
      }
      if (args.subGroup) {
        params.push(args.subGroup)
        filters.push(`sub_group = $${params.length}`)
      }
      // Non-admins only see global layouts and layouts for their own role.
      if (!(me.adminAccess || me.roleAdminAccess)) {
        const appRoleId = await resolveAppRoleId(me.roleId)
        const roleRefs = [me.roleId, appRoleId].filter(Boolean) as string[]
        params.push(roleRefs)
        filters.push(
          `(role_id IS NULL OR role_id::text = ANY($${params.length}::text[]))`,
        )
      }
      const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
      // audit-ignore: SQL-DYNAMIC where is built from $n placeholders only (filters[]), never raw user SQL
      const rows = await query(
        `SELECT id, entity_api_name, group_key, sub_group, role_id, payload,
                created_at, updated_at
         FROM public.layout_settings
         ${where}
         ORDER BY entity_api_name ASC, group_key ASC, sub_group ASC NULLS FIRST`,
        params,
      )
      return rows.map((row) => ({
        id: String(row.id),
        entityApiName: String(row.entity_api_name),
        groupKey: String(row.group_key),
        subGroup: row.sub_group == null ? null : String(row.sub_group),
        roleId: row.role_id == null ? null : String(row.role_id),
        payload: row.payload ?? {},
        createdAt: toIsoTimestamp(row.created_at),
        updatedAt: toIsoTimestamp(row.updated_at),
      }))
    },

    record: async (
      _: unknown,
      args: { entity: string; id: string; fields?: string[] | null },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.entity, 'read')
      return findOneRecord(args.entity, String(args.id), args.fields, { me })
    },

    records: async (
      _: unknown,
      args: {
        entity: string
        filter?: Record<string, unknown> | null
        fields?: string[] | null
        sort?: string[] | null
        search?: string | null
        limit?: number
        offset?: number
        includeDeleted?: boolean
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.entity, 'read')
      const includeDeleted = Boolean(args.includeDeleted)
      await assertIncludeDeletedAllowed(me, args.entity, includeDeleted)
      const limit = await resolveAuthorizedListLimit(
        me,
        args.entity,
        args.limit,
        DEFAULT_LIST_LIMIT,
      )
      return findManyRecords(args.entity, {
        filter: args.filter,
        fields: args.fields,
        sort: args.sort,
        search: args.search,
        limit,
        offset: args.offset,
        includeDeleted,
        access: { me },
      })
    },

    recordActivities: async (
      _: unknown,
      args: {
        entity: string
        recordId: string
        actions?: string[] | null
        limit?: number
        offset?: number
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.entity, 'read')
      // Parent row must be readable under owner RLS (same as `record`).
      await findOneRecord(args.entity, String(args.recordId), ['id'], { me })
      return listRecordActivities({
        entityApiName: args.entity,
        recordId: String(args.recordId),
        actions: args.actions,
        limit: args.limit,
        offset: args.offset,
      })
    },

    recordRevisions: async (
      _: unknown,
      args: {
        entity: string
        recordId: string
        limit?: number
      },
      ctx: GraphQlAuthContext,
    ) => {
      // Same object read gate as `record` — revisions must not bypass entity ACL / RLS.
      const me = await assertEntityPermission(ctx, args.entity, 'read')
      await findOneRecord(args.entity, String(args.recordId), ['id'], { me })
      const revisions = await listRecordRevisions({
        entityApiName: args.entity,
        recordId: String(args.recordId),
        limit: args.limit,
      })
      const access = await resolveFieldAccess(me, args.entity)
      if (!access) return revisions
      return revisions.map((revision) => ({
        ...revision,
        snapshot: redactRecord(revision.snapshot, access),
      }))
    },

    file: async (
      _: unknown,
      args: { id: string; fields?: string[] | null },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      return assertFileReadable(me, String(args.id), args.fields)
    },

    files: async (
      _: unknown,
      args: { ids: string[]; fields?: string[] | null },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      return assertFilesReadable(me, args.ids ?? [], args.fields)
    },

    recordFiles: async (
      _: unknown,
      args: { collection: string; recordId: string; fields?: string[] | null },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.collection, 'read')
      // Parent row must be readable under owner RLS before listing linked files.
      await findOneRecord(args.collection, String(args.recordId), ['id'], { me })
      return listRecordFiles(String(args.collection), String(args.recordId), args.fields)
    },

    schemaDrift: async (
      _: unknown,
      args: { entity?: string | null },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return detectSchemaDrift({ entityApiName: args.entity })
    },

    entitySyncStates: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listEntitySyncStates()
    },

    syncJobs: async (
      _: unknown,
      args: { limit?: number },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listSyncJobs(args.limit)
    },

    userSetting: async (
      _: unknown,
      args: {
        userId: string
        collection: string
        groupKey: string
        key: string
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireSelfOrAdmin(ctx, String(args.userId))
      return getUserSetting({
        userId: String(args.userId),
        collection: args.collection,
        groupKey: args.groupKey,
        key: args.key,
      })
    },

    orgSetting: async (
      _: unknown,
      args: { key: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const key = String(args.key || '')
      if (!(me.adminAccess || me.roleAdminAccess) && !USER_READABLE_ORG_SETTING_KEYS.has(key)) {
        throw new Error('Admin access required')
      }
      return getOrgSetting(key)
    },

    recentRecordViews: async (
      _: unknown,
      args: {
        userId: string
        collection: string
        limit?: number | null
        offset?: number | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireSelfOrAdmin(ctx, String(args.userId))
      const page = await listRecentRecordViews({
        userId: String(args.userId),
        collection: args.collection,
        limit: args.limit ?? undefined,
        offset: args.offset ?? undefined,
      })
      return {
        ids: page.views.map((row) => row.recordId),
        views: page.views,
        totalCount: page.totalCount,
      }
    },

    roles: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      await assertEntityPermission(ctx, 'roles', 'read')
      return listRoles()
    },

    appRolesAdmin: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listAppRolesAdmin()
    },

    appUsersAdmin: async (
      _: unknown,
      args: { search?: string | null; includeInactive?: boolean | null },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listAppUsersAdmin({
        search: args.search ?? null,
        includeInactive: args.includeInactive,
      })
    },

    appTeamsAdmin: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listAppTeamsAdmin()
    },

    appLocationsAdmin: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listAppLocationsAdmin()
    },

    rolePermissions: async (
      _: unknown,
      args: { roleId: string },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listRolePermissions(String(args.roleId))
    },

    permissionEntities: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listPermissionEntities()
    },

    configAudits: async (
      _: unknown,
      args: {
        resourceType?: string | null
        resourceKey?: string | null
        limit?: number | null
        offset?: number | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listConfigAudits({
        resourceType: args.resourceType ?? null,
        resourceKey: args.resourceKey ?? null,
        limit: args.limit ?? 50,
        offset: args.offset ?? 0,
      })
    },

    myRolePermissions: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      if (me.adminAccess || me.roleAdminAccess || (await isRoleAdmin(me.roleId))) {
        const entities = await listPermissionEntities()
        return entities.map((entity) => fullAccessPermissionRow(entity.apiName))
      }
      if (!me.roleId) return []
      return listRolePermissions(String(me.roleId))
    },

    me: async (_: unknown, __: unknown, ctx: GraphQlAuthContext) => {
      const me = await requireAuthenticatedUser(ctx, {
        allowPasswordChange: true,
        // Keep real admin flags so "View as role" UI stays available.
        applyRolePreview: false,
      })
      const previewRaw =
        typeof ctx.rolePreview === 'string' ? ctx.rolePreview.trim() : ''
      if (!previewRaw || !(me.adminAccess || me.roleAdminAccess)) {
        return {
          ...me,
          accessAllLocations: Boolean(me.accessAllLocations),
          currentLocationId: me.currentLocationId ?? null,
          rolePreviewActorId: null,
        }
      }
      try {
        const previewed = await applyRolePreview(me, previewRaw)
        return {
          ...me,
          accessAllLocations: Boolean(me.accessAllLocations),
          currentLocationId: me.currentLocationId ?? null,
          rolePreviewActorId: previewed.id ?? null,
        }
      } catch {
        return {
          ...me,
          accessAllLocations: Boolean(me.accessAllLocations),
          currentLocationId: me.currentLocationId ?? null,
          rolePreviewActorId: null,
        }
      }
    },

    availableLocations: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      // Home-region / create pickers: admin or all-regions → every active region;
      // scoped users → only listAvailableLocationIdsForMe (usually their home).
      const me = await requireAuthenticatedUser(ctx)
      const allowAll = Boolean(
        me.accessAllLocations || me.adminAccess || me.roleAdminAccess,
      )
      const active = (await listAppLocationsAdmin()).filter(
        (region) => region.isActive,
      )
      if (allowAll) return active
      const allowed = new Set(await listAvailableLocationIdsForMe(me))
      return active.filter((region) => allowed.has(region.id))
    },

    users: async (
      _: unknown,
      args: {
        ids?: string[] | null
        search?: string | null
        fields?: string[] | null
        limit?: number | null
        sort?: string[] | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      // Auth required (anonymous denied). Emails (projection + search) only for admins;
      // non-admin directory pulls are capped so the full user list cannot be dumped.
      const me = await assertEntityPermission(ctx, 'users', 'read')
      const isAdmin = Boolean(me.adminAccess || me.roleAdminAccess)
      const requestedLimit = args.limit ?? null
      const limit =
        isAdmin || (args.ids?.length ?? 0) > 0
          ? requestedLimit
          : Math.min(
              requestedLimit == null || requestedLimit < 0 ? NON_ADMIN_USER_LIST_LIMIT : requestedLimit,
              NON_ADMIN_USER_LIST_LIMIT,
            )
      return listUsers({
        ids: args.ids ?? null,
        search: args.search ?? null,
        fields: args.fields ?? null,
        limit,
        sort: args.sort ?? null,
        includeEmail: isAdmin,
      })
    },

    presets: async (
      _: unknown,
      args: {
        fields?: string[] | null
        filter?: Record<string, unknown> | null
        sort?: string[] | null
        limit?: number | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const visibility = await resolveListVisibility(me)
      return listPresets({
        fields: args.fields?.length
          ? args.fields
          : ['id', 'collection', 'bookmark', 'filter'],
        filter: args.filter ?? null,
        sort: args.sort ?? null,
        limit: args.limit ?? -1,
        visibility,
      })
    },

    dashboards: async (
      _: unknown,
      args: {
        fields?: string[] | null
        sort?: string[] | null
        limit?: number | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const visibility = await resolveListVisibility(me)
      return listDashboards({
        fields: args.fields ?? null,
        sort: args.sort ?? null,
        limit: args.limit ?? -1,
        visibility,
      })
    },

    panels: async (
      _: unknown,
      args: {
        fields?: string[] | null
        filter?: Record<string, unknown> | null
        sort?: string[] | null
        limit?: number | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const visibility = await resolveListVisibility(me)
      const panels = await listPanels({
        fields: args.fields ?? null,
        filter: args.filter ?? null,
        sort: args.sort ?? null,
        limit: args.limit ?? -1,
        visibility,
      })
      // Panel options expose the source collection, filters and fields — hide
      // panels over collections the caller cannot read.
      const readable = await readableEntityNames(me)
      if (!readable) return panels
      return panels.filter((panel) => {
        const options = panel.options
        const collection =
          options && typeof options === 'object' && !Array.isArray(options)
            ? (options as { collection?: unknown }).collection
            : null
        return typeof collection !== 'string' || !collection || readable.has(collection)
      })
    },

    aggregateRecords: async (
      _: unknown,
      args: {
        entity: string
        aggregate: Record<string, unknown>
        groupBy?: string[] | null
        filter?: Record<string, unknown> | null
        limit?: number | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.entity, 'read')
      return aggregateRecords(
        args.entity,
        {
          aggregate: args.aggregate ?? {},
          groupBy: args.groupBy ?? null,
          filter: args.filter ?? null,
          limit: args.limit ?? -1,
        },
        { me },
      )
    },

    scheduledTasks: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listScheduledTasks()
    },

    scheduledTaskRuns: async (
      _: unknown,
      args: { taskId: string; limit?: number | null },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listScheduledTaskRuns(String(args.taskId), args.limit ?? 20)
    },

    failedScheduledTaskRuns: async (
      _: unknown,
      args: { limit?: number | null },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listFailedScheduledTaskRuns(args.limit ?? 50)
    },

    flowTriggers: async (
      _: unknown,
      __: unknown,
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listFlowTriggers()
    },

    failedFlowDispatches: async (
      _: unknown,
      args: { limit?: number | null },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listFailedFlowDispatches(args.limit ?? 50)
    },

    flowDispatches: async (
      _: unknown,
      args: { flowKey?: string | null; limit?: number | null },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return listFlowDispatches({
        flowKey: args.flowKey ?? null,
        limit: args.limit ?? 50,
      })
    },

    itemGroupPriceTree: async (
      _: unknown,
      args: {
        priceGroupId?: string | null
        filter?: Record<string, unknown> | null
        fields?: string[] | null
        flatten?: boolean | null
        config?: Record<string, unknown> | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const config = (args.config ?? {}) as Record<string, unknown>
      const groupCollection = String(config.groupCollection ?? '').trim()
      const itemPriceCollection = String(config.itemPriceCollection ?? '').trim()
      if (!groupCollection || !itemPriceCollection) {
        throw new Error('itemGroupPriceTree requires a config object from Tree settings.')
      }
      await assertEntityPermission(ctx, groupCollection, 'read')
      const me = await assertEntityPermission(ctx, itemPriceCollection, 'read')
      const result = await loadItemGroupPriceTree({
        priceGroupId: args.priceGroupId ?? null,
        filter: args.filter ?? null,
        fields: args.fields ?? null,
        config: args.config ?? null,
        access: { me },
      })
      const includeRows = args.flatten !== false
      return {
        tree: result.tree,
        rows: includeRows ? result.rows : [],
        sections: result.sections,
      }
    },
  },

  Mutation: {
    upsertDashboard: async (
      _: unknown,
      args: {
        input: {
          id?: string | null
          name: string
          icon?: string | null
          note?: string | null
          color?: string | null
          roleId?: string | null
          sourceSnapshot?: Record<string, unknown> | null
          lastRefreshedAt?: string | null
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return upsertDashboard(args.input)
    },

    deleteDashboard: async (
      _: unknown,
      args: { id: string },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return deleteDashboard(args.id)
    },

    upsertPanel: async (
      _: unknown,
      args: {
        input: {
          id?: string | null
          dashboard: string
          name?: string | null
          icon?: string | null
          color?: string | null
          show_header?: boolean | null
          note?: string | null
          type: string
          position_x?: number | null
          position_y?: number | null
          width?: number | null
          height?: number | null
          options?: Record<string, unknown> | null
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return upsertPanel(args.input)
    },

    deletePanel: async (
      _: unknown,
      args: { id: string },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return deletePanel(args.id)
    },

    upsertLayoutSetting: async (
      _: unknown,
      args: {
        input: {
          settingId?: string | null
          entityApiName: string
          groupKey: string
          subGroup?: string | null
          roleId?: string | null
          name?: string | null
          body: Record<string, unknown>
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const input = await authorizeLayoutSettingUpsert(me, args.input)
      const saved = await upsertLayoutSettingRow(input)
      const layoutKey = [
        input.entityApiName,
        input.groupKey,
        input.subGroup || '',
        input.roleId || '',
      ].join(':')
      await recordConfigAudit(me, {
        action: input.settingId ? 'UPDATE' : 'CREATE',
        resourceType: 'layout',
        resourceKey: layoutKey,
        summary: `${input.settingId ? 'Updated' : 'Created'} layout ${layoutKey}`,
        after: {
          settingId: saved?.id ?? input.settingId,
          entityApiName: input.entityApiName,
          groupKey: input.groupKey,
          subGroup: input.subGroup,
          roleId: input.roleId,
          name: input.name,
        },
      })
      return saved
    },

    deleteLayoutSetting: async (
      _: unknown,
      args: { settingId: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      const settingKey = String(args.settingId)
      let layoutId: string
      try {
        const existing = await authorizeLayoutSettingDelete(me, settingKey)
        layoutId = existing.id
      } catch (err) {
        if (err instanceof Error && err.message === 'Layout setting not found') {
          return false
        }
        throw err
      }
      await query(`DELETE FROM public.layout_settings WHERE id = $1::uuid`, [
        layoutId,
      ])
      await recordConfigAudit(me, {
        action: 'DELETE',
        resourceType: 'layout',
        resourceKey: layoutId,
        summary: `Deleted layout setting ${layoutId}`,
      })
      return true
    },

    createRecord: async (
      _: unknown,
      args: { entity: string; data: Record<string, unknown>; fields?: string[] | null },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.entity, 'create')
      const actorUserId = actorIdFromMe(me)
      const created = await createRecord(
        args.entity,
        args.data ?? {},
        args.fields ?? null,
        { actorUserId, access: { me } },
      )
      const recordId = String(created.id ?? '')
      if (recordId) {
        await auditAfterMutation({
          audit: async () => {
            let after: Record<string, unknown> = created
            try {
              after = await findOneRecordAuditSnapshot(
                args.entity,
                recordId,
                SYSTEM_RECORD_ACCESS,
              )
            } catch {
              after = created
            }
            await writeEntityAudit({
              entityApiName: args.entity,
              recordId,
              action: 'CREATE',
              after,
              userId: actorUserId,
            })
          },
          compensate: async () => {
            await softDeleteRecord(args.entity, recordId, undefined, {
              actorUserId,
              access: SYSTEM_RECORD_ACCESS,
            })
          },
        })
      }
      return redactRecordForMe(me, args.entity, created)
    },

    updateRecord: async (
      _: unknown,
      args: {
        entity: string
        id: string
        data: Record<string, unknown>
        fields?: string[] | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.entity, 'update', {
        recordId: args.id,
      })
      const actorUserId = actorIdFromMe(me)
      let before: Record<string, unknown> | null = null
      try {
        before = await findOneRecordAuditSnapshot(
          args.entity,
          String(args.id),
          SYSTEM_RECORD_ACCESS,
        )
      } catch {
        before = null
      }
      const updated = await updateRecord(
        args.entity,
        String(args.id),
        args.data ?? {},
        args.fields ?? null,
        { actorUserId, access: { me } },
      )
      await auditAfterMutation({
        audit: async () => {
          // Full physical row + shallow O2M/M2M/M2A links for Activity deltas.
          let after: Record<string, unknown> = updated
          try {
            after = await findOneRecordAuditSnapshot(
              args.entity,
              String(args.id),
              SYSTEM_RECORD_ACCESS,
            )
          } catch {
            after = updated
          }
          await writeEntityAudit({
            entityApiName: args.entity,
            recordId: String(args.id),
            action: 'UPDATE',
            before,
            after,
            userId: actorUserId,
          })
        },
        compensate: before
          ? async () => {
              const rollback = { ...before }
              delete rollback.id
              await updateRecord(
                args.entity,
                String(args.id),
                rollback,
                null,
                { actorUserId, access: SYSTEM_RECORD_ACCESS },
              )
            }
          : undefined,
      })
      return redactRecordForMe(me, args.entity, updated)
    },

    runOpenRecordAutomations: async (
      _: unknown,
      args: {
        entity: string
        id: string
        fields?: string[] | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.entity, 'read', {
        recordId: args.id,
      })
      const actorUserId = actorIdFromMe(me)
      let before: Record<string, unknown> | null = null
      try {
        before = await findOneRecord(
          args.entity,
          String(args.id),
          null,
          SYSTEM_RECORD_ACCESS,
        )
      } catch {
        before = null
      }
      const result = await runOpenRecordAutomations(
        args.entity,
        String(args.id),
        args.fields ?? null,
        { actorUserId, access: { me } },
      )
      const applied = result[OPEN_AUTOMATIONS_APPLIED_KEY] === true
      if (applied) {
        await auditAfterMutation({
          audit: async () => {
            let after: Record<string, unknown> = { ...result }
            delete after[OPEN_AUTOMATIONS_APPLIED_KEY]
            try {
              after = await findOneRecord(
                args.entity,
                String(args.id),
                null,
                SYSTEM_RECORD_ACCESS,
              )
            } catch {
              // keep cleaned result
            }
            await writeEntityAudit({
              entityApiName: args.entity,
              recordId: String(args.id),
              action: 'UPDATE',
              before,
              after,
              userId: actorUserId,
            })
          },
        })
      }
      return redactRecordForMe(me, args.entity, result)
    },

    softDeleteRecord: async (
      _: unknown,
      args: { entity: string; id: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.entity, 'delete')
      const actorUserId = actorIdFromMe(me)
      let before: Record<string, unknown> | null = null
      try {
        before = await findOneRecord(
          args.entity,
          String(args.id),
          null,
          SYSTEM_RECORD_ACCESS,
        )
      } catch {
        before = null
      }
      const deleted = await softDeleteRecord(args.entity, String(args.id), undefined, {
        actorUserId,
        access: { me },
      })
      await auditAfterMutation({
        audit: async () => {
          await writeEntityAudit({
            entityApiName: args.entity,
            recordId: String(args.id),
            action: 'SOFT_DELETE',
            before,
            after: deleted,
            userId: actorUserId,
          })
        },
        compensate: async () => {
          await restoreRecord(
            args.entity,
            String(args.id),
            undefined,
            SYSTEM_RECORD_ACCESS,
          )
        },
      })
      return redactRecordForMe(me, args.entity, deleted)
    },

    deleteRecord: async (
      _: unknown,
      args: { entity: string; id: string },
      ctx: GraphQlAuthContext,
    ) => {
      // Hard delete is admin-only (softDeleteRecord covers normal delete permission).
      const me = await requireAdminAccess(ctx)
      const actorUserId = actorIdFromMe(me)
      let before: Record<string, unknown> | null = null
      try {
        // Load with caller access so region scope applies (admin ≠ all-regions).
        before = await findOneRecord(
          args.entity,
          String(args.id),
          null,
          { me },
        )
      } catch {
        before = null
      }
      await hardDeleteAfterAudit({
        audit: async () => {
          await writeEntityAudit({
            entityApiName: args.entity,
            recordId: String(args.id),
            action: 'DELETE',
            before,
            after: null,
            userId: actorUserId,
          })
        },
        delete: async () => {
          await hardDeleteRecord(args.entity, String(args.id), { me })
        },
      })
      return true
    },

    restoreRecord: async (
      _: unknown,
      args: { entity: string; id: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await assertEntityPermission(ctx, args.entity, 'update')
      const actorUserId = actorIdFromMe(me)
      let before: Record<string, unknown> | null = null
      try {
        // Soft-deleted rows may be invisible to user findOne; load as system then
        // enforce owner RLS explicitly (admins bypass inside assert).
        before = await findOneRecord(
          args.entity,
          String(args.id),
          null,
          SYSTEM_RECORD_ACCESS,
        )
      } catch {
        before = null
      }
      if (before) {
        await assertOwnerAccessIfNeeded(
          args.entity,
          { me },
          before,
          'update',
        )
      } else {
        await assertOwnerAccessIfNeeded(
          args.entity,
          { me },
          { user_created: null },
          'update',
        )
      }
      const restored = await restoreRecord(args.entity, String(args.id), undefined, {
        me,
      })
      await auditAfterMutation({
        audit: async () => {
          await writeEntityAudit({
            entityApiName: args.entity,
            recordId: String(args.id),
            action: 'RESTORE',
            before,
            after: restored,
            userId: actorUserId,
          })
        },
        compensate: async () => {
          await softDeleteRecord(args.entity, String(args.id), undefined, {
            actorUserId,
            access: SYSTEM_RECORD_ACCESS,
          })
        },
      })
      return redactRecordForMe(me, args.entity, restored)
    },

    runSchemaDriftCheck: async (
      _: unknown,
      args: { entity?: string | null },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return runSchemaDriftCheck({ entityApiName: args.entity })
    },

    runSchemaSync: async (
      _: unknown,
      args: { entity: string; dryRun?: boolean | null },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return runSchemaSync({
        entityApiName: args.entity,
        dryRun: args.dryRun !== false,
      })
    },

    upsertEntityUniqueGroups: async (
      _: unknown,
      args: {
        entity: string
        groups: Array<{ name: string; fields: string[] }>
        applyIndexes?: boolean | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      const entityApiName = String(args.entity || '').trim()
      if (!entityApiName) throw new Error('entity is required')
      const saved = await saveEntityUniqueGroups(
        entityApiName,
        (args.groups ?? []).map((g) => ({
          name: String(g.name || ''),
          fields: (g.fields ?? []).map(String),
        })),
      )
      clearCrmStorageCache()
      if (args.applyIndexes !== false) {
        const actions = await planUniqueIndexActions(entityApiName)
        await applyUniqueIndexActions(actions)
      }
      return saved
    },

    upsertEntityAutomations: async (
      _: unknown,
      args: {
        entity: string
        automations: Array<{
          id?: string | null
          name: string
          enabled?: boolean | null
          sort?: number | null
          triggers?: string[] | null
          logic?: string | null
          conditions?: Array<{
            field: string
            operator: string
            value?: unknown
            valueSource?: string | null
            compareField?: string | null
          }> | null
          requireChanged?: string[] | null
          setFields?: Record<string, unknown> | null
          actions?: Array<{
            type: string
            severity?: string | null
            message?: string | null
            flowKey?: string | null
          }> | null
        }>
      },
      ctx: GraphQlAuthContext,
    ): Promise<EntityRecordAutomation[]> => {
      const me = await requireAdminAccess(ctx)
      const entityApiName = String(args.entity || '').trim()
      if (!entityApiName) throw new Error('entity is required')
      const before = await loadEntityAutomations(entityApiName)
      const saved = await saveEntityAutomations(
        entityApiName,
        (args.automations ?? []).map((rule, index) => ({
          id: String(rule.id || `auto_${index + 1}`),
          name: String(rule.name || `Rule ${index + 1}`),
          enabled: rule.enabled !== false,
          sort:
            typeof rule.sort === 'number' && Number.isFinite(rule.sort)
              ? Math.trunc(rule.sort)
              : (index + 1) * 10,
          triggers: (rule.triggers ?? ['create', 'update']) as EntityRecordAutomation['triggers'],
          logic: (rule.logic === 'or' ? 'or' : 'and') as EntityRecordAutomation['logic'],
          conditions: (rule.conditions ?? []).map((c) => ({
            field: String(c.field || ''),
            operator: String(c.operator || ''),
            value: c.value,
            valueSource:
              String(c.valueSource || '').toLowerCase() === 'field'
                ? 'field'
                : 'literal',
            compareField: c.compareField
              ? String(c.compareField)
              : undefined,
          })),
          requireChanged: (rule.requireChanged ?? []).map(String),
          setFields: (rule.setFields && typeof rule.setFields === 'object'
            ? rule.setFields
            : {}) as Record<string, unknown>,
          actions: (rule.actions ?? []).map((action) => {
            const type = String(action.type || '')
              .trim()
              .toLowerCase()
            if (type === 'break') return { type: 'break' as const }
            if (
              type === 'trigger_flow' ||
              type === 'triggerflow' ||
              type === 'flow'
            ) {
              return {
                type: 'trigger_flow' as const,
                flowKey: String(action.flowKey || '').trim(),
              }
            }
            const severityRaw = String(action.severity || 'info')
              .trim()
              .toLowerCase()
            return {
              type: 'notify' as const,
              severity:
                severityRaw === 'warn' ||
                severityRaw === 'warning' ||
                severityRaw === 'alarm'
                  ? ('warn' as const)
                  : ('info' as const),
              message: String(action.message || '').trim(),
            }
          }),
        })),
      )
      clearCrmStorageCache()
      await recordConfigAudit(me, {
        action: 'REPLACE',
        resourceType: 'automation',
        resourceKey: entityApiName,
        summary: `Replaced record automations for ${entityApiName}`,
        before: { automations: before },
        after: { automations: saved },
      })
      return saved
    },

    updateEntityMeta: async (
      _: unknown,
      args: {
        entity: string
        input: {
          label?: string | null
          note?: string | null
          icon?: string | null
          displayTemplate?: string | null
          hidden?: boolean | null
          singleton?: boolean | null
          internal?: boolean | null
          accountability?: string | null
          defaultFieldSensitivity?: number | null
          rowLevelSecurity?: string | null
          inheritOwnerFrom?: string | null
          rowLevelReadAlsoIf?: string[] | null
          rowLevelReadAlsoIfSameRole?: boolean | null
          rowLevelReadAlsoIfSameTeam?: boolean | null
          rowLevelFilterByUserRegion?: boolean | null
          shareAcrossLocations?: boolean | null
          archive?: unknown
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const entityApiName = String(args.entity || '').trim()
      if (!entityApiName) throw new Error('entity is required')
      const input = args.input ?? {}
      const accountability =
        input.accountability === undefined
          ? undefined
          : input.accountability === null || input.accountability === ''
            ? null
            : parseAccountability(input.accountability)
      const defaultFieldSensitivity =
        input.defaultFieldSensitivity === undefined
          ? undefined
          : clampSensitivity(input.defaultFieldSensitivity)
      const rowLevelSecurity =
        input.rowLevelSecurity === undefined
          ? undefined
          : parseRowLevelSecurity(input.rowLevelSecurity)
      const inheritOwnerFrom =
        input.inheritOwnerFrom === undefined
          ? undefined
          : parseInheritOwnerFrom(input.inheritOwnerFrom)
      const rowLevelReadAlsoIf =
        input.rowLevelReadAlsoIf === undefined
          ? undefined
          : parseReadAlsoIf(input.rowLevelReadAlsoIf ?? [])
      const rowLevelReadAlsoIfSameRole =
        input.rowLevelReadAlsoIfSameRole === undefined
          ? undefined
          : parseReadAlsoIfSameRole(input.rowLevelReadAlsoIfSameRole)
      const rowLevelReadAlsoIfSameTeam =
        input.rowLevelReadAlsoIfSameTeam === undefined
          ? undefined
          : parseReadAlsoIfSameTeam(input.rowLevelReadAlsoIfSameTeam)
      const rowLevelFilterByUserRegion =
        input.rowLevelFilterByUserRegion === undefined
          ? undefined
          : parseFilterByUserRegion(input.rowLevelFilterByUserRegion)
      const shareAcrossLocations =
        input.shareAcrossLocations === undefined
          ? undefined
          : parseShareAcrossLocations(input.shareAcrossLocations)
      const archive =
        input.archive === undefined
          ? undefined
          : input.archive === null
            ? null
            : serializeArchiveConfig(input.archive)

      const beforeRows = await query(
        `SELECT * FROM public.entities WHERE api_name = $1 AND deleted_at IS NULL LIMIT 1`,
        [entityApiName],
      )
      if (!beforeRows[0]) throw new Error(`Entity not found: ${entityApiName}`)
      const beforeMapped = mapEntityBase(beforeRows[0])
      const before = {
        label: beforeMapped.label,
        note: beforeMapped.note,
        icon: beforeMapped.icon,
        displayTemplate: beforeMapped.displayTemplate,
        hidden: beforeMapped.hidden,
        singleton: beforeMapped.singleton,
        internal: beforeMapped.internal,
        accountability: beforeMapped.accountability,
        defaultFieldSensitivity: beforeMapped.defaultFieldSensitivity,
        rowLevelSecurity: beforeMapped.rowLevelSecurity,
        inheritOwnerFrom: beforeMapped.inheritOwnerFrom,
        rowLevelReadAlsoIf: beforeMapped.rowLevelReadAlsoIf,
        rowLevelReadAlsoIfSameRole: beforeMapped.rowLevelReadAlsoIfSameRole,
        rowLevelReadAlsoIfSameTeam: beforeMapped.rowLevelReadAlsoIfSameTeam,
        rowLevelFilterByUserRegion: beforeMapped.rowLevelFilterByUserRegion,
        shareAcrossLocations: beforeMapped.shareAcrossLocations,
        archive: beforeMapped.archive,
      }

      const after = {
        label: input.label,
        note: input.note,
        icon: input.icon,
        displayTemplate: input.displayTemplate,
        hidden: input.hidden,
        singleton: input.singleton,
        internal: input.internal,
        accountability,
        defaultFieldSensitivity,
        rowLevelSecurity,
        inheritOwnerFrom,
        rowLevelReadAlsoIf,
        rowLevelReadAlsoIfSameRole,
        rowLevelReadAlsoIfSameTeam,
        rowLevelFilterByUserRegion,
        shareAcrossLocations,
        archive,
      }
      await updateEntityMeta(entityApiName, after)
      clearCrmStorageCache()
      const shareToggled =
        shareAcrossLocations !== undefined &&
        Boolean(before.shareAcrossLocations) !== Boolean(shareAcrossLocations)
      await recordConfigAudit(me, {
        action: 'UPDATE',
        resourceType: 'entity',
        resourceKey: entityApiName,
        summary: shareToggled
          ? `Updated entity meta ${entityApiName} (shareAcrossLocations ${
              shareAcrossLocations ? 'on' : 'off'
            })`
          : `Updated entity meta ${entityApiName}`,
        before,
        after: after as Record<string, unknown>,
      })

      const rows = await query(
        `SELECT * FROM public.entities WHERE api_name = $1 AND deleted_at IS NULL LIMIT 1`,
        [entityApiName],
      )
      if (!rows[0]) throw new Error(`Entity not found: ${entityApiName}`)
      return mapEntityBase(rows[0])
    },

    createRegistryEntity: async (
      _: unknown,
      args: {
        input: {
          apiName: string
          label: string
          note?: string | null
          icon?: string | null
          singleton?: boolean | null
          hidden?: boolean | null
          displayTemplate?: string | null
          group?: string | null
        }
        applyDdl?: boolean | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const input = args.input ?? ({} as { apiName: string; label: string })
      if (!String(input.apiName || '').trim()) {
        throw new Error('input.apiName is required')
      }
      if (!String(input.label || '').trim() && !String(input.apiName || '').trim()) {
        throw new Error('input.label or apiName is required')
      }
      const created = await createRegistryEntity(
        {
          apiName: String(input.apiName),
          label: String(input.label || input.apiName),
          note: input.note,
          icon: input.icon,
          singleton: Boolean(input.singleton),
          hidden: Boolean(input.hidden),
          displayTemplate: input.displayTemplate,
          group: input.group,
        },
        { applyDdl: args.applyDdl !== false },
      )
      await recordConfigAudit(me, {
        action: 'CREATE',
        resourceType: 'entity',
        resourceKey: created.apiName,
        summary: `Created entity ${created.apiName}`,
        after: {
          apiName: created.apiName,
          label: input.label,
          hidden: input.hidden,
        },
      })
      const rows = await query(
        `SELECT * FROM public.entities WHERE api_name = $1 AND deleted_at IS NULL LIMIT 1`,
        [created.apiName],
      )
      if (!rows[0]) throw new Error(`Entity not found after create: ${created.apiName}`)
      return mapEntityBase(rows[0])
    },

    deleteRegistryEntity: async (
      _: unknown,
      args: { entity: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const entityApiName = String(args.entity || '').trim()
      if (!entityApiName) throw new Error('entity is required')
      const ok = await deleteRegistryEntity(entityApiName)
      await recordConfigAudit(me, {
        action: 'DELETE',
        resourceType: 'entity',
        resourceKey: entityApiName,
        summary: `Soft-deleted entity ${entityApiName}`,
      })
      return ok
    },

    createAppRole: async (
      _: unknown,
      args: {
        input: {
          name: string
          isAdmin?: boolean | null
          canAuthorReports?: boolean | null
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const created = await createAppRole({
        name: args.input.name,
        isAdmin: args.input.isAdmin,
        canAuthorReports: args.input.canAuthorReports,
      })
      await recordConfigAudit(me, {
        action: 'CREATE',
        resourceType: 'role',
        resourceKey: String(created.id),
        summary: `Created role ${args.input.name}`,
        after: {
          id: created.id,
          name: args.input.name,
          isAdmin: args.input.isAdmin,
          canAuthorReports: args.input.canAuthorReports,
        },
      })
      return created
    },

    updateAppRole: async (
      _: unknown,
      args: {
        id: string
        input: {
          name?: string | null
          isAdmin?: boolean | null
          canAuthorReports?: boolean | null
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const id = String(args.id)
      const updated = await updateAppRole(id, args.input ?? {})
      await recordConfigAudit(me, {
        action: 'UPDATE',
        resourceType: 'role',
        resourceKey: id,
        summary: `Updated role ${id}`,
        after: { ...(args.input ?? {}), id },
      })
      return updated
    },

    deleteAppRole: async (
      _: unknown,
      args: { id: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const id = String(args.id)
      const ok = await deleteAppRole(id)
      await recordConfigAudit(me, {
        action: 'DELETE',
        resourceType: 'role',
        resourceKey: id,
        summary: `Deleted role ${id}`,
      })
      return ok
    },

    createAppUser: async (
      _: unknown,
      args: {
        input: {
          email: string
          firstName?: string | null
          lastName?: string | null
          roleId?: string | null
          locationId?: string | null
          accessAllLocations?: boolean | null
          password?: string | null
          isActive?: boolean | null
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const created = await createAppUser(args.input)
      await recordConfigAudit(me, {
        action: 'CREATE',
        resourceType: 'user',
        resourceKey: String(created.id ?? args.input.email),
        summary: `Created user ${args.input.email}`,
        after: {
          email: args.input.email,
          roleId: args.input.roleId,
          locationId: args.input.locationId,
          accessAllLocations: args.input.accessAllLocations,
          isActive: args.input.isActive,
          passwordSet: Boolean(args.input.password),
        },
      })
      return created
    },

    updateAppUser: async (
      _: unknown,
      args: {
        id: string
        input: {
          email?: string | null
          firstName?: string | null
          lastName?: string | null
          roleId?: string | null
          locationId?: string | null
          accessAllLocations?: boolean | null
          isActive?: boolean | null
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const id = String(args.id)
      const updated = await updateAppUser(id, args.input ?? {})
      await recordConfigAudit(me, {
        action: 'UPDATE',
        resourceType: 'user',
        resourceKey: id,
        summary: `Updated user ${id}`,
        after: { ...(args.input ?? {}), id },
      })
      return updated
    },

    updateMyLocation: async (
      _: unknown,
      args: { locationId?: string | null },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx, {
        applyRolePreview: false,
      })
      const userId = typeof me.id === 'string' ? me.id.trim() : ''
      if (!userId) throw new Error('Authentication required')

      const allowAllLocations = Boolean(
        me.accessAllLocations || me.adminAccess || me.roleAdminAccess,
      )
      const locationId =
        args.locationId === undefined || args.locationId === null
          ? null
          : String(args.locationId).trim() || null

      const allowedLocationIds = allowAllLocations
        ? undefined
        : await listAvailableLocationIdsForMe(me)
      const updated = await updateMyLocation(userId, locationId, {
        allowAllLocations,
        allowedLocationIds,
      })
      await recordConfigAudit(me, {
        action: 'UPDATE',
        resourceType: 'user',
        resourceKey: userId,
        summary: locationId
          ? `Updated own home location to ${locationId}`
          : 'Updated own location access to all locations',
        after: {
          locationId: updated.locationId,
          accessAllLocations: updated.accessAllLocations,
        },
      })

      const next = await requireAuthenticatedUser(ctx, {
        applyRolePreview: false,
      })
      return {
        ...next,
        accessAllLocations: Boolean(next.accessAllLocations),
        currentLocationId: next.currentLocationId ?? null,
        rolePreviewActorId: null,
      }
    },

    createAppTeam: async (
      _: unknown,
      args: { input: { name: string; isActive?: boolean | null } },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const created = await createAppTeam(args.input)
      await recordConfigAudit(me, {
        action: 'CREATE',
        resourceType: 'team',
        resourceKey: String(created.id),
        summary: `Created team ${created.name}`,
        after: { name: created.name, isActive: created.isActive },
      })
      return created
    },

    updateAppTeam: async (
      _: unknown,
      args: {
        id: string
        input: { name?: string | null; isActive?: boolean | null }
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const id = String(args.id)
      const updated = await updateAppTeam(id, args.input ?? {})
      await recordConfigAudit(me, {
        action: 'UPDATE',
        resourceType: 'team',
        resourceKey: id,
        summary: `Updated team ${id}`,
        after: { ...(args.input ?? {}), id },
      })
      return updated
    },

    deleteAppTeam: async (
      _: unknown,
      args: { id: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const id = String(args.id)
      const ok = await deleteAppTeam(id)
      await recordConfigAudit(me, {
        action: 'DELETE',
        resourceType: 'team',
        resourceKey: id,
        summary: `Deleted team ${id}`,
      })
      return ok
    },

    replaceTeamMembers: async (
      _: unknown,
      args: { teamId: string; userIds: string[] },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const teamId = String(args.teamId)
      const updated = await replaceTeamMembers(teamId, args.userIds ?? [])
      await recordConfigAudit(me, {
        action: 'REPLACE',
        resourceType: 'team_members',
        resourceKey: teamId,
        summary: `Replaced members for team ${teamId}`,
        after: { teamId, userIds: updated.memberUserIds },
      })
      return updated
    },

    createAppLocation: async (
      _: unknown,
      args: { input: CreateAppLocationInput },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const created = await createAppLocation(args.input)
      await recordConfigAudit(me, {
        action: 'CREATE',
        resourceType: 'region',
        resourceKey: String(created.id),
        summary: `Created region ${created.name}`,
        after: { name: created.name, isActive: created.isActive },
      })
      return created
    },

    updateAppLocation: async (
      _: unknown,
      args: {
        id: string
        input: UpdateAppLocationInput
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const id = String(args.id)
      const updated = await updateAppLocation(id, args.input ?? {})
      await recordConfigAudit(me, {
        action: 'UPDATE',
        resourceType: 'region',
        resourceKey: id,
        summary: `Updated region ${id}`,
        after: { ...(args.input ?? {}), id },
      })
      return updated
    },

    deleteAppLocation: async (
      _: unknown,
      args: { id: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const id = String(args.id)
      const ok = await deleteAppLocation(id)
      await recordConfigAudit(me, {
        action: 'DELETE',
        resourceType: 'region',
        resourceKey: id,
        summary: `Deleted region ${id}`,
      })
      return ok
    },

    setAppUserPassword: async (
      _: unknown,
      args: { id: string; password: string },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const id = String(args.id)
      const ok = await setAppUserPassword(id, String(args.password ?? ''))
      await recordConfigAudit(me, {
        action: 'UPDATE',
        resourceType: 'user',
        resourceKey: id,
        summary: `Reset password for user ${id}`,
        after: { passwordChanged: true },
      })
      return ok
    },

    transferOwnedRecords: async (
      _: unknown,
      args: {
        fromOwnerId: string
        toOwnerId: string
        entityApiNames?: string[] | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const result = await transferOwnedRecords({
        fromOwnerId: String(args.fromOwnerId ?? ''),
        toOwnerId: String(args.toOwnerId ?? ''),
        entityApiNames: args.entityApiNames ?? null,
        access: { me },
        actorUserId: actorIdFromMe(me),
      })
      await recordConfigAudit(me, {
        action: 'UPDATE',
        resourceType: 'user',
        resourceKey: String(args.fromOwnerId ?? ''),
        summary: `Transferred owned records to ${args.toOwnerId} (${result.totalUpdated} updated)`,
        after: {
          fromOwnerId: result.fromOwnerId,
          toOwnerId: result.toOwnerId,
          totalUpdated: result.totalUpdated,
          totalSkipped: result.totalSkipped,
          entities: result.entities,
        },
      })
      return result
    },

    replaceRolePermissions: async (
      _: unknown,
      args: {
        roleId: string
        permissions: Array<{
          entityApiName: string
          canCreate: boolean
          canRead: boolean
          canUpdate: boolean
          canDelete: boolean
          canImport: boolean
          canExport: boolean
          canViewAll?: boolean | null
          canModifyAll?: boolean | null
          maxReadSensitivity?: number | null
          maxEditSensitivity?: number | null
        }>
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const roleId = String(args.roleId)
      const permissions = args.permissions ?? []
      const result = await replaceRolePermissions(roleId, permissions)
      await recordConfigAudit(me, {
        action: 'REPLACE',
        resourceType: 'role_permissions',
        resourceKey: roleId,
        summary: `Replaced permissions for role ${roleId} (${permissions.length} rows)`,
        after: { roleId, permissions },
      })
      return result
    },

    setFieldIsUnique: async (
      _: unknown,
      args: {
        entity: string
        field: string
        isUnique: boolean
        applyIndexes?: boolean | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      const entityApiName = String(args.entity || '').trim()
      const fieldApiName = String(args.field || '').trim()
      if (!entityApiName || !fieldApiName) {
        throw new Error('entity and field are required')
      }
      const ok = await writeFieldIsUnique(
        entityApiName,
        fieldApiName,
        Boolean(args.isUnique),
      )
      if (!ok) throw new Error(`Field not found: ${entityApiName}.${fieldApiName}`)
      clearCrmStorageCache()
      if (args.applyIndexes !== false) {
        const actions = await planUniqueIndexActions(entityApiName)
        await applyUniqueIndexActions(actions)
      }
      return true
    },

    createRegistryField: async (
      _: unknown,
      args: {
        entity: string
        input: RegistryFieldInput
        applyDdl?: boolean | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const entityApiName = String(args.entity || '').trim()
      if (!entityApiName) throw new Error('entity is required')
      if (!args.input?.apiName?.trim()) throw new Error('input.apiName is required')
      if (!args.input?.label?.trim() && !args.input?.apiName?.trim()) {
        throw new Error('input.label or apiName is required')
      }
      const fieldApiName = String(args.input.apiName)
      const row = await createRegistryField(
        entityApiName,
        {
          apiName: fieldApiName,
          label: String(args.input.label || args.input.apiName),
          type: String(args.input.type || 'STRING'),
          interface: String(args.input.interface || ''),
          required: args.input.required,
          readonly: args.input.readonly,
          hidden: args.input.hidden,
          sort: args.input.sort ?? undefined,
          options: args.input.options as Record<string, unknown> | null,
          displayOptions: args.input.displayOptions as Record<string, unknown> | null,
          isUnique: args.input.isUnique,
          isIndexed: args.input.isIndexed,
          sensitivity: args.input.sensitivity,
          relationKind: args.input.relationKind,
          relatedEntity: args.input.relatedEntity,
          junctionEntity: args.input.junctionEntity,
          relationMeta: args.input.relationMeta as Record<string, unknown> | null,
        },
        { applyDdl: args.applyDdl !== false },
      )
      await recordConfigAudit(me, {
        action: 'CREATE',
        resourceType: 'field',
        resourceKey: `${entityApiName}.${fieldApiName}`,
        summary: `Created field ${entityApiName}.${fieldApiName}`,
        after: {
          entity: entityApiName,
          apiName: fieldApiName,
          sensitivity: args.input.sensitivity,
          type: args.input.type,
          interface: args.input.interface,
        },
      })
      return toGraphQlField(row)
    },

    updateRegistryField: async (
      _: unknown,
      args: {
        id: string
        input: RegistryFieldInput
        applyDdl?: boolean | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const id = String(args.id || '').trim()
      if (!id) throw new Error('id is required')
      const row = await updateRegistryField(
        id,
        {
          apiName: args.input.apiName ?? undefined,
          label: args.input.label ?? undefined,
          type: args.input.type ?? undefined,
          interface: args.input.interface ?? undefined,
          required: args.input.required,
          readonly: args.input.readonly,
          hidden: args.input.hidden,
          sort: args.input.sort ?? undefined,
          options: args.input.options as Record<string, unknown> | null | undefined,
          displayOptions: args.input.displayOptions as
            | Record<string, unknown>
            | null
            | undefined,
          isUnique: args.input.isUnique,
          isIndexed: args.input.isIndexed,
          sensitivity: args.input.sensitivity,
          relationKind: args.input.relationKind,
          relatedEntity: args.input.relatedEntity,
          junctionEntity: args.input.junctionEntity,
          relationMeta: args.input.relationMeta as Record<string, unknown> | null,
        },
        { applyDdl: args.applyDdl !== false },
      )
      const fieldApiName = String(row.apiName || args.input.apiName || id)
      await recordConfigAudit(me, {
        action: 'UPDATE',
        resourceType: 'field',
        resourceKey: fieldApiName,
        summary: `Updated field ${fieldApiName}`,
        after: {
          id,
          apiName: fieldApiName,
          sensitivity: args.input.sensitivity,
          hidden: args.input.hidden,
          readonly: args.input.readonly,
          options: args.input.options as Record<string, unknown> | null | undefined,
        },
      })
      return toGraphQlField(row)
    },

    deleteRegistryField: async (
      _: unknown,
      args: {
        entity: string
        field: string
        applyDdl?: boolean | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const entityApiName = String(args.entity || '').trim()
      const fieldApiName = String(args.field || '').trim()
      if (!entityApiName || !fieldApiName) {
        throw new Error('entity and field are required')
      }
      const ok = await deleteRegistryField(entityApiName, fieldApiName, {
        applyDdl: Boolean(args.applyDdl),
      })
      await recordConfigAudit(me, {
        action: 'DELETE',
        resourceType: 'field',
        resourceKey: `${entityApiName}.${fieldApiName}`,
        summary: `Deleted field ${entityApiName}.${fieldApiName}`,
      })
      return ok
    },

    upsertUserSetting: async (
      _: unknown,
      args: {
        userId: string
        collection: string
        groupKey: string
        key: string
        value?: unknown
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireSelfOrAdmin(ctx, String(args.userId))
      await upsertUserSetting({
        userId: String(args.userId),
        collection: args.collection,
        groupKey: args.groupKey,
        key: args.key,
        value: args.value ?? null,
      })
      return true
    },

    upsertOrgSetting: async (
      _: unknown,
      args: { key: string; value?: unknown },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAdminAccess(ctx)
      const key = String(args.key || '').trim()
      const beforeValue = await getOrgSetting(key)
      await upsertOrgSetting(key, args.value ?? null)
      await recordConfigAudit(me, {
        action: beforeValue == null ? 'CREATE' : 'UPDATE',
        resourceType: 'org_setting',
        resourceKey: key,
        summary: `${beforeValue == null ? 'Created' : 'Updated'} org setting ${key}`,
        before: beforeValue == null ? null : { value: beforeValue },
        after: { value: args.value ?? null },
      })
      return true
    },

    upsertRecentRecordView: async (
      _: unknown,
      args: {
        userId: string
        collection: string
        recordId: string
        viewedAt?: string | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireSelfOrAdmin(ctx, String(args.userId))
      return upsertRecentRecordView({
        userId: String(args.userId),
        collection: args.collection,
        recordId: String(args.recordId),
        viewedAt: args.viewedAt ?? null,
      })
    },

    upsertScheduledTask: async (
      _: unknown,
      args: {
        input: {
          id?: string | null
          key?: string | null
          name: string
          jobType: string
          cron?: string | null
          schedule?: unknown
          timezone?: string | null
          enabled?: boolean | null
          params?: Record<string, unknown> | null
          description?: string | null
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return upsertScheduledTask(args.input)
    },

    deleteScheduledTask: async (
      _: unknown,
      args: { id: string },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return deleteScheduledTask(String(args.id))
    },

    runScheduledTask: async (
      _: unknown,
      args: { id: string },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return runScheduledTask(String(args.id), 'manual')
    },

    upsertFlowTrigger: async (
      _: unknown,
      args: {
        input: {
          key: string
          handler: string
          enabled?: boolean | null
          config?: Record<string, unknown> | null
          description?: string | null
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return upsertFlowTrigger(args.input)
    },

    deleteFlowTrigger: async (
      _: unknown,
      args: { key: string },
      ctx: GraphQlAuthContext,
    ) => {
      await requireAdminAccess(ctx)
      return deleteFlowTrigger(String(args.key))
    },

    generateDocument: async (
      _: unknown,
      args: {
        input: {
          collectionName: string
          recordId: string
          templateId: string
          outputFormat?: string | null
          documentStatus?: string | null
          persist?: boolean | null
          renderOutput?: boolean | null
          valuesOverride?: Record<string, unknown> | null
          upsertMode?: string | null
        }
      },
      ctx: GraphQlAuthContext,
    ) => {
      const me = await requireAuthenticatedUser(ctx)
      return generateDocument(me, args.input)
    },

    generateScheduleSlots: async (
      _: unknown,
      args: {
        rangeStart: string
        rangeEnd: string
        providerIds?: string[] | null
        facilityIds?: string[] | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      await assertEntityPermission(ctx, SCHEDULE_SLOT_COLLECTION, 'create')
      return generateScheduleSlotsService({
        rangeStart: args.rangeStart,
        rangeEnd: args.rangeEnd,
        providerIds: args.providerIds ?? undefined,
        facilityIds: args.facilityIds ?? undefined,
      })
    },

    bulkUpdateRelatedFromAction: async (
      _: unknown,
      args: {
        collection: string
        recordId: string
        relatedCollection: string
        targetField: string
        sourcePath: string
        multiplier: number
        formula?: string | null
        sourceCollection?: string | null
        sourceLinkField?: string | null
        activeSourcesOnly?: boolean | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      const sourceCollection = String(args.sourceCollection ?? '').trim()
      await assertEntityPermission(ctx, args.collection, 'read')
      await assertEntityPermission(ctx, args.relatedCollection, 'read')
      const me = await assertEntityPermission(ctx, args.relatedCollection, 'update')
      if (sourceCollection) {
        await assertEntityPermission(ctx, sourceCollection, 'read')
        await assertEntityPermission(ctx, args.relatedCollection, 'create')
      }
      await assertFieldEditable(me, args.relatedCollection, args.targetField)
      await assertReadableQuery(me, sourceCollection || args.relatedCollection, {
        paths: [args.sourcePath],
      })
      if (sourceCollection && args.sourceLinkField) {
        await assertFieldEditable(me, args.relatedCollection, args.sourceLinkField)
      }
      const actorUserId = actorIdFromMe(me)
      try {
        return await bulkUpdateRelatedFromAction({
          collection: args.collection,
          recordId: String(args.recordId),
          relatedCollection: args.relatedCollection,
          targetField: args.targetField,
          sourcePath: args.sourcePath,
          multiplier: Number(args.multiplier),
          formula: args.formula ?? 'multiply',
          sourceCollection: sourceCollection || null,
          sourceLinkField: args.sourceLinkField ?? null,
          activeSourcesOnly: args.activeSourcesOnly !== false,
          actorUserId,
          access: { me },
        })
      } catch (error) {
        if (error instanceof BulkUpdateRelatedError) {
          throw new Error(error.message)
        }
        throw error
      }
    },

    bulkUpdateFilteredFromAction: async (
      _: unknown,
      args: {
        collection: string
        targetField: string
        sourcePath: string
        multiplier: number
        formula?: string | null
        filter?: Record<string, unknown> | null
        recordIds?: string[] | null
      },
      ctx: GraphQlAuthContext,
    ) => {
      await assertEntityPermission(ctx, args.collection, 'read')
      const me = await assertEntityPermission(ctx, args.collection, 'update')
      await assertFieldEditable(me, args.collection, args.targetField)
      await assertReadableQuery(me, args.collection, {
        filter: args.filter,
        paths: [args.sourcePath],
      })
      const actorUserId = actorIdFromMe(me)
      try {
        return await bulkUpdateFilteredFromAction({
          collection: args.collection,
          targetField: args.targetField,
          sourcePath: args.sourcePath,
          multiplier: Number(args.multiplier),
          formula: args.formula ?? '{{source}} * {{prompt}}',
          filter: args.filter ?? null,
          recordIds: args.recordIds ?? null,
          actorUserId,
          access: { me },
        })
      } catch (error) {
        if (error instanceof BulkUpdateRelatedError) {
          throw new Error(error.message)
        }
        throw error
      }
    },
  },

  Entity: {
    fields: async (parent: {
      id: string
      __apiName?: string
      __language?: string | null
      __fields?: ReturnType<typeof mapField>[]
      __me?: MeUser | null
    }) => {
      const fields =
        parent.__fields ?? (await loadFields(parent.id, parent.__language ?? null))
      const access = await resolveFieldAccess(parent.__me, parent.__apiName ?? '')
      if (!access) return fields
      return fields.map((field) => applyFieldAccessToSchemaField(field, access))
    },
    relations: async (parent: {
      id: string
      __relations?: Array<Record<string, unknown>>
    }) => {
      if (parent.__relations) return parent.__relations
      return loadRelations(parent.id)
    },
    syncState: async (parent: { id: string }) => loadSyncState(parent.id),
    uniqueGroups: async (parent: {
      apiName?: string
      __apiName?: string
    }): Promise<EntityUniqueGroup[]> => {
      const apiName = parent.__apiName || parent.apiName
      if (!apiName) return []
      return loadEntityUniqueGroups(String(apiName))
    },
    automations: async (
      parent: {
        apiName?: string
        __apiName?: string
      },
      _args: unknown,
      ctx: GraphQlAuthContext,
    ): Promise<EntityRecordAutomation[]> => {
      try {
        // Session admin (ignores View-as-role) — Setup editor must keep working.
        await requireAdminAccess(ctx)
      } catch {
        return []
      }
      const apiName = parent.__apiName || parent.apiName
      if (!apiName) return []
      return loadEntityAutomations(String(apiName))
    },
  },
}
