<script lang="ts">
export default {
  name: 'FormRenderer',
}
</script>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { normalizeEntityFormDraft } from '@/core/entityFormValues'
import {
  collectFormulaDependencies,
} from '@/core/calculatedFields'
import {
  computeFormPreviewValues,
  hasPreviewValue,
  resolvePreviewFormulas,
} from '@/core/formPreviewValues'
import CrmAutoComplete from '@/core/ui-kit/CrmAutoComplete.vue'
import CrmM2MMultiSelect from '@/core/ui-kit/CrmM2MMultiSelect.vue'
import CrmChildLookupField from '@/core/ui-kit/CrmChildLookupField.vue'
import CrmScheduler from '@/core/ui-kit/CrmScheduler.vue'
import CrmTreeTable from '@/core/ui-kit/CrmTreeTable.vue'
import ScheduleTemplateEditor from '@/core/ui-kit/ScheduleTemplateEditor.vue'
import CrmAddressField from '@/core/ui-kit/CrmAddressField.vue'
import CrmJsonListField from '@/core/ui-kit/CrmJsonListField.vue'
import CrmJsonCodeField from '@/core/ui-kit/CrmJsonCodeField.vue'
import CrmSensitivityMatrixField from '@/core/ui-kit/CrmSensitivityMatrixField.vue'
import CrmDynamicPicklist from '@/core/ui-kit/CrmDynamicPicklist.vue'
import CrmHtmlCell from '@/core/ui-kit/CrmHtmlCell.vue'
import CrmTextareaCell from '@/core/ui-kit/CrmTextareaCell.vue'
import {
  isDynamicPicklistSource,
  type DynamicPicklistSource,
} from '@/core/dynamicPicklist'
import { normalizeMultiPicklistValue } from '@/core/picklistField'
import type { JsonListColumn } from '@/core/jsonField'
import {
  defaultSensitivitySource,
  parseSensitivitySource,
  type SensitivitySource,
} from '@/core/sensitivityField'
import RelatedDataTableField from '@/modules/entities/components/RelatedDataTableField.vue'
import M2ABlocksField from '@/modules/entities/components/M2ABlocksField.vue'
import AttachedDataTableField from '@/modules/entities/components/AttachedDataTableField.vue'
import type {
  EntityLayoutSchema,
  FieldDefinition,
  LayoutFieldChildLookup,
  LayoutFieldMetadata,
  RelationDefinition,
} from '@/interfaces'
import { extractRelationFieldId } from '@/modules/entities/utils/recordDisplay'
import { resolvePrimeVueComponent } from '@/core/primevue'
import { defaultValueForField } from '@/modules/entities/utils/fieldDefaults'
import { useFieldLabels } from '@/core/useFieldLabels'
import { useRuntimeFieldMetadata } from '@/core/useRuntimeFieldMetadata'
import { useAutoComplete } from '@/core/useAutoComplete'
import { useTranslation } from '@/core/translation'
import { bridgeReadItem } from '@/core/graphql/itemsBridge'
import {
  defaultFromParentTargetsForRelation,
  resolveDefaultFromParentDefinitions,
} from '@/core/entityLayoutUtils'
import {
  fetchRelatedCollectionOptionById,
  getCachedCollectionFields,
  getCachedRelations,
} from '@/modules/entities/services/collectionSchema'
import { loadChildLookupFieldSettings } from '@/modules/config/services/layoutSettings'
import { findRelationForField } from '@/modules/entities/utils/fieldMapper'
import {
  findM2MRelation,
  m2mJunctionFieldName,
} from '@/modules/entities/utils/m2mSchema'
import { isFieldM2O } from '@/modules/entities/utils/relatedTransferSchema'
import { relatedCollectionForCollectionField } from '@/core/relationHelpers'
import { resolveRecordKey } from '@/core/utils/object'
import {
  coerceBooleanDisplayValue,
  gridStyle,
  isAutoCompleteField,
  isAddressField,
  isBooleanColumn,
  isCheckboxField,
  isDataTableField,
  isFilesField,
  isFullWidthLayoutField,
  isGroupInlineLabels,
  isHtmlEditorField,
  isJsonCodeField,
  isJsonListField,
  isSensitivityMatrixField,
  isM2ABuilderField,
  isM2MMultiSelectField,
  isRelationPickerField,
  isRepeaterField,
  isRegisteredCustomBlock,
  isSchedulerField,
  isTextareaField,
  isTreeTableField,
  relatedFieldValue,
  sectionLabel,
  treeTableValue,
} from '@/core/fieldHelpers'
import { fieldRelatedRecordRoute } from '@/core/compactRecordRoutes'
import { useNarrowViewport } from '@/core/useNarrowViewport'
import { resolveCustomBlockRender } from '@/core/customBlocks/registry'
import { buildComponentProps } from '@/core/buildComponentProps'
import { isEditableFormLayoutField } from '@/core/layoutFieldRules'
import {
  isBlankFormValue,
  type FormRequiredValidationResult,
} from '@/core/formRequiredValidation'
import {
  collectShowIfRootFields,
  filterVisibleLayoutGroups,
  filterVisibleLayoutSections,
} from '@/core/recordConditionMatch'
import { useShowIfEvalRecord } from '@/core/useShowIfEvalRecord'
import { isLayoutFieldReadonly } from '@/core/layoutFieldRules'
import { useFieldDisplay } from '@/core/useFieldDisplay'
import { keysEqual } from '@/core/utils/object'

