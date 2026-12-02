<script lang="ts">
export default {
  name: 'SetupRegionsTab',
}
</script>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useConfirm } from 'openvue/useconfirm'
import { useToast } from 'openvue/usetoast'
import { useTranslation } from '@/core/translation'
import {
  REGIONS_COLLECTION,
  createAppRegion,
  deleteAppRegion,
  fetchAppRegionsAdmin,
  type AppRegionAdminDto,
} from '@/core/graphql/regionAdminApi'
import { readCurrentUserBridge } from '@/core/graphql/currentUserApi'
import SetupPageHeader from './SetupPageHeader.vue'

const { t } = useTranslation()
const toast = useToast()
const confirm = useConfirm()
const router = useRouter()

const loading = ref(false)
const saving = ref(false)
const isAdmin = ref(false)
const regions = ref<AppRegionAdminDto[]>([])
const searchQuery = ref('')
const dialogVisible = ref(false)

const form = reactive({
  name: '',
  isActive: true,
})

const layoutSetupPath = `/setup/objects/${REGIONS_COLLECTION}`

const filteredRegions = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return regions.value
  return regions.value.filter((region) =>
    [region.name, region.phone, region.email]
      .some((value) => String(value || '').toLowerCase().includes(q)),
  )
})

function regionRecordPath(id: string): string {
  return `/object/${REGIONS_COLLECTION}/${encodeURIComponent(id)}`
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
      regions.value = []
      return
    }
    regions.value = await fetchAppRegionsAdmin()
  } catch (err) {
    showError(err, t('setup.regions.loadError', 'Failed to load regions'))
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
      new Error(t('setup.regions.nameRequired', 'Region name is required')),
    )
    return
  }
  saving.value = true
  try {
    const created = await createAppRegion({ name, isActive: form.isActive })
    toast.add({
      severity: 'success',
      summary: t('setup.regions.created', 'Region created'),
      life: 3000,
    })
    dialogVisible.value = false
    await router.push(regionRecordPath(created.id))
  } catch (err) {
    showError(err, t('setup.regions.saveError', 'Failed to save region'))
  } finally {
    saving.value = false
  }
}

function confirmDelete(region: AppRegionAdminDto): void {
  confirm.require({
    message: t(
      'setup.regions.deleteConfirm',
      'Delete region "{name}"? Users keep no region assignment.',
      { name: region.name },
    ),
    header: t('common.confirm', 'Confirm'),
    acceptLabel: t('common.delete', 'Delete'),
    rejectLabel: t('common.cancel', 'Cancel'),
    acceptClass: 'p-button-danger',
    accept: async () => {
      try {
        await deleteAppRegion(region.id)
        toast.add({
          severity: 'success',
          summary: t('setup.regions.deleted', 'Region deleted'),
          life: 3000,
        })
        await load()
      } catch (err) {
        showError(err, t('setup.regions.deleteError', 'Failed to delete region'))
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
      :title="t('setup.regions.title', 'Regions')"
      icon-class="pi pi-map-marker"
      :meta="
        t(
          'setup.regions.subtitle',
          'Site / clinic partitions. Assign each user a home region and/or Access all regions (audited). Objects get system region_id; access is fail-closed without a grant.',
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
          :label="t('setup.regions.new', 'New region')"
          icon="pi pi-plus"
          :disabled="loading"
          @click="openCreate"
        />
        <Button
          v-tooltip.bottom="
            t('setup.regions.layoutsHint', 'Edit Region Block / Page layouts')
          "
          icon="pi pi-objects-column"
          :label="t('setup.regions.layouts', 'Layouts')"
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
        :value="filteredRegions"
        data-key="id"
        :loading="loading"
        size="small"
        striped-rows
      >
        <Column
          field="name"
          :header="t('setup.regions.name', 'Name')"
        >
          <template #body="{ data }">
            <RouterLink class="setup-link" :to="regionRecordPath(data.id)">
              {{ data.name }}
            </RouterLink>
          </template>
        </Column>
        <Column
          field="phone"
          :header="t('setup.regions.phone', 'Phone')"
        />
        <Column
          field="email"
          :header="t('setup.regions.email', 'Email')"
        />
        <Column
          field="userCount"
          :header="t('setup.regions.users', 'Users')"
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
      :header="t('setup.regions.new', 'New region')"
      :style="{ width: '28rem' }"
    >
      <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-1">
          <label>{{ t('setup.regions.name', 'Name') }}</label>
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
          :label="t('setup.regions.createAndOpen', 'Create and open')"
          :loading="saving"
          @click="save"
        />
      </template>
    </Dialog>
  </section>
</template>
