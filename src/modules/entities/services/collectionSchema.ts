import {
  featureFlags,
  refuseLegacyFallback,
} from '@/core/graphql/featureFlags'
import {
  keysEqual,
  relatedCollectionForCollectionField,
} from '@/core/relationHelpers'
import { fetchRegistrySnapshotFromGraphQL } from '@/core/graphql/registryApi'
import { fetchRegistrySnapshotFromRest } from '@/core/supabase/registryRest'
import { bridgeReadItem, bridgeReadItems } from '@/core/graphql/itemsBridge'
import { readUsersBridge } from '@/core/graphql/usersApi'
import type {
  CollectionSchemaBundle,
  CollectionDefinition,
  FieldDefinition,
  LayoutFieldMetadata,
  RelationDefinition,
} from '@/interfaces'
import type { DataTableSettings } from '@/interfaces'
import type { PaletteItem } from '../utils/fieldPalette'
import { resolveFieldFormula } from '@/core/calculatedFields'
import {
  buildPaletteFromFields,
  isFieldReadonly,
  isFieldServerOwned,
} from '../utils/fieldMapper'
import {
  bestParentRelation,
  parentFkFromRelation,
} from '../utils/parentRelation'
import { isChoiceOption, filesSettings } from '@/core/fieldHelpers'
import { resolveRecordKey } from '@/core/utils/object'
import {
  choiceLabel,
  DISPLAY_FIELD_CANDIDATES,
  extractRelationFieldId,
  extractTemplateFields,
  humanizeFieldName,
  relatedRecordDisplayField,
  formatUserLabel,
  relatedPickerLabel,
  renderTemplateLabel,
  shouldUseTemplateForRelatedLabel,
} from '../utils/recordDisplay'
import {
  fieldDateDisplayFormat,
  primeVueDatePickerFormat,
} from '@/core/dateFormatting'
import {
  getOrgCurrencySymbol,
  isOrgCurrencyPlaceholderAffix,
} from '@/core/orgLocale'
import { FILES_ASSET_COLLECTION, isFilesAssetCollection, resolveFilesRelatedCollection } from '@/core/filesField'
import { parseDynamicPicklistSource } from '@/core/dynamicPicklist'
import {
  defaultSensitivitySource,
  parseSensitivitySource,
} from '@/core/sensitivityField'
import { isRolesAssetCollection } from '@/core/rolesField'
import { isUsersAssetCollection } from '@/core/usersField'
import {
  translateCollection,
  translateField,
  translateLabel,
} from '@/core/translation'
import {
  fetchDataTableRuntime,
  translatedFieldLabel,
  type DataTableRuntime,
  type DataTableRuntimeColumn,
} from './dataTableRuntime'

export { translatedFieldLabel }

/** Folder / legacy names only — prefer entities.backend_config.internal. */
const EXCLUDED_USER_COLLECTIONS = new Set(['main'])

function isInternalCollection(collection: {
  collection: string
  meta?: { internal?: boolean; hidden?: boolean } | null
}): boolean {
  if (collection.meta?.internal === true) return true
  return EXCLUDED_USER_COLLECTIONS.has(collection.collection)
}
const PICKLIST_COMPONENTS = new Set([
  'Select',
  'Dropdown',
  'RadioButton',
  'SelectButton',
  'MultiSelect',
])

/** Fields needed to resolve Display Template + name/title fallbacks for M2O labels. */
function relatedLabelRequestFields(
  relatedFields: FieldDefinition[],
  displayField: string,
  templateFields: string[],
  extra: string[] = [],
): string[] {
  const fallbackFields = DISPLAY_FIELD_CANDIDATES.filter(
    (candidate) =>
      candidate !== 'id' &&
      relatedFields.some((field) => keysEqual(field.field, candidate)),
  )
  return Array.from(
    new Set(
      ['id', displayField, ...templateFields, ...fallbackFields, ...extra].filter(
        Boolean,
      ),
    ),
  )
}
type RegistrySnapshot = {
  collections: CollectionDefinition[]
  fields: FieldDefinition[]
  relations: RelationDefinition[]
}

let registrySnapshotCache: Promise<RegistrySnapshot> | null = null
let registrySnapshotEpoch = 0

async function loadRegistrySnapshot(): Promise<RegistrySnapshot> {
  if (!registrySnapshotCache) {
    const epoch = registrySnapshotEpoch
    registrySnapshotCache = (
      featureFlags.schemaFromRest
        ? fetchRegistrySnapshotFromRest(true)
        : fetchRegistrySnapshotFromGraphQL(true)
    ).then((snapshot) => {
      if (epoch !== registrySnapshotEpoch) {
        return loadRegistrySnapshot()
      }
      return snapshot
    })
  }
  return registrySnapshotCache
}

export interface FieldRuntimeMetadata {
  required: boolean
  readonly: boolean
  /** Formula / rollup / autoNumber — always locked, including on create. */
  serverOwned: boolean
  formula?: string
  template?: string
  props: Record<string, unknown>
}

