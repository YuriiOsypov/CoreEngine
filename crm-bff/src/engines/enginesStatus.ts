/**
 * Admin catalog status for optional sibling Engines (Setup → Engines).
 * Never includes secrets (booking API key, JWTs).
 */
import { query } from '../db/pool.js'
import { appEnvironment, type AppEnvironment } from '../snapshot/environment.js'

export type EnginesStatus = {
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
    appEnvironment: AppEnvironment
  }
}

export function scheduleEngineStatus(
  env: NodeJS.ProcessEnv = process.env,
): EnginesStatus['schedule'] {
  const bookingApiKeyConfigured = Boolean(String(env.BOOKING_API_KEY || '').trim())
  const bookingServiceUserConfigured = Boolean(
    String(env.BOOKING_SERVICE_USER_ID || '').trim(),
  )
  return {
    bookingConfigured:
      bookingApiKeyConfigured && bookingServiceUserConfigured,
    bookingApiKeyConfigured,
    bookingServiceUserConfigured,
  }
}

export async function listArchiveEnabledEntities(): Promise<
  EnginesStatus['archive']['enabledEntities']
> {
  const rows = await query(
    `SELECT api_name, label
     FROM public.entities
     WHERE deleted_at IS NULL
       AND COALESCE((backend_config->'archive'->>'enabled')::boolean, false) = true
     ORDER BY api_name ASC`,
  )
  return rows.map((row) => ({
    apiName: String(row.api_name),
    label: String(row.label ?? row.api_name),
  }))
}

export async function buildEnginesStatus(
  env: NodeJS.ProcessEnv = process.env,
): Promise<EnginesStatus> {
  const enabledEntities = await listArchiveEnabledEntities()
  return {
    schedule: scheduleEngineStatus(env),
    archive: {
      enabledEntityCount: enabledEntities.length,
      enabledEntities,
    },
    environment: {
      appEnvironment: appEnvironment(env),
    },
  }
}
