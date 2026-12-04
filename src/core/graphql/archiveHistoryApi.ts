import { getAccessToken } from '@/core/auth/session'
import { rolePreviewRequestHeaders } from '@/core/rolePreview'
import { bffBaseUrl } from '@/core/graphql/filesProxy'

export interface ArchiveHistoryListItem {
  entity: string
  recordId: string
  locationId: string
  clientId: string | null
  orderDate: string | null
  ownerId: string | null
  version: number
  archivedAt: string | null
  record: Record<string, unknown>
}

export interface ArchiveHistoryDetail {
  entity: string
  recordId: string
  locationId: string
  version: number
  payload: Record<string, unknown>
}

async function archiveFetch<T>(path: string): Promise<T> {
  const token = await getAccessToken()
  const response = await fetch(`${bffBaseUrl()}${path}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...rolePreviewRequestHeaders(),
    },
    credentials: 'include',
  })
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: string })
    | { error?: string }
    | null
  if (!response.ok) {
    throw new Error(
      (payload && typeof payload === 'object' && 'error' in payload
        ? payload.error
        : null) || `Archive HTTP ${response.status}`,
    )
  }
  return payload as T
}

export interface ArchiveCatalogEntity {
  apiName: string
  label: string
  partyField: string | null
  partyEntity: string | null
}

export async function fetchArchiveCatalog(options?: {
  partyEntity?: string
}): Promise<ArchiveCatalogEntity[]> {
  const params = new URLSearchParams()
  if (options?.partyEntity) params.set('partyEntity', options.partyEntity)
  const qs = params.toString()
  const data = await archiveFetch<{ entities?: ArchiveCatalogEntity[] }>(
    `/api/v1/archive/catalog${qs ? `?${qs}` : ''}`,
  )
  return Array.isArray(data.entities) ? data.entities : []
}

export async function fetchArchiveHistory(options: {
  entity: string
  clientId: string
  limit?: number
}): Promise<ArchiveHistoryListItem[]> {
  const params = new URLSearchParams()
  params.set('entity', options.entity)
  params.set('clientId', options.clientId)
  if (options.limit) params.set('limit', String(options.limit))
  const data = await archiveFetch<{ records?: ArchiveHistoryListItem[] }>(
    `/api/v1/archive/records?${params}`,
  )
  return Array.isArray(data.records) ? data.records : []
}

export async function fetchArchiveRecord(options: {
  entity: string
  recordId: string
}): Promise<ArchiveHistoryDetail> {
  return archiveFetch<ArchiveHistoryDetail>(
    `/api/v1/archive/records/${encodeURIComponent(options.entity)}/${encodeURIComponent(options.recordId)}`,
  )
}
