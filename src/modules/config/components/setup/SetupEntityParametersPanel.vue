<script lang="ts">
export default {
  name: 'SetupEntityParametersPanel',
}
</script>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useConfirm } from 'openvue/useconfirm'
import { useToast } from 'openvue/usetoast'
import { useTranslation } from '@/core/translation'
import {
  fetchEntityMeta,
  templateFieldsToTokens,
  tokensToTemplateFields,
  updateEntityMeta,
  type EntityAccountability,
} from '@/core/graphql/entityMetaApi'
import { clampSensitivity, sensitivityOptions } from '@/core/fieldSensitivity'
import { isUsersAssetCollection } from '@/core/usersField'
import CrmIconPicker from '@/core/ui-kit/CrmIconPicker.vue'
import { clearMetadataCache } from '@/modules/entities/services/collectionSchema'
import SetupUniqueGroupsPanel from './SetupUniqueGroupsPanel.vue'

function hintTooltip(value: string) {
  return { value, class: 'property-hint-tooltip' }
}

const props = defineProps<{
  collection: string
}>()

const { t } = useTranslation()
const toast = useToast()
const confirm = useConfirm()

const loading = ref(false)
const saving = ref(false)
/** Last persisted share flag — used to confirm enable/disable before save. */
const persistedShareAcrossRegions = ref(false)

/** Select cannot use null as option-value (treated as cleared). Map null ↔ 'none'. */
type AccountabilityUi = 'all' | 'activity' | 'none'

const form = reactive({
  apiName: '',
  label: '',
  note: '',
  icon: '',
  displayFields: [] as string[],
  internal: false,
  accountability: 'all' as AccountabilityUi,
  defaultFieldSensitivity: 0,
  /** Maps to backend_config.rowLevelSecurity = "owner" | null. */
  ownerRowSecurity: false,
  /** Maps to backend_config.inheritOwnerFrom (M2O field api_name). */
  inheritOwnerFrom: null as string | null,
  /** Maps to backend_config.rowLevelReadAlsoIf. */
  rowLevelReadAlsoIf: [] as string[],
  /** Maps to backend_config.rowLevelReadAlsoIfSameRole. */
  rowLevelReadAlsoIfSameRole: false,
  /** Maps to backend_config.rowLevelReadAlsoIfSameTeam. */
  rowLevelReadAlsoIfSameTeam: false,
  /** Maps to backend_config.rowLevelFilterByUserRegion. */
  rowLevelFilterByUserRegion: false,
  /** Maps to backend_config.shareAcrossRegions — omit system region_id. */
  shareAcrossRegions: false,
})

const fieldOptions = ref<Array<{ label: string; value: string }>>([])
const m2oFieldOptions = ref<Array<{ label: string; value: string }>>([])
const readAlsoIfFieldOptions = ref<Array<{ label: string; value: string }>>([])
const inheritOwnerOptions = computed(() => [
  {
    label: t(
      'setup.entityParameters.inheritOwnerFromNone',
      'None (creator owns the row)',
    ),
    value: '',
  },
  ...m2oFieldOptions.value,
])
const defaultSensitivitySelectOptions = computed(() => sensitivityOptions())

const accountabilityOptions = computed(() => [
  {
    label: t(
      'setup.entityParameters.accountabilityAll',
      'Track Activity & Revisions',
    ),
    value: 'all',
  },
  {
    label: t('setup.entityParameters.accountabilityActivity', 'Track Activity'),
    value: 'activity',
  },
  {
    label: t('setup.entityParameters.accountabilityNone', 'Do Not Track'),
    value: 'none',
  },
])

function toAccountabilityUi(value: EntityAccountability): AccountabilityUi {
  return value === null ? 'none' : value
}

