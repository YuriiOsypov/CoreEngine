/**
 * crm_schema DDL sync engine: registry fields/relations → physical columns,
 * indexes, optional FKs, and jsonb `data` backfill.
 *
 * Used by schema-sync (Setup) and migrate-entity-records (--apply).
 */
import { query } from '../db/pool.js'
import {
  CRM_SCHEMA,
  clearCrmStorageCache,
  crmQualifiedTable,
  ftsVectorExpr,
  isNumericPgType,
  loadPromotedFields,
  normalizeOnDelete,
  quoteIdent,
  resolveCrmStorageConfig,
  type CrmPromotedField,
  type OnDeleteAction,
} from './crmStorage.js'

export type DdlActionType =
  | 'ENSURE_SCHEMA'
  | 'CREATE_TABLE'
  | 'ADD_COLUMN'
  | 'COERCE_FK_TEXT'
  | 'COERCE_COLUMN_TYPE'
  | 'CREATE_INDEX'
  | 'CREATE_CONSTRAINT'
  | 'CREATE_FK'
  | 'BACKFILL_COLUMN'
  | 'COMMENT_COLUMN'
  | 'ENSURE_TRIGGER'

/** Partial GiST EXCLUDE — clinic appointment double-book guard (migrate + ddlSync). */
export const APPOINTMENT_NO_OVERLAP_CONSTRAINT =
  'appointment_practitioner_no_overlap'

/** CHECK — ends_at must be after starts_at (migrate + ddlSync). */
export const APPOINTMENT_ENDS_AFTER_STARTS_CONSTRAINT =
  'appointment_ends_after_starts'

const APPOINTMENT_NO_OVERLAP_REQUIRED_COLUMNS = [
  'practitioner_id',
  'starts_at',
  'ends_at',
  'is_deleted',
  'status',
] as const

const APPOINTMENT_TIME_ORDER_REQUIRED_COLUMNS = [
  'starts_at',
  'ends_at',
] as const

/** Stable Postgres column comment marker for registry field sensitivity. */
export const SENSITIVITY_COMMENT_PREFIX = 'coreengine.sensitivity='

export function formatSensitivityComment(sensitivity: number): string {
  const tier = Math.min(2, Math.max(0, Math.trunc(Number(sensitivity) || 0)))
  return `${SENSITIVITY_COMMENT_PREFIX}${tier}`
}

/** Parse our marker from a column comment; missing / foreign comments → null. */
export function parseSensitivityComment(
  comment: string | null | undefined,
): number | null {
  const text = String(comment || '')
  const match = text.match(/coreengine\.sensitivity\s*=\s*([0-2])\b/i)
  if (!match) return null
  return Number(match[1])
}

export function buildSensitivityCommentSql(
  schema: string,
  table: string,
  fieldApiName: string,
  sensitivity: number,
): string {
  const relation = `${quoteIdent(schema)}.${quoteIdent(table)}`
  const literal = formatSensitivityComment(sensitivity).replace(/'/g, "''")
  return `COMMENT ON COLUMN ${relation}.${quoteIdent(fieldApiName)} IS '${literal}'`
}

export interface DdlAction {
  type: DdlActionType
  entityApiName: string
  fieldApiName?: string
  sql: string
  message: string
}

export interface TypedColumnInfo {
  columnName: string
  dataType: string
  udtName: string
  numericPrecision: number | null
  numericScale: number | null
  characterMaximumLength: number | null
}

export interface DdlDriftItem {
  kind:
    | 'ENTITY_MISSING_IN_BACKEND'
    | 'FIELD_MISSING_IN_BACKEND'
    | 'FIELD_TYPE_MISMATCH'
    | 'FIELD_CREATED'
    | 'RELATION_CREATED'
  entityApiName: string
  fieldApiName?: string
  registryValue?: string | null
  backendValue?: string | null
  message: string
}

export interface PlanEntityDdlOptions {
  /** Plan M2O/junction FOREIGN KEY constraints (default true for schema-sync). */
  includeFk?: boolean
  /** Plan UPDATE … SET col FROM data->>'col' for newly added columns (default true). */
  includeBackfill?: boolean
  schema?: string
  table?: string
}

function sanitizeIdentPart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_]/g, '_')
}

async function resolveEntityTypedStorage(
  entityApiName: string,
  options: Pick<PlanEntityDdlOptions, 'schema' | 'table'>,
): Promise<{ schema: string; table: string }> {
  if (options.schema && options.table) {
    return { schema: options.schema, table: options.table }
  }
  const rows = await query<{ backend_config: unknown }>(
    `SELECT backend_config
     FROM public.entities
     WHERE api_name = $1 AND deleted_at IS NULL
     LIMIT 1`,
    [entityApiName],
  )
  const config = resolveCrmStorageConfig(rows[0]?.backend_config, entityApiName)
  return {
    schema: options.schema || config.schema || CRM_SCHEMA,
    table: options.table || config.table || entityApiName,
  }
}

function normalizePgType(
  dataType: string,
  udtName: string,
  numericPrecision?: number | null,
  numericScale?: number | null,
  characterMaximumLength?: number | null,
): string {
  const dt = String(dataType || '').toLowerCase()
  const udt = String(udtName || '').toLowerCase()
  if (dt === 'boolean' || udt === 'bool') return 'boolean'
  if (dt === 'bigint' || udt === 'int8') return 'bigint'
  if (dt === 'integer' || udt === 'int4') return 'integer'
  if (dt === 'double precision' || udt === 'float8') return 'double precision'
  if (dt === 'real' || udt === 'float4') return 'real'
  if (dt === 'numeric' || udt === 'numeric') {
    const p =
      numericPrecision != null && Number.isFinite(Number(numericPrecision))
        ? Math.trunc(Number(numericPrecision))
        : null
    const s =
      numericScale != null && Number.isFinite(Number(numericScale))
        ? Math.trunc(Number(numericScale))
        : null
    if (p != null && s != null) return `numeric(${p},${s})`
    return 'numeric'
  }
  if (dt === 'jsonb' || udt === 'jsonb') return 'jsonb'
  if (dt === 'json' || udt === 'json') return 'json'
  if (dt === 'date' || udt === 'date') return 'date'
  if (dt === 'timestamp with time zone' || udt === 'timestamptz') return 'timestamptz'
  if (dt === 'timestamp without time zone' || udt === 'timestamp') return 'timestamp'
  if (dt === 'text' || udt === 'text') return 'text'
  if (dt === 'character varying' || udt === 'varchar') {
    const len =
      characterMaximumLength != null &&
      Number.isFinite(Number(characterMaximumLength))
        ? Math.trunc(Number(characterMaximumLength))
        : null
    return len != null && len > 0 ? `varchar(${len})` : 'text'
  }
  if (dt === 'uuid' || udt === 'uuid') return 'uuid'
  return udt || dt || 'unknown'
}