export interface DataTableColumnMetadata extends DataTableRuntimeColumn {}

/** @deprecated Use DataTableRuntime from dataTableRuntime.ts */
export type DataTableRuntimeMetadata = DataTableRuntime

export async function fetchCollectionSchema(
  collection: string,
): Promise<CollectionSchemaBundle> {
  const [collections, fields, relations] = await Promise.all([
    getCachedCollections(),
    getCachedFields(),
    getCachedRelations(),
  ])

  return {
    collection: collections.find((c) => c.collection === collection),
    fields: fields.filter((f) => f.collection === collection),
    relations: relations.filter((r) => r.collection === collection),
  }
}

export function clearMetadataCache(): void {
  registrySnapshotEpoch += 1
  registrySnapshotCache = null
}

export async function getCachedCollections(): Promise<CollectionDefinition[]> {
  if (featureFlags.schemaFromRest || featureFlags.schemaFromGraphQL) {
    const snapshot = await loadRegistrySnapshot()
    return snapshot.collections
  }

  refuseLegacyFallback('getCachedCollections')
}

/** True when `collection` is registered (case-insensitive). */
export async function collectionExistsInRegistry(
  collection: string,
): Promise<boolean> {
  const name = String(collection || '').trim()
  if (!name) return false
  const collections = await getCachedCollections()
  return collections.some((row) => keysEqual(row.collection, name))
}

export async function fetchCollectionIcon(collectionName: string): Promise<string | null> {
  const collections = await getCachedCollections()
  return collections.find((c) => c.collection === collectionName)?.meta?.icon ?? null
}

export async function fetchCollectionLabel(collectionName: string): Promise<string> {
  const collections = await getCachedCollections()
  const definition = collections.find((c) => c.collection === collectionName)
  return translateCollection(collectionName, definition)
}

export async function getCachedFields(): Promise<FieldDefinition[]> {
  if (featureFlags.schemaFromRest || featureFlags.schemaFromGraphQL) {
    const snapshot = await loadRegistrySnapshot()
    return snapshot.fields
  }

  refuseLegacyFallback('getCachedFields')
}

export async function getCachedRelations(): Promise<
  CollectionSchemaBundle['relations']
> {
  if (featureFlags.schemaFromRest || featureFlags.schemaFromGraphQL) {
    const snapshot = await loadRegistrySnapshot()
    return snapshot.relations
  }

  refuseLegacyFallback('getCachedRelations')
}

export async function getCachedCollectionFields(
  collection: string,
): Promise<FieldDefinition[]> {
  const fields = await getCachedFields()
  return fields.filter((field) => keysEqual(field.collection, collection))
}

async function getCachedField(
  collection: string,
  field: string,
): Promise<FieldDefinition> {
  const fields = await getCachedFields()
  const definition = fields.find(
    (item) => item.collection === collection && item.field === field,
  )

  if (!definition) {
    throw new Error(`Field "${collection}.${field}" was not found.`)
  }

  return definition
}

export async function isCollectionFieldReadonly(
  collection: string,
  field: string,
): Promise<boolean> {
  const fields = await getCachedFields()
  const definition = fields.find(
    (item) => item.collection === collection && item.field === field,
  )
  if (!definition) return false
  return isFieldReadonly(definition)
}

export interface UserCollectionOption {
  label: string
  value: string
  description: string
  icon: string | null
  displayTemplate: string | null
  /** `all` | `activity` | null (do not track). */
  accountability: string | null
  internal: boolean
}

export async function listUserCollections(options?: {
  includeInternal?: boolean
}): Promise<UserCollectionOption[]> {
  const collections = await getCachedCollections()
  const includeInternal = options?.includeInternal === true

  const visibleCollections = collections.filter((c) => {
    if (isInternalCollection(c)) return includeInternal
    return true
  })

  const mapped = await Promise.all(
    visibleCollections.map(async (c) => {
      const raw = c.meta?.accountability
      const accountability: string | null =
        raw === null ? null : raw === 'activity' ? 'activity' : 'all'
      const template = c.meta?.display_template
      return {
        value: c.collection,
        label: await translateCollection(c.collection, c),
        description: c.meta?.description?.trim() || '',
        icon: c.meta?.icon ?? null,
        displayTemplate:
          typeof template === 'string' && template.trim()
            ? template.trim()
            : null,
        accountability,
        internal: isInternalCollection(c),
      }
    }),
  )

  return mapped.sort((a, b) => a.label.localeCompare(b.label))
}

