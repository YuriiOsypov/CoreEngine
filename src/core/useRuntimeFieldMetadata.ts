import { reactive } from 'vue'
import type { LayoutFieldMetadata } from '@/interfaces'
import { fetchFieldRuntimeMetadata } from '@/modules/entities/services/collectionSchema'
import { isFilesAssetCollection } from '@/core/filesField'
import {
  isAutoCompleteField,
  isDataTableField,
  isFilesField,
  isM2MMultiSelectField,
  isRegisteredCustomBlock,
  isRelationPickerField,
  isSchedulerField,
} from '@/core/fieldHelpers'

export function useRuntimeFieldMetadata(entity: () => string) {
  const runtimeFieldProps = reactive<Record<string, Record<string, unknown>>>({})
  const runtimeRequired = reactive<Record<string, boolean>>({})
  const runtimeReadonly = reactive<Record<string, boolean>>({})
  const runtimeServerOwned = reactive<Record<string, boolean>>({})
  const runtimeFormula = reactive<Record<string, string>>({})
  const metadataKeys = reactive<Record<string, string>>({})
  const metadataRequests = new Set<string>()

  async function sync(
    fields: LayoutFieldMetadata[],
    onAutoComplete?: (field: LayoutFieldMetadata, template: string | undefined) => Promise<void>,
  ): Promise<void> {
    const fieldKeys = new Set(fields.map((f) => f.field))

    for (const key of Object.keys(runtimeFieldProps)) {
      if (!fieldKeys.has(key)) {
        delete runtimeFieldProps[key]
        delete runtimeRequired[key]
        delete runtimeReadonly[key]
        delete runtimeServerOwned[key]
        delete runtimeFormula[key]
        delete metadataKeys[key]
      }
    }

    // File Preview uses ad-hoc layout fields on the platform `files` asset table.
    // Those columns are not CRM registry fields — skip registry metadata entirely.
    if (isFilesAssetCollection(entity())) {
      return
    }

    for (const field of fields) {
      if (
        isDataTableField(field) ||
        isSchedulerField(field) ||
        isFilesField(field) ||
        isRegisteredCustomBlock(field)
      ) {
        continue
      }

      const cacheKey = `${entity()}.${field.field}.${field.component}`
      if (metadataKeys[field.field] === cacheKey) continue
      if (metadataRequests.has(cacheKey)) continue

      metadataKeys[field.field] = cacheKey
      metadataRequests.add(cacheKey)

      try {
        const metadata = await fetchFieldRuntimeMetadata(entity(), field.field, field.component)
        runtimeFieldProps[field.field] = metadata.props
        runtimeRequired[field.field] = metadata.required
        runtimeReadonly[field.field] = metadata.readonly
        runtimeServerOwned[field.field] = metadata.serverOwned
        const formula = metadata.formula ?? metadata.template
        if (formula) {
          runtimeFormula[field.field] = formula
        } else {
          delete runtimeFormula[field.field]
        }
        if (
          isAutoCompleteField(field) ||
          isRelationPickerField(field) ||
          isM2MMultiSelectField(field)
        ) {
          await onAutoComplete?.(field, metadata.template)
        }
      } catch (err) {
        // Layout fields that are not (yet) in the registry — keep layout defaults.
        delete metadataKeys[field.field]
        if (import.meta.env.DEV) {
          console.debug(
            `[useRuntimeFieldMetadata] skip ${cacheKey}:`,
            err instanceof Error ? err.message : err,
          )
        }
      } finally {
        metadataRequests.delete(cacheKey)
      }
    }
  }

  return {
    runtimeFieldProps,
    runtimeRequired,
    runtimeReadonly,
    runtimeServerOwned,
    runtimeFormula,
    sync,
  }
}
