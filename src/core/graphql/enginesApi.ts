import { getAccessToken } from '@/core/auth/session'
import { bffBaseUrl } from './filesProxy'

export type EnginesStatusDto = {
  schedule: {
    bookingConfigured: boolean
    bookingApiKeyConfigured: boolean
    bookingServiceUserConfigured: boolean
  }
  archive: {
    enabledEntityCount: number
    enabledEntities: Array<{ apiName: string; label: string }>
  }
  environment: {
    appEnvironment: 'sandbox' | 'production'
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken()
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

async function parseError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as
    | { error?: string }
    | null
  const message =
    body && typeof body === 'object' && typeof body.error === 'string'
      ? body.error.trim()
      : ''
  return message || `HTTP ${response.status}`
}

export async function fetchEnginesStatus(): Promise<EnginesStatusDto> {
  const response = await fetch(`${bffBaseUrl()}/api/v1/engines`, {
    method: 'GET',
    headers: await authHeaders(),
    credentials: 'include',
  })
  if (!response.ok) throw new Error(await parseError(response))
  return (await response.json()) as EnginesStatusDto
}
