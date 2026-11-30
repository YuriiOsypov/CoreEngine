<script lang="ts">
export default {
  name: 'RegionContextSelector',
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { currentUser } from '@/core/currentUser'
import {
  clearCurrentRegion,
  getCurrentRegionId,
  getCurrentRegionLabel,
  setCurrentRegionId,
} from '@/core/regionContext'
import { fetchAvailableRegions } from '@/core/graphql/regionContextApi'
import { useTranslation } from '@/core/translation'

const emit = defineEmits<{
  'region-changed': [regionId: string | null, label: string]
}>()

const { t } = useTranslation()
const visible = ref(false)
const loading = ref(true)
const options = ref<Array<{ label: string; value: string }>>([])
const selectedValue = ref<string | null>(null)

const noneLabel = computed(() =>
  t('app.regionContextNone', 'All regions'),
)

const selectOptions = computed(() => {
  const userIsAdmin = isAdmin.value
  const base = options.value
  if (userIsAdmin) {
    return [
      { label: noneLabel.value, value: '' },
      ...base,
    ]
  }
  return base
})

const isAdmin = ref(false)

function emitChanged(): void {
  const id = selectedValue.value?.trim() || null
  const label =
    !id
      ? noneLabel.value
      : options.value.find((opt) => opt.value === id)?.label ||
        getCurrentRegionLabel() ||
        id
  emit('region-changed', id, label)
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const user = await currentUser()
    isAdmin.value = Boolean(user.isAdmin)
    const regions = await fetchAvailableRegions()
    options.value = regions.map((region) => ({
      label: region.name,
      value: region.id,
    }))
    visible.value = options.value.length > 0 || isAdmin.value

    const stored = getCurrentRegionId()
    if (stored && options.value.some((opt) => opt.value === stored)) {
      selectedValue.value = stored
    } else if (!isAdmin.value && options.value.length === 1) {
      selectedValue.value = options.value[0]!.value
      setCurrentRegionId(
        options.value[0]!.value,
        options.value[0]!.label,
      )
    } else if (isAdmin.value) {
      selectedValue.value = stored && options.value.some((o) => o.value === stored)
        ? stored
        : ''
      if (!selectedValue.value) clearCurrentRegion()
    } else {
      selectedValue.value = null
      clearCurrentRegion()
    }
    emitChanged()
  } catch {
    visible.value = false
  } finally {
    loading.value = false
  }
}

function onSelect(value: string | null): void {
  selectedValue.value = value
  const id = value?.trim() || null
  if (!id) {
    clearCurrentRegion()
  } else {
    const label =
      options.value.find((opt) => opt.value === id)?.label || id
    setCurrentRegionId(id, label)
  }
  emitChanged()
}

watch(noneLabel, () => emitChanged())

onMounted(() => {
  void load()
})
</script>

<template>
  <div
    v-if="visible"
    class="flex flex-col gap-1 w-full"
  >
    <label class="text-muted-color text-[0.8rem] font-semibold">
      {{ t('app.regionContext', 'Region') }}
    </label>
    <Select
      :model-value="selectedValue ?? ''"
      :options="selectOptions"
      option-label="label"
      option-value="value"
      size="small"
      class="w-full"
      :loading="loading"
      :placeholder="t('app.regionContextPlaceholder', 'Select region')"
      @update:model-value="onSelect"
    />
  </div>
</template>
