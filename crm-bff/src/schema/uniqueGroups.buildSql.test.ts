import { describe, expect, it } from 'vitest'
import {
  buildUniqueIndexSql,
  uniqueIndexMissingNullPredicates,
  uniqueValueNotNullPredicates,
} from './uniqueGroups.js'

describe('buildUniqueIndexSql optional unique nulls', () => {
  const group = {
    name: 'field_booking_idempotency_key',
    fields: ['booking_idempotency_key'],
  }

  it('adds field IS NOT NULL so many NULL keys can coexist under NULLS NOT DISTINCT', () => {
    const sql = buildUniqueIndexSql('appointment', group, 'crm_schema', 'appointment', {
      archive: 'deleted',
      includeLocationId: true,
    })
    expect(sql).toContain('NULLS NOT DISTINCT')
    expect(sql).toContain('"location_id", "booking_idempotency_key"')
    expect(sql).toContain('is_deleted IS NOT TRUE')
    expect(sql).toContain('"booking_idempotency_key" IS NOT NULL')
  })

  it('uniqueValueNotNullPredicates skips location_id', () => {
    expect(
      uniqueValueNotNullPredicates({
        name: 'pair',
        fields: ['location_id', 'email'],
      }),
    ).toEqual(['"email" IS NOT NULL'])
  })

  it('uniqueIndexMissingNullPredicates detects legacy indexes', () => {
    expect(
      uniqueIndexMissingNullPredicates(
        'CREATE UNIQUE INDEX uq ON crm_schema.appointment (location_id, booking_idempotency_key) NULLS NOT DISTINCT WHERE is_deleted IS NOT TRUE',
        group,
      ),
    ).toBe(true)
    expect(
      uniqueIndexMissingNullPredicates(
        'CREATE UNIQUE INDEX uq ON crm_schema.appointment (location_id, booking_idempotency_key) NULLS NOT DISTINCT WHERE is_deleted IS NOT TRUE AND booking_idempotency_key IS NOT NULL',
        group,
      ),
    ).toBe(false)
  })
})
