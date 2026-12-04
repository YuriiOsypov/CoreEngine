import { graphqlRequest } from './client'
import { featureFlags, refuseLegacyFallback } from './featureFlags'
import { extractTemplateFields } from '@/modules/entities/utils/recordDisplay'

export type EntityAccountability = 'all' | 'activity' | null

export interface EntityMetaDto {
  apiName: string
  label: string
  note: string | null
  icon: string | null
  displayTemplate: string | null
  hidden: boolean
  singleton: boolean
  internal: boolean
  accountability: EntityAccountability
  /** Default sensitivity for new fields (0 none, 1 restricted, 2 confidential). */
  defaultFieldSensitivity: number
  /** `owner` = non-admins only access rows they created; null = off. */
  rowLevelSecurity: 'owner' | null
  /** M2O field for parent-owner inheritance on create; null = creator owns the row. */
  inheritOwnerFrom: string | null
  /** Extra fields that grant read when equal to me (OR owner). */
  rowLevelReadAlsoIf: string[]
  /** Same app role as owner may read (peer-id seam). */
  rowLevelReadAlsoIfSameRole: boolean
  /** Teammates of owner may read (peer-id seam). */
  rowLevelReadAlsoIfSameTeam: boolean
  /** Legacy pack flag; session region context stamps/filters independently. */
  rowLevelFilterByUserRegion: boolean
  /**
   * Shared across regions — no system region_id stamp/filter.
   * Document objects always report true.
   */
  shareAcrossLocations: boolean
  /** ArchiveEngine cold-archive config (backend_config.archive). */
  archive: EntityArchiveConfigDto
  fields: Array<{
    apiName: string
    label: string
    type: string
    hidden: boolean
    isSystem: boolean
    relationKind?: string | null
    relatedEntityApiName?: string | null
  }>
}

export type ArchiveIncludeKindDto =
  | 'party'
  | 'children'
  | 'files'
  | 'documents'
  | 'related'

export interface ArchiveIncludeDto {
  kind: ArchiveIncludeKindDto
  source: string
  entity?: string
  fields: string[]
  includeTemplateSnapshot?: boolean
}

export interface ArchiveConditionDto {
  field: string
  operator: string
  value?: unknown
  valueSource?: 'literal' | 'field'
  compareField?: string
}

export interface EntityArchiveConfigDto {
  enabled: boolean
  when: ArchiveConditionDto[]
  hotRetentionDays: number
  dateField: string
  partyField: string | null
  parentFields: string[]
  includes: ArchiveIncludeDto[]
}

export interface UpdateEntityMetaInput {
  label?: string | null
  note?: string | null
  icon?: string | null
  displayTemplate?: string | null
  hidden?: boolean | null
  singleton?: boolean | null
  internal?: boolean | null
  accountability?: EntityAccountability
  defaultFieldSensitivity?: number | null
  rowLevelSecurity?: 'owner' | null
  inheritOwnerFrom?: string | null
  rowLevelReadAlsoIf?: string[] | null
  rowLevelReadAlsoIfSameRole?: boolean | null
  rowLevelReadAlsoIfSameTeam?: boolean | null
  rowLevelFilterByUserRegion?: boolean | null
  shareAcrossLocations?: boolean | null
  archive?: EntityArchiveConfigDto | null
}

const ENTITY_META_QUERY = /* GraphQL */ `
  query EntityMeta($apiName: String!) {
    entitySchema(apiName: $apiName) {
      apiName
      label
      note
      icon
      displayTemplate
      hidden
      singleton
      internal
      accountability
      defaultFieldSensitivity
      rowLevelSecurity
      inheritOwnerFrom
      rowLevelReadAlsoIf
      rowLevelReadAlsoIfSameRole
      rowLevelReadAlsoIfSameTeam
      rowLevelFilterByUserRegion
      shareAcrossLocations
      archive
      fields {
        apiName
        label
        type
        hidden
        isSystem
        relationKind
        relatedEntityApiName
      }
    }
  }
`

const UPDATE_ENTITY_META = /* GraphQL */ `
  mutation UpdateEntityMeta($entity: String!, $input: UpdateEntityMetaInput!) {
    updateEntityMeta(entity: $entity, input: $input) {
      apiName
      label
      note
      icon
      displayTemplate
      hidden
      singleton
      internal
      accountability
      defaultFieldSensitivity
      rowLevelSecurity
      inheritOwnerFrom
      rowLevelReadAlsoIf
      rowLevelReadAlsoIfSameRole
      rowLevelReadAlsoIfSameTeam
      rowLevelFilterByUserRegion
      shareAcrossLocations
      archive
    }
  }
`

function normalizeArchiveConfig(raw: unknown): EntityArchiveConfigDto {
  const row =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  const includesRaw = Array.isArray(row.includes) ? row.includes : []
  const whenRaw = Array.isArray(row.when) ? row.when : []
  return {
    enabled: row.enabled === true,
    when: whenRaw
      .filter((c) => c && typeof c === 'object')
      .map((c) => {
        const cond = c as Record<string, unknown>
        return {
          field: String(cond.field || '').trim(),
          operator: String(cond.operator || '').trim(),
          value: cond.value,
          valueSource:
            String(cond.valueSource || 'literal') === 'field'
              ? ('field' as const)
              : ('literal' as const),
          compareField:
            typeof cond.compareField === 'string'
              ? cond.compareField
              : undefined,
        }
      })
      .filter((c) => c.field && c.operator),
    hotRetentionDays: Math.max(1, Number(row.hotRetentionDays) || 90),
    dateField: typeof row.dateField === 'string' ? row.dateField : '',
    partyField:
      typeof row.partyField === 'string' && row.partyField.trim()
        ? row.partyField.trim()
        : null,
    parentFields: Array.isArray(row.parentFields)
      ? row.parentFields.map((f) => String(f)).filter(Boolean)
      : [],
    includes: includesRaw
      .filter((i) => i && typeof i === 'object')
      .map((i) => {
        const inc = i as Record<string, unknown>
        const kind = String(inc.kind || '') as ArchiveIncludeKindDto
        return {
          kind,
          source: String(inc.source || '').trim(),
          entity:
            typeof inc.entity === 'string' && inc.entity.trim()
              ? inc.entity.trim()
              : undefined,
          fields: Array.isArray(inc.fields)
            ? inc.fields.map((f) => String(f)).filter(Boolean)
            : [],
          includeTemplateSnapshot: inc.includeTemplateSnapshot === true,
        }
      })
      .filter((i) => i.source && i.kind),
  }
}