const props = defineProps<{
  schema: EntityLayoutSchema
  readonly?: boolean
  readonlyFields?: string[]
  /** Related-parent context (FK defaults / related tables) — not the edited record. */
  parentId?: string | number
  parentName?: string
  parentCollection?: string
  parentRecord?: Record<string, unknown>
  /** Id of the record being created/edited; enables M2A junction CRUD when set. */
  recordId?: string | number
}>()

const formState = defineModel<Record<string, unknown>>({ required: true })
const { t } = useTranslation()
const { isNarrow } = useNarrowViewport()
const fieldDisplay = useFieldDisplay(() => props.schema.entity)

function fieldGridStyle(field: LayoutFieldMetadata): Record<string, string> | undefined {
  if (isNarrow.value || isFullWidthLayoutField(field)) {
    return { gridColumn: 'span 12' }
  }
  return gridStyle(field)
}

const fieldLabels = useFieldLabels(() => props.schema.entity)
const runtimeMeta = useRuntimeFieldMetadata(() => props.schema.entity)
const autoComplete = useAutoComplete(formState)

const groupCollapsed = reactive<Record<string, boolean>>({})
const activeSectionId = ref<string | null>(null)

const { evalRecord: showIfEvalRecord } = useShowIfEvalRecord(
  () => props.schema,
  formState,
)

const visibleSections = computed(() =>
  filterVisibleLayoutSections(props.schema.sections, showIfEvalRecord.value),
)

const activeSectionIndex = computed({
  get: () => {
    const sections = visibleSections.value
    if (sections.length === 0) return 0
    const byId = activeSectionId.value
      ? sections.findIndex((section) => section.id === activeSectionId.value)
      : -1
    return byId >= 0 ? byId : 0
  },
  set: (index: number) => {
    activeSectionId.value = visibleSections.value[index]?.id ?? null
  },
})

const activeSection = computed(() => visibleSections.value[activeSectionIndex.value])

const showSectionTabs = computed(() => visibleSections.value.length > 1)

const visibleGroups = computed(() =>
  activeSection.value
    ? filterVisibleLayoutGroups(activeSection.value.groups, showIfEvalRecord.value)
    : [],
)

watch(
  visibleSections,
  (sections) => {
    if (sections.length === 0) {
      activeSectionId.value = null
      return
    }
    if (!activeSectionId.value || !sections.some((section) => section.id === activeSectionId.value)) {
      activeSectionId.value = sections[0]?.id ?? null
    }
  },
  { immediate: true },
)

watch(
  () => props.schema,
  (schema) => {
    for (const section of schema.sections) {
      for (const group of section.groups) {
        if (!(group.id in groupCollapsed)) {
          groupCollapsed[group.id] = group.collapsed ?? false
        }
      }
    }
  },
  { immediate: true, deep: false },
)

const visibleFields = computed(() =>
  props.schema.sections.reduce<LayoutFieldMetadata[]>(
    (fields, section) => [
      ...fields,
      ...section.groups.reduce<LayoutFieldMetadata[]>(
        (groupFields, group) => [
          ...groupFields,
          ...group.fields.filter(isEditableFormLayoutField),
        ],
        [],
      ),
    ],
    [],
  ),
)
const readonlyFieldNames = computed(() => new Set(props.readonlyFields ?? []))
const formStateTick = ref(0)
/** Canonical field-config child lookups (layout hydrate can miss some fields). */
const childLookupByField = ref<Record<string, LayoutFieldChildLookup>>({})
const childLookupM2OByField = ref<Record<string, boolean>>({})
/** Junction FK field name per M2M layout field (related side). */
const m2mJunctionByField = ref<Record<string, string | null>>({})
/** Related collection api_name per M2M layout field (layout may omit it). */
const m2mRelatedCollectionByField = ref<Record<string, string>>({})

watch(
  () =>
    [
      props.schema.entity,
      visibleFields.value.map((field) => field.field).join('\0'),
    ] as const,
  ([entity, fieldKey]) => {
    if (!entity || !fieldKey) {
      childLookupByField.value = {}
      m2mJunctionByField.value = {}
      m2mRelatedCollectionByField.value = {}
      return
    }
    void hydrateChildLookupSettings(entity)
    void hydrateM2MRelationMeta(entity)
  },
  { immediate: true },
)

async function hydrateChildLookupSettings(entity: string): Promise<void> {
  const fieldNames = visibleFields.value.map((field) => field.field)
  try {
    const [settings, definitions, relations] = await Promise.all([
      loadChildLookupFieldSettings(entity, fieldNames),
      getCachedCollectionFields(entity),
      getCachedRelations(),
    ])
    childLookupByField.value = settings
    const m2o: Record<string, boolean> = {}
    for (const name of Object.keys(settings)) {
      m2o[name] = isFieldM2O(entity, name, definitions, relations)
    }
    childLookupM2OByField.value = m2o
  } catch {
    childLookupByField.value = {}
    childLookupM2OByField.value = {}
  }
}

async function hydrateM2MRelationMeta(entity: string): Promise<void> {
  const m2mFields = visibleFields.value.filter(isM2MMultiSelectField)
  if (!m2mFields.length) {
    m2mJunctionByField.value = {}
    m2mRelatedCollectionByField.value = {}
    return
  }
  try {
    const relations = (await getCachedRelations()) as RelationDefinition[]
    const junctions: Record<string, string | null> = {}
    const related: Record<string, string> = {}
    for (const field of m2mFields) {
      junctions[field.field] = m2mJunctionFieldName(
        entity,
        field.field,
        relations,
      )
      const fromLayout = field.relatedCollection?.trim() || ''
      if (fromLayout) {
        related[field.field] = fromLayout
        continue
      }
      const relation = findM2MRelation(entity, field.field, relations)
      const relatedCollection = relation?.related_collection?.trim() || ''
      if (relatedCollection) related[field.field] = relatedCollection
    }
    m2mJunctionByField.value = junctions
    m2mRelatedCollectionByField.value = related
  } catch {
    m2mJunctionByField.value = {}
    m2mRelatedCollectionByField.value = {}
  }
}

