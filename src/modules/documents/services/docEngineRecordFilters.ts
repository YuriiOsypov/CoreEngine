import type { DocEngineFilterPair, RelationDefinition } from '@/interfaces'
import { bridgeReadItem } from '@/core/graphql/itemsBridge'
import { relatedCollectionForCollectionField } from '@/core/relationHelpers'
import { getCachedRelations } from '@/modules/entities/services/collectionSchema'
import { parseDocTemplateProfileId } from './docTemplateRole'

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

/** Extract a UUID/string id from a scalar or M2O object. */
export function coerceRecordId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'string' || typeof value === 'number') {
    const id = String(value).trim()
    return id || null
  }
  const obj = asRecord(value)
  if (!obj) return null
  if (obj.id !== undefined && obj.id !== null && obj.id !== '') {
    return String(obj.id)
  }
  return null
}

async function relatedCollectionForField(
  collection: string | null | undefined,
  field: string,
): Promise<string | null> {
  if (!collection) return null
  const relations = (await getCachedRelations()) as RelationDefinition[]
  const related = relatedCollectionForCollectionField(relations, collection, field)
  return related.trim() || null
}

/**
 * Resolve a dotted field path on a host record.
 * For one-hop paths (`practitioner_id.profile_id`), fetches the related row when
 * only the FK id is present on the record.
 */
export async function resolveRecordFieldValue(
  record: Record<string, unknown> | null | undefined,
  recordField: string,
  hostCollection?: string | null,
): Promise<unknown> {
  const path = recordField
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean)
  if (!path.length || !record) return null

  // Fast path: single segment on the host record
  if (path.length === 1) {
    return record[path[0]!]
  }

  // One-hop: field.relatedField (e.g. practitioner_id.profile_id)
  if (path.length === 2) {
    const [fkField, leafField] = path as [string, string]
    const fkValue = record[fkField]
    const expanded = asRecord(fkValue)
    if (expanded) {
      return expanded[leafField] ?? expanded.id
    }
    const relatedId = coerceRecordId(fkValue)
    const relatedCollection = await relatedCollectionForField(
      hostCollection,
      fkField,
    )
    if (!relatedId || !relatedCollection) return null
    try {
      const row = (await bridgeReadItem(relatedCollection, relatedId, {
        fields: ['id', leafField, `${leafField}.id`],
      })) as Record<string, unknown>
      return row?.[leafField] ?? null
    } catch {
      return null
    }
  }

  return null
}

/**
 * Collect profile ids from DocEngine filter pairs that target `profile`.
 * Returns `undefined` when no profile pairs are configured (skip filtering).
 */
export async function resolveDocEngineProfileIds(
  filters: DocEngineFilterPair[],
  record: Record<string, unknown> | null | undefined,
  hostCollection?: string | null,
): Promise<string[] | undefined> {
  const profilePairs = filters.filter(
    (pair) => pair.templateField === 'profile' && pair.recordField.trim(),
  )
  if (!profilePairs.length) return undefined

  const ids = new Set<string>()
  for (const pair of profilePairs) {
    const value = await resolveRecordFieldValue(
      record,
      pair.recordField,
      hostCollection,
    )
    const id = coerceRecordId(value) ?? parseDocTemplateProfileId(value as never)
    if (id) ids.add(id)
  }
  return [...ids]
}
