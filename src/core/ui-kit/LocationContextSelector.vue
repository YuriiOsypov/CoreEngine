<script lang="ts">
export default {
  name: 'LocationContextSelector',
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useToast } from 'openvue/usetoast'
import { clearCurrentUserCache, currentUser } from '@/core/currentUser'
import { clearCurrentLocation } from '@/core/locationContext'
import {
  fetchAvailableLocations,
  updateMyLocation,
} from '@/core/graphql/locationContextApi'
import { useTranslation } from '@/core/translation'

const ALL_LOCATIONS_VALUE = ''

const emit = defineEmits<{
  'location-changed': [locationId: string | null, label: string]
}>()

const { t } = useTranslation()
const toast = useToast()
const visible = ref(false)
const loading = ref(true)
const saving = ref(false)
const canSelectAllLocations = ref(false)
const options = ref<Array<{ label: string; value: string }>>([])
const selectedValue = ref(ALL_LOCATIONS_VALUE)

const allLocationsLabel = computed(() =>
  t('app.locationContextAll', 'All locations'),
)

const selectOptions = computed(() => {
  if (canSelectAllLocations.value) {
    return [
      { label: allLocationsLabel.value, value: ALL_LOCATIONS_VALUE },
      ...options.value,
    ]
  }
  return options.value
})

function resolveLabel(locationId: string | null): string {
  if (!locationId) return allLocationsLabel.value
  return options.value.find((opt) => opt.value === locationId)?.label || locationId
}

function emitChanged(): void {
  const id = selectedValue.value.trim() || null
  emit('location-changed', id, resolveLabel(id))
}

async function load(): Promise<void> {
  loading.value = true
  clearCurrentLocation()
  try {
    const user = await currentUser()
    canSelectAllLocations.value = Boolean(
      user.accessAllLocations || user.isAdmin,
    )
    const locations = await fetchAvailableLocations()
    options.value = locations
      .filter((location) => location.isActive !== false)
      .map((location) => ({
        label: location.name,
        value: location.id,
      }))

    if (user.accessAllLocations) {
      selectedValue.value = ALL_LOCATIONS_VALUE
    } else {
      const homeId = user.locationId?.trim() || user.currentLocationId?.trim() || ''
      selectedValue.value = homeId
    }

    visible.value =
      options.value.length > 0 || canSelectAllLocations.value
    emitChanged()
  } catch {
    visible.value = false
    emit('location-changed', null, '')
  } finally {
    loading.value = false
  }
}

async function onSelect(value: string | null): Promise<void> {
  const next = typeof value === 'string' ? value : ALL_LOCATIONS_VALUE
  if (next === selectedValue.value || saving.value) return

  const previous = selectedValue.value
  selectedValue.value = next
  const locationId = next.trim() || null

  if (!locationId && !canSelectAllLocations.value) {
    selectedValue.value = previous
    return
  }

  saving.value = true
  try {
    await updateMyLocation(locationId)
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
          : t('app.locationContextSaveError', 'Failed to update location.'),
      life: 4000,
    })
  } finally {
    saving.value = false
  }
}

watch(allLocationsLabel, () => emitChanged())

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
      for="crm-topbar-location"
    >
      {{ t('app.locationContext', 'Location') }}
    </label>
    <Select
      id="crm-topbar-location"
      :model-value="selectedValue"
      :options="selectOptions"
      option-label="label"
      option-value="value"
      size="small"
      class="w-full"
      :loading="saving"
      :disabled="saving"
      :placeholder="t('app.locationContextPlaceholder', 'Select location')"
      @update:model-value="onSelect"
    />
  </div>
</template>
