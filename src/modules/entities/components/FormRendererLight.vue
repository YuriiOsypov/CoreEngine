<script lang="ts">
export default {
  name: 'FormRendererLight',
}
</script>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { Dropdown as FloatingDropdown } from 'floating-vue'
import CompactRecordTooltip from '@/modules/entities/components/CompactRecordTooltip.vue'
import CrmHtmlCell from '@/core/ui-kit/CrmHtmlCell.vue'
import CrmTextareaCell from '@/core/ui-kit/CrmTextareaCell.vue'
import ScheduleTemplateEditor from '@/core/ui-kit/ScheduleTemplateEditor.vue'
import AttachedDataTableField from '@/modules/entities/components/AttachedDataTableField.vue'
import ActivityLogField from '@/modules/entities/components/ActivityLogField.vue'
import DocEngineField from '@/modules/documents/components/DocEngineField.vue'
import SystemInfoBlock from '@/modules/entities/components/SystemInfoBlock.vue'
import RelatedListFieldHost from '@/modules/entities/components/RelatedListFieldHost.vue'
import { isBlockLayoutRelatedListField } from '@/modules/config/utils/recordPageRelatedList'
import type {
  EntityLayoutSchema,
  LayoutFieldMetadata,
  RelationDefinition,
} from '@/interfaces'
import { isSystemAuditLayoutField, isSystemInfoEnabled } from '@/core/layoutFieldRules'
import { useFieldLabels } from '@/core/useFieldLabels'
import { useCompactTooltip } from '@/core/useCompactTooltip'
import { useFieldDisplay } from '@/core/useFieldDisplay'
import {
  fieldRelatedRecordRoute,
} from '@/core/compactRecordRoutes'
import {
  coerceBooleanDisplayValue,
  gridStyle,
  isAddressField,
  isBooleanColumn,
  isFilesField,
  isFullWidthLayoutField,
  isGroupInlineLabels,
  isHtmlEditorField,
  isTextareaField,
  isJsonCodeField,
  isJsonListField,
  isM2MMultiSelectField,
  isSensitivityMatrixField,
  isRepeaterField,
  isActivityLogField,
  isDocEngineField,
  isRegisteredCustomBlock,
  isSchedulerField,
  isSingleFileField,
  isTreeTableField,
  relatedFieldValue,
  treeTableSummary,
  sectionLabel,
} from '@/core/fieldHelpers'
import { getCachedRelations } from '@/modules/entities/services/collectionSchema'
import {
  formatM2MDisplayValue,
  m2mJunctionFieldName,
} from '@/modules/entities/utils/m2mSchema'
import { resolveCustomBlockRender } from '@/core/customBlocks/registry'
import { formatAddressMultiline } from '@/core/addressField'
import {
  formatJsonCodeSummary,
  formatJsonListSummary,
} from '@/core/jsonField'
import CrmSensitivityCrossTable from '@/core/ui-kit/CrmSensitivityCrossTable.vue'
import { useTranslation } from '@/core/translation'
import {
  filterVisibleLayoutGroups,
  filterVisibleLayoutSections,
} from '@/core/recordConditionMatch'
import { normalizeLayoutSchemaFilesFields } from '@/core/entityLayoutUtils'
import { useNarrowViewport } from '@/core/useNarrowViewport'

const { t } = useTranslation()
const { isNarrow } = useNarrowViewport()

function fieldGridStyle(field: LayoutFieldMetadata): Record<string, string> | undefined {
  if (isNarrow.value || isFullWidthLayoutField(field)) {
    return { gridColumn: 'span 12' }
  }
  return gridStyle(field)
}

const props = defineProps<{
  schema: EntityLayoutSchema
  modelValue: Record<string, unknown>
  parentId?: string | number
  parentName?: string
  m2aEditable?: boolean
  /**
   * Flat render for Page Layout field / field-group embeds:
   * no section tabs, no empty group chrome, no System block.
   */
  embedded?: boolean
}>()

const emit = defineEmits<{
  'blocks-saved': [payload: { field: string; value: unknown }]
  'related-changed': []
}>()

/** Keep Image M2O fields as single-file Files (not Attachments junction). */
const layoutSchema = computed(() => normalizeLayoutSchemaFilesFields(props.schema))