function columnNormalizedType(col: TypedColumnInfo): string {
  return normalizePgType(
    col.dataType,
    col.udtName,
    col.numericPrecision,
    col.numericScale,
    col.characterMaximumLength,
  )
}

function parseVarcharLength(pgType: string): number | null {
  const match = String(pgType || '')
    .toLowerCase()
    .match(/^varchar\((\d+)\)$/)
  if (!match) return null
  const n = Number(match[1])
  return Number.isFinite(n) ? n : null
}

function typesCompatible(expected: string, actual: string): boolean {
  const e = expected.toLowerCase()
  const a = actual.toLowerCase()
  if (e === a) return true
  // FK / id scalars are always text in crm_schema.
  if (e === 'text' && (a === 'text' || a === 'uuid' || a.startsWith('varchar'))) {
    return true
  }
  // Legacy STRING columns are plain text; do not force-coerce to varchar(n).
  if (e.startsWith('varchar') && (a === 'text' || a.startsWith('varchar'))) {
    const want = parseVarcharLength(e)
    const have = parseVarcharLength(a)
    if (a === 'text') return true
    if (want != null && have != null && want === have) return true
    // Widening varchar is optional; treat same family as compatible to avoid
    // failing DDL when values may exceed a narrower target.
    if (want != null && have != null && have >= want) return true
    return false
  }
  if (e === 'bigint' && (a === 'bigint' || a === 'integer')) return true
  return false
}

/** USING expression for safe column type coercion during DDL sync. */
function coerceUsingExpr(columnIdent: string, expectedPgType: string): string {
  const expected = expectedPgType.toLowerCase()
  const textExpr = `NULLIF(btrim(${columnIdent}::text), '')`
  if (expected === 'double precision' || expected === 'real' || isNumericPgType(expected)) {
    return `CASE
      WHEN ${textExpr} IS NULL THEN NULL
      WHEN ${textExpr} ~ '^-?[0-9]+(\\.[0-9]+)?([eE][-+]?[0-9]+)?$'
        THEN ${textExpr}::${expected}
      ELSE NULL
    END`
  }
  if (expected === 'bigint' || expected === 'integer') {
    return `CASE
      WHEN ${textExpr} IS NULL THEN NULL
      WHEN ${textExpr} ~ '^-?[0-9]+$' THEN ${textExpr}::${expected}
      ELSE NULL
    END`
  }
  if (expected === 'boolean') {
    return `CASE
      WHEN lower(${textExpr}) IN ('true', 't', '1', 'yes') THEN true
      WHEN lower(${textExpr}) IN ('false', 'f', '0', 'no') THEN false
      ELSE NULL
    END`
  }
  if (expected === 'timestamptz' || expected === 'timestamp' || expected === 'date') {
    return `${textExpr}::${expected}`
  }
  if (expected === 'jsonb' || expected === 'json') {
    // Plain scalars (e.g. picklist "viber") are not valid JSON text; wrap with
    // to_jsonb. Values that already look like JSON objects/arrays cast directly.
    return `CASE
      WHEN ${textExpr} IS NULL THEN NULL
      WHEN ${textExpr} ~ '^\\s*[\\[\\{]' THEN ${textExpr}::${expected}
      ELSE to_jsonb(${textExpr})
    END`
  }
  if (expected === 'text') {
    return `${columnIdent}::text`
  }
  return `${columnIdent}::${expected}`
}

async function tableExists(schema: string, table: string): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    `SELECT to_regclass($1) IS NOT NULL AS exists`,
    [`${schema}.${table}`],
  )
  return Boolean(rows[0]?.exists)
}

async function schemaExists(schema: string): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM pg_namespace WHERE nspname = $1
     ) AS exists`,
    [schema],
  )
  return Boolean(rows[0]?.exists)
}

export async function listTypedTableColumns(
  schema: string,
  table: string,
): Promise<TypedColumnInfo[]> {
  return query<TypedColumnInfo>(
    `SELECT column_name AS "columnName",
            data_type AS "dataType",
            udt_name AS "udtName",
            numeric_precision AS "numericPrecision",
            numeric_scale AS "numericScale",
            character_maximum_length AS "characterMaximumLength"
     FROM information_schema.columns
     WHERE table_schema = $1
       AND table_name = $2
     ORDER BY ordinal_position`,
    [schema, table],
  )
}

async function listIndexNames(schema: string, table: string): Promise<Set<string>> {
  const rows = await query<{ indexname: string }>(
    `SELECT indexname
     FROM pg_indexes
     WHERE schemaname = $1
       AND tablename = $2`,
    [schema, table],
  )
  return new Set(rows.map((r) => r.indexname))
}

async function constraintExists(name: string): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conname = $1
     ) AS exists`,
    [name],
  )
  return Boolean(rows[0]?.exists)
}

/**
 * Idempotent SQL to add `appointment_practitioner_no_overlap`.
 * Kernel migrate skips when the clinic table is absent; ddlSync re-applies
 * after pack / Schema sync creates `appointment`.
 */