function fromAccountabilityUi(value: AccountabilityUi): EntityAccountability {
  return value === 'none' ? null : value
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
  if (!props.collection) return
  loading.value = true
  try {
    const data = await fetchEntityMeta(props.collection)
    form.apiName = data.apiName
    form.label = data.label
    form.note = data.note ?? ''
    form.icon = data.icon ?? ''
    form.displayFields = tokensToTemplateFields(data.displayTemplate)
    form.internal = data.internal
    form.accountability = toAccountabilityUi(data.accountability)
    form.defaultFieldSensitivity = clampSensitivity(data.defaultFieldSensitivity)
    form.ownerRowSecurity = data.rowLevelSecurity === 'owner'
    form.inheritOwnerFrom = data.inheritOwnerFrom
    form.rowLevelReadAlsoIfSameRole = Boolean(data.rowLevelReadAlsoIfSameRole)
    form.rowLevelReadAlsoIfSameTeam = Boolean(data.rowLevelReadAlsoIfSameTeam)
    form.rowLevelFilterByUserRegion = Boolean(data.rowLevelFilterByUserRegion)
    form.shareAcrossRegions = Boolean(data.shareAcrossRegions)
    persistedShareAcrossRegions.value = Boolean(data.shareAcrossRegions)
    fieldOptions.value = data.fields
      .filter((f) => f.apiName !== 'id' && f.type.toUpperCase() !== 'ALIAS')
      .map((f) => ({
        label: `${f.label} (${f.apiName})`,
        value: f.apiName,
      }))
    m2oFieldOptions.value = data.fields
      .filter(
        (f) =>
          f.apiName !== 'id' &&
          String(f.relationKind || '')
            .toUpperCase()
            .includes('M2O'),
      )
      .map((f) => ({
        label: `${f.label} (${f.apiName})`,
        value: f.apiName,
      }))
    const excludedShare = new Set(['id', 'owner_id', 'user_created', 'user_updated'])
    // readAlsoIf compares field value to me.id — only users M2O fields are valid.
    readAlsoIfFieldOptions.value = data.fields
      .filter((f) => {
        const api = String(f.apiName || '').trim()
        if (!api || excludedShare.has(api)) return false
        const kind = String(f.relationKind || '').toUpperCase()
        if (!kind.includes('M2O')) return false
        return isUsersAssetCollection(String(f.relatedEntityApiName || '').trim())
      })
      .map((f) => ({
        label: `${f.label} (${f.apiName})`,
        value: f.apiName,
      }))
    const allowedShare = new Set(readAlsoIfFieldOptions.value.map((o) => o.value))
    form.rowLevelReadAlsoIf = data.rowLevelReadAlsoIf.filter((field) =>
      allowedShare.has(field),
    )
  } catch (err) {
    showError(
      err,
      t('setup.entityParameters.loadError', 'Failed to load entity parameters'),
    )
  } finally {
    loading.value = false
  }
}

function shareAcrossRegionsConfirmMessage(enabling: boolean): string {
  const api = String(props.collection || form.apiName || '')
    .trim()
    .toLowerCase()
  const sensitive =
    api === 'patient' || api === 'appointment' || api === 'visit'
  if (enabling) {
    return sensitive
      ? t(
          'setup.entityParameters.shareAcrossRegionsEnableSensitiveConfirm',
          'Share between regions removes Region isolation for {object}. Every site will see the same rows (subject to object permissions and Owner row security). Do not enable this on Patient or Appointment data unless you intentionally want cross-site visibility. Continue?',
          { object: api || 'this object' },
        )
      : t(
          'setup.entityParameters.shareAcrossRegionsEnableConfirm',
          'Share between regions removes Region isolation for {object}. Existing per-region rows become visible in every site (subject to object permissions and Owner row security). Continue?',
          { object: api || 'this object' },
        )
  }
  return t(
    'setup.entityParameters.shareAcrossRegionsDisableConfirm',
    'Turning Share between regions off restores the Region field. Rows with no Region (created while shared) are stamped to the Default region so scoped users can see them again. Continue?',
  )
}