const fieldLabels = useFieldLabels(() => layoutSchema.value.entity)
const fieldDisplay = useFieldDisplay(() => layoutSchema.value.entity)
const compactTooltip = useCompactTooltip()
const activeSectionId = ref<string | null>(null)
const systemInfoCollapsed = ref(false)

const visibleSections = computed(() =>
  filterVisibleLayoutSections(layoutSchema.value.sections, props.modelValue),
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

watch(
  () => layoutSchema.value.systemInfo?.collapsed,
  (collapsed) => {
    systemInfoCollapsed.value = collapsed ?? false
  },
  { immediate: true },
)

const groupCollapsed = reactive<Record<string, boolean>>({})

watch(
  layoutSchema,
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
  layoutSchema.value.sections.reduce<LayoutFieldMetadata[]>(
    (fields, section) => [
      ...fields,
      ...section.groups.reduce<LayoutFieldMetadata[]>(
        (groupFields, group) => [
          ...groupFields,
          ...group.fields.filter((field) => !isSystemAuditLayoutField(field)),
        ],
        [],
      ),
    ],
    [],
  ),
)

/** Junction FK field name per M2M layout field (related side). */
const m2mJunctionByField = ref<Record<string, string | null>>({})

watch(
  () =>
    [
      layoutSchema.value.entity,
      visibleFields.value
        .filter(isM2MMultiSelectField)
        .map((field) => field.field)
        .join('\0'),
    ] as const,
  ([entity, fieldKey]) => {
    if (!entity || !fieldKey) {
      m2mJunctionByField.value = {}
      return
    }
    void hydrateM2MJunctionFields(entity)
  },
  { immediate: true },
)

async function hydrateM2MJunctionFields(entity: string): Promise<void> {
  const m2mFields = visibleFields.value.filter(isM2MMultiSelectField)
  if (!m2mFields.length) {
    m2mJunctionByField.value = {}
    return
  }
  try {
    const relations = (await getCachedRelations()) as RelationDefinition[]
    const next: Record<string, string | null> = {}
    for (const field of m2mFields) {
      next[field.field] = m2mJunctionFieldName(entity, field.field, relations)
    }
    m2mJunctionByField.value = next
  } catch {
    m2mJunctionByField.value = {}
  }
}

function m2mDisplayValue(field: LayoutFieldMetadata): string {
  return formatM2MDisplayValue(
    props.modelValue[field.field],
    m2mJunctionByField.value[field.field] ?? null,
  )
}

const showSystemInfo = computed(
  () => !props.embedded && isSystemInfoEnabled(layoutSchema.value),
)

const showSectionTabs = computed(
  () => !props.embedded && visibleSections.value.length > 1,
)

const activeSection = computed(() => visibleSections.value[activeSectionIndex.value])

const visibleGroups = computed(() =>
  activeSection.value
    ? filterVisibleLayoutGroups(activeSection.value.groups, props.modelValue)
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
  [visibleFields, () => props.modelValue, () => layoutSchema.value.entity],
  ([fields]) => {
    void fieldLabels.sync(fields)
    fieldDisplay.sync(fields, (f) => props.modelValue[f.field])
  },
  { immediate: true, deep: true },
)

</script>

<template>
  <div
    class="flex flex-col gap-4"
    :class="{ 'w-full min-w-0': embedded }"
  >
    <div v-if="visibleSections.length > 0" class="flex flex-col gap-4">
      <div
        v-if="showSectionTabs"
        class="flex gap-[0.4rem] border-b border-line"
        role="tablist"
      >
        <button
          v-for="(section, sectionIndex) in visibleSections"
          :key="section.id"
          type="button"
          class="border border-transparent border-b-0 rounded-t-lg bg-transparent text-muted-color cursor-pointer px-3 py-2 font-[inherit]"
          :class="{
            'border-line bg-panel text-primary font-semibold': activeSectionIndex === sectionIndex,
          }"
          role="tab"
          :aria-selected="activeSectionIndex === sectionIndex"
          @click="activeSectionIndex = sectionIndex"
        >
          {{ sectionLabel(section, sectionIndex, t) }}
        </button>
      </div>

      <h2
        v-else-if="embedded && activeSection?.title"
        class="m-0 text-base font-semibold text-ink"
      >
        {{ activeSection.title }}
      </h2>

      <section v-if="activeSection" class="flex flex-col gap-3">
        <p v-if="activeSection.description" class="m-0 text-muted-color text-sm">
          {{ activeSection.description }}
        </p>

        <section
          v-for="group in visibleGroups"
          :key="group.id"
          class="overflow-hidden"
          :class="embedded && !group.title
            ? ''
            : 'app-elevated-panel border border-line rounded-lg bg-panel'"
        >
          <button
            v-if="group.title"
            type="button"
            class="app-section-header w-full flex items-center justify-between m-0 px-3.5 py-2.5 text-[0.9rem] font-semibold border-0 cursor-pointer font-[inherit] text-left"
            @click="groupCollapsed[group.id] = !groupCollapsed[group.id]"
          >
            {{ group.title }}
            <i :class="groupCollapsed[group.id] ? 'pi pi-chevron-down' : 'pi pi-chevron-up'" class="text-xs text-muted-color" />
          </button>

          <div
            v-show="!groupCollapsed[group.id]"
            class="grid grid-cols-12 gap-x-3"
            :class="[
              group.title ? 'px-3.5 py-3' : (embedded ? 'p-0' : 'px-3.5 py-3'),
              isGroupInlineLabels(group) ? 'gap-y-0 layout-fields--inline' : 'gap-y-3',
            ]"
          >
            <div
              v-for="field in group.fields.filter(
                (item) => !isSystemAuditLayoutField(item) && item.component !== 'BlockLayout',
              )"
              :key="field.id"
              class="min-w-0"
              :class="{
                'layout-field--inline flex w-full flex-col gap-1 border-b border-line py-2 md:flex-row md:items-center md:gap-3':
                  isGroupInlineLabels(group) && !isFullWidthLayoutField(field),
                'flex flex-col gap-1': !isGroupInlineLabels(group) || isFullWidthLayoutField(field),
                '!col-span-12': isFullWidthLayoutField(field) || isNarrow,
              }"
              :style="fieldGridStyle(field)"
            >
              <template v-if="isBlockLayoutRelatedListField(field)">
                <RelatedListFieldHost
                  :field="field"
                  :collection="schema.entity"
                  :record-id="parentId"
                  :record="modelValue"
                  :active="!groupCollapsed[group.id]"
                  show-create
                  show-actions
                  :m2a-editable="Boolean(m2aEditable)"
                  files-readonly
                  @blocks-saved="emit('blocks-saved', $event)"
                  @related-changed="emit('related-changed')"
                />
              </template>

              <template v-else-if="isTreeTableField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  class="min-h-[2.35rem] break-words text-ink px-0 py-[0.55rem] text-[0.95rem] leading-[1.35]"
                  :class="{
                    'border border-line rounded-md bg-canvas px-[0.65rem]': !embedded,
                    'flex-1 min-w-0 w-full': isGroupInlineLabels(group),
                  }"
                >{{ treeTableSummary(props.modelValue[field.field]) }}</div>
              </template>

              <template v-else-if="isSchedulerField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  class="min-h-[2.35rem] break-words text-ink px-0 py-[0.55rem] text-[0.95rem] leading-[1.35]"
                  :class="{
                    'border border-line rounded-md bg-canvas px-[0.65rem]': !embedded,
                    'flex-1 min-w-0 w-full': isGroupInlineLabels(group),
                  }"
                >{{ t('formRenderer.scheduler', 'Scheduler') }}</div>
              </template>

              <template v-else-if="isFilesField(field)">
                <div
                  v-if="isSingleFileField(field)"
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  :class="{
                    'flex-1 min-w-0 w-full':
                      isGroupInlineLabels(group) && isSingleFileField(field),
                  }"
                >
                  <AttachedDataTableField
                    :field="field"
                    :model-value="modelValue"
                    :parent-id="parentId"
                    :parent-name="parentName"
                    readonly
                  />
                </div>
              </template>

              <template v-else-if="isActivityLogField(field)">
                <ActivityLogField
                  :field="field"
                  :collection="schema.entity"
                  :record-id="parentId ?? ''"
                  :active="!groupCollapsed[group.id]"
                />
              </template>

              <template v-else-if="isDocEngineField(field)">
                <DocEngineField
                  :field="field"
                  :collection="schema.entity"
                  :record-id="parentId ?? ''"
                  :record="modelValue"
                  :active="!groupCollapsed[group.id]"
                />
              </template>

              <template v-else-if="isRegisteredCustomBlock(field)">
                <component
                  :is="resolveCustomBlockRender(field)"
                  :field="field"
                  :collection="schema.entity"
                  :record-id="parentId ?? ''"
                  :model-value="modelValue"
                  :readonly="true"
                  :active="!groupCollapsed[group.id]"
                />
              </template>

              <template v-else-if="isM2MMultiSelectField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  class="layout-field__value min-w-0 break-words text-ink text-[0.95rem] leading-[1.35]"
                  :class="{
                    'min-h-[2.35rem] border border-line rounded-md bg-canvas px-[0.65rem] py-[0.55rem]':
                      !embedded && !isGroupInlineLabels(group),
                    'flex-1 w-full min-w-0 py-0.5': embedded || isGroupInlineLabels(group),
                  }"
                >{{ m2mDisplayValue(field) }}</div>
              </template>

              <template v-else-if="isRepeaterField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div :class="{ 'flex-1 min-w-0 w-full': isGroupInlineLabels(group) }">
                  <ScheduleTemplateEditor
                    v-model="modelValue[field.field]"
                    readonly
                  />
                </div>
              </template>

              <template v-else-if="isAddressField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  class="layout-field__value min-w-0 whitespace-pre-line break-words text-ink text-[0.95rem] leading-[1.35]"
                  :class="{
                    'min-h-[2.35rem] border border-line rounded-md bg-canvas px-[0.65rem] py-[0.55rem]':
                      !embedded && !isGroupInlineLabels(group),
                    'flex-1 w-full min-w-0 py-0.5': embedded || isGroupInlineLabels(group),
                  }"
                >{{ formatAddressMultiline(modelValue[field.field]) }}</div>
              </template>

              <template v-else-if="isSensitivityMatrixField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  class="layout-field__value min-w-0 w-full"
                  :class="{
                    'border border-line rounded-md bg-canvas px-[0.65rem] py-[0.55rem]':
                      !embedded && !isGroupInlineLabels(group),
                    'flex-1 min-w-0 py-0.5': embedded || isGroupInlineLabels(group),
                  }"
                >
                  <CrmSensitivityCrossTable :model-value="modelValue[field.field]" />
                </div>
              </template>

              <template v-else-if="isJsonListField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  class="layout-field__value min-w-0 break-words text-ink text-[0.95rem] leading-[1.35]"
                  :class="{
                    'min-h-[2.35rem] border border-line rounded-md bg-canvas px-[0.65rem] py-[0.55rem]':
                      !embedded && !isGroupInlineLabels(group),
                    'flex-1 w-full min-w-0 py-0.5': embedded || isGroupInlineLabels(group),
                  }"
                >{{ formatJsonListSummary(modelValue[field.field], []) }}</div>
              </template>

              <template v-else-if="isJsonCodeField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  class="layout-field__value min-w-0 break-words font-mono text-sm text-ink leading-[1.35]"
                  :class="{
                    'min-h-[2.35rem] border border-line rounded-md bg-canvas px-[0.65rem] py-[0.55rem]':
                      !embedded && !isGroupInlineLabels(group),
                    'flex-1 w-full min-w-0 py-0.5': embedded || isGroupInlineLabels(group),
                  }"
                >{{ formatJsonCodeSummary(modelValue[field.field]) }}</div>
              </template>

              <template v-else-if="isHtmlEditorField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  class="min-h-[2.35rem] break-words text-ink px-0 py-[0.55rem] text-[0.95rem] leading-[1.35]"
                  :class="{
                    'border border-line rounded-md bg-canvas px-[0.65rem]': !embedded,
                    'flex-1 min-w-0 w-full': isGroupInlineLabels(group),
                  }"
                >
                  <CrmHtmlCell :html="String(modelValue[field.field] ?? '')" />
                </div>
              </template>

              <template v-else-if="isTextareaField(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >{{ fieldLabels.getLabel(field) }}</div>
                <div
                  class="layout-field__value min-w-0 break-words text-ink text-[0.95rem] leading-[1.35]"
                  :class="{
                    'min-h-[2.35rem] border border-line rounded-md bg-canvas px-[0.65rem] py-[0.55rem]':
                      !embedded && !isGroupInlineLabels(group),
                    'flex-1 w-full min-w-0 py-0.5': embedded || isGroupInlineLabels(group),
                  }"
                >
                  <CrmTextareaCell
                    :value="modelValue[field.field] == null ? '' : String(modelValue[field.field])"
                    :lines="3"
                  />
                </div>
              </template>

              <template v-else-if="isBooleanColumn(field)">
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >
                  {{ fieldLabels.getLabel(field) }}
                </div>
                <div
                  class="layout-field__value flex min-w-0 items-center text-ink"
                  :class="{
                    'min-h-[2.35rem] border border-line rounded-md bg-canvas px-[0.65rem] py-[0.55rem]':
                      !embedded && !isGroupInlineLabels(group),
                    'flex-1 w-full min-w-0 min-h-[2.5rem] py-0.5':
                      embedded || isGroupInlineLabels(group),
                  }"
                >
                  <Checkbox
                    class="pointer-events-none"
                    :model-value="coerceBooleanDisplayValue(modelValue[field.field])"
                    binary
                    :tabindex="-1"
                    :aria-label="fieldLabels.getLabel(field)"
                  />
                </div>
              </template>

              <template v-else>
                <div
                  class="text-ink-muted text-xs font-medium leading-tight"
                  :class="{ 'md:w-[7.5rem] md:shrink-0 md:grow-0': isGroupInlineLabels(group) }"
                >
                  {{ fieldLabels.getLabel(field) }}
                </div>
                <div
                  class="layout-field__value min-w-0 break-words text-ink text-[0.95rem] leading-[1.35]"
                  :class="{
                    'min-h-[2.35rem] border border-line rounded-md bg-canvas px-[0.65rem] py-[0.55rem]':
                      !embedded && !isGroupInlineLabels(group),
                    'flex-1 w-full min-w-0 py-0.5': embedded || isGroupInlineLabels(group),
                  }"
                >
                  <span
                    v-if="
                      relatedFieldValue(field, props.modelValue[field.field]) !== null &&
                      fieldDisplay.isRelatedRestricted(field)
                    "
                    class="text-muted-color"
                  >
                    {{ fieldDisplay.displayValue(field, props.modelValue[field.field]) }}
                  </span>
                  <FloatingDropdown
                    v-else-if="relatedFieldValue(field, props.modelValue[field.field]) !== null"
                    theme="compact-record"
                    placement="top-start"
                    :distance="8"
                    :delay="{ show: 250, hide: 150 }"
                    :triggers="['hover', 'focus']"
                    :popper-triggers="['hover']"
                    @show="compactTooltip.loadForField(field, props.modelValue[field.field])"
                  >
                    <RouterLink
                      :to="fieldRelatedRecordRoute(field, relatedFieldValue(field, props.modelValue[field.field]))"
                      class="border-0 bg-transparent text-primary cursor-pointer font-[inherit] p-0 text-left underline decoration-dotted underline-offset-[3px]"
                    >
                      {{ fieldDisplay.displayValue(field, props.modelValue[field.field]) }}
                    </RouterLink>

                    <template #popper>
                      <CompactRecordTooltip
                        :loading="compactTooltip.getStateForField(field, props.modelValue[field.field])?.loading ?? false"
                        :error="compactTooltip.getStateForField(field, props.modelValue[field.field])?.error ?? null"
                        :runtime="compactTooltip.getStateForField(field, props.modelValue[field.field])?.runtime ?? null"
                      />
                    </template>
                  </FloatingDropdown>
                  <template v-else>
                    {{ fieldDisplay.displayValue(field, props.modelValue[field.field]) }}
                  </template>
                </div>
              </template>
            </div>
          </div>

          <p v-if="group.fields.length === 0" class="m-0 text-muted-color text-[0.9rem]">
            {{ t('formRenderer.noFields', 'No fields in this group yet.') }}
          </p>
        </section>

        <p v-if="visibleGroups.length === 0" class="m-0 text-muted-color text-[0.9rem]">
          {{ t('formRenderer.noGroups', 'No groups in this tab yet.') }}
        </p>
      </section>
    </div>

    <p v-else class="m-0 text-muted-color text-[0.9rem]">
      {{ t('formRenderer.noTabs', 'No tabs in this layout yet.') }}
    </p>

    <SystemInfoBlock
      v-if="showSystemInfo"
      :record="modelValue"
      v-model:collapsed="systemInfoCollapsed"
    />

  </div>

</template>
