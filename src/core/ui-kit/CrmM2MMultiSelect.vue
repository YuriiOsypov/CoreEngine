<script lang="ts">
export default {
  name: 'CrmM2MMultiSelect',
  inheritAttrs: false,
}
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  fetchCollectionDisplayTemplate,
  searchRelatedCollectionOptions,
} from '@/modules/entities/services/collectionSchema'
import { useTranslation } from '@/core/translation'
import {
  m2mValueToOptions,
  type M2MSelectOption,
} from '@/modules/entities/utils/m2mSchema'

const props = defineProps<{
  modelValue: unknown
  collection?: string
  template?: string
  disabled?: boolean
  placeholder?: string
  junctionField?: string | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: M2MSelectOption[]]
}>()

const { t } = useTranslation()
const options = ref<M2MSelectOption[]>([])
const selected = ref<M2MSelectOption[]>([])
const resolvedTemplate = ref<string | undefined>()
const loading = ref(false)
let searchSeq = 0

const placeholderText = computed(
  () =>
    props.placeholder ||
    t('m2mMultiSelect.placeholder', 'Search and select…'),
)

const activeTemplate = computed(
  () => props.template?.trim() || resolvedTemplate.value,
)

/** MultiSelect stores scalar ids when option-value is set. */
const selectedIds = computed(() => selected.value.map((opt) => opt.value))

watch(
  () => props.collection,
  (collection) => {
    resolvedTemplate.value = undefined
    options.value = []
    if (!collection || props.template?.trim()) return
    void fetchCollectionDisplayTemplate(collection)
      .then((template) => {
        if (props.collection === collection) {
          resolvedTemplate.value = template
        }
      })
      .catch(() => {
        if (props.collection === collection) {
          resolvedTemplate.value = undefined
        }
      })
  },
  { immediate: true },
)

watch(
  () => [props.modelValue, props.junctionField] as const,
  () => {
    selected.value = m2mValueToOptions(
      props.modelValue,
      props.junctionField ?? null,
    )
    mergeSelectedIntoOptions()
  },
  { immediate: true, deep: true },
)

function mergeSelectedIntoOptions(): void {
  if (!selected.value.length) return
  const byId = new Map(
    options.value.map((opt) => [String(opt.value), opt] as const),
  )
  for (const opt of selected.value) {
    byId.set(String(opt.value), opt)
  }
  options.value = [...byId.values()]
}

async function loadOptions(query = ''): Promise<void> {
  if (!props.collection) {
    options.value = [...selected.value]
    return
  }
  const seq = ++searchSeq
  loading.value = true
  try {
    const excludeIds = selected.value.map((opt) => opt.value)
    const found = await searchRelatedCollectionOptions(
      props.collection,
      query,
      activeTemplate.value,
      excludeIds,
    )
    if (seq !== searchSeq) return
    const byId = new Map(
      selected.value.map((opt) => [String(opt.value), opt] as const),
    )
    for (const opt of found) {
      byId.set(String(opt.value), opt)
    }
    options.value = [...byId.values()]
  } catch (error) {
    if (seq !== searchSeq) return
    console.warn('[CrmM2MMultiSelect] Failed to search options', error)
    options.value = [...selected.value]
  } finally {
    if (seq === searchSeq) loading.value = false
  }
}

function handleShow(): void {
  void loadOptions('')
}

function handleFilter(event: { value?: string }): void {
  void loadOptions(event.value ?? '')
}

function updateSelected(value: Array<string | number> | null): void {
  const ids = Array.isArray(value) ? value : []
  const byId = new Map(
    [...options.value, ...selected.value].map(
      (opt) => [String(opt.value), opt] as const,
    ),
  )
  const next: M2MSelectOption[] = ids.map((id) => {
    const existing = byId.get(String(id))
    return existing ?? { label: String(id), value: id }
  })
  selected.value = next
  emit('update:modelValue', next)
}
</script>

<template>
  <MultiSelect
    class="w-full"
    :model-value="selectedIds"
    :options="options"
    :loading="loading"
    option-label="label"
    option-value="value"
    data-key="value"
    display="chip"
    filter
    show-clear
    append-to="body"
    :placeholder="placeholderText"
    :disabled="disabled"
    :empty-message="t('autoComplete.noResults', 'No results found')"
    :empty-filter-message="t('autoComplete.noResults', 'No results found')"
    @show="handleShow"
    @filter="handleFilter"
    @update:model-value="updateSelected"
  />
</template>
