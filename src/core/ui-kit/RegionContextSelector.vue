<script lang="ts">
export default {
  name: 'RegionContextSelector',
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useToast } from 'openvue/usetoast'
import { clearCurrentUserCache, currentUser } from '@/core/currentUser'
import { clearCurrentRegion } from '@/core/regionContext'
import {
  fetchAvailableRegions,
  updateMyRegion,
} from '@/core/graphql/regionContextApi'
import { useTranslation } from '@/core/translation'

const ALL_REGIONS_VALUE = ''

const emit = defineEmits<{
  'region-changed': [regionId: string | null, label: string]
}>()

const { t } = useTranslation()
const toast = useToast()
const visible = ref(false)
const loading = ref(true)
const saving = ref(false)
const canSelectAllRegions = ref(false)
const options = ref<Array<{ label: string; value: string }>>([])
const selectedValue = ref(ALL_REGIONS_VALUE)

const allRegionsLabel = computed(() =>
  t('app.regionContextAll', 'All regions'),
)

const selectOptions = computed(() => {
  if (canSelectAllRegions.value) {
    return [
      { label: allRegionsLabel.value, value: ALL_REGIONS_VALUE },
      ...options.value,
    ]
  }
  return options.value
})

function resolveLabel(regionId: string | null): string {
  if (!regionId) return allRegionsLabel.value
  return options.value.find((opt) => opt.value === regionId)?.label || regionId
}

function emitChanged(): void {
  const id = selectedValue.value.trim() || null
  emit('region-changed', id, resolveLabel(id))
}

async function load(): Promise<void> {
  loading.value = true
  clearCurrentRegion()
  try {
    const user = await currentUser()
    canSelectAllRegions.value = Boolean(
      user.accessAllRegions || user.isAdmin,
    )
    const regions = await fetchAvailableRegions()
    options.value = regions
      .filter((region) => region.isActive !== false)
      .map((region) => ({
        label: region.name,
        value: region.id,
      }))

    if (user.accessAllRegions) {
      selectedValue.value = ALL_REGIONS_VALUE
    } else {
      const homeId = user.regionId?.trim() || user.currentRegionId?.trim() || ''
      selectedValue.value = homeId
    }

    visible.value =
      options.value.length > 0 || canSelectAllRegions.value
    emitChanged()
  } catch {
    visible.value = false
    emit('region-changed', null, '')
  } finally {
    loading.value = false
  }
}

async function onSelect(value: string | null): Promise<void> {
  const next = typeof value === 'string' ? value : ALL_REGIONS_VALUE
  if (next === selectedValue.value || saving.value) return

  const previous = selectedValue.value
  selectedValue.value = next
  const regionId = next.trim() || null

  if (!regionId && !canSelectAllRegions.value) {
    selectedValue.value = previous
    return
  }

  saving.value = true
  try {
    await updateMyRegion(regionId)
    clearCurrentUserCache()
    emitChanged()
    window.location.reload()
  } catch (err) {
    selectedValue.value = previous
    toast.add({
      severity: 'error',
      summary: t('common.error', 'Error'),
      detail:
        err instanceof Error && err.message.trim()
          ? err.message
          : t('app.regionContextSaveError', 'Failed to update region.'),
      life: 4000,
    })
  } finally {
    saving.value = false
  }
}

watch(allRegionsLabel, () => emitChanged())

onMounted(() => {
  void load()
})
</script>

<template>
  <div
    v-if="visible && !loading"
    class="app-top-bar__user-row"
  >
    <label
      class="text-muted-color text-[0.8rem] font-semibold"
      for="crm-topbar-region"
    >
      {{ t('app.regionContext', 'Region') }}
    </label>
    <Select
      id="crm-topbar-region"
      :model-value="selectedValue"
      :options="selectOptions"
      option-label="label"
      option-value="value"
      size="small"
      class="w-full"
      :loading="saving"
      :disabled="saving"
      :placeholder="t('app.regionContextPlaceholder', 'Select region')"
      @update:model-value="onSelect"
    />
  </div>
</template>