export function buildAppointmentNoOverlapSql(
  schema: string,
  table: string,
): string {
  const relation = crmQualifiedTable({ schema, table }, 'appointment')
  return `
DO $appointment_no_overlap$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') THEN
    RAISE EXCEPTION
      'appointment_no_overlap: extension btree_gist missing — create it as a superuser (local: psql -U supabase_admin -c "CREATE EXTENSION IF NOT EXISTS btree_gist"), then re-apply clinic pack or Schema sync appointment';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM ${relation}
    WHERE COALESCE(is_deleted, false) = false
      AND COALESCE(status, '') NOT IN ('canceled', 'cancelled')
      AND practitioner_id IS NOT NULL
      AND starts_at IS NOT NULL
      AND ends_at IS NOT NULL
      AND ends_at <= starts_at
  ) THEN
    RAISE EXCEPTION
      'appointment_no_overlap: live rows with ends_at <= starts_at — fix those appointments then re-sync appointment DDL';
  END IF;

  BEGIN
    ALTER TABLE ${relation}
      ADD CONSTRAINT ${quoteIdent(APPOINTMENT_NO_OVERLAP_CONSTRAINT)}
      EXCLUDE USING gist (
        practitioner_id WITH =,
        tstzrange(starts_at, ends_at, '[)') WITH &&
      )
      WHERE (
        COALESCE(is_deleted, false) = false
        AND COALESCE(status, '') NOT IN ('canceled', 'cancelled')
        AND practitioner_id IS NOT NULL
        AND starts_at IS NOT NULL
        AND ends_at IS NOT NULL
      );
  EXCEPTION
    WHEN duplicate_object THEN
      NULL;
    WHEN exclusion_violation THEN
      RAISE EXCEPTION
        'appointment_no_overlap: existing overlapping non-canceled appointments — dedupe then re-sync appointment DDL';
    WHEN unique_violation THEN
      RAISE EXCEPTION
        'appointment_no_overlap: existing overlapping non-canceled appointments — dedupe then re-sync appointment DDL';
    WHEN data_exception THEN
      RAISE EXCEPTION
        'appointment_no_overlap: invalid appointment ranges (ends_at <= starts_at) — fix those rows then re-sync appointment DDL';
  END;
END
$appointment_no_overlap$;`.trim()
}

/** Idempotent CHECK so UI creates cannot store inverted appointment ranges. */
export function buildAppointmentEndsAfterStartsSql(
  schema: string,
  table: string,
): string {
  const relation = crmQualifiedTable({ schema, table }, 'appointment')
  return `
DO $appointment_ends_after_starts$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM ${relation}
    WHERE starts_at IS NOT NULL
      AND ends_at IS NOT NULL
      AND ends_at <= starts_at
  ) THEN
    RAISE EXCEPTION
      'appointment_ends_after_starts: rows with ends_at <= starts_at — fix those appointments then re-sync appointment DDL';
  END IF;

  BEGIN
    ALTER TABLE ${relation}
      ADD CONSTRAINT ${quoteIdent(APPOINTMENT_ENDS_AFTER_STARTS_CONSTRAINT)}
      CHECK (
        starts_at IS NULL
        OR ends_at IS NULL
        OR ends_at > starts_at
      );
  EXCEPTION
    WHEN duplicate_object THEN
      NULL;
  END;
END
$appointment_ends_after_starts$;`.trim()
}

/**
 * Plan the appointment practitioner no-overlap EXCLUDE when columns exist.
 * Pure planner (pass `constraintAlreadyExists` from pg_constraint).
 */
export function planAppointmentNoOverlapConstraintAction(
  entityApiName: string,
  schema: string,
  table: string,
  columnNames: ReadonlySet<string>,
  constraintAlreadyExists: boolean,
): DdlAction | null {
  if (String(entityApiName || '').trim().toLowerCase() !== 'appointment') {
    return null
  }
  if (constraintAlreadyExists) return null
  for (const col of APPOINTMENT_NO_OVERLAP_REQUIRED_COLUMNS) {
    if (!columnNames.has(col)) return null
  }
  return {
    type: 'CREATE_CONSTRAINT',
    entityApiName: 'appointment',
    sql: buildAppointmentNoOverlapSql(schema, table),
    message: `Exclude constraint ${APPOINTMENT_NO_OVERLAP_CONSTRAINT} on ${schema}.${table}`,
  }
}

export function planAppointmentEndsAfterStartsConstraintAction(
  entityApiName: string,
  schema: string,
  table: string,
  columnNames: ReadonlySet<string>,
  constraintAlreadyExists: boolean,
): DdlAction | null {
  if (String(entityApiName || '').trim().toLowerCase() !== 'appointment') {
    return null
  }
  if (constraintAlreadyExists) return null
  for (const col of APPOINTMENT_TIME_ORDER_REQUIRED_COLUMNS) {
    if (!columnNames.has(col)) return null
  }
  return {
    type: 'CREATE_CONSTRAINT',
    entityApiName: 'appointment',
    sql: buildAppointmentEndsAfterStartsSql(schema, table),
    message: `Check constraint ${APPOINTMENT_ENDS_AFTER_STARTS_CONSTRAINT} on ${schema}.${table}`,
  }
}

async function planAppointmentNoOverlapConstraint(
  entityApiName: string,
  schema: string,
  table: string,
  columnNames: ReadonlySet<string>,
): Promise<DdlAction[]> {
  const actions: DdlAction[] = []
  const noOverlap = planAppointmentNoOverlapConstraintAction(
    entityApiName,
    schema,
    table,
    columnNames,
    await constraintExists(APPOINTMENT_NO_OVERLAP_CONSTRAINT),
  )
  if (noOverlap) actions.push(noOverlap)
  const timeOrder = planAppointmentEndsAfterStartsConstraintAction(
    entityApiName,
    schema,
    table,
    columnNames,
    await constraintExists(APPOINTMENT_ENDS_AFTER_STARTS_CONSTRAINT),
  )
  if (timeOrder) actions.push(timeOrder)
  return actions
}

