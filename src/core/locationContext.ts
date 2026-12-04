/**
 * Location identity is DB-sourced on the BFF (app_users.location_id /
 * access_all_locations). The client must never send a location header.
 */

export const LOCATION_CONTEXT_STORAGE_KEY = 'crm_current_location'
export const LOCATION_CONTEXT_LABEL_STORAGE_KEY = 'crm_current_location_label'

/** Legacy session keys from the removed X-Region-Id / region switcher. */
const LEGACY_REGION_CONTEXT_STORAGE_KEY = 'crm_current_region'
const LEGACY_REGION_CONTEXT_LABEL_STORAGE_KEY = 'crm_current_region_label'

/** Clear legacy session keys from the removed request-header switcher. */
export function clearCurrentLocation(): void {
  if (typeof sessionStorage === 'undefined') return
  sessionStorage.removeItem(LOCATION_CONTEXT_STORAGE_KEY)
  sessionStorage.removeItem(LOCATION_CONTEXT_LABEL_STORAGE_KEY)
  sessionStorage.removeItem(LEGACY_REGION_CONTEXT_STORAGE_KEY)
  sessionStorage.removeItem(LEGACY_REGION_CONTEXT_LABEL_STORAGE_KEY)
}

/** @deprecated use clearCurrentLocation */
export const clearCurrentRegion = clearCurrentLocation
