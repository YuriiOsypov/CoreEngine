<script lang="ts">
export default {
  name: 'ArchiveHistoryDialog',
}
</script>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useToast } from 'openvue/usetoast'
import { useTranslation } from '@/core/translation'
import {
  fetchArchiveCatalog,
  fetchArchiveHistory,
  fetchArchiveRecord,
  type ArchiveHistoryListItem,
} from '@/core/graphql/archiveHistoryApi'

const props = defineProps<{
  visible: boolean
  clientId: string
  /**
   * Party object on this record page (default account).
   * Loads every archive-enabled parent whose partyField points here
   * (opportunity, purchase_order, work_order, …).
   */
  partyEntity?: string
  /** Optional fixed entity list; skips catalog when set. */
  entities?: string[]
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
}>()

const { t } = useTranslation()
const toast = useToast()
const loading = ref(false)
const rows = ref<ArchiveHistoryListItem[]>([])
const detailJson = ref('')
const detailVisible = ref(false)

async function load(): Promise<void> {
  if (!props.clientId) return
  loading.value = true
  try {
    let entityNames = props.entities?.filter(Boolean) ?? []
    if (!entityNames.length) {
      const catalog = await fetchArchiveCatalog({
        partyEntity: props.partyEntity || 'account',
      })
      entityNames = catalog.map((e) => e.apiName)
      if (!entityNames.length) {
        // Fallback while packs still have archive.enabled=false
        entityNames = ['opportunity']
      }
    }
    const batches = await Promise.all(
      entityNames.map(async (entity) => {
        try {
          return await fetchArchiveHistory({
            entity,
            clientId: props.clientId,
            limit: 100,
          })
        } catch {
          return [] as ArchiveHistoryListItem[]
        }
      }),
    )
    rows.value = batches.flat().sort((a, b) => {
      const da = a.orderDate || ''
      const db = b.orderDate || ''
      return db.localeCompare(da)
    })
  } catch (err) {
    rows.value = []
    toast.add({
      severity: 'error',
      summary: t('archiveHistory.loadError', 'Failed to load archive history'),
      detail: err instanceof Error ? err.message : String(err),
      life: 5000,
    })
  } finally {
    loading.value = false
  }
}

watch(
  () =>
    [props.visible, props.clientId, props.partyEntity, props.entities] as const,
  ([visible]) => {
    if (visible) void load()
  },
)

function recordLabel(row: ArchiveHistoryListItem): string {
  const rec = row.record || {}
  const name = rec.name ?? rec.title ?? rec.subject
  if (name != null && String(name).trim()) return String(name)
  return row.recordId
}

async function openDetail(row: ArchiveHistoryListItem): Promise<void> {
  try {
    const detail = await fetchArchiveRecord({
      entity: row.entity,
      recordId: row.recordId,
    })
    detailJson.value = JSON.stringify(detail.payload, null, 2)
    detailVisible.value = true
  } catch (err) {
    toast.add({
      severity: 'error',
      summary: t('archiveHistory.detailError', 'Failed to open archive record'),
      detail: err instanceof Error ? err.message : String(err),
      life: 5000,
    })
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="t('archiveHistory.title', 'Archive history')"
    :style="{ width: 'min(56rem, 96vw)' }"
    @update:visible="emit('update:visible', $event)"
  >
    <div v-if="loading" class="flex justify-content-center p-4">
      <ProgressSpinner style="width: 2rem; height: 2rem" />
    </div>
    <DataTable
      v-else
      :value="rows"
      size="small"
      striped-rows
      :empty-message="
        t(
          'archiveHistory.empty',
          'No archived records for this party. Enable ArchiveEngine on parent objects in Setup.',
        )
      "
    >
      <Column field="entity" :header="t('archiveHistory.colEntity', 'Object')" />
      <Column :header="t('archiveHistory.colName', 'Name')">
        <template #body="{ data }">
          {{ recordLabel(data) }}
        </template>
      </Column>
      <Column field="orderDate" :header="t('archiveHistory.colDate', 'Date')" />
      <Column field="recordId" :header="t('archiveHistory.colId', 'Id')" />
      <Column :header="t('common.actions', 'Actions')" style="width: 7rem">
        <template #body="{ data }">
          <Button
            type="button"
            size="small"
            text
            :label="t('archiveHistory.open', 'Open')"
            @click="openDetail(data)"
          />
        </template>
      </Column>
    </DataTable>

    <Dialog
      v-model:visible="detailVisible"
      modal
      :header="t('archiveHistory.detailTitle', 'Archived package')"
      :style="{ width: 'min(48rem, 96vw)' }"
    >
      <pre class="archive-history-detail">{{ detailJson }}</pre>
    </Dialog>
  </Dialog>
</template>

<style scoped>
.archive-history-detail {
  margin: 0;
  max-height: 70vh;
  overflow: auto;
  font-size: 0.75rem;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