function requestSave(): void {
  const enabling =
    form.shareAcrossRegions && !persistedShareAcrossRegions.value
  const disabling =
    !form.shareAcrossRegions && persistedShareAcrossRegions.value
  if (!enabling && !disabling) {
    void doSave()
    return
  }
  confirm.require({
    header: t(
      'setup.entityParameters.shareAcrossRegionsConfirmHeader',
      'Share between regions',
    ),
    message: shareAcrossRegionsConfirmMessage(enabling),
    icon: 'pi pi-exclamation-triangle',
    acceptLabel: t('common.continue', 'Continue'),
    rejectLabel: t('common.cancel', 'Cancel'),
    accept: () => {
      void doSave()
    },
  })
}

async function doSave(): Promise<void> {
  saving.value = true
  try {
    await updateEntityMeta(props.collection, {
      label: form.label.trim() || form.apiName,
      note: form.note.trim() || null,
      icon: form.icon.trim() || null,
      displayTemplate: templateFieldsToTokens(form.displayFields) || null,
      internal: form.internal,
      accountability: fromAccountabilityUi(form.accountability),
      defaultFieldSensitivity: clampSensitivity(form.defaultFieldSensitivity),
      rowLevelSecurity: form.ownerRowSecurity ? 'owner' : null,
      inheritOwnerFrom: form.ownerRowSecurity
        ? form.inheritOwnerFrom?.trim() || null
        : null,
      rowLevelReadAlsoIf: form.ownerRowSecurity
        ? [...form.rowLevelReadAlsoIf]
        : [],
      rowLevelReadAlsoIfSameRole: form.ownerRowSecurity
        ? form.rowLevelReadAlsoIfSameRole
        : false,
      rowLevelReadAlsoIfSameTeam: form.ownerRowSecurity
        ? form.rowLevelReadAlsoIfSameTeam
        : false,
      rowLevelFilterByUserRegion: form.ownerRowSecurity
        ? form.rowLevelFilterByUserRegion
        : false,
      shareAcrossRegions: form.shareAcrossRegions,
    })
    clearMetadataCache()
    toast.add({
      severity: 'success',
      summary: t('setup.entityParameters.saved', 'Entity parameters saved'),
      life: 3500,
    })
    await load()
  } catch (err) {
    showError(
      err,
      t('setup.entityParameters.saveError', 'Failed to save entity parameters'),
    )
  } finally {
    saving.value = false
  }
}

watch(
  () => props.collection,
  () => {
    void load()
  },
)

watch(
  () => form.ownerRowSecurity,
  (enabled) => {
    if (!enabled) {
      form.rowLevelReadAlsoIf = []
      form.rowLevelReadAlsoIfSameRole = false
      form.rowLevelReadAlsoIfSameTeam = false
      form.rowLevelFilterByUserRegion = false
      form.inheritOwnerFrom = null
    }
  },
)

onMounted(() => {
  void load()
})
</script>

