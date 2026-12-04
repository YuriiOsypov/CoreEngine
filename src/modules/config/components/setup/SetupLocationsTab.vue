<script lang="ts">
export default {
  name: 'SetupLocationsTab',
}
</script>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useConfirm } from 'openvue/useconfirm'
import { useToast } from 'openvue/usetoast'
import { useTranslation } from '@/core/translation'
import {
  LOCATIONS_COLLECTION,
  createAppLocation,
  deleteAppLocation,
  fetchAppLocationsAdmin,
  type AppLocationAdminDto,
} from '@/core/graphql/locationAdminApi'
import { readCurrentUserBridge } from '@/core/graphql/currentUserApi'
import SetupPageHeader from './SetupPageHeader.vue'

const { t } = useTranslation()
const toast = useToast()
const confirm = useConfirm()
const router = useRouter()

const loading = ref(false)
const saving = ref(false)
const isAdmin = ref(false)
const locations = ref<AppLocationAdminDto[]>([])
const searchQuery = ref('')
const dialogVisible = ref(false)

const form = reactive({
  name: '',
  isActive: true,
})

const layoutSetupPath = `/setup/objects/${LOCATIONS_COLLECTION}`

const filteredLocations = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return locations.value
  return locations.value.filter((location) =>
    [location.name, location.phone, location.email].some((value) =>
      String(value || '')
        .toLowerCase()
        .includes(q),
    ),
  )
})

function locationRecordPath(id: string): string {
  return `/object/${LOCATIONS_COLLECTION}/${encodeURIComponent(id)}`
}

function showError(err: unknown, summary?: string): void {
  toast.add({
    severity: 'error',
    summary: summary || t('common.error', 'Error'),
    detail: err instanceof Error ? err.message : String(err),
    life: 6000,
  })
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const me = await readCurrentUserBridge()
    isAdmin.value = Boolean(me.adminAccess || me.roleAdminAccess)
    if (!isAdmin.value) {
      locations.value = []
      return
    }
    locations.value = await fetchAppLocationsAdmin()
  } catch (err) {
    showError(err, t('setup.locations.loadError', 'Failed to load locations'))
  } finally {
    loading.value = false
  }
}

function openCreate(): void {
  form.name = ''
  form.isActive = true
  dialogVisible.value = true
}

async function save(): Promise<void> {
  const name = form.name.trim()
  if (!name) {
    showError(
      new Error(t('setup.locations.nameRequired', 'Location name is required')),
    )
    return
  }
  saving.value = true
  try {
    const created = await createAppLocation({ name, isActive: form.isActive })
    toast.add({
      severity: 'success',
      summary: t('setup.locations.created', 'Location created'),
      life: 3000,
    })
    dialogVisible.value = false
    await router.push(locationRecordPath(created.id))
  } catch (err) {
    showError(err, t('setup.locations.saveError', 'Failed to save location'))
  } finally {
    saving.value = false
  }
}

function confirmDelete(location: AppLocationAdminDto): void {
  confirm.require({
    message: t(
      'setup.locations.deleteConfirm',
      'Delete location "{name}"? Users keep no location assignment.',
      { name: location.name },
    ),
    header: t('common.confirm', 'Confirm'),
    acceptLabel: t('common.delete', 'Delete'),
    rejectLabel: t('common.cancel', 'Cancel'),
    acceptClass: 'p-button-danger',
    accept: async () => {
      try {
        await deleteAppLocation(location.id)
        toast.add({
          severity: 'success',
          summary: t('setup.locations.deleted', 'Location deleted'),
          life: 3000,
        })
        await load()
      } catch (err) {
        showError(
          err,
          t('setup.locations.deleteError', 'Failed to delete location'),
        )
      }
    },
  })
}

onMounted(() => {
  void load()
})
</script>

<template>
  <section class="flex flex-col gap-3">
    <SetupPageHeader
      :title="t('setup.locations.title', 'Location')"
      icon-class="pi pi-map-marker"
      :meta="
        t(
          'setup.locations.subtitle',
          'Site / clinic partitions. Assign each user a home location and/or Access all locations (audited). Objects get system location_id; access is fail-closed without a grant.',
        )
      "
    />

    <Message
      v-if="!loading && !isAdmin"
      severity="warn"
      :closable="false"
    >
      {{ t('setup.adminOnly', 'Administrator access required.') }}
    </Message>

    <template v-else>
      <div class="flex flex-wrap align-items-center gap-2">
        <IconField icon-position="left" class="flex-1" style="min-width: 12rem">
          <InputIcon class="pi pi-search" />
          <InputText
            v-model="searchQuery"
            class="w-full"
            :placeholder="t('common.search', 'Search')"
          />
        </IconField>
        <Button
          :label="t('setup.locations.new', 'New location')"
          icon="pi pi-plus"
          :disabled="loading"
          @click="openCreate"
        />
        <Button
          v-tooltip.bottom="
            t('setup.locations.layoutsHint', 'Edit Location Block / Page layouts')
          "
          icon="pi pi-objects-column"
          :label="t('setup.locations.layouts', 'Layouts')"
          severity="secondary"
          outlined
          @click="router.push(layoutSetupPath)"
        />
        <Button
          icon="pi pi-refresh"
          text
          rounded
          :loading="loading"
          @click="load"
        />
      </div>

      <DataTable
        :value="filteredLocations"
        data-key="id"
        :loading="loading"
        size="small"
        striped-rows
      >
        <Column
          field="name"
          :header="t('setup.locations.name', 'Name')"
        >
          <template #body="{ data }">
            <RouterLink class="setup-link" :to="locationRecordPath(data.id)">
              {{ data.name }}
            </RouterLink>
          </template>
        </Column>
        <Column
          field="phone"
          :header="t('setup.locations.phone', 'Phone')"
        />
        <Column
          field="email"
          :header="t('setup.locations.email', 'Email')"
        />
        <Column
          field="userCount"
          :header="t('setup.locations.users', 'Users')"
          style="width: 6rem"
        />
        <Column
          field="isActive"
          :header="t('common.active', 'Active')"
          style="width: 6rem"
        >
          <template #body="{ data }">
            <Tag
              :severity="data.isActive ? 'success' : 'secondary'"
              :value="
                data.isActive
                  ? t('common.yes', 'Yes')
                  : t('common.no', 'No')
              "
            />
          </template>
        </Column>
        <Column
          :header="t('setup.columnActions', 'Actions')"
          style="width: 5rem"
        >
          <template #body="{ data }">
            <Button
              icon="pi pi-trash"
              text
              rounded
              severity="danger"
              :aria-label="t('common.delete', 'Delete')"
              @click="confirmDelete(data)"
            />
          </template>
        </Column>
      </DataTable>
    </template>

    <Dialog
      v-model:visible="dialogVisible"
      modal
      :header="t('setup.locations.new', 'New location')"
      :style="{ width: '28rem' }"
    >
      <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-1">
          <label>{{ t('setup.locations.name', 'Name') }}</label>
          <InputText v-model="form.name" class="w-full" />
        </div>
        <div class="flex align-items-center justify-content-between gap-2">
          <label class="m-0">{{ t('common.active', 'Active') }}</label>
          <ToggleSwitch v-model="form.isActive" />
        </div>
      </div>
      <template #footer>
        <Button
          :label="t('common.cancel', 'Cancel')"
          text
          @click="dialogVisible = false"
        />
        <Button
          :label="t('setup.locations.createAndOpen', 'Create and open')"
          :loading="saving"
          @click="save"
        />
      </template>
    </Dialog>
  </section>
</template>