/** Returns `schema.table` for an FK constraint, or null if missing. */
async function foreignKeyTarget(constraintName: string): Promise<string | null> {
  const rows = await query<{ ref: string | null }>(
    `SELECT
       CASE
         WHEN c.oid IS NULL THEN NULL
         ELSE n.nspname || '.' || rel.relname
       END AS ref
     FROM pg_constraint c
     JOIN pg_class rel ON rel.oid = c.confrelid
     JOIN pg_namespace n ON n.oid = rel.relnamespace
     WHERE c.conname = $1
       AND c.contype = 'f'
     LIMIT 1`,
    [constraintName],
  )
  return rows[0]?.ref ?? null
}

/**
 * Postgres `pg_constraint.confdeltype` → ON DELETE action.
 * a=NO ACTION, r=RESTRICT, c=CASCADE, n=SET NULL, d=SET DEFAULT
 */
async function foreignKeyOnDelete(
  constraintName: string,
): Promise<OnDeleteAction | null> {
  const rows = await query<{ confdeltype: string | null }>(
    `SELECT c.confdeltype::text AS confdeltype
     FROM pg_constraint c
     WHERE c.conname = $1
       AND c.contype = 'f'
     LIMIT 1`,
    [constraintName],
  )
  const code = rows[0]?.confdeltype
  if (!code) return null
  if (code === 'c') return 'CASCADE'
  if (code === 'n') return 'SET NULL'
  // Treat NO ACTION like RESTRICT for Setup (both block parent delete).
  if (code === 'r' || code === 'a') return 'RESTRICT'
  return 'RESTRICT'
}

async function triggerExists(
  schema: string,
  table: string,
  triggerName: string,
): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE NOT t.tgisinternal
         AND n.nspname = $1
         AND c.relname = $2
         AND t.tgname = $3
     ) AS exists`,
    [schema, table, triggerName],
  )
  return Boolean(rows[0]?.exists)
}

function planUpdatedAtTrigger(
  entityApiName: string,
  schema: string,
  table: string,
  force: boolean,
  exists: boolean,
): DdlAction[] {
  if (!force && exists) return []
  const relation = crmQualifiedTable({ schema, table }, entityApiName)
  const triggerName = `trg_${sanitizeIdentPart(entityApiName)}_updated_at`
  return [
    {
      type: 'ENSURE_TRIGGER',
      entityApiName,
      sql: `DROP TRIGGER IF EXISTS ${quoteIdent(triggerName)} ON ${relation}`,
      message: `Drop legacy trigger ${triggerName}`,
    },
    {
      type: 'ENSURE_TRIGGER',
      entityApiName,
      sql: `CREATE TRIGGER ${quoteIdent(triggerName)}
     BEFORE UPDATE ON ${relation}
     FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()`,
      message: `Create updated_at trigger ${triggerName}`,
    },
  ]
}

function buildCreateTableSql(
  entityApiName: string,
  promoted: CrmPromotedField[],
  schema: string,
  table: string,
  envelope: { includeStatus: boolean; includeDeleted: boolean; includeActive: boolean },
): string {
  const relation = crmQualifiedTable({ schema, table }, entityApiName)
  const cols = [
    'record_id text PRIMARY KEY',
    ...(envelope.includeStatus ? [`status text NOT NULL DEFAULT 'published'`] : []),
    ...(envelope.includeDeleted
      ? ['is_deleted boolean NOT NULL DEFAULT false']
      : []),
    ...(envelope.includeActive ? ['is_active boolean NOT NULL DEFAULT true'] : []),
    `data jsonb NOT NULL DEFAULT '{}'::jsonb`,
    'created_at timestamptz NOT NULL DEFAULT now()',
    'updated_at timestamptz NOT NULL DEFAULT now()',
    ...promoted.map((f) => `${quoteIdent(f.apiName)} ${f.pgType}`),
  ]
  return `CREATE TABLE IF NOT EXISTS ${relation} (\n  ${cols.join(',\n  ')}\n)`
}

async function listColumnComments(
  schema: string,
  table: string,
): Promise<Map<string, string | null>> {
  const rows = await query<{ column_name: string; comment: string | null }>(
    `SELECT a.attname AS column_name,
            col_description(a.attrelid, a.attnum) AS comment
     FROM pg_catalog.pg_attribute a
     JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
     JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1
       AND c.relname = $2
       AND a.attnum > 0
       AND NOT a.attisdropped`,
    [schema, table],
  )
  return new Map(rows.map((row) => [row.column_name, row.comment]))
}

/**
 * Align Postgres column comments with registry `fields.sensitivity`.
 * Missing marker is treated as 0. Idempotent.
 */
export function planSensitivityCommentActions(
  entityApiName: string,
  schema: string,
  table: string,
  promoted: CrmPromotedField[],
  existingComments: Map<string, string | null> | null,
): DdlAction[] {
  const actions: DdlAction[] = []
  for (const field of promoted) {
    const expected = Math.min(2, Math.max(0, Math.trunc(field.sensitivity || 0)))
    const rawComment = existingComments?.get(field.apiName)
    const actual =
      existingComments == null
        ? null
        : parseSensitivityComment(rawComment)
    // New table / new column: always stamp. Existing: only when marker drifts.
    if (existingComments != null && (actual ?? 0) === expected) continue
    actions.push({
      type: 'COMMENT_COLUMN',
      entityApiName,
      fieldApiName: field.apiName,
      sql: buildSensitivityCommentSql(schema, table, field.apiName, expected),
      message: `Comment ${entityApiName}.${field.apiName} sensitivity=${expected}`,
    })
  }
  return actions
}

function buildBackfillSql(
  entityApiName: string,
  field: CrmPromotedField,
  schema: string,
  table: string,
): string {
  const relation = crmQualifiedTable({ schema, table }, entityApiName)
  const col = quoteIdent(field.apiName)
  const key = field.apiName.replace(/'/g, "''")
  const raw = `data->>'${key}'`

  if (isNumericPgType(field.pgType) || field.pgType === 'double precision') {
    return `UPDATE ${relation}
  SET ${col} = CASE
    WHEN ${raw} ~ '^-?[0-9]+(\\.[0-9]+)?([eE][-+]?[0-9]+)?$' THEN (${raw})::${field.pgType}
    ELSE NULL
  END
  WHERE ${col} IS NULL
    AND data ? '${key}'
    AND NULLIF(${raw}, '') IS NOT NULL`
  }

  switch (field.pgType) {
    case 'boolean':
      return `UPDATE ${relation}
  SET ${col} = CASE
    WHEN lower(${raw}) IN ('true', '1') THEN true
    WHEN lower(${raw}) IN ('false', '0') THEN false
    ELSE NULL
  END
  WHERE ${col} IS NULL
    AND data ? '${key}'
    AND NULLIF(${raw}, '') IS NOT NULL`
    case 'bigint':
      return `UPDATE ${relation}
  SET ${col} = CASE
    WHEN ${raw} ~ '^-?[0-9]+$' THEN (${raw})::bigint
    ELSE NULL
  END
  WHERE ${col} IS NULL
    AND data ? '${key}'
    AND NULLIF(${raw}, '') IS NOT NULL`
    case 'jsonb':
      // Parentheses required: `data->>'k'::jsonb` casts the key literal, not the value.
      return `UPDATE ${relation}
  SET ${col} = CASE
    WHEN jsonb_typeof(data->'${key}') IS NOT NULL THEN data->'${key}'
    WHEN NULLIF(${raw}, '') IS NOT NULL THEN (${raw})::jsonb
    ELSE NULL
  END
  WHERE ${col} IS NULL
    AND data ? '${key}'`
    case 'date':
      return `UPDATE ${relation}
  SET ${col} = CASE
    WHEN NULLIF(${raw}, '') IS NOT NULL THEN (${raw})::date
    ELSE NULL
  END
  WHERE ${col} IS NULL
    AND data ? '${key}'
    AND NULLIF(${raw}, '') IS NOT NULL`
    case 'timestamptz':
      return `UPDATE ${relation}
  SET ${col} = CASE
    WHEN NULLIF(${raw}, '') IS NOT NULL THEN (${raw})::timestamptz
    ELSE NULL
  END
  WHERE ${col} IS NULL
    AND data ? '${key}'
    AND NULLIF(${raw}, '') IS NOT NULL`
    case 'text':
    default:
      return `UPDATE ${relation}
  SET ${col} = NULLIF(${raw}, '')
  WHERE ${col} IS NULL
    AND data ? '${key}'
    AND NULLIF(${raw}, '') IS NOT NULL`
  }
}

async function entityHasRegistryField(
  entityApiName: string,
  fieldApiName: string,
): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM public.fields f
       JOIN public.entities e ON e.id = f.entity_id
       WHERE e.api_name = $1
         AND e.deleted_at IS NULL
         AND f.api_name = $2
     ) AS exists`,
    [entityApiName, fieldApiName],
  )
  return Boolean(rows[0]?.exists)
}