function m2mRelatedCollectionFor(field: LayoutFieldMetadata): string | undefined {
  return (
    m2mRelatedCollectionByField.value[field.field] ||
    field.relatedCollection ||
    undefined
  )
}

function childLookupFor(
  field: LayoutFieldMetadata,
): LayoutFieldChildLookup | undefined {
  if (field.childLookup) return field.childLookup
  if (childLookupByField.value[field.field]) {
    return childLookupByField.value[field.field]
  }
  return Object.entries(childLookupByField.value).find(([name]) =>
    keysEqual(name, field.field),
  )?.[1]
}

function isChildLookupValueField(field: LayoutFieldMetadata): boolean {
  const lookup = childLookupFor(field)
  if (!lookup) return false
  if (field.component === 'ChildLookup') return false
  if (childLookupM2OByField.value[field.field]) return false
  const m2oEntry = Object.entries(childLookupM2OByField.value).find(([name]) =>
    keysEqual(name, field.field),
  )
  if (m2oEntry?.[1]) return false
  return true
}

/** Clear scalar child-lookup fields (Price, Main price) when their source M2O is cleared. */
function clearChildLookupValuesForSource(sourceField: string): void {
  if (!sourceField) return
  let changed = false
  const next = { ...formState.value }
  for (const field of visibleFields.value) {
    if (!isChildLookupValueField(field)) continue
    const lookup = childLookupFor(field)
    if (!lookup?.sourceField || !keysEqual(lookup.sourceField, sourceField)) continue
    if (next[field.field] === null || next[field.field] === undefined) continue
    next[field.field] = null
    changed = true
  }
  if (!changed) return
  formState.value = next
  formStateTick.value += 1
}

const previewValues = computed(() => {
  void formStateTick.value
  void Object.keys(runtimeMeta.runtimeFormula).length

  const formulas = resolvePreviewFormulas(
    visibleFields.value,
    runtimeMeta.runtimeFormula,
  )
  for (const dep of collectFormulaDependencies(formulas)) {
    void formState.value[dep]
  }
  return computeFormPreviewValues(formState.value, visibleFields.value, formulas)
})

function displayFieldValue(field: LayoutFieldMetadata): unknown {
  const raw = hasPreviewValue(previewValues.value, field.field)
    ? previewValues.value[field.field]
    : formState.value[field.field]
  if (field.component === 'MultiSelect') {
    return normalizeMultiPicklistValue(raw)
  }
  return raw
}

function dynamicChoiceSource(field: LayoutFieldMetadata): DynamicPicklistSource | null {
  const raw = runtimeMeta.runtimeFieldProps[field.field]?.choiceSource
  return isDynamicPicklistSource(raw) ? raw : null
}

function sensitivitySourceFor(field: LayoutFieldMetadata): SensitivitySource {
  return (
    parseSensitivitySource(
      runtimeMeta.runtimeFieldProps[field.field]?.sensitivitySource,
    ) ?? defaultSensitivitySource()
  )
}

function fieldComponentProps(field: LayoutFieldMetadata): Record<string, unknown> {
  return buildComponentProps(
    field,
    runtimeMeta.runtimeFieldProps[field.field] ?? {},
    props.readonly,
    readonlyFieldNames.value,
    props.parentName,
    props.parentId,
    isFormFieldReadonly(field),
  )
}

function isFormFieldReadonly(field: LayoutFieldMetadata): boolean {
  if (props.readonly) return true
  if (readonlyFieldNames.value.has(field.field)) return true
  if (field.readonly === true) return true
  // Setup "Read-only": lock on edit. On create, allow input unless the field is
  // server-owned (formula / rollup / autoNumber) — e.g. Item stays choosable on New.
  if (runtimeMeta.runtimeReadonly[field.field]) {
    if (runtimeMeta.runtimeServerOwned[field.field]) return true
    if (props.recordId !== undefined && props.recordId !== null && props.recordId !== '') {
      return true
    }
  }
  if (isLayoutFieldReadonly(field, showIfEvalRecord.value)) return true
  if (
    props.parentName &&
    field.field === props.parentName &&
    props.parentId !== undefined &&
    props.parentId !== null
  ) {
    return true
  }
  return false
}

/** Scalar / relation fields: show page-layout static text instead of disabled inputs. */
function shouldRenderStaticReadonly(field: LayoutFieldMetadata): boolean {
  if (!isFormFieldReadonly(field)) return false
  if (isTreeTableField(field)) return false
  if (isSchedulerField(field)) return false
  if (isRegisteredCustomBlock(field)) return false
  if (isFilesField(field)) return false
  if (isRepeaterField(field)) return false
  if (isAddressField(field)) return false
  if (isSensitivityMatrixField(field)) return false
  if (isJsonListField(field)) return false
  if (isJsonCodeField(field)) return false
  return true
}

function staticFieldRawValue(field: LayoutFieldMetadata): unknown {
  return displayFieldValue(field)
}

/** Runtime number/currency props for child lookup — never override modelValue. */
function childLookupFieldBindProps(field: LayoutFieldMetadata): Record<string, unknown> {
  const {
    modelValue: _modelValue,
    'onUpdate:modelValue': _onUpdate,
    id: _id,
    disabled: _disabled,
    ...rest
  } = fieldComponentProps(field)
  return rest
}