async function loadPaletteSnapshot(
  collection: string,
): Promise<{
  collections: CollectionDefinition[]
  fields: FieldDefinition[]
  relations: CollectionSchemaBundle['relations']
}> {
  const snapshot = await loadRegistrySnapshot()
  const collections = snapshot.collections as unknown as CollectionDefinition[]
  if (collections.some((row) => row.collection === collection)) {
    return {
      collections,
      fields: snapshot.fields as unknown as FieldDefinition[],
      relations: snapshot.relations as CollectionSchemaBundle['relations'],
    }
  }

  // Newly created objects are often missing from a snapshot fetched before Save.
  clearMetadataCache()
  const fresh = await loadRegistrySnapshot()
  return {
    collections: fresh.collections as unknown as CollectionDefinition[],
    fields: fresh.fields as unknown as FieldDefinition[],
    relations: fresh.relations as CollectionSchemaBundle['relations'],
  }
}

export async function buildLivePalette(
  collection: string,
): Promise<PaletteItem[]> {
  const { collections, fields: allFields, relations } = await loadPaletteSnapshot(
    collection,
  )

  const collectionMeta = collections.find((c) => c.collection === collection)
  if (!collectionMeta) {
    const available = collections
      .map((c) => c.collection)
      .slice(0, 8)
      .join(', ')
    throw new Error(
      `Collection "${collection}" does not exist in the registry. Try: ${available}${available.length >= 8 ? '…' : ''}`,
    )
  }

  const bundle: CollectionSchemaBundle = {
    collection: collectionMeta,
    fields: allFields.filter((f) => f.collection === collection),
    relations: relations.filter((r) => r.collection === collection),
  }

  if (bundle.fields.length === 0) {
    throw new Error(
      `No fields returned for "${collection}". Check admin permissions for /fields.`,
    )
  }

  const palette = buildPaletteFromFields(
    bundle.fields,
    bundle.relations,
  )
  const fieldByName = new Map(bundle.fields.map((field) => [field.field, field]))
  const translatedPalette = await Promise.all(
    palette.map(async (item) => {
      const field = fieldByName.get(item.fieldKey)
      return field
        ? { ...item, label: await translateField(field, item.label) }
        : item
    }),
  )

  if (translatedPalette.length === 0) {
    throw new Error(
      `No layout-eligible fields in "${collection}" (${bundle.fields.length} columns are hidden, relational, or unsupported types).`,
    )
  }

  return translatedPalette
}

/**
 * Returns true when manyCollection is a junction table that holds a FK to
 * the files asset collection — meaning the O2M is a file-attachments list.
 */
function isFilesJunction(
  manyCollection: string,
  allRelations: RelationDefinition[],
): boolean {
  return allRelations.some(
    (r) =>
      (r.collection === manyCollection ||
        r.meta?.many_collection === manyCollection) &&
      isFilesAssetCollection(String(r.related_collection || r.meta?.one_collection || '')),
  )
}

export interface ParentRelatedCollectionRef {
  id: string
  relatedCollection: string
  relationKey: string
  relation: RelationDefinition
  isFilesJunction: boolean
}

/**
 * Where related-list create should write.
 * - Plain O2M: create a child row on `relatedCollection` with parent FK.
 * - M2M junction (e.g. item_item): link an existing related entity via a junction row
 *   (UI searches `createCollection`; insert goes to `junction.collection`).
 */
export interface RelatedCreateTarget {
  createCollection: string
  /** FK on createCollection for plain O2M children (null for M2M). */
  parentField: string | null
  junction?: {
    collection: string
    parentField: string
    relatedField: string
  }
}

export async function resolveRelatedCreateTarget(
  relatedCollection: string,
  parentCollection?: string | null,
): Promise<RelatedCreateTarget> {
  const collection = String(relatedCollection || '').trim()
  const parent = String(parentCollection || '').trim()
  if (!collection) {
    return { createCollection: '', parentField: null }
  }
  if (!parent) {
    return { createCollection: collection, parentField: null }
  }

  const relations = await getCachedRelations()
  const junctionFace = relations.find((relation) => {
    const manyCollection =
      relation.meta?.many_collection || relation.collection
    const oneCollection =
      relation.meta?.one_collection || relation.related_collection
    return (
      manyCollection === collection &&
      oneCollection === parent &&
      Boolean(relation.meta?.junction_field)
    )
  })

  if (junctionFace) {
    const parentField = String(
      junctionFace.meta?.many_field || junctionFace.field || '',
    ).trim()
    const relatedField = String(junctionFace.meta?.junction_field || '').trim()
    const relatedLink = relations.find((relation) => {
      const manyCollection =
        relation.meta?.many_collection || relation.collection
      return (
        manyCollection === collection &&
        (relation.field === relatedField ||
          relation.meta?.many_field === relatedField)
      )
    })
    const createCollection = String(
      relatedLink?.related_collection ||
        relatedLink?.meta?.one_collection ||
        '',
    ).trim()

    if (createCollection && parentField && relatedField) {
      return {
        createCollection,
        parentField: null,
        junction: {
          collection,
          parentField,
          relatedField,
        },
      }
    }
  }

  const childFace = relations.find((relation) => {
    const manyCollection =
      relation.meta?.many_collection || relation.collection
    const oneCollection =
      relation.meta?.one_collection || relation.related_collection
    return manyCollection === collection && oneCollection === parent
  })

  return {
    createCollection: collection,
    parentField: childFace
      ? String(childFace.meta?.many_field || childFace.field || '').trim() || null
      : null,
  }
}