function normalizeRowLevelSecurity(raw: unknown): 'owner' | null {
  return raw === 'owner' ? 'owner' : null
}

function normalizeReadAlsoIf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const field = entry.trim().toLowerCase()
    if (!field || !/^[a-z][a-z0-9_]*$/.test(field)) continue
    if (field === 'owner_id' || field === 'user_created') continue
    if (seen.has(field)) continue
    seen.add(field)
    out.push(field)
  }
  return out
}

function normalizeAccountability(raw: unknown): EntityAccountability {
  if (raw === null || raw === 'none' || raw === '') return null
  if (raw === 'activity' || raw === 'all') return raw
  return 'all'
}

export function templateFieldsToTokens(fields: string[]): string {
  return fields
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => `{{${f}}}`)
    .join(' ')
}

export function tokensToTemplateFields(template: string | null | undefined): string[] {
  if (!template?.trim()) return []
  return extractTemplateFields(template)
}

export async function fetchEntityMeta(apiName: string): Promise<EntityMetaDto> {
  if (!featureFlags.schemaFromGraphQL) {
    refuseLegacyFallback('fetchEntityMeta')
  }
  const data = await graphqlRequest<{
    entitySchema: {
      apiName: string
      label: string
      note?: string | null
      icon?: string | null
      displayTemplate?: string | null
      hidden: boolean
      singleton: boolean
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
      fields: EntityMetaDto['fields']
    }
  }>(ENTITY_META_QUERY, { apiName })
  const row = data.entitySchema
  return {
    apiName: row.apiName,
    label: row.label,
    note: row.note ?? null,
    icon: row.icon ?? null,
    displayTemplate: row.displayTemplate ?? null,
    hidden: Boolean(row.hidden),
    singleton: Boolean(row.singleton),
    internal: Boolean(row.internal),
    accountability: normalizeAccountability(row.accountability),
    defaultFieldSensitivity: Number(row.defaultFieldSensitivity ?? 0) || 0,
    rowLevelSecurity: normalizeRowLevelSecurity(row.rowLevelSecurity),
    inheritOwnerFrom:
      typeof row.inheritOwnerFrom === 'string' && row.inheritOwnerFrom.trim()
        ? row.inheritOwnerFrom.trim()
        : null,
    rowLevelReadAlsoIf: normalizeReadAlsoIf(row.rowLevelReadAlsoIf),
    rowLevelReadAlsoIfSameRole: Boolean(row.rowLevelReadAlsoIfSameRole),
    rowLevelReadAlsoIfSameTeam: Boolean(row.rowLevelReadAlsoIfSameTeam),
    rowLevelFilterByUserRegion: Boolean(row.rowLevelFilterByUserRegion),
    shareAcrossLocations: Boolean(row.shareAcrossLocations),
    archive: normalizeArchiveConfig(row.archive),
    fields: row.fields ?? [],
  }
}

export async function updateEntityMeta(
  entity: string,
  input: UpdateEntityMetaInput,
): Promise<Omit<EntityMetaDto, 'fields'>> {
  if (!featureFlags.schemaFromGraphQL) {
    refuseLegacyFallback('updateEntityMeta')
  }
  const data = await graphqlRequest<{
    updateEntityMeta: {
      apiName: string
      label: string
      note?: string | null
      icon?: string | null
      displayTemplate?: string | null
      hidden: boolean
      singleton: boolean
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
  }>(UPDATE_ENTITY_META, { entity, input })
  const row = data.updateEntityMeta
  return {
    apiName: row.apiName,
    label: row.label,
    note: row.note ?? null,
    icon: row.icon ?? null,
    displayTemplate: row.displayTemplate ?? null,
    hidden: Boolean(row.hidden),
    singleton: Boolean(row.singleton),
    internal: Boolean(row.internal),
    accountability: normalizeAccountability(row.accountability),
    defaultFieldSensitivity: Number(row.defaultFieldSensitivity ?? 0) || 0,
    rowLevelSecurity: normalizeRowLevelSecurity(row.rowLevelSecurity),
    inheritOwnerFrom:
      typeof row.inheritOwnerFrom === 'string' && row.inheritOwnerFrom.trim()
        ? row.inheritOwnerFrom.trim()
        : null,
    rowLevelReadAlsoIf: normalizeReadAlsoIf(row.rowLevelReadAlsoIf),
    rowLevelReadAlsoIfSameRole: Boolean(row.rowLevelReadAlsoIfSameRole),
    rowLevelReadAlsoIfSameTeam: Boolean(row.rowLevelReadAlsoIfSameTeam),
    rowLevelFilterByUserRegion: Boolean(row.rowLevelFilterByUserRegion),
    shareAcrossLocations: Boolean(row.shareAcrossLocations),
    archive: normalizeArchiveConfig(row.archive),
  }
}