/** Envelope columns from CREATE TABLE; archive/status columns follow the registry. */
function planEnvelopeColumns(
  entityApiName: string,
  schema: string,
  table: string,
  byName: Map<string, string>,
  envelope: { includeStatus: boolean; includeDeleted: boolean; includeActive: boolean },
): DdlAction[] {
  const relation = crmQualifiedTable({ schema, table }, entityApiName)
  const specs: Array<{ name: string; ddl: string; include: boolean }> = [
    { name: 'data', ddl: `jsonb NOT NULL DEFAULT '{}'::jsonb`, include: true },
    {
      name: 'created_at',
      ddl: 'timestamptz NOT NULL DEFAULT now()',
      include: true,
    },
    {
      name: 'updated_at',
      ddl: 'timestamptz NOT NULL DEFAULT now()',
      include: true,
    },
    {
      name: 'status',
      ddl: `text NOT NULL DEFAULT 'published'`,
      include: envelope.includeStatus,
    },
    {
      name: 'is_deleted',
      ddl: 'boolean NOT NULL DEFAULT false',
      include: envelope.includeDeleted,
    },
    {
      name: 'is_active',
      ddl: 'boolean NOT NULL DEFAULT true',
      include: envelope.includeActive,
    },
  ]
  const actions: DdlAction[] = []
  for (const spec of specs) {
    if (!spec.include || byName.has(spec.name)) continue
    actions.push({
      type: 'ADD_COLUMN',
      entityApiName,
      fieldApiName: spec.name,
      sql: `ALTER TABLE ${relation}
       ADD COLUMN IF NOT EXISTS ${quoteIdent(spec.name)} ${spec.ddl}`,
      message: `Add envelope column ${entityApiName}.${spec.name}`,
    })
  }
  return actions
}

const LOCATION_COLUMN = 'location_id'

/**
 * Location-scoped tables (system `location_id`): scoped reads always filter
 * `location_id = …`, so list sort and indexed business fields lead with it.
 * FK columns stay single-column (joins / ON DELETE lookups carry no location);
 * `(updated_at DESC)` stays for all-locations and system reads.
 */