/** Child collections related to a parent, using the same rules as the page layout designer. */
export async function listParentRelatedCollections(
  collection: string,
): Promise<ParentRelatedCollectionRef[]> {
  const relations = await getCachedRelations()

  const items = relations
    .filter((relation) => {
      if (relation.related_collection === collection) return true
      if (relation.meta?.one_collection === collection) return true
      return false
    })
    .map((relation) => {
      const relatedCollection =
        relation.meta?.many_collection || relation.collection
      const relationKey =
        relation.meta?.one_field || `${relatedCollection}_${relation.field}`
      const manyField =
        relation.meta?.many_field ||
        (relation.collection === relatedCollection ? relation.field : '')

      return {
        id: `related-${relatedCollection}-${manyField || relation.field}`,
        relatedCollection,
        relationKey,
        relation,
        isFilesJunction: isFilesJunction(relatedCollection, relations),
      }
    })
    .filter((item) => item.relatedCollection && item.relatedCollection !== collection)

  const unique = new Map<string, (typeof items)[number]>()
  for (const item of items) {
    const manyField = item.relation.meta?.many_field || item.relation.field
    const key = `${item.relatedCollection}::${manyField}`
    const existing = unique.get(key)
    if (!existing) {
      unique.set(key, item)
      continue
    }
    const preferCurrent = item.relation.collection === collection
    const existingIsParent = existing.relation.collection === collection
    if (preferCurrent && !existingIsParent) {
      unique.set(key, item)
    }
  }

  return [...unique.values()].sort((left, right) =>
    left.relationKey.localeCompare(right.relationKey),
  )
}

function isObjectFilesChild(
  relatedCollection: string,
  parentCollection: string,
  isJunction: boolean,
): boolean {
  if (isFilesAssetCollection(relatedCollection)) return false
  if (isJunction) return true
  return (
    relatedCollection === `${parentCollection}_files` ||
    relatedCollection.endsWith('_files')
  )
}

/** Files junction / `{object}_files` child of this object — not a field on the parent. */
export async function resolveObjectFilesChild(
  collection: string,
): Promise<{ relatedCollection: string } | null> {
  const related = await listParentRelatedCollections(collection)
  const filesChildren = related.filter((entry) =>
    isObjectFilesChild(entry.relatedCollection, collection, entry.isFilesJunction),
  )
  if (filesChildren.length) {
    const preferredName = `${collection}_files`
    const match =
      filesChildren.find((entry) => entry.relatedCollection === preferredName) ??
      filesChildren.find((entry) => entry.isFilesJunction) ??
      filesChildren[0]
    return match ? { relatedCollection: match.relatedCollection } : null
  }

  const preferredName = `${collection}_files`
  const collections = (await getCachedCollections()) as CollectionDefinition[]
  if (collections.some((entry) => entry.collection === preferredName)) {
    return { relatedCollection: preferredName }
  }
  return null
}

/** Junction collection used to list/upload files for this object. */
export async function resolveAttachedFilesCollection(
  entityCollection: string | undefined,
  field: LayoutFieldMetadata,
): Promise<string> {
  if (field.field.startsWith('files:')) {
    return FILES_ASSET_COLLECTION
  }
  const entity = entityCollection?.trim() ?? ''
  let related = field.relatedCollection?.trim() ?? ''
  // Multi-file Attachments only — Image / single-file M2O must resolve to `files`.
  // Treat missing `multiple` as single (same as isSingleFileField).
  if (entity && filesSettings(field)?.multiple === true) {
    if (!related || isFilesAssetCollection(related)) {
      const child = await resolveObjectFilesChild(entity)
      if (child?.relatedCollection) return child.relatedCollection
    }
  }
  if (entity) {
    return resolveFilesRelatedCollection(entity, field)
  }
  return related
}

export async function buildRelatedObjectPalette(
  collection: string,
): Promise<PaletteItem[]> {
  const related = await listParentRelatedCollections(collection)

  const palette = await Promise.all(
    related.map(async (entry) => ({
      id: entry.id,
      label: await translateLabel(
        humanizeFieldName(entry.relationKey || entry.relatedCollection),
        [
          `fields.${collection}.${entry.relationKey}`,
          entry.relationKey,
          entry.relatedCollection,
        ],
      ),
      component: entry.isFilesJunction ? 'Files' : 'DataTable',
      fieldKey: entry.relationKey,
      fieldType: 'related-object',
      relatedCollection: entry.relatedCollection,
      multiple: entry.isFilesJunction ? true : undefined,
      description: entry.isFilesJunction
        ? `${entry.relatedCollection} · files`
        : `${entry.relatedCollection} table`,
      paletteKind: 'relatedObject',
    } satisfies PaletteItem)),
  )

  return palette.sort((left, right) => left.label.localeCompare(right.label))
}

