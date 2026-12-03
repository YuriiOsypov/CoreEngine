import { describe, expect, it } from 'vitest'
import {
  defaultArchiveConfig,
  parseArchiveConfig,
  serializeArchiveConfig,
} from './archiveConfig.js'

describe('parseArchiveConfig', () => {
  it('returns disabled default for missing/null', () => {
    expect(parseArchiveConfig(null)).toEqual(defaultArchiveConfig())
    expect(parseArchiveConfig(undefined).enabled).toBe(false)
  })

  it('parses a full config', () => {
    const cfg = parseArchiveConfig({
      enabled: true,
      when: [{ field: 'Status', operator: 'eq', value: 'Closed Won' }],
      hotRetentionDays: 60,
      dateField: 'closed_at',
      partyField: 'account',
      parentFields: ['name', 'Amount'],
      includes: [
        {
          kind: 'children',
          source: 'opportunity_item',
          entity: 'opportunity_item',
          fields: ['quantity', 'price'],
        },
        {
          kind: 'documents',
          source: 'doc_value',
          fields: ['values', 'name'],
          includeTemplateSnapshot: true,
        },
      ],
    })
    expect(cfg.enabled).toBe(true)
    expect(cfg.hotRetentionDays).toBe(60)
    expect(cfg.dateField).toBe('closed_at')
    expect(cfg.partyField).toBe('account')
    expect(cfg.parentFields).toEqual(['name', 'amount'])
    expect(cfg.when[0]?.field).toBe('status')
    expect(cfg.includes).toHaveLength(2)
    expect(cfg.includes[0]?.kind).toBe('children')
    expect(cfg.includes[1]?.includeTemplateSnapshot).toBe(true)
  })

  it('drops invalid include kinds and empty sources', () => {
    const cfg = parseArchiveConfig({
      enabled: true,
      includes: [
        { kind: 'nope', source: 'x', fields: ['a'] },
        { kind: 'files', source: '', fields: ['name'] },
        { kind: 'files', source: 'files', fields: ['name'] },
      ],
    })
    expect(cfg.includes).toEqual([
      { kind: 'files', source: 'files', fields: ['name'] },
    ])
  })

  it('serializeArchiveConfig round-trips via parse', () => {
    const input = {
      enabled: true,
      hotRetentionDays: 90,
      dateField: 'updated_at',
      parentFields: ['id', 'name'],
      includes: [],
      when: [],
    }
    expect(serializeArchiveConfig(input).dateField).toBe('updated_at')
  })
})
