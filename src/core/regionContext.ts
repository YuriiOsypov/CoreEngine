export const REGION_CONTEXT_STORAGE_KEY = 'crm_current_region'
export const REGION_CONTEXT_LABEL_STORAGE_KEY = 'crm_current_region_label'
export const REGION_CONTEXT_HEADER = 'X-Region-Id'

export function getCurrentRegionId(): string | undefined {
  if (typeof sessionStorage === 'undefined') return undefined
  const raw = sessionStorage.getItem(REGION_CONTEXT_STORAGE_KEY)
  const trimmed = raw?.trim()
  return trimmed || undefined
}

export function setCurrentRegionId(regionId: string | null, label?: string): void {
  if (typeof sessionStorage === 'undefined') return
  if (!regionId?.trim()) {
    clearCurrentRegion()
    return
  }
  sessionStorage.setItem(REGION_CONTEXT_STORAGE_KEY, regionId.trim())
  if (label?.trim()) {
    sessionStorage.setItem(REGION_CONTEXT_LABEL_STORAGE_KEY, label.trim())
  }
}

export function clearCurrentRegion(): void {
  if (typeof sessionStorage === 'undefined') return
  sessionStorage.removeItem(REGION_CONTEXT_STORAGE_KEY)
  sessionStorage.removeItem(REGION_CONTEXT_LABEL_STORAGE_KEY)
}

export function getCurrentRegionLabel(): string {
  if (typeof sessionStorage === 'undefined') return ''
  return sessionStorage.getItem(REGION_CONTEXT_LABEL_STORAGE_KEY) ?? ''
}

export function regionContextRequestHeaders(): Record<string, string> {
  const id = getCurrentRegionId()
  return id ? { [REGION_CONTEXT_HEADER]: id } : {}
}