const USER_OPTION_FIELDS = [
  'id',
  'first_name',
  'last_name',
  'email',
] as const

function mapUserOption(
  row: Record<string, unknown>,
  template?: string,
): { label: string; value: string | number } {
  const useTemplate = shouldUseTemplateForRelatedLabel(
    template,
    template ? extractTemplateFields(template) : [],
  )

  return {
    value: row.id as string | number,
    label: useTemplate && template
      ? renderTemplateLabel(template, row)
      : formatUserLabel(row) || String(row.id ?? ''),
  }
}

async function searchAppUserOptions(
  query: string,
  template?: string,
): Promise<Array<{ label: string; value: string | number }>> {
  const search = query.trim()
  const items = await readUsersBridge({
    search: search || null,
    fields: [...USER_OPTION_FIELDS],
    limit: 20,
    sort: ['first_name', 'last_name'],
  })

  return items.map((row) => mapUserOption(row, template))
}

async function fetchAppUserOptionById(
  id: string | number,
  template?: string,
): Promise<{ label: string; value: string | number } | null> {
  const rows = await readUsersBridge({
    ids: [String(id)],
    fields: [...USER_OPTION_FIELDS],
    limit: 1,
  })
  const row = rows[0]
  return row ? mapUserOption(row, template) : null
}

export async function searchRelatedCollectionOptions(
  relatedCollection: string,
  query: string,
  template?: string,
  excludeIds?: Array<string | number> | null,
): Promise<Array<{ label: string; value: string | number }>> {
  const excluded = new Set(
    (excludeIds ?? []).map((id) => String(id)).filter(Boolean),
  )

  function withoutExcluded(
    options: Array<{ label: string; value: string | number }>,
  ): Array<{ label: string; value: string | number }> {
    if (!excluded.size) return options
    return options.filter((option) => !excluded.has(String(option.value)))
  }

  if (isUsersAssetCollection(relatedCollection)) {
    try {
      return withoutExcluded(await searchAppUserOptions(query, template))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      console.warn(
        `[collectionSchema] Failed to search users: ${message}`,
        error,
      )
      return []
    }
  }

  if (isRolesAssetCollection(relatedCollection)) {
    try {
      const search = query.trim()
      const items = await bridgeReadItems('roles', {
        limit: 20,
        fields: ['id', 'name'],
        ...(search ? { search } : {}),
        ...(excluded.size
          ? { filter: { id: { _nin: [...excluded] } } }
          : {}),
        sort: ['name'],
      })
      return withoutExcluded(
        items.map((row) => ({
          value: row.id as string | number,
          label: String(row.name ?? row.id ?? ''),
        })),
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      console.warn(`[collectionSchema] Failed to search roles: ${message}`, error)
      return []
    }
  }

  const allFields = await getCachedFields()
  const relatedFields = allFields.filter((f) =>
    keysEqual(f.collection, relatedCollection),
  )
  const resolvedTemplate = await resolveRelatedDisplayTemplate(
    relatedCollection,
    template,
  )
  const templateFields = resolvedTemplate
    ? extractTemplateFields(resolvedTemplate)
    : []
  const displayField = relatedRecordDisplayField(relatedFields)
  // Prefer real template/display scalars for sort — registry may expose formula
  // fields like `name` that Hasura cannot order_by. Skip M2O template roots
  // (e.g. {{item}}) — those are FKs, not sortable label columns.
  const relations = await getCachedRelations()
  const sortableTemplateField = templateFields.find((field) => {
    const root = field.split('.')[0] ?? field
    if (relatedCollectionForCollectionField(relations, relatedCollection, root)) {
      return false
    }
    return relatedFields.some((candidate) => keysEqual(candidate.field, root))
  })
  const sortField =
    sortableTemplateField ||
    (relatedFields.some((field) => keysEqual(field.field, displayField))
      ? displayField
      : null) ||
    'id'
  const fields = relatedLabelRequestFields(
    relatedFields,
    displayField,
    templateFields,
    [sortField],
  )

  try {
    const search = query.trim()
    const excludeFilter = excluded.size
      ? { id: { _nin: [...excluded] } }
      : null
    const items = await bridgeReadItems(relatedCollection, {
      limit: 20,
      fields,
      ...(search ? { search } : {}),
      ...(excludeFilter ? { filter: excludeFilter } : {}),
      sort: [sortField],
    })

    const labelForRow = async (row: Record<string, unknown>): Promise<string> => {
      const labelRow =
        resolvedTemplate && shouldUseTemplateForRelatedLabel(resolvedTemplate, templateFields)
          ? await hydrateDisplayTemplateM2OValues(
              relatedCollection,
              row,
              templateFields,
              relatedFields,
            )
          : row
      return relatedPickerLabel(labelRow, {
        template: resolvedTemplate,
        displayField,
      })
    }

    const mapped = await Promise.all(
      items.map(async (row) => ({
        value: row.id as string | number,
        label: await labelForRow(row),
      })),
    )

    if (!search) return withoutExcluded(mapped)

    const idHits = await bridgeReadItems(relatedCollection, {
      limit: 20,
      fields,
      filter: excludeFilter
        ? {
            _and: [
              excludeFilter,
              {
                _or: [
                  { id: { _eq: search } },
                  { id: { _starts_with: search } },
                ],
              },
            ],
          }
        : {
            _or: [
              { id: { _eq: search } },
              { id: { _starts_with: search } },
            ],
          },
      sort: ['id'],
    }).catch(() => [] as Record<string, unknown>[])

    const byId = new Map<string, { label: string; value: string | number }>()
    const exact = await fetchRelatedCollectionOptionById(
      relatedCollection,
      search,
      resolvedTemplate,
    )
    if (exact) byId.set(String(exact.value), exact)
    for (const row of idHits) {
      const value = row.id as string | number
      byId.set(String(value), {
        value,
        label: await labelForRow(row),
      })
    }
    for (const option of mapped) {
      byId.set(String(option.value), option)
    }

    return withoutExcluded([...byId.values()])
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.warn(
      `[collectionSchema] Failed to search ${relatedCollection}: ${message}`,
      error,
    )
    return []
  }
}

/** Related-record picker / display label. `restricted` = caller cannot read the row. */
export type RelatedCollectionOption = {
  label: string
  value: string | number
  restricted?: boolean
}

export function isPermissionDeniedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /permission denied/i.test(message)
}