export function planStandardIndexes(
  entityApiName: string,
  promoted: CrmPromotedField[],
  schema: string,
  table: string,
  existingIndexes: Set<string> | null,
  options?: { hasStatusColumn?: boolean; hasDeletedColumn?: boolean },
): DdlAction[] {
  const relation = crmQualifiedTable({ schema, table }, entityApiName)
  const actions: DdlAction[] = []
  const prefix = sanitizeIdentPart(entityApiName)
  const locationScoped = promoted.some((field) => field.apiName === LOCATION_COLUMN)
  const locationCol = quoteIdent(LOCATION_COLUMN)
  const pushIndex = (indexName: string, sql: string, message: string) => {
    if (existingIndexes?.has(indexName)) return
    actions.push({
      type: 'CREATE_INDEX',
      entityApiName,
      sql,
      message,
    })
  }

  const pushEnvelopeIndex = (column: 'status' | 'is_deleted') => {
    const idxName = locationScoped
      ? `${prefix}_loc_${column}_idx`
      : `${prefix}_${column}_idx`
    const cols = locationScoped ? `${locationCol}, ${column}` : column
    pushIndex(
      idxName,
      `CREATE INDEX IF NOT EXISTS ${quoteIdent(idxName)} ON ${relation} (${cols})`,
      `Index ${idxName}`,
    )
  }
  if (options?.hasStatusColumn) pushEnvelopeIndex('status')
  if (options?.hasDeletedColumn) pushEnvelopeIndex('is_deleted')
  const updatedIdx = `${sanitizeIdentPart(entityApiName)}_updated_idx`
  pushIndex(
    updatedIdx,
    `CREATE INDEX IF NOT EXISTS ${quoteIdent(updatedIdx)} ON ${relation} (updated_at DESC)`,
    `Index ${updatedIdx}`,
  )
  if (locationScoped) {
    const locationUpdatedIdx = `${prefix}_loc_updated_at_idx`
    pushIndex(
      locationUpdatedIdx,
      `CREATE INDEX IF NOT EXISTS ${quoteIdent(locationUpdatedIdx)}
       ON ${relation} (${locationCol}, updated_at DESC)`,
      `Location index ${entityApiName}(location_id, updated_at DESC)`,
    )
  }
  const dataIdx = `${sanitizeIdentPart(entityApiName)}_data_gin_idx`
  pushIndex(
    dataIdx,
    `CREATE INDEX IF NOT EXISTS ${quoteIdent(dataIdx)} ON ${relation} USING gin (data)`,
    `Index ${dataIdx}`,
  )

  for (const field of promoted) {
    if (!field.needsBtreeIndex && !field.needsFkIndex) continue
    if (locationScoped && field.apiName === LOCATION_COLUMN) continue
    if (locationScoped && !field.needsFkIndex) {
      const idxName = `${prefix}_loc_${sanitizeIdentPart(field.apiName)}_idx`
      pushIndex(
        idxName,
        `CREATE INDEX IF NOT EXISTS ${quoteIdent(idxName)}
       ON ${relation} (${locationCol}, ${quoteIdent(field.apiName)})`,
        `Location index ${entityApiName}(location_id, ${field.apiName})`,
      )
      continue
    }
    const idxName = `${prefix}_${sanitizeIdentPart(field.apiName)}_idx`
    pushIndex(
      idxName,
      `CREATE INDEX IF NOT EXISTS ${quoteIdent(idxName)}
       ON ${relation} (${quoteIdent(field.apiName)})`,
      field.needsFkIndex
        ? `FK index ${entityApiName}.${field.apiName}`
        : `Indexed field ${entityApiName}.${field.apiName}`,
    )
  }

  for (const field of promoted) {
    if (!field.needsFtsIndex) continue
    const idxName = `${sanitizeIdentPart(entityApiName)}_${sanitizeIdentPart(field.apiName)}_fts_idx`
    const vectorExpr = ftsVectorExpr(quoteIdent(field.apiName), field.ftsConfig)
    pushIndex(
      idxName,
      `CREATE INDEX IF NOT EXISTS ${quoteIdent(idxName)}
       ON ${relation} USING GIN (${vectorExpr})`,
      `Full-text search index ${entityApiName}.${field.apiName}`,
    )
  }

  const m2aCollection = promoted.find((f) => f.apiName === 'collection' && f.needsFkIndex)
  const m2aItem = promoted.find((f) => f.apiName === 'item' && f.needsFkIndex)
  if (m2aCollection && m2aItem) {
    const idxName = `${sanitizeIdentPart(entityApiName)}_collection_item_idx`
    pushIndex(
      idxName,
      `CREATE INDEX IF NOT EXISTS ${quoteIdent(idxName)}
       ON ${relation} (${quoteIdent('collection')}, ${quoteIdent('item')})`,
      `M2A composite index ${entityApiName}(collection, item)`,
    )
  }

  return actions
}

async function planForeignKeys(
  entityApiName: string,
  promoted: CrmPromotedField[],
  schema: string,
  table: string,
): Promise<DdlAction[]> {
  const relation = crmQualifiedTable({ schema, table }, entityApiName)
  const actions: DdlAction[] = []

  for (const field of promoted) {
    if (!field.canDeclareFk || !field.relatedEntityApiName) continue
    const related = field.relatedEntityApiName
    // Related table may live in another schema (e.g. pm_schema vs crm_schema).
    const relatedStorage = await resolveEntityTypedStorage(related, {})
    const relatedExists = await tableExists(relatedStorage.schema, relatedStorage.table)
    if (!relatedExists) {
      actions.push({
        type: 'CREATE_FK',
        entityApiName,
        fieldApiName: field.apiName,
        sql: `-- skip FK ${entityApiName}.${field.apiName}: related table ${relatedStorage.schema}.${relatedStorage.table} missing`,
        message: `Skip FK ${entityApiName}.${field.apiName} → ${relatedStorage.schema}.${relatedStorage.table} (table missing)`,
      })
      continue
    }

    const constraint = `fk_${sanitizeIdentPart(entityApiName)}_${sanitizeIdentPart(field.apiName)}`
    const relatedTable = crmQualifiedTable(
      { schema: relatedStorage.schema, table: relatedStorage.table },
      related,
    )
    const expectedRef = `${relatedStorage.schema}.${relatedStorage.table}`
    const onDelete = normalizeOnDelete(field.onDelete)
    const existingRef = await foreignKeyTarget(constraint)
    const existingOnDelete = existingRef
      ? await foreignKeyOnDelete(constraint)
      : null
    const targetOk = existingRef === expectedRef
    const ruleOk = existingOnDelete === onDelete
    if (targetOk && ruleOk) continue
    if (existingRef) {
      const reason = !targetOk
        ? `was → ${existingRef}`
        : `ON DELETE ${existingOnDelete ?? '?'} → ${onDelete}`
      actions.push({
        type: 'CREATE_FK',
        entityApiName,
        fieldApiName: field.apiName,
        sql: `ALTER TABLE ${relation} DROP CONSTRAINT IF EXISTS ${quoteIdent(constraint)}`,
        message: `Drop FK ${constraint} (${reason})`,
      })
    }

    const sql = `
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = '${constraint.replace(/'/g, "''")}'
  ) THEN
    ALTER TABLE ${relation}
      ADD CONSTRAINT ${quoteIdent(constraint)}
      FOREIGN KEY (${quoteIdent(field.apiName)})
      REFERENCES ${relatedTable} (record_id)
      ON DELETE ${onDelete}
      NOT VALID;
  END IF;
END $$;`

    actions.push({
      type: 'CREATE_FK',
      entityApiName,
      fieldApiName: field.apiName,
      sql,
      message: `FK ${constraint}: ${entityApiName}.${field.apiName} → ${expectedRef}.record_id ON DELETE ${onDelete}`,
    })
  }

  return actions
}

