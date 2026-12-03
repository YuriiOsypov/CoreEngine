/**
 * Business cold-archive config on entities.backend_config.archive.
 * Consumed by sibling ArchiveEngine (not soft-delete purge_archived_records).
 */

export type ArchiveIncludeKind =
  | 'party'
  | 'children'
  | 'files'
  | 'documents'
  | 'related'

export interface ArchiveCondition {
  field: string
  operator: string
  value?: unknown
  valueSource?: 'literal' | 'field'
  compareField?: string
}

export interface ArchiveInclude {
  kind: ArchiveIncludeKind
  /** M2O field, child collection, or binding key */
  source: string
  entity?: string
  /** Explicit fields to freeze; empty = export nothing for this include */
  fields: string[]
  includeTemplateSnapshot?: boolean
}

export interface EntityArchiveConfig {
  enabled: boolean
  when: ArchiveCondition[]
  hotRetentionDays: number
  dateField: string
  partyField: string | null
  parentFields: string[]
  includes: ArchiveInclude[]
}

const INCLUDE_KINDS = new Set<ArchiveIncludeKind>([
  'party',
  'children',
  'files',
  'documents',
  'related',
])

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}

function sanitizeApiName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const v = raw.trim().toLowerCase()
  if (!v || !/^[a-z][a-z0-9_]*$/.test(v)) return ''
  return v
}

function sanitizeFieldList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    const field = sanitizeApiName(entry)
    if (!field || seen.has(field)) continue
    seen.add(field)
    out.push(field)
  }
  return out
}

function parseConditions(raw: unknown): ArchiveCondition[] {
  if (!Array.isArray(raw)) return []
  const out: ArchiveCondition[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    const field = sanitizeApiName(row.field)
    const operator =
      typeof row.operator === 'string' ? row.operator.trim() : ''
    if (!field || !operator) continue
    const valueSourceRaw = String(row.valueSource ?? row.value_source ?? 'literal')
      .trim()
      .toLowerCase()
    const valueSource: 'literal' | 'field' =
      valueSourceRaw === 'field' ? 'field' : 'literal'
    const compareField = sanitizeApiName(row.compareField ?? row.compare_field)
    const cond: ArchiveCondition = {
      field,
      operator,
      value: row.value,
      valueSource,
    }
    if (valueSource === 'field' && compareField) cond.compareField = compareField
    out.push(cond)
  }
  return out
}

function parseIncludes(raw: unknown): ArchiveInclude[] {
  if (!Array.isArray(raw)) return []
  const out: ArchiveInclude[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    const kindRaw = String(row.kind || '')
      .trim()
      .toLowerCase() as ArchiveIncludeKind
    if (!INCLUDE_KINDS.has(kindRaw)) continue
    const source =
      sanitizeApiName(row.source) ||
      (typeof row.source === 'string' ? row.source.trim() : '')
    if (!source) continue
    const entity = sanitizeApiName(row.entity) || undefined
    const include: ArchiveInclude = {
      kind: kindRaw,
      source,
      fields: sanitizeFieldList(row.fields),
    }
    if (entity) include.entity = entity
    if (row.includeTemplateSnapshot === true || row.include_template_snapshot === true) {
      include.includeTemplateSnapshot = true
    }
    out.push(include)
  }
  return out
}

function positiveInt(raw: unknown, fallback: number): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 1) return fallback
  return Math.min(Math.floor(n), 3650)
}

/** Default when archive key missing or disabled. */
export function defaultArchiveConfig(): EntityArchiveConfig {
  return {
    enabled: false,
    when: [],
    hotRetentionDays: 90,
    dateField: '',
    partyField: null,
    parentFields: [],
    includes: [],
  }
}

export function parseArchiveConfig(raw: unknown): EntityArchiveConfig {
  const base = defaultArchiveConfig()
  if (raw == null || raw === false) return base
  if (raw === true) return { ...base, enabled: true }
  const row = asObject(raw)
  const party = sanitizeApiName(row.partyField ?? row.party_field)
  return {
    enabled: row.enabled === true || row.enabled === 'true' || row.enabled === 1,
    when: parseConditions(row.when),
    hotRetentionDays: positiveInt(
      row.hotRetentionDays ?? row.hot_retention_days,
      90,
    ),
    dateField: sanitizeApiName(row.dateField ?? row.date_field),
    partyField: party || null,
    parentFields: sanitizeFieldList(row.parentFields ?? row.parent_fields),
    includes: parseIncludes(row.includes),
  }
}

export function readArchiveConfig(
  backendConfig: Record<string, unknown>,
): EntityArchiveConfig {
  return parseArchiveConfig(backendConfig.archive)
}

/** Normalize for persist; always returns a plain object suitable for jsonb. */
export function serializeArchiveConfig(raw: unknown): EntityArchiveConfig {
  return parseArchiveConfig(raw)
}