function relatedOptionDenied(
  id: string | number,
): RelatedCollectionOption {
  return { value: id, label: '', restricted: true }
}

/** Cap nested Display Template M2O resolution (A→B→C…). */
const MAX_DISPLAY_TEMPLATE_M2O_DEPTH = 3

/**
 * Layout / field stubs often ship `{{name}}`. Prefer the related entity Display
 * Template (authoritative) — same rule as CrmDataTable M2O cell labels.
 */
function isBareNameDisplayTemplate(template: string | null | undefined): boolean {
  return Boolean(template && /^\{\{\s*name\s*\}\}$/i.test(template.trim()))
}

/** Prefer entity Display Template over bare/missing field templates (CrmDataTable rule). */
export async function resolveRelatedDisplayTemplate(
  relatedCollection: string,
  explicitTemplate?: string,
): Promise<string | undefined> {
  const explicit = explicitTemplate?.trim() || ''
  if (explicit && !isBareNameDisplayTemplate(explicit)) return explicit
  const entityTemplate = await fetchCollectionDisplayTemplate(relatedCollection)
  return entityTemplate?.trim() || undefined
}

/**
 * When a Display Template token is itself an M2O (e.g. Opportunity item → {{item}}),
 * replace the raw FK / nested object with the related entity's Display Template label.
 */
async function hydrateDisplayTemplateM2OValues(
  collection: string,
  row: Record<string, unknown>,
  templateFields: string[],
  collectionFields: FieldDefinition[],
  depth = 0,
): Promise<Record<string, unknown>> {
  if (!templateFields.length || depth >= MAX_DISPLAY_TEMPLATE_M2O_DEPTH) {
    return row
  }

  const relations = await getCachedRelations()
  const roots = Array.from(
    new Set(
      templateFields
        .map((field) => field.split('.')[0]?.trim())
        .filter((field): field is string => Boolean(field)),
    ),
  )
  if (!roots.length) return row

  const hydrated: Record<string, unknown> = { ...row }
  await Promise.all(
    roots.map(async (field) => {
      const definition = collectionFields.find((candidate) =>
        keysEqual(candidate.field, field),
      )
      const relatedCollection =
        relatedCollectionForCollectionField(relations, collection, field) ||
        String(definition?.schema?.foreign_key_table || '').trim()
      // Skip non-relation template tokens (scalars / missing relation metadata).
      if (!relatedCollection) return

      const recordKey = resolveRecordKey(hydrated, field) ?? field
      const raw = hydrated[recordKey]
      const nestedId = extractRelationFieldId(raw)
      if (nestedId == null) return

      // Already a finished label (not equal to the FK id).
      if (
        typeof raw === 'string' &&
        raw.trim() &&
        raw !== String(nestedId)
      ) {
        return
      }

      const option = await fetchRelatedCollectionOptionById(
        relatedCollection,
        nestedId,
      )
      if (option?.label && option.label !== String(nestedId)) {
        hydrated[recordKey] = option.label
      }
    }),
  )

  return hydrated
}