/**
 * Plan DDL to bring the entity's typed table in line with registry promoted fields.
 * Uses entities.backend_config schema/table (e.g. pm_schema), not always crm_schema.
 * Idempotent; dry-run safe (no writes).
 */
export async function planEntityDdlSync(
  entityApiName: string,
  options: PlanEntityDdlOptions = {},
): Promise<DdlAction[]> {
  const includeFk = options.includeFk !== false
  const includeBackfill = options.includeBackfill !== false
  const { schema, table } = await resolveEntityTypedStorage(entityApiName, options)
  const promoted = await loadPromotedFields(entityApiName)
  const relation = crmQualifiedTable({ schema, table }, entityApiName)
  const actions: DdlAction[] = []

  // Skip CREATE SCHEMA when it already exists — app roles often lack CREATE on
  // the database, and IF NOT EXISTS still requires that privilege in Postgres.
  if (!(await schemaExists(schema))) {
    actions.push({
      type: 'ENSURE_SCHEMA',
      entityApiName,
      sql: `CREATE SCHEMA IF NOT EXISTS ${quoteIdent(schema)}`,
      message: `Ensure schema ${schema}`,
    })
  }

  const exists = await tableExists(schema, table)
  const envelopeFlags = {
    includeStatus: await entityHasRegistryField(entityApiName, 'status'),
    includeDeleted: await entityHasRegistryField(entityApiName, 'is_deleted'),
    includeActive: await entityHasRegistryField(entityApiName, 'is_active'),
  }

  if (!exists) {
    actions.push({
      type: 'CREATE_TABLE',
      entityApiName,
      sql: buildCreateTableSql(entityApiName, promoted, schema, table, envelopeFlags),
      message: `Create table ${schema}.${table} (${promoted.length} promoted columns)`,
    })

    actions.push(...planUpdatedAtTrigger(entityApiName, schema, table, true, false))
    actions.push(
      ...planStandardIndexes(entityApiName, promoted, schema, table, null, {
        hasStatusColumn: envelopeFlags.includeStatus,
        hasDeletedColumn: envelopeFlags.includeDeleted,
      }),
    )
    // New table: stamp sensitivity comments for every promoted column.
    actions.push(
      ...planSensitivityCommentActions(
        entityApiName,
        schema,
        table,
        promoted,
        null,
      ),
    )

    if (includeFk) {
      actions.push(...(await planForeignKeys(entityApiName, promoted, schema, table)))
    }

    const newTableColumns = new Set<string>([
      ...promoted.map((field) => field.apiName),
      ...(envelopeFlags.includeStatus ? ['status'] : []),
      ...(envelopeFlags.includeDeleted ? ['is_deleted'] : []),
      ...(envelopeFlags.includeActive ? ['is_active'] : []),
    ])
    actions.push(
      ...(await planAppointmentNoOverlapConstraint(
        entityApiName,
        schema,
        table,
        newTableColumns,
      )),
    )
    return actions
  }

  const columns = await listTypedTableColumns(schema, table)
  const byName = new Map(
    columns.map((c) => [c.columnName, columnNormalizedType(c)]),
  )
  const envelope = planEnvelopeColumns(
    entityApiName,
    schema,
    table,
    byName,
    envelopeFlags,
  )
  actions.push(...envelope)
  const hasStatusColumn =
    byName.has('status') || envelope.some((action) => action.fieldApiName === 'status')
  const hasDeletedColumn =
    byName.has('is_deleted') ||
    envelope.some((action) => action.fieldApiName === 'is_deleted')
  const existingIndexes = await listIndexNames(schema, table)
  const triggerName = `trg_${sanitizeIdentPart(entityApiName)}_updated_at`
  const hasTrigger = await triggerExists(schema, table, triggerName)
  actions.push(...planUpdatedAtTrigger(entityApiName, schema, table, false, hasTrigger))

  for (const field of promoted) {
    if (!byName.has(field.apiName)) {
      actions.push({
        type: 'ADD_COLUMN',
        entityApiName,
        fieldApiName: field.apiName,
        sql: `ALTER TABLE ${relation}
       ADD COLUMN IF NOT EXISTS ${quoteIdent(field.apiName)} ${field.pgType}`,
        message: `Add column ${entityApiName}.${field.apiName} (${field.pgType})`,
      })
      if (includeBackfill) {
        actions.push({
          type: 'BACKFILL_COLUMN',
          entityApiName,
          fieldApiName: field.apiName,
          sql: buildBackfillSql(entityApiName, field, schema, table),
          message: `Backfill ${entityApiName}.${field.apiName} from data->>'${field.apiName}'`,
        })
      }
      continue
    }

    const actual = byName.get(field.apiName)!
    if (field.needsFkIndex && actual !== 'text') {
      actions.push({
        type: 'COERCE_FK_TEXT',
        entityApiName,
        fieldApiName: field.apiName,
        sql: `ALTER TABLE ${relation}
       ALTER COLUMN ${quoteIdent(field.apiName)} TYPE text
       USING NULLIF(${quoteIdent(field.apiName)}::text, '')`,
        message: `Coerce FK column ${entityApiName}.${field.apiName} ${actual} → text`,
      })
      continue
    }

    const expected = field.needsFkIndex ? 'text' : field.pgType
    if (!typesCompatible(expected, actual)) {
      const col = quoteIdent(field.apiName)
      actions.push({
        type: 'COERCE_COLUMN_TYPE',
        entityApiName,
        fieldApiName: field.apiName,
        sql: `ALTER TABLE ${relation}
       ALTER COLUMN ${col} TYPE ${expected}
       USING ${coerceUsingExpr(col, expected)}`,
        message: `Coerce column ${entityApiName}.${field.apiName} ${actual} → ${expected}`,
      })
    }
  }

  actions.push(
    ...planStandardIndexes(entityApiName, promoted, schema, table, existingIndexes, {
      hasStatusColumn,
      hasDeletedColumn,
    }),
  )

  const commentsForPlan = await listColumnComments(schema, table)
  // Columns we are about to ADD have no comment yet — treat marker as missing.
  for (const field of promoted) {
    if (!byName.has(field.apiName)) {
      commentsForPlan.set(field.apiName, null)
    }
  }
  actions.push(
    ...planSensitivityCommentActions(
      entityApiName,
      schema,
      table,
      promoted,
      commentsForPlan,
    ),
  )

  if (includeFk) {
    actions.push(...(await planForeignKeys(entityApiName, promoted, schema, table)))
  }

  const columnNames = new Set<string>(byName.keys())
  for (const action of actions) {
    if (action.type === 'ADD_COLUMN' && action.fieldApiName) {
      columnNames.add(action.fieldApiName)
    }
  }
  actions.push(
    ...(await planAppointmentNoOverlapConstraint(
      entityApiName,
      schema,
      table,
      columnNames,
    )),
  )

  return actions
}