<template>
  <section class="setup-entity-parameters">
    <div class="setup-panel-header">
      <div>
        <h3 class="m-0">
          {{ t('setup.entityParameters.title', 'Entity parameters') }}
        </h3>
        <p class="setup-panel-header__meta">
          {{
            t(
              'setup.entityParameters.hint',
              'Object-level settings: note, icon, display template, visibility, activity tracking, and duplication rules.',
            )
          }}
        </p>
      </div>
      <Button
        :label="t('common.save', 'Save')"
        icon="pi pi-check"
        :loading="saving"
        :disabled="loading"
        @click="requestSave"
      />
    </div>

    <div
      v-if="loading"
      class="setup-entity-parameters__loading"
    >
      <ProgressSpinner style="width: 2rem; height: 2rem" />
    </div>

    <div
      v-else
      class="setup-entity-parameters__form flex flex-col gap-3"
    >
      <div class="flex flex-col gap-1">
        <label>{{ t('setup.entityParameters.collection', 'Collection') }}</label>
        <InputText
          :model-value="form.apiName"
          class="w-full"
          disabled
        />
      </div>

      <div class="flex flex-col gap-1">
        <label>{{ t('setup.entityParameters.label', 'Label') }}</label>
        <InputText
          v-model="form.label"
          class="w-full"
          autocomplete="off"
        />
      </div>

      <div class="flex flex-col gap-1">
        <label>{{ t('setup.entityParameters.note', 'Note') }}</label>
        <Textarea
          v-model="form.note"
          class="w-full"
          rows="3"
          auto-resize
          :placeholder="
            t(
              'setup.entityParameters.notePlaceholder',
              'A description of this collection…',
            )
          "
        />
      </div>

      <div class="flex flex-col gap-1">
        <label class="inline-flex items-center gap-1">
          {{ t('setup.entityParameters.icon', 'Icon') }}
          <button
            type="button"
            class="setup-entity-parameters__hint"
            v-tooltip.bottom="
              hintTooltip(
                t(
                  'setup.entityParameters.iconHint',
                  'Pick a PrimeIcon from the list (same icons used in navigation and menus).',
                ),
              )
            "
            :aria-label="t('common.moreInfo', 'More information')"
          />
        </label>
        <CrmIconPicker v-model="form.icon" />
      </div>

      <div class="flex flex-col gap-1">
        <label>
          {{ t('setup.entityParameters.displayTemplate', 'Display Template') }}
        </label>
        <MultiSelect
          v-model="form.displayFields"
          :options="fieldOptions"
          option-label="label"
          option-value="value"
          display="chip"
          filter
          class="w-full"
          :placeholder="
            t(
              'setup.entityParameters.displayTemplatePlaceholder',
              'Select fields…',
            )
          "
        />
        <small class="text-muted-color">
          {{
            t(
              'setup.entityParameters.displayTemplateHint',
              'Used for record titles and relation labels. Order matches chip order.',
            )
          }}
        </small>
      </div>

      <div class="flex items-center gap-2">
        <Checkbox
          v-model="form.internal"
          binary
          input-id="entity-internal"
        />
        <label for="entity-internal">
          {{ t('setup.entityParameters.internal', 'Internal') }}
        </label>
      </div>
      <small class="text-muted-color -mt-1">
        {{
          t(
            'setup.entityParameters.internalHint',
            'Internal objects are hidden from collection pickers and from Object Manager unless Show internal is on.',
          )
        }}
      </small>

      <div class="flex flex-col gap-1">
        <label>
          {{
            t(
              'setup.entityParameters.accountability',
              'Activity & Revision Tracking',
            )
          }}
        </label>
        <Select
          v-model="form.accountability"
          :options="accountabilityOptions"
          option-label="label"
          option-value="value"
          class="w-full"
        />
      </div>

      <div class="flex flex-col gap-1">
        <label class="inline-flex items-center gap-1">
          {{
            t(
              'setup.entityParameters.defaultFieldSensitivity',
              'Default field security level',
            )
          }}
          <button
            type="button"
            class="setup-entity-parameters__hint"
            v-tooltip.bottom="
              hintTooltip(
                t(
                  'setup.entityParameters.defaultFieldSensitivityHint',
                  'Applied to new fields when Field security level is left at the default. Existing fields are unchanged. Domain packs can set backendConfig.defaultFieldSensitivity the same way. Roles still need Sensitive read / edit grants to see marked fields.',
                ),
              )
            "
          >
            i
          </button>
        </label>
        <Select
          v-model="form.defaultFieldSensitivity"
          :options="defaultSensitivitySelectOptions"
          option-label="label"
          option-value="value"
          class="w-full"
        />
      </div>

      <div class="flex flex-col gap-1">
        <div class="flex align-items-center justify-content-between gap-2">
          <label class="inline-flex items-center gap-1 m-0">
            {{
              t(
                'setup.entityParameters.shareAcrossRegions',
                'Share between regions',
              )
            }}
            <button
              type="button"
              class="setup-entity-parameters__hint"
              v-tooltip.bottom="
                hintTooltip(
                  t(
                    'setup.entityParameters.shareAcrossRegionsHint',
                    'When on, this object has no Region field: rows are visible in every site (subject to object permissions and Owner row security). When off, system Region is stamped and filtered from each user’s home region. Enabling merges cross-site visibility (avoid on Patient / Appointment unless intentional). Disabling restores Region and backfills NULL region rows to Default. Change is config-audited; packs/snapshots may set backendConfig.shareAcrossRegions too.',
                  ),
                )
              "
              :aria-label="t('common.moreInfo', 'More information')"
            >
              i
            </button>
          </label>
          <ToggleSwitch v-model="form.shareAcrossRegions" />
        </div>
      </div>

      <div class="flex flex-col gap-1">
        <div class="flex align-items-center justify-content-between gap-2">
          <label class="inline-flex items-center gap-1 m-0">
            {{
              t(
                'setup.entityParameters.ownerRowSecurity',
                'Owner row security',
              )
            }}
            <button
              type="button"
              class="setup-entity-parameters__hint"
              v-tooltip.bottom="
                hintTooltip(
                  t(
                    'setup.entityParameters.ownerRowSecurityHint',
                    'When on, non-admin users can only list, open, edit, and delete records they own (Owner / owner_id). Created By stays an audit stamp. Admins still see all rows. Manual sharing and team hierarchy are not included yet.',
                  ),
                )
              "
              :aria-label="t('common.moreInfo', 'More information')"
            >
              i
            </button>
          </label>
          <ToggleSwitch v-model="form.ownerRowSecurity" />
        </div>
      </div>

      <div
        v-if="form.ownerRowSecurity"
        class="flex flex-col gap-1"
      >
        <label class="inline-flex items-center gap-1">
          {{
            t(
              'setup.entityParameters.inheritOwnerFrom',
              'Inherit owner from parent',
            )
          }}
          <button
            type="button"
            class="setup-entity-parameters__hint"
            v-tooltip.bottom="
              hintTooltip(
                t(
                  'setup.entityParameters.inheritOwnerFromHint',
                  'When set, new rows copy Owner (owner_id) from the related parent (master-detail style). Changing the parent’s owner also updates existing children. Created By stays the creating user. Use for child objects such as opportunity items under an opportunity.',
                ),
              )
            "
            :aria-label="t('common.moreInfo', 'More information')"
          >
            i
          </button>
        </label>
        <Select
          :model-value="form.inheritOwnerFrom ?? ''"
          :options="inheritOwnerOptions"
          option-label="label"
          option-value="value"
          class="w-full"
          @update:model-value="
            (v: string | null) => {
              form.inheritOwnerFrom = v && String(v).trim() ? String(v) : null
            }
          "
        />
      </div>

      <div
        v-if="form.ownerRowSecurity"
        class="flex flex-col gap-1"
      >
        <label class="inline-flex items-center gap-1">
          {{
            t(
              'setup.entityParameters.rowLevelReadAlsoIf',
              'Also grant read if',
            )
          }}
          <button
            type="button"
            class="setup-entity-parameters__hint"
            v-tooltip.bottom="
              hintTooltip(
                t(
                  'setup.entityParameters.rowLevelReadAlsoIfHint',
                  'Users matching any selected field (for example To user) can read the row in addition to the owner. Update and delete stay owner-only. Typical use: Message inbox.',
                ),
              )
            "
            :aria-label="t('common.moreInfo', 'More information')"
          >
            i
          </button>
        </label>
        <MultiSelect
          v-model="form.rowLevelReadAlsoIf"
          :options="readAlsoIfFieldOptions"
          option-label="label"
          option-value="value"
          display="chip"
          filter
          :show-toggle-all="false"
          class="w-full"
          :placeholder="
            t(
              'setup.entityParameters.rowLevelReadAlsoIfPlaceholder',
              'Select user fields…',
            )
          "
          :empty-message="
            t(
              'setup.entityParameters.rowLevelReadAlsoIfEmpty',
              'No M2O or UUID fields available for read-share.',
            )
          "
        />
      </div>

      <div
        v-if="form.ownerRowSecurity"
        class="flex flex-col gap-1"
      >
        <div class="flex align-items-center justify-content-between gap-2">
          <label class="inline-flex items-center gap-1 m-0">
            {{
              t(
                'setup.entityParameters.rowLevelReadAlsoIfSameRole',
                'Also grant read if same role as owner',
              )
            }}
            <button
              type="button"
              class="setup-entity-parameters__hint"
              v-tooltip.bottom="
                hintTooltip(
                  t(
                    'setup.entityParameters.rowLevelReadAlsoIfSameRoleHint',
                    'When on, every user with the same Role as the record Owner can read the row (list and open). Update and delete stay owner-only. Coarser than a future Teams object — e.g. all Sales Reps see each other’s rows on this object.',
                  ),
                )
              "
              :aria-label="t('common.moreInfo', 'More information')"
            >
              i
            </button>
          </label>
          <ToggleSwitch v-model="form.rowLevelReadAlsoIfSameRole" />
        </div>
      </div>

      <div
        v-if="form.ownerRowSecurity"
        class="flex flex-col gap-1"
      >
        <div class="flex align-items-center justify-content-between gap-2">
          <label class="inline-flex items-center gap-1 m-0">
            {{
              t(
                'setup.entityParameters.rowLevelReadAlsoIfSameTeam',
                'Also grant read if same team as owner',
              )
            }}
            <button
              type="button"
              class="setup-entity-parameters__hint"
              v-tooltip.bottom="
                hintTooltip(
                  t(
                    'setup.entityParameters.rowLevelReadAlsoIfSameTeamHint',
                    'When on, teammates of the record Owner (Setup → Teams) can read the row. Update and delete stay owner-only. Additive with same-role peer read.',
                  ),
                )
              "
              :aria-label="t('common.moreInfo', 'More information')"
            >
              i
            </button>
          </label>
          <ToggleSwitch v-model="form.rowLevelReadAlsoIfSameTeam" />
        </div>
      </div>

      <div
        v-if="form.ownerRowSecurity"
        class="flex flex-col gap-1"
      >
        <div class="flex align-items-center justify-content-between gap-2">
          <label class="inline-flex items-center gap-1 m-0">
            {{
              t(
                'setup.entityParameters.rowLevelFilterByUserRegion',
                'Filter by user region (legacy)',
              )
            }}
            <button
              type="button"
              class="setup-entity-parameters__hint"
              v-tooltip.bottom="
                hintTooltip(
                  t(
                    'setup.entityParameters.rowLevelFilterByUserRegionHint',
                    'Ignored at runtime. Region stamp/filter applies whenever this object has the system Region field, from verified home region / Access all regions (fail closed; independent of Owner RLS). Kept for pack import/export only.',
                  ),
                )
              "
              :aria-label="t('common.moreInfo', 'More information')"
            >
              i
            </button>
          </label>
          <ToggleSwitch v-model="form.rowLevelFilterByUserRegion" />
        </div>
      </div>
    </div>

    <Divider />

    <SetupUniqueGroupsPanel :collection="collection" />
  </section>
</template>

<style scoped>
.setup-entity-parameters__loading {
  display: flex;
  justify-content: center;
  padding: 1rem;
}

.setup-entity-parameters__form {
  max-width: 40rem;
}

.setup-entity-parameters__hint {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0.95rem;
  height: 0.95rem;
  margin: 0;
  padding: 0;
  border: 1px solid var(--app-border, var(--p-content-border-color, #e2e8f0));
  border-radius: 50%;
  background: transparent;
  color: var(--app-text-muted, var(--p-text-muted-color, #64748b));
  font-size: 0.58rem;
  font-style: italic;
  font-weight: 600;
  line-height: 1;
  cursor: help;
}

.setup-entity-parameters__hint::before {
  content: 'i';
}

:global(.property-hint-tooltip),
:global(.property-hint-tooltip .p-tooltip-text) {
  max-width: 16rem;
  white-space: normal;
  line-height: 1.4;
}
</style>