export async function fetchRelatedCollectionOptionById(
  relatedCollection: string,
  id: string | number,
  template?: string,
): Promise<RelatedCollectionOption | null> {
  if (isUsersAssetCollection(relatedCollection)) {
    try {
      return await fetchAppUserOptionById(id, template)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      console.warn(
        `[collectionSchema] Failed to fetch users/${id}: ${message}`,
        error,
      )
      return isPermissionDeniedError(error) ? relatedOptionDenied(id) : null
    }
  }

  if (isRolesAssetCollection(relatedCollection)) {
    try {
      const items = await bridgeReadItems('roles', {
        filter: { id: { _eq: id } },
        limit: 1,
        fields: ['id', 'name'],
      })
      const row = items[0]
      if (!row) return null
      return {
        value: row.id as string | number,
        label: String(row.name ?? row.id ?? ''),
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      console.warn(`[collectionSchema] Failed to fetch roles/${id}: ${message}`, error)
      return isPermissionDeniedError(error) ? relatedOptionDenied(id) : null
    }
  }

  const allFields = await getCachedFields()
  const relatedFields = allFields.filter((f) =>
    keysEqual(f.collection, relatedCollection),
  )
  const resolvedTemplate = await resolveRelatedDisplayTemplate(
    relatedCollection,
    template,
  )
  const templateFields = resolvedTemplate ? extractTemplateFields(resolvedTemplate) : []
  const displayField = relatedRecordDisplayField(relatedFields)
  const fields = relatedLabelRequestFields(
    relatedFields,
    displayField,
    templateFields,
  )
  const useTemplate = shouldUseTemplateForRelatedLabel(resolvedTemplate, templateFields)

  try {
    const row = await bridgeReadItem(relatedCollection, id, { fields })

    if (!row) return null

    const labelRow = useTemplate
      ? await hydrateDisplayTemplateM2OValues(
          relatedCollection,
          row,
          templateFields,
          relatedFields,
        )
      : row

    const label = relatedPickerLabel(labelRow, {
      template: useTemplate ? resolvedTemplate : undefined,
      displayField,
    })

    // Prefer Display Template / name over echoing the raw FK id.
    if (!label || label === String(id)) return null

    return {
      value: row.id as string | number,
      label,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.warn(
      `[collectionSchema] Failed to fetch ${relatedCollection}/${id}: ${message}`,
      error,
    )
    return isPermissionDeniedError(error) ? relatedOptionDenied(id) : null
  }
}

export async function fetchFieldDisplayTemplate(
  collection: string,
  field: string,
): Promise<string | undefined> {
  const definition = await getCachedField(collection, field)
  const template = definition.meta?.options?.template

  return typeof template === 'string' && template.trim()
    ? template
    : undefined
}

export async function fetchCollectionDisplayTemplate(
  collection: string,
): Promise<string | undefined> {
  const collections = await getCachedCollections()
  const template = collections.find((item) =>
    keysEqual(item.collection, collection) ||
    Boolean(item.schema?.name && keysEqual(item.schema.name, collection)),
  )?.meta?.display_template

  return typeof template === 'string' && template.trim()
    ? template.trim()
    : undefined
}

export async function fetchTranslatedFieldLabel(
  collection: string,
  field: string,
  fallbackLabel: string,
): Promise<string> {
  try {
    const definition = await getCachedField(collection, field)
    return translatedFieldLabel(definition, fallbackLabel)
  } catch {
    return translateLabel(fallbackLabel, [
      `fields.${collection}.${field}`,
      `${collection}.${field}`,
      field,
    ])
  }
}

export async function fetchFieldRuntimeMetadata(
  collection: string,
  field: string,
  component: string,
): Promise<FieldRuntimeMetadata> {
  const definition = await getCachedField(collection, field)
  const props: Record<string, unknown> = {}
  const template = definition.meta?.options?.template

  if (PICKLIST_COMPONENTS.has(component)) {
    const choiceSource = parseDynamicPicklistSource(definition.meta?.options?.choiceSource)
    props.optionLabel = 'label'
    props.optionValue = 'value'
    props.placeholder = 'Select...'
    if (component === 'MultiSelect') {
      props.display = 'chip'
      props.filter = true
      props.showClear = true
    }
    if (choiceSource) {
      props.choiceSource = choiceSource
      props.options = []
    } else {
      const choices = definition.meta?.options?.choices
      if (Array.isArray(choices)) {
        props.options = await Promise.all(
          choices
            .filter((choice) => choice?.value !== undefined)
            .map(async (choice) => ({
              label: await choiceLabel(choice, { collection, field }),
              value: choice.value as unknown,
            })),
        )
      }
    }
  }

  if (component === 'AutoComplete') {
    props.optionLabel = 'label'
    props.placeholder = 'Select...'
    props.dropdown = true
    props.forceSelection = true
  }

  if (component === 'DatePicker') {
    props.dateFormat = datePickerFormat(definition) ?? 'yy-mm-dd'
    props.showIcon = true
    props.showTime =
      definition.type === 'timestamp' || definition.type === 'dateTime'
  }

  if (component === 'Checkbox') {
    props.binary = true
  }

  if (component === 'InputNumber') {
    const options = (definition.meta?.options ?? {}) as Record<string, unknown>
    const iface = String(definition.meta?.interface || '').toLowerCase()
    const isCurrency = iface.includes('currency')
    const suffix = isCurrency ? options.suffix : (options.suffix ?? options.currency)
    const prefix = options.prefix
    const placesRaw =
      options.scale ?? options.decimalPlaces ?? options.minFractionDigits
    const places =
      typeof placesRaw === 'number'
        ? placesRaw
        : typeof placesRaw === 'string' && placesRaw.trim()
          ? Number(placesRaw)
          : NaN

    if (isCurrency) {
      // Live org currency sign as prefix; ignore leftover `$` / ISO markers.
      const customPrefix =
        typeof prefix === 'string' &&
        prefix.trim() &&
        !isOrgCurrencyPlaceholderAffix(prefix)
          ? prefix.trim()
          : ''
      if (customPrefix) {
        props.prefix = customPrefix
      } else {
        props.prefix = getOrgCurrencySymbol()
      }
    } else {
      if (typeof suffix === 'string' && suffix.trim()) {
        props.suffix = suffix.trim()
      }
      if (typeof prefix === 'string' && prefix.trim()) {
        props.prefix = prefix.trim()
      }
    }
    if (Number.isFinite(places)) {
      const n = Math.min(38, Math.max(0, Math.trunc(places)))
      props.minFractionDigits = n
      props.maxFractionDigits = n
    } else if (
      isCurrency ||
      definition.type === 'float' ||
      definition.type === 'decimal'
    ) {
      props.minFractionDigits = 2
      props.maxFractionDigits = 2
    }
  }

  if (component === 'Editor') {
    props.editorStyle = 'min-height: 200px'
    const softLimit = definition.meta?.options?.softLength
      ?? definition.meta?.options?.softLimit
    if (typeof softLimit === 'number' && softLimit > 0) {
      props.placeholder = `Max ${softLimit} characters (soft limit)`
    }
  }

  if (component === 'JsonList') {
    const rawColumns = definition.meta?.options?.columns
    props.columns = Array.isArray(rawColumns)
      ? rawColumns
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => {
            const name = typeof item.name === 'string' ? item.name.trim() : ''
            const typeRaw = String(item.type ?? 'string')
              .toLowerCase()
              .trim()
            const type =
              typeRaw === 'number' || typeRaw === 'integer' || typeRaw === 'float'
                ? 'number'
                : typeRaw === 'boolean' || typeRaw === 'bool'
                  ? 'boolean'
                  : 'string'
            return { name, type }
          })
          .filter((col) => Boolean(col.name))
      : []
  }

  if (component === 'SensitivityMatrix') {
    props.sensitivitySource =
      parseSensitivitySource(definition.meta?.options?.sensitivitySource) ??
      defaultSensitivitySource()
  }

  const collectionFields = await getCachedCollectionFields(collection)
  const formula =
    resolveFieldFormula(
      definition,
      collectionFields.map((item) => item.field),
    ) ?? undefined

  return {
    required: Boolean(definition.meta?.required),
    readonly: isFieldReadonly(definition),
    serverOwned: isFieldServerOwned(definition),
    formula,
    template: typeof template === 'string' && template.trim()
      ? template
      : undefined,
    props,
  }
}

function datePickerFormat(
  definition: FieldDefinition,
): string | undefined {
  const format = fieldDateDisplayFormat(definition)
  if (!format) return undefined
  const preset = format.toLowerCase()
  if (preset === 'short') return 'm/d/yy'
  if (preset === 'long') return 'MM d, yy'
  return primeVueDatePickerFormat(format)
}

export async function fetchChoiceLabelMap(
  collection: string,
  field: string,
  component = 'Select',
): Promise<Record<string, string>> {
  const metadata = await fetchFieldRuntimeMetadata(collection, field, component)
  const options = metadata.props.options
  if (!Array.isArray(options)) return {}

  return options.reduce<Record<string, string>>((labels, option) => {
    if (!isChoiceOption(option)) return labels
    labels[String(option.value)] = option.label
    return labels
  }, {})
}

export async function fetchDataTableRuntimeMetadata(
  relatedCollection: string,
  parentName?: string,
  parentId?: string | number,
  relatedLimit = 100,
  tableSettings?: DataTableSettings | null,
  relatedOffset = 0,
  listFilter?: Record<string, unknown> | null,
  parentRelationField?: string | null,
): Promise<DataTableRuntime> {
  return fetchDataTableRuntime({
    collection: relatedCollection,
    settings: tableSettings,
    limit: relatedLimit,
    offset: relatedOffset,
    parentCollection: parentName,
    parentId,
    parentRelationField,
    listFilter,
    defaultColumnLimit: 6,
    previewLimitWithoutParent: 5,
    excludeHiddenFields: false,
    swallowFetchErrors: true,
  })
}

export async function findParentFkField(
  junctionCollection: string,
  parentCollection: string,
  bindingKey?: string | null,
): Promise<string | null> {
  const relations = (await getCachedRelations()) as RelationDefinition[]
  return parentFkFromRelation(
    bestParentRelation(relations, junctionCollection, parentCollection, bindingKey),
  )
}