function updateFormField(fieldName: string, value: unknown): void {
  if (Object.is(formState.value[fieldName], value)) return
  formState.value = { ...formState.value, [fieldName]: value }
  formStateTick.value += 1
  scheduleRelatedCopyForField(fieldName, value)
}

function handleBlocksSaved(payload: { field: string; value: unknown }): void {
  updateFormField(payload.field, payload.value)
}

function handleFilesChanged(payload: {
  field: string
  value: Record<string, unknown>[]
}): void {
  // Avoid re-entrant updates when AttachedDataTableField hydrates from modelValue.
  const current = formState.value[payload.field]
  if (JSON.stringify(current ?? null) === JSON.stringify(payload.value ?? null)) {
    return
  }
  updateFormField(payload.field, payload.value)
}

function isCreateForm(): boolean {
  return (
    props.recordId === undefined ||
    props.recordId === null ||
    props.recordId === ''
  )
}

function handleAutoCompleteUpdate(
  field: LayoutFieldMetadata,
  value: Parameters<typeof autoComplete.updateValue>[1],
): void {
  autoComplete.updateValue(field, value)
  const relatedId = value?.value ?? null
  if (relatedId === null || relatedId === undefined || relatedId === '') {
    clearChildLookupValuesForSource(field.field)
  }
  void applyRelatedCopy(field, relatedId)
}

/**
 * Any M2O / child-lookup change (not only AutoComplete) must run relatedCopy /
 * defaultFromParent — e.g. Opportunity Item Select → Item / prices.
 * applyRelatedCopy no-ops when the field is not a defaultFromParent source.
 */
function scheduleRelatedCopyForField(
  fieldName: string,
  value: unknown,
  options?: { fillEmptyOnly?: boolean },
): void {
  if (!isCreateForm()) return
  const fieldMeta = visibleFields.value.find((field) =>
    keysEqual(field.field, fieldName),
  )
  if (!fieldMeta) return
  const relatedId = extractRelationFieldId(value)
  void applyRelatedCopy(fieldMeta, relatedId, options)
}

