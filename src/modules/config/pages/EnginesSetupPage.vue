<script lang="ts">
export default {
  name: 'EnginesSetupPage',
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useToast } from 'openvue/usetoast'
import {
  fetchEnginesStatus,
  type EnginesStatusDto,
} from '@/core/graphql/enginesApi'
import { readCurrentUserBridge } from '@/core/graphql/currentUserApi'
import { useTranslation } from '@/core/translation'
import SetupPageHeader from '../components/setup/SetupPageHeader.vue'

const { t } = useTranslation()
const toast = useToast()

const loading = ref(false)
const isAdmin = ref(false)
const status = ref<EnginesStatusDto | null>(null)

const scheduleSeverity = computed(() =>
  status.value?.schedule.bookingConfigured ? 'success' : 'secondary',
)

const archiveSeverity = computed(() =>
  (status.value?.archive.enabledEntityCount ?? 0) > 0 ? 'success' : 'secondary',
)

const environmentSeverity = computed(() =>
  status.value?.environment.appEnvironment === 'sandbox' ? 'warn' : 'info',
)

function showError(err: unknown, fallback: string): void {
  toast.add({
    severity: 'error',
    summary: t('common.error', 'Error'),
    detail: err instanceof Error && err.message ? err.message : fallback,
    life: 5000,
  })
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const me = await readCurrentUserBridge()
    isAdmin.value = Boolean(me?.adminAccess)
    if (!isAdmin.value) {
      status.value = null
      return
    }
    status.value = await fetchEnginesStatus()
  } catch (err) {
    status.value = null
    showError(err, t('setup.engines.loadError', 'Failed to load Engines status'))
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="engines-setup flex flex-col gap-4">
    <SetupPageHeader
      :title="t('setup.engines.title', 'Engines')"
      :meta="
        t(
          'setup.engines.subtitle',
          'Optional sibling products. CoreEngine keeps the contracts; each Engine runs separately.',
        )
      "
      icon-class="pi pi-box"
    >
      <template #actions>
        <Button
          v-if="isAdmin"
          :label="t('common.refresh', 'Refresh')"
          icon="pi pi-refresh"
          severity="secondary"
          outlined
          :loading="loading"
          @click="load"
        />
      </template>
    </SetupPageHeader>

    <Message
      v-if="!isAdmin && !loading"
      severity="warn"
      :closable="false"
    >
      {{
        t(
          'setup.engines.adminRequired',
          'Administrator access is required to view Engines.',
        )
      }}
    </Message>

    <div v-else-if="loading && !status" class="text-color-secondary">
      {{ t('setup.engines.loading', 'Loading Engines…') }}
    </div>

    <div v-else-if="status" class="flex flex-col gap-4">
      <div class="engine-card surface-card border-1 surface-border border-round p-4 flex flex-col gap-3">
        <div class="flex flex-wrap align-items-center justify-content-between gap-2">
          <div class="flex align-items-center gap-2">
            <i class="pi pi-calendar text-xl" />
            <h2 class="m-0 text-xl font-semibold">
              {{ t('setup.engines.scheduleTitle', 'ScheduleEngine') }}
            </h2>
            <Tag
              :severity="scheduleSeverity"
              :value="
                status.schedule.bookingConfigured
                  ? t('setup.engines.statusConfigured', 'Configured')
                  : t('setup.engines.statusNotConfigured', 'Not configured')
              "
            />
          </div>
          <a
            class="text-primary"
            href="https://github.com/YuriiOsypov/ScheduleEngine"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ t('setup.engines.siblingRepo', 'Sibling repo') }}
          </a>
        </div>
        <p class="m-0 text-color-secondary">
          {{
            t(
              'setup.engines.scheduleHint',
              'Public booking hub. Enable on this BFF with BOOKING_API_KEY and BOOKING_SERVICE_USER_ID, then point ScheduleEngine at /api/v1/booking/*.',
            )
          }}
        </p>
        <ul class="m-0 pl-3 text-color-secondary">
          <li>
            {{
              status.schedule.bookingApiKeyConfigured
                ? t('setup.engines.bookingKeyOn', 'Booking API key is set')
                : t('setup.engines.bookingKeyOff', 'Booking API key is not set')
            }}
          </li>
          <li>
            {{
              status.schedule.bookingServiceUserConfigured
                ? t(
                    'setup.engines.bookingUserOn',
                    'Booking service user id is set',
                  )
                : t(
                    'setup.engines.bookingUserOff',
                    'Booking service user id is not set',
                  )
            }}
          </li>
        </ul>
        <div>
          <RouterLink class="text-primary" to="/setup/schedule">
            {{ t('setup.engines.openSchedule', 'Open Schedule (company slots)') }}
          </RouterLink>
        </div>
      </div>

      <div class="engine-card surface-card border-1 surface-border border-round p-4 flex flex-col gap-3">
        <div class="flex flex-wrap align-items-center justify-content-between gap-2">
          <div class="flex align-items-center gap-2">
            <i class="pi pi-database text-xl" />
            <h2 class="m-0 text-xl font-semibold">
              {{ t('setup.engines.archiveTitle', 'ArchiveEngine') }}
            </h2>
            <Tag
              :severity="archiveSeverity"
              :value="
                status.archive.enabledEntityCount > 0
                  ? t('setup.engines.archiveEnabledCount', '{count} object(s) enabled', {
                      count: status.archive.enabledEntityCount,
                    })
                  : t('setup.engines.statusNotConfigured', 'Not configured')
              "
            />
          </div>
          <a
            class="text-primary"
            href="https://github.com/YuriiOsypov/ArchiveEngine"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ t('setup.engines.siblingRepo', 'Sibling repo') }}
          </a>
        </div>
        <p class="m-0 text-color-secondary">
          {{
            t(
              'setup.engines.archiveHint',
              'Cold archive to ClickHouse. Configure per object under Object Manager → Entity parameters → ArchiveEngine. Soft-delete purge is separate (Archived records).',
            )
          }}
        </p>
        <div v-if="status.archive.enabledEntities.length" class="flex flex-wrap gap-2">
          <RouterLink
            v-for="entity in status.archive.enabledEntities"
            :key="entity.apiName"
            class="text-primary"
            :to="`/setup/objects/${entity.apiName}`"
          >
            {{ entity.label }}
            <span class="text-color-secondary">({{ entity.apiName }})</span>
          </RouterLink>
        </div>
        <div>
          <RouterLink class="text-primary" to="/setup/objects">
            {{ t('setup.engines.openObjects', 'Open Object Manager') }}
          </RouterLink>
        </div>
      </div>

      <div class="engine-card surface-card border-1 surface-border border-round p-4 flex flex-col gap-3">
        <div class="flex flex-wrap align-items-center justify-content-between gap-2">
          <div class="flex align-items-center gap-2">
            <i class="pi pi-sync text-xl" />
            <h2 class="m-0 text-xl font-semibold">
              {{ t('setup.engines.environmentTitle', 'EnvironmentEngine') }}
            </h2>
            <Tag
              :severity="environmentSeverity"
              :value="
                status.environment.appEnvironment === 'sandbox'
                  ? t('setup.engines.envSandbox', 'This install: Sandbox')
                  : t('setup.engines.envProduction', 'This install: Production')
              "
            />
          </div>
          <a
            class="text-primary"
            href="https://github.com/YuriiOsypov/CoreEngine-env"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ t('setup.engines.siblingRepo', 'Sibling repo') }}
          </a>
        </div>
        <p class="m-0 text-color-secondary">
          {{
            t(
              'setup.engines.environmentHint',
              'Seed / diff / config-only deploy between production and sandbox. Run the sibling tool (CoreEngine-env); never store the other env’s admin token in this app.',
            )
          }}
        </p>
      </div>
    </div>
  </div>
</template>
