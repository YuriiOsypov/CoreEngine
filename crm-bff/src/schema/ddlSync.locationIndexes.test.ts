import { describe, expect, it } from 'vitest'
import type { CrmPromotedField } from './crmStorage.js'
import { planStandardIndexes } from './ddlSync.js'

function promoted(
  apiName: string,
  flags: { fk?: boolean; btree?: boolean } = {},
): CrmPromotedField {
  return {
    apiName,
    fieldType: 'STRING',
    pgType: 'text',
    needsFkIndex: Boolean(flags.fk),
    needsBtreeIndex: Boolean(flags.btree || flags.fk),
    canDeclareFk: false,
    relatedEntityApiName: null,
    onDelete: null,
    useInSearch: false,
    needsFtsIndex: false,
    ftsConfig: 'simple',
    sensitivity: 0,
  }
}

function indexSql(fields: CrmPromotedField[], existing: string[] = []): string[] {
  return planStandardIndexes(
    'visit',
    fields,
    'crm_schema',
    'visit',
    new Set(existing),
    { hasStatusColumn: true, hasDeletedColumn: true },
  ).map((action) => action.sql.replace(/\s+/g, ' '))
}

describe('planStandardIndexes location-first indexes', () => {
  const fields = [
    promoted('location_id', { fk: true }),
    promoted('patient_id', { fk: true }),
    promoted('name', { btree: true }),
  ]

  it('leads list sort and indexed business fields with location_id', () => {
    const sql = indexSql(fields)
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "visit_loc_updated_at_idx" ON "crm_schema"."visit" ("location_id", updated_at DESC)',
    )
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "visit_loc_name_idx" ON "crm_schema"."visit" ("location_id", "name")',
    )
    expect(sql.some((s) => s.includes('"visit_name_idx"'))).toBe(false)
  })

  it('leads envelope status / is_deleted indexes with location_id', () => {
    const sql = indexSql(fields)
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "visit_loc_status_idx" ON "crm_schema"."visit" ("location_id", status)',
    )
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "visit_loc_is_deleted_idx" ON "crm_schema"."visit" ("location_id", is_deleted)',
    )
    expect(sql.some((s) => s.includes('"visit_is_deleted_idx"'))).toBe(false)
  })

  it('keeps FK and all-locations sort indexes single-column', () => {
    const sql = indexSql(fields)
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "visit_patient_id_idx" ON "crm_schema"."visit" ("patient_id")',
    )
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "visit_updated_idx" ON "crm_schema"."visit" (updated_at DESC)',
    )
  })

  it('drops the standalone location_id index (covered by composites)', () => {
    const sql = indexSql(fields)
    expect(sql.some((s) => s.includes('"visit_location_id_idx"'))).toBe(false)
  })

  it('keeps single-column indexes on objects without location_id', () => {
    const sql = indexSql([promoted('name', { btree: true })])
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "visit_name_idx" ON "crm_schema"."visit" ("name")',
    )
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "visit_is_deleted_idx" ON "crm_schema"."visit" (is_deleted)',
    )
    expect(sql.some((s) => s.includes('_loc_'))).toBe(false)
  })

  it('skips indexes that already exist', () => {
    const sql = indexSql(fields, [
      'visit_loc_updated_at_idx',
      'visit_loc_name_idx',
      'visit_loc_status_idx',
      'visit_loc_is_deleted_idx',
    ])
    expect(sql.some((s) => s.includes('_loc_'))).toBe(false)
  })
})