/** Apply planned DDL actions. Skips comment-only `-- skip` SQL. */
export async function applyDdlActions(actions: DdlAction[]): Promise<{
  applied: number
  skipped: number
  errors: Array<{ action: DdlAction; error: string }>
}> {
  let applied = 0
  let skipped = 0
  const errors: Array<{ action: DdlAction; error: string }> = []

  for (const action of actions) {
    const sql = action.sql.trim()
    if (!sql || sql.startsWith('--')) {
      skipped += 1
      continue
    }
    try {
      await query(sql)
      applied += 1
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // FK failures are non-fatal (orphan data, type edge cases).
      if (action.type === 'CREATE_FK') {
        errors.push({ action, error: message })
        skipped += 1
        continue
      }
      throw err
    }
  }

  clearCrmStorageCache()
  return { applied, skipped, errors }
}

/**
 * Compare registry promoted fields to physical crm_schema columns.
 * Returns drift items (empty when in sync).
 */
export async function detectTypedTableDrift(
  entityApiName: string,
  backendConfig?: unknown,
): Promise<DdlDriftItem[]> {
  const config = resolveCrmStorageConfig(backendConfig, entityApiName)
  if (config.storage !== 'typed') {
    return [
      {
        kind: 'ENTITY_MISSING_IN_BACKEND',
        entityApiName,
        message: `Entity uses jsonb storage (public.business_records); typed DDL sync skipped`,
        registryValue: 'typed expected for DDL',
        backendValue: 'jsonb',
      },
    ]
  }

  const schema = config.schema || CRM_SCHEMA
  const table = config.table || entityApiName
  const promoted = await loadPromotedFields(entityApiName)
  const exists = await tableExists(schema, table)
  const drift: DdlDriftItem[] = []

  if (!exists) {
    drift.push({
      kind: 'ENTITY_MISSING_IN_BACKEND',
      entityApiName,
      message: `Typed table ${schema}.${table} does not exist`,
      registryValue: entityApiName,
      backendValue: null,
    })
    for (const field of promoted) {
      drift.push({
        kind: 'FIELD_MISSING_IN_BACKEND',
        entityApiName,
        fieldApiName: field.apiName,
        registryValue: field.pgType,
        backendValue: null,
        message: `Column ${field.apiName} missing (table absent)`,
      })
    }
    return drift
  }

  const columns = await listTypedTableColumns(schema, table)
  const byName = new Map(
    columns.map((c) => [c.columnName, columnNormalizedType(c)]),
  )

  for (const field of promoted) {
    const actual = byName.get(field.apiName)
    if (!actual) {
      drift.push({
        kind: 'FIELD_MISSING_IN_BACKEND',
        entityApiName,
        fieldApiName: field.apiName,
        registryValue: field.pgType,
        backendValue: null,
        message: `Column ${schema}.${table}.${field.apiName} missing`,
      })
      continue
    }
    const expected = field.needsFkIndex ? 'text' : field.pgType
    if (!typesCompatible(expected, actual)) {
      drift.push({
        kind: 'FIELD_TYPE_MISMATCH',
        entityApiName,
        fieldApiName: field.apiName,
        registryValue: expected,
        backendValue: actual,
        message: `Column ${field.apiName} type mismatch: registry=${expected} backend=${actual}`,
      })
    }
  }

  return drift
}

/** Filter plan to meaningful actions for dry-run / job summaries. */
export function summarizeDdlActions(actions: DdlAction[]): DdlAction[] {
  return actions.filter((a) => {
    if (a.type === 'ENSURE_SCHEMA') return false
    if (a.type === 'ENSURE_TRIGGER' && a.sql.trim().startsWith('DROP TRIGGER')) return false
    return true
  })
}

/**
 * Actions that imply physical drift (columns/indexes/FKs/table).
 * Used to decide DRIFT vs OK after planning.
 */
export function ddlActionsIndicateDrift(actions: DdlAction[]): boolean {
  return actions.some((a) =>
    [
      'CREATE_TABLE',
      'ADD_COLUMN',
      'COERCE_FK_TEXT',
      'CREATE_INDEX',
      'CREATE_CONSTRAINT',
      'CREATE_FK',
      'BACKFILL_COLUMN',
      'COMMENT_COLUMN',
      'ENSURE_TRIGGER',
    ].includes(a.type) && !a.sql.trim().startsWith('--'),
  )
}