function isEmptyDraftValue(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

async function resolveFieldRelatedCollection(
  fieldName: string,
  layoutRelatedCollection?: string | null,
): Promise<string> {
  const fromLayout = layoutRelatedCollection?.trim() || ''
  if (fromLayout) return fromLayout
  const entity = props.schema.entity?.trim()
  if (!entity || !fieldName.trim()) return ''
  try {
    const [childFields, relations] = await Promise.all([
      getCachedCollectionFields(entity),
      getCachedRelations(),
    ])
    const fromMap = relatedCollectionForCollectionField(
      relations as RelationDefinition[],
      entity,
      fieldName,
    )
    if (fromMap) return fromMap
    const definition = childFields.find((item) => keysEqual(item.field, fieldName))
    if (!definition) return ''
    const relation = findRelationForField(
      definition,
      relations as RelationDefinition[],
    )
    return relation?.related_collection?.trim() || ''
  } catch {
    return ''
  }
}

async function applyRelatedCopy(
  field: LayoutFieldMetadata,
  relatedId: string | number | null,
  options?: { fillEmptyOnly?: boolean },
): Promise<void> {
  const copyMap: Record<string, string> = { ...(field.relatedCopy ?? {}) }

  // Create-only: also apply Setup "Default from parent field" paths like
  // opportunity_item.item → item.
  if (isCreateForm() && props.schema.entity) {
    try {
      const definitions = await resolveDefaultFromParentDefinitions(
        props.schema.entity,
        (await getCachedCollectionFields(props.schema.entity)) as FieldDefinition[],
      )
      for (const pair of defaultFromParentTargetsForRelation(
        definitions,
        field.field,
      )) {
        if (!copyMap[pair.targetField]) {
          copyMap[pair.targetField] = pair.sourceField
        }
      }
    } catch {
      // Keep layout relatedCopy only if registry fields fail to load.
    }
  }

  if (Object.keys(copyMap).length === 0) return

  const collection = await resolveFieldRelatedCollection(
    field.field,
    field.relatedCollection,
  )
  if (!collection) return

  const targetFields = Object.keys(copyMap)
  if (!relatedId && relatedId !== 0) {
    if (options?.fillEmptyOnly) return
    const cleared: Record<string, unknown> = { ...formState.value }
    for (const target of targetFields) {
      cleared[target] = null
    }
    formState.value = cleared
    formStateTick.value += 1
    await syncAutoCompleteAfterRelatedCopy(targetFields)
    return
  }

  try {
    const sourceFields = [...new Set([
      ...Object.values(copyMap).filter(Boolean),
      'name',
    ])]
    let record = await bridgeReadItem(collection, relatedId, {
      fields: ['id', ...sourceFields],
    })
    // Some backends omit projected M2O FKs; retry with a full row.
    const missingSource = sourceFields.some((source) => {
      if (source === 'name') return false
      const key = resolveRecordKey(record, source)
      return !key || record[key] === undefined
    })
    if (missingSource) {
      record = await bridgeReadItem(collection, relatedId, { fields: null })
    }
    const next: Record<string, unknown> = { ...formState.value }
    const childFields = props.schema.entity
      ? await getCachedCollectionFields(props.schema.entity)
      : []
    const relations = (await getCachedRelations()) as RelationDefinition[]
    let copied = false
    for (const [target, source] of Object.entries(copyMap)) {
      if (!source) continue
      if (options?.fillEmptyOnly && !isEmptyDraftValue(next[target])) continue
      const sourceKey = resolveRecordKey(record, source) ?? source
      const raw = record[sourceKey]
      if (raw === undefined || raw === null || raw === '') {
        if (!options?.fillEmptyOnly) next[target] = null
        continue
      }
      // Persist M2O as PK — parent rows often return hydrated relation objects.
      if (
        props.schema.entity &&
        isFieldM2O(props.schema.entity, target, childFields, relations)
      ) {
        const id = extractRelationFieldId(raw)
        next[target] = id
        if (id !== null) copied = true
      } else {
        next[target] = raw
        copied = true
      }
    }
    // Prefer catalog name when local name is empty.
    if (
      typeof record.name === 'string' &&
      record.name &&
      (!next.name || next.name === '')
    ) {
      next.name = record.name
    }
    formState.value = next
    formStateTick.value += 1
    // defaultFromParent / relatedCopy often fill other M2O fields (e.g.
    // Opportunity item → Item). Sync Autocomplete selections so the UI shows
    // the copied value instead of staying on "Select...".
    await syncAutoCompleteAfterRelatedCopy(targetFields)
    // Static readonly targets (Setup Read-only on create) render via fieldDisplay.
    fieldDisplay.sync(visibleFields.value, (layoutField) => formState.value[layoutField.field])
    if (import.meta.env.DEV && !copied && Object.keys(copyMap).length > 0) {
      console.warn('[FormRenderer] applyRelatedCopy produced no values', {
        field: field.field,
        relatedId,
        collection,
        copyMap,
        recordKeys: Object.keys(record),
      })
    }
  } catch (error) {
    if (import.meta.env.DEV) {
      console.warn('[FormRenderer] applyRelatedCopy failed', error)
    }
  }
}

async function syncAutoCompleteAfterRelatedCopy(
  targetFields: string[],
): Promise<void> {
  const fields = visibleFields.value
  autoComplete.syncSelections(fields)
  await Promise.all(
    targetFields.map(async (target) => {
      const fieldMeta = fields.find((field) => keysEqual(field.field, target))
      const value = extractRelationFieldId(formState.value[target])
      if (value === null) {
        if (fieldMeta) autoComplete.selections[fieldMeta.field] = null
        return
      }

      const relatedCollection = await resolveFieldRelatedCollection(
        target,
        fieldMeta?.relatedCollection,
      )
      if (!relatedCollection) return

      const option = await fetchRelatedCollectionOptionById(
        relatedCollection,
        value,
        fieldMeta
          ? autoComplete.templates[fieldMeta.field]
          : undefined,
      )
      if (option?.label && option.label !== String(value)) {
        autoComplete.seedSelection(target, {
          value: option.value,
          label: option.restricted
            ? t('common.relatedRecordRestricted', 'Restricted')
            : option.label,
        })
        return
      }

      if (fieldMeta) {
        await autoComplete.syncSelectionLabel(
          { ...fieldMeta, relatedCollection },
          autoComplete.templates[fieldMeta.field],
        )
      } else {
        autoComplete.seedSelection(target, {
          value,
          label: String(value),
        })
      }
    }),
  )
}

async function syncFormState(fields: LayoutFieldMetadata[]): Promise<void> {
  const next = { ...formState.value }
  let changed = false
  for (const field of fields) {
    if (!(field.field in next)) {
      next[field.field] = defaultValueForField(field)
      changed = true
    }
  }
  const keys = new Set(fields.map((f) => f.field))
  // Keep roots referenced by tab/group show-if (e.g. `item` for `item.result_type`)
  // even when those fields are not on the edit canvas — otherwise every conditional
  // tab is hidden and the dialog shows "No tabs in this layout yet."
  const showIfRoots = collectShowIfRootFields(props.schema.sections)
  const parentFk = props.parentName?.trim() || ''
  for (const key of Object.keys(next)) {
    if (keys.has(key)) continue
    if (showIfRoots.some((root) => keysEqual(root, key))) continue
    // Keep ambient parent FK for child-lookup `$parent.*` filters even when the
    // parent field is not on this layout.
    if (parentFk && keysEqual(key, parentFk)) continue
    delete next[key]
    changed = true
  }
  const parentFieldMeta = parentFk
    ? fields.find((field) => keysEqual(field.field, parentFk))
    : undefined
  const parentFieldKey = parentFieldMeta?.field || parentFk
  if (
    parentFieldKey &&
    props.parentId !== undefined &&
    props.parentId !== null &&
    next[parentFieldKey] !== props.parentId
  ) {
    next[parentFieldKey] = props.parentId
    changed = true
  }
  if (changed) {
    formState.value = next
  }
  autoComplete.syncSelections(fields)
  if (
    parentFieldKey &&
    props.parentId !== undefined &&
    props.parentId !== null
  ) {
    const parentLabel =
      props.parentRecord &&
      typeof props.parentRecord.name === 'string' &&
      props.parentRecord.name.trim()
        ? props.parentRecord.name.trim()
        : String(props.parentId)
    autoComplete.seedSelection(parentFieldKey, {
      label: parentLabel,
      value: props.parentId,
    })
    // Create from related list: fill empty defaultFromParent targets for the parent M2O
    // (e.g. opportunity_id.account_id → account_id) when the FK was only seeded.
    if (!props.recordId && parentFieldMeta) {
      await applyRelatedCopy(parentFieldMeta, props.parentId, {
        fillEmptyOnly: true,
      })
    }
  }
  await fieldLabels.sync(fields)
  await runtimeMeta.sync(fields, autoComplete.onAutoComplete)
  await normalizeDraftValues()
}

async function normalizeDraftValues(): Promise<void> {
  const collection = props.schema.entity
  if (!collection) return

  const normalized = await normalizeEntityFormDraft(
    collection,
    props.schema,
    formState.value,
  )
  if (normalized !== formState.value) {
    formState.value = normalized
  }
}

watch(visibleFields, (fields) => void syncFormState(fields), {
  immediate: true,
  deep: true,
})

watch(
  [visibleFields, formState, () => props.schema.entity],
  ([fields]) => {
    fieldDisplay.sync(fields, (field) => formState.value[field.field])
  },
  { immediate: true, deep: true },
)

/** Required fields on currently visible tabs/groups (respects show-if). */
function validateRequired(): FormRequiredValidationResult {
  const missingLabels: string[] = []
  const seen = new Set<string>()

  for (const section of visibleSections.value) {
    const groups = filterVisibleLayoutGroups(section.groups, showIfEvalRecord.value)
    for (const group of groups) {
      for (const field of group.fields) {
        if (!isEditableFormLayoutField(field)) continue
        if (
          isDataTableField(field) ||
          isSchedulerField(field) ||
          isFilesField(field) ||
          isTreeTableField(field) ||
          isM2ABuilderField(field)
        ) {
          continue
        }
        if (isFormFieldReadonly(field)) continue
        if (!runtimeMeta.runtimeRequired[field.field]) continue
        if (seen.has(field.field)) continue
        seen.add(field.field)

        const raw = formState.value[field.field]
        const selected = autoComplete.selections[field.field]
        const value =
          isAutoCompleteField(field) || isRelationPickerField(field)
            ? (selected ?? raw)
            : raw
        if (!isBlankFormValue(value)) continue
        missingLabels.push(fieldLabels.getLabel(field))
      }
    }
  }

  return { valid: missingLabels.length === 0, missingLabels }
}

defineExpose({ validateRequired })

</script>

<template>
  <div class="flex flex-col gap-4">
    <div v-if="visibleSections.length > 0" class="flex flex-col gap-4">
      <div
        v-if="showSectionTabs"
        class="layout-tabs flex gap-[0.4rem] border-b border-line"
        role="tablist"
      >
        <button
          v-for="(section, index) in visibleSections"
          :key="section.id"
          type="button"
          class="layout-tab border border-transparent border-b-0 rounded-t-lg bg-transparent text-muted-color cursor-pointer px-3 py-2 font-[inherit]"
          :class="{
            'layout-tab--active border-line bg-panel text-primary font-semibold':
              activeSectionIndex === index,
          }"
          role="tab"
          :aria-selected="activeSectionIndex === index"
          @click="activeSectionIndex = index"
        >
          {{ section.title || sectionLabel(section, index, t) }}
        </button>
      </div>

      <section v-if="activeSection" class="grid gap-4" :class="{ 'pt-4': showSectionTabs }">
        <p v-if="activeSection.description" class="mt-1 mb-0 text-[0.85rem] text-muted-color">
          {{ activeSection.description }}
        </p>

        <Panel
          v-for="group in visibleGroups"
          :key="group.id"
          :header="group.title"
          toggleable
          v-model:collapsed="groupCollapsed[group.id]"
          class="layout-group-panel mt-4 border border-line rounded-lg overflow-hidden"
        >
          <div
            class="grid grid-cols-12 gap-x-3"
            :class="isGroupInlineLabels(group) ? 'gap-y-1 layout-fields--inline' : 'gap-y-4'"
          >
            <div
              v-for="field in group.fields.filter(isEditableFormLayoutField)"
              :key="field.id"
              class="min-w-0"
              :class="{
                'layout-field--inline flex w-full flex-col gap-[0.35rem] py-1.5 border-b border-surface-100 md:flex-row md:items-center md:gap-3':
                  isGroupInlineLabels(group) && !isFullWidthLayoutField(field),
                'flex flex-col gap-[0.35rem]':
                  !isGroupInlineLabels(group) || isFullWidthLayoutField(field),
                '!col-span-12': isFullWidthLayoutField(field) || isNarrow,
              }"
              :style="fieldGridStyle(field)"
            >
              <template v-if="isDataTableField(field)">
                <RelatedDataTableField
                  :field="field"
                  :entity="schema.entity"
                  :parent-id="parentId"
                  :parent-name="parentName"
                  :parent-record="formState"
                  :active="!groupCollapsed[group.id]"
                />
              </template>
              <template v-else-if="isM2ABuilderField(field)">
                <M2ABlocksField
                  :field="field"
                  :entity="schema.entity"
                  :parent-id="recordId"
                  :model-value="formState[field.field]"
                  :original-value="formState[field.field]"
                  :editable="!readonly && !readonlyFieldNames.has(field.field)"
                  @saved="handleBlocksSaved"
                />
              </template>
              <template v-else>
              <label
                class="text-[0.85rem] font-medium text-ink-muted"
                :class="{
                  'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) && !isFullWidthLayoutField(field),
                }"
                :for="field.field"
              >
                {{ fieldLabels.getLabel(field) }}
                <span v-if="runtimeMeta.runtimeRequired[field.field]" class="text-red-600">*</span>
              </label>

              <div
                class="flex flex-col gap-[0.35rem]"
                :class="{
                  'flex-1 min-w-0 w-full': isGroupInlineLabels(group) && !isFullWidthLayoutField(field),
                  'justify-center min-h-[2.5rem]': isCheckboxField(field),
                }"
              >
                <template v-if="shouldRenderStaticReadonly(field)">
                  <Checkbox
                    v-if="isBooleanColumn(field)"
                    class="pointer-events-none"
                    :model-value="coerceBooleanDisplayValue(staticFieldRawValue(field))"
                    binary
                    :tabindex="-1"
                    :aria-label="fieldLabels.getLabel(field)"
                  />
                  <CrmTextareaCell
                    v-else-if="isTextareaField(field)"
                    :value="
                      staticFieldRawValue(field) == null
                        ? ''
                        : String(staticFieldRawValue(field))
                    "
                    :lines="3"
                  />
                  <CrmHtmlCell
                    v-else-if="isHtmlEditorField(field)"
                    :html="String(staticFieldRawValue(field) ?? '')"
                  />
                  <div
                    v-else
                    class="min-w-0 break-words text-ink text-[0.95rem] leading-[1.35] py-0.5"
                  >
                    <span
                      v-if="
                        relatedFieldValue(field, formState[field.field]) !== null &&
                        fieldDisplay.isRelatedRestricted(field)
                      "
                      class="text-muted-color"
                    >
                      {{ fieldDisplay.displayValue(field, formState[field.field]) }}
                    </span>
                    <RouterLink
                      v-else-if="relatedFieldValue(field, formState[field.field]) !== null"
                      :to="
                        fieldRelatedRecordRoute(
                          field,
                          relatedFieldValue(field, formState[field.field]),
                        )
                      "
                      class="border-0 bg-transparent text-primary cursor-pointer font-[inherit] p-0 text-left underline decoration-dotted underline-offset-[3px]"
                    >
                      {{ fieldDisplay.displayValue(field, formState[field.field]) }}
                    </RouterLink>
                    <template v-else>
                      {{ fieldDisplay.displayValue(field, staticFieldRawValue(field)) }}
                    </template>
                  </div>
                </template>
                <template v-else>
                <CrmTreeTable
                  v-if="isTreeTableField(field)"
                  :model-value="treeTableValue(formState[field.field])"
                  :settings="field.treeTable"
                  :disabled="readonly"
                  @update:model-value="updateFormField(field.field, $event)"
                />
                <CrmScheduler
                  v-else-if="isSchedulerField(field)"
                  :settings="field.scheduler"
                />
                <component
                  :is="resolveCustomBlockRender(field)"
                  v-else-if="isRegisteredCustomBlock(field)"
                  :field="field"
                  :collection="schema.entity"
                  :record-id="recordId ?? parentId ?? ''"
                  :model-value="formState"
                  :readonly="
                    Boolean(readonly) || readonlyFieldNames.has(field.field)
                  "
                  :active="true"
                />
                <AttachedDataTableField
                  v-else-if="isFilesField(field)"
                  :field="field"
                  :model-value="formState"
                  :parent-id="recordId ?? parentId"
                  :parent-name="schema.entity"
                  :readonly="
                    Boolean(readonly) || readonlyFieldNames.has(field.field)
                  "
                  @files-changed="handleFilesChanged"
                />
                <CrmM2MMultiSelect
                  v-else-if="isM2MMultiSelectField(field)"
                  :model-value="formState[field.field]"
                  :collection="m2mRelatedCollectionFor(field)"
                  :template="autoComplete.templates[field.field]"
                  :junction-field="m2mJunctionByField[field.field]"
                  :disabled="
                    readonly ||
                    readonlyFieldNames.has(field.field) ||
                    Boolean(fieldComponentProps(field).disabled)
                  "
                  @update:model-value="updateFormField(field.field, $event)"
                />
                <CrmChildLookupField
                  v-else-if="childLookupFor(field)"
                  v-bind="childLookupFieldBindProps(field)"
                  :input-id="field.field"
                  :target-field="field.field"
                  :model-value="formState[field.field]"
                  :settings="childLookupFor(field)"
                  :fields="visibleFields"
                  :source-record="formState"
                  :entity-collection="schema.entity"
                  :parent-collection="parentCollection"
                  :parent-id="parentId"
                  :parent-name="parentName"
                  :parent-record="parentRecord"
                  :prefer-picklist="field.component === 'ChildLookup'"
                  :value-input="field.component === 'InputNumber' ? 'number' : 'text'"
                  :preserve-draft-on-hydrate="recordId != null && recordId !== ''"
                  :disabled="Boolean(fieldComponentProps(field).disabled)"
                  @update:model-value="updateFormField(field.field, $event)"
                />
                <ScheduleTemplateEditor
                  v-else-if="isRepeaterField(field)"
                  v-model="formState[field.field]"
                  :readonly="readonly"
                  :disabled="Boolean(fieldComponentProps(field).disabled)"
                />
                <CrmAddressField
                  v-else-if="isAddressField(field)"
                  :input-id="field.field"
                  :model-value="formState[field.field]"
                  :readonly="readonly"
                  :disabled="
                    readonly ||
                    readonlyFieldNames.has(field.field) ||
                    Boolean(fieldComponentProps(field).disabled)
                  "
                  @update:model-value="updateFormField(field.field, $event)"
                />
                <CrmSensitivityMatrixField
                  v-else-if="isSensitivityMatrixField(field)"
                  :input-id="field.field"
                  :model-value="formState[field.field]"
                  :sensitivity-source="sensitivitySourceFor(field)"
                  :entity-collection="schema.entity"
                  :source-record="formState"
                  :readonly="readonly"
                  :disabled="
                    readonly ||
                    readonlyFieldNames.has(field.field) ||
                    Boolean(fieldComponentProps(field).disabled)
                  "
                  @update:model-value="updateFormField(field.field, $event)"
                />
                <CrmJsonListField
                  v-else-if="isJsonListField(field)"
                  :input-id="field.field"
                  :model-value="formState[field.field]"
                  :columns="
                    (fieldComponentProps(field).columns as JsonListColumn[] | undefined) ??
                    []
                  "
                  :readonly="readonly"
                  :disabled="
                    readonly ||
                    readonlyFieldNames.has(field.field) ||
                    Boolean(fieldComponentProps(field).disabled)
                  "
                  @update:model-value="updateFormField(field.field, $event)"
                />
                <CrmJsonCodeField
                  v-else-if="isJsonCodeField(field)"
                  :input-id="field.field"
                  :model-value="formState[field.field]"
                  :readonly="readonly"
                  :disabled="
                    readonly ||
                    readonlyFieldNames.has(field.field) ||
                    Boolean(fieldComponentProps(field).disabled)
                  "
                  @update:model-value="updateFormField(field.field, $event)"
                />
                <CrmDynamicPicklist
                  v-else-if="dynamicChoiceSource(field)"
                  :input-id="field.field"
                  :model-value="displayFieldValue(field)"
                  :choice-source="dynamicChoiceSource(field)!"
                  :entity-collection="schema.entity"
                  :source-record="formState"
                  :multiple="field.component === 'MultiSelect'"
                  :disabled="Boolean(fieldComponentProps(field).disabled)"
                  @update:model-value="updateFormField(field.field, $event)"
                />
                <component
                  :is="resolvePrimeVueComponent(field.component)"
                  v-else-if="
                    resolvePrimeVueComponent(field.component) &&
                    !isAutoCompleteField(field) &&
                    !isRelationPickerField(field) &&
                    !isM2MMultiSelectField(field)
                  "
                  :model-value="displayFieldValue(field)"
                  v-bind="fieldComponentProps(field)"
                  @update:model-value="updateFormField(field.field, $event)"
                />
                <CrmAutoComplete
                  v-else-if="isAutoCompleteField(field) || isRelationPickerField(field)"
                  v-bind="fieldComponentProps(field)"
                  :model-value="autoComplete.selections[field.field]"
                  :collection="field.relatedCollection"
                  :template="autoComplete.templates[field.field]"
                  :allow-create="true"
                  :show-clear="true"
                  @update:model-value="handleAutoCompleteUpdate(field, $event)"
                />
                <p v-else class="m-0 text-[0.85rem] text-red-600">
                  {{ t('formRenderer.unknownComponent', 'Unknown component: {component}', { component: field.component }) }}
                </p>
                </template>
              </div>
              </template>
            </div>
          </div>

          <p v-if="group.fields.length === 0" class="m-0 text-surface-400 text-[0.9rem]">
            {{ t('formRenderer.noFields', 'No fields in this group yet.') }}
          </p>
        </Panel>

        <p
          v-if="visibleGroups.length === 0"
          class="m-0 text-surface-400 text-[0.9rem]"
        >
          {{ t('formRenderer.noGroups', 'No groups in this tab yet.') }}
        </p>
      </section>
    </div>

    <p v-else class="m-0 text-surface-400 text-[0.9rem]">
      {{ t('formRenderer.noTabs', 'No tabs in this layout yet.') }}
    </p>
  </div>
