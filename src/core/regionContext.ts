/**
 * Region identity is DB-sourced on the BFF (app_users.region_id /
 * access_all_regions). The client must never send a region header.
 */

export const REGION_CONTEXT_STORAGE_KEY = 'crm_current_region'
export const REGION_CONTEXT_LABEL_STORAGE_KEY = 'crm_current_region_label'

/** Clear legacy session keys from the removed X-Region-Id switcher. */
export function clearCurrentRegion(): void {
  if (typeof sessionStorage === 'undefined') return
  sessionStorage.removeItem(REGION_CONTEXT_STORAGE_KEY)
  sessionStorage.removeItem(REGION_CONTEXT_LABEL_STORAGE_KEY)
}
