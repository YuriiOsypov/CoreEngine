<script lang="ts">
export default {
  name: 'SetupTeamsTab',
}
</script>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useConfirm } from 'openvue/useconfirm'
import { useToast } from 'openvue/usetoast'
import { useTranslation } from '@/core/translation'
import {
  createAppTeam,
  deleteAppTeam,
  fetchAppTeamsAdmin,
  replaceTeamMembers,
  updateAppTeam,
  type AppTeamAdminDto,
} from '@/core/graphql/teamAdminApi'
import {
  fetchAppUsersAdmin,
  type AppUserAdminDto,
} from '@/core/graphql/userAdminApi'
import { readCurrentUserBridge } from '@/core/graphql/currentUserApi'
import { formatUserLabel } from '@/modules/entities/utils/recordDisplay'
import SetupPageHeader from './SetupPageHeader.vue'

const { t } = useTranslation()
const toast = useToast()
const confirm = useConfirm()

const loading = ref(false)
const saving = ref(false)
const isAdmin = ref(false)
const teams = ref<AppTeamAdminDto[]>([])
const users = ref<AppUserAdminDto[]>([])
const searchQuery = ref('')
const dialogVisible = ref(false)
const editingId = ref<string | null>(null)

const form = reactive({
  name: '',
  isActive: true,
  memberUserIds: [] as string[],
})

const userOptions = computed(() =>
  users.value
    .filter((user) => user.isActive)
    .map((user) => ({
      label:
        formatUserLabel({
          first_name: user.firstName,
          last_name: user.lastName,
          email: user.email,
        }) ||
        user.email ||
        user.id,
      value: user.id,
    })),
)

const filteredTeams = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return teams.value
  return teams.value.filter((team) => team.name.toLowerCase().includes(q))
})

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
      teams.value = []
      users.value = []
      return
    }
    const [nextTeams, nextUsers] = await Promise.all([
      fetchAppTeamsAdmin(),
      fetchAppUsersAdmin({ includeInactive: true }),
    ])
    teams.value = nextTeams
    users.value = nextUsers
  } catch (err) {
    showError(err, t('setup.teams.loadError', 'Failed to load teams'))
  } finally {
    loading.value = false
  }
}

function openCreate(): void {
  editingId.value = null
  form.name = ''
  form.isActive = true
  form.memberUserIds = []
  dialogVisible.value = true
}

function openEdit(team: AppTeamAdminDto): void {
  editingId.value = team.id
  form.name = team.name
  form.isActive = team.isActive
  form.memberUserIds = [...team.memberUserIds]
  dialogVisible.value = true
}

async function save(): Promise<void> {
  const name = form.name.trim()
  if (!name) {
    showError(new Error(t('setup.teams.nameRequired', 'Team name is required')))
    return
  }
  saving.value = true
  try {
    if (editingId.value) {
      await updateAppTeam(editingId.value, {
        name,
        isActive: form.isActive,
      })
      await replaceTeamMembers(editingId.value, form.memberUserIds)
      toast.add({
        severity: 'success',
        summary: t('setup.teams.updated', 'Team updated'),
        life: 3000,
      })
    } else {
      const created = await createAppTeam({
        name,
        isActive: form.isActive,
      })
      if (form.memberUserIds.length) {
        await replaceTeamMembers(created.id, form.memberUserIds)
      }
      toast.add({
        severity: 'success',
        summary: t('setup.teams.created', 'Team created'),
        life: 3000,
      })
    }
    dialogVisible.value = false
    await load()
  } catch (err) {
    showError(err, t('setup.teams.saveError', 'Failed to save team'))
  } finally {
    saving.value = false
  }
}

function confirmDelete(team: AppTeamAdminDto): void {
  confirm.require({
    message: t(
      'setup.teams.deleteConfirm',
      'Delete team "{name}"? Membership is removed.',
      { name: team.name },
    ),
    header: t('common.confirm', 'Confirm'),
    acceptLabel: t('common.delete', 'Delete'),
    rejectLabel: t('common.cancel', 'Cancel'),
    acceptClass: 'p-button-danger',
    accept: async () => {
      try {
        await deleteAppTeam(team.id)
        toast.add({
          severity: 'success',
          summary: t('setup.teams.deleted', 'Team deleted'),
          life: 3000,
        })
        await load()
      } catch (err) {
        showError(err, t('setup.teams.deleteError', 'Failed to delete team'))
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
      :title="t('setup.teams.title', 'Teams')"
      icon-class="pi pi-users"
      :meta="
        t(
          'setup.teams.subtitle',
          'Peer-read groups for owner row security. Members can read each other’s owned rows when the entity flag is on.',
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
          :label="t('setup.teams.new', 'New team')"
          icon="pi pi-plus"
          :disabled="loading"
          @click="openCreate"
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
        :value="filteredTeams"
        data-key="id"
        :loading="loading"
        size="small"
        striped-rows
      >
        <Column
          field="name"
          :header="t('setup.teams.name', 'Name')"
        >
          <template #body="{ data }">
            <button
              type="button"
              class="setup-link setup-link--button"
              @click="openEdit(data)"
            >
              {{ data.name }}
            </button>
          </template>
        </Column>
        <Column
          field="memberCount"
          :header="t('setup.teams.members', 'Members')"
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
      :header="
        editingId
          ? t('setup.teams.edit', 'Edit team')
          : t('setup.teams.new', 'New team')
      "
      :style="{ width: '32rem' }"
    >
      <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-1">
          <label>{{ t('setup.teams.name', 'Name') }}</label>
          <InputText v-model="form.name" class="w-full" />
        </div>
        <div class="flex align-items-center justify-content-between gap-2">
          <label class="m-0">{{ t('common.active', 'Active') }}</label>
          <ToggleSwitch v-model="form.isActive" />
        </div>
        <div class="flex flex-col gap-1">
          <label>{{ t('setup.teams.members', 'Members') }}</label>
          <MultiSelect
            v-model="form.memberUserIds"
            :options="userOptions"
            option-label="label"
            option-value="value"
            filter
            display="chip"
            class="w-full"
            :placeholder="t('setup.teams.membersPlaceholder', 'Select users…')"
          />
        </div>
      </div>
      <template #footer>
        <Button
          :label="t('common.cancel', 'Cancel')"
          text
          @click="dialogVisible = false"
        />
        <Button
          :label="t('common.save', 'Save')"
          :loading="saving"
          @click="save"
        />
      </template>
    </Dialog>
  </section>
</template>