</template>

<style scoped>
.layout-tabs {
  margin-bottom: 0;
}

.layout-tab--active {
  border-color: var(--app-border, var(--p-content-border-color));
  background: var(--app-panel, var(--p-content-background));
  color: var(--p-primary-color);
  font-weight: 600;
}

.layout-group-panel :deep(.p-panel-header) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.75rem 1rem;
  background: var(--app-hover, var(--p-content-hover-background));
  border-bottom: 1px solid var(--app-border, var(--p-content-border-color));
  color: var(--app-text, var(--p-text-color));
  font-weight: 600;
}

.layout-group-panel :deep(.p-panel-content) {
  padding: 1rem;
  background: var(--app-panel, var(--p-content-background));
}

.files-field {
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
  padding: 0.75rem;
  border: 1px solid var(--app-border, var(--p-content-border-color));
  border-radius: 8px;
  background: var(--app-canvas, var(--p-surface-950));
  min-height: 3.5rem;
}

.files-field--list {
  flex-direction: column;
}

.files-field--gallery {
  gap: 0.75rem;
}

.files-field__item {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.45rem 0.65rem;
  background: var(--app-panel, var(--p-content-background));
  border: 1px solid var(--app-border, var(--p-content-border-color));
  border-radius: 6px;
  font-size: 0.82rem;
  color: var(--app-text, var(--p-text-color));
  max-width: 100%;
}

