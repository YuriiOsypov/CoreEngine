import { describe, expect, it } from 'vitest'
import {
  APPOINTMENT_NO_OVERLAP_CONSTRAINT,
  buildAppointmentNoOverlapSql,
  planAppointmentNoOverlapConstraintAction,
} from './ddlSync.js'

const required = new Set([
  'practitioner_id',
  'starts_at',
  'ends_at',
  'is_deleted',
  'status',
])

describe('planAppointmentNoOverlapConstraintAction', () => {
  it('plans EXCLUDE when appointment columns are present', () => {
    const action = planAppointmentNoOverlapConstraintAction(
      'appointment',
      'crm_schema',
      'appointment',
      required,
      false,
    )
    expect(action?.type).toBe('CREATE_CONSTRAINT')
    expect(action?.message).toContain(APPOINTMENT_NO_OVERLAP_CONSTRAINT)
    expect(action?.sql).toContain('EXCLUDE USING gist')
    expect(action?.sql).toContain(APPOINTMENT_NO_OVERLAP_CONSTRAINT)
  })

  it('skips non-appointment entities', () => {
    expect(
      planAppointmentNoOverlapConstraintAction(
        'visit',
        'crm_schema',
        'visit',
        required,
        false,
      ),
    ).toBeNull()
  })

  it('skips when the constraint already exists', () => {
    expect(
      planAppointmentNoOverlapConstraintAction(
        'appointment',
        'crm_schema',
        'appointment',
        required,
        true,
      ),
    ).toBeNull()
  })

  it('skips until practitioner/time/status/deleted columns exist', () => {
    const missingStatus = new Set(required)
    missingStatus.delete('status')
    expect(
      planAppointmentNoOverlapConstraintAction(
        'appointment',
        'crm_schema',
        'appointment',
        missingStatus,
        false,
      ),
    ).toBeNull()
  })

  it('buildAppointmentNoOverlapSql is idempotent (duplicate_object → null)', () => {
    const sql = buildAppointmentNoOverlapSql('crm_schema', 'appointment')
    expect(sql).toContain('WHEN duplicate_object THEN')
    expect(sql).toContain('WHEN data_exception THEN')
    expect(sql).toContain('ends_at <= starts_at')
    expect(sql).toContain('btree_gist')
    expect(sql).toContain('"crm_schema"."appointment"')
  })
})