.files-field--thumbnail .files-field__item,
.files-field--gallery .files-field__item {
  flex-direction: column;
  align-items: center;
  gap: 0.35rem;
  padding: 0.5rem;
  width: 8rem;
  text-align: center;
}

.files-field__thumb {
  width: 4.5rem;
  height: 4.5rem;
  object-fit: cover;
  border-radius: 4px;
  background: var(--p-surface-200);
  flex-shrink: 0;
}

.files-field--gallery .files-field__thumb {
  width: 7rem;
  height: 7rem;
}

.files-field__icon {
  font-size: 1.75rem;
  line-height: 1;
  flex-shrink: 0;
}

.files-field__meta {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
  flex: 1;
}

.files-field--thumbnail .files-field__meta,
.files-field--gallery .files-field__meta {
  align-items: center;
}

.files-field__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.82rem;
  font-weight: 500;
  color: var(--p-surface-900);
  max-width: 100%;
}

.files-field__col {
  font-size: 0.72rem;
  color: var(--p-text-muted-color);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.files-field__col-label {
  font-weight: 500;
  color: var(--p-surface-400);
  margin-right: 0.2rem;
}

.files-field__empty {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: auto;
  font-size: 0.85rem;
  color: var(--p-surface-400);
  padding: 0.5rem;
}

.files-field__empty-icon {
  font-size: 1.1rem;
  opacity: 0.6;
}
</style>
