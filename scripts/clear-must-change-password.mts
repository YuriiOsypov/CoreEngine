/**
 * Clear must_change_password for an email (default admin@example.com).
 * Honors DATABASE_URL / POSTGRES_DB from the environment after dotenv load.
 */
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(resolve(repoRoot, 'crm-bff/package.json'))
const { config: loadEnv } = require('dotenv') as typeof import('dotenv')
const pg = require('pg') as typeof import('pg')

loadEnv({ path: resolve(repoRoot, '.env') })
loadEnv({
  path: resolve(repoRoot, 'supabase/.env'),
  override: process.env.RUNNING_IN_DOCKER !== '1',
})

const email = (process.argv[2] || 'admin@example.com').trim()
const dbFlagIdx = process.argv.indexOf('--db')
const dbFlag =
  dbFlagIdx >= 0 ? String(process.argv[dbFlagIdx + 1] || '').trim() : ''
const host = process.env.POSTGRES_HOST || 'localhost'
const port = Number(process.env.POSTGRES_PORT || 5434)
const user =
  process.env.POSTGRES_BOOTSTRAP_USER || process.env.POSTGRES_USER || 'postgres'
const password =
  process.env.POSTGRES_BOOTSTRAP_PASSWORD ||
  process.env.POSTGRES_PASSWORD ||
  '1'
const database =
  dbFlag ||
  process.env.TARGET_POSTGRES_DB ||
  process.env.POSTGRES_DB ||
  (process.env.DATABASE_URL
    ? new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '')
    : 'kernel')

const connectionString =
  process.env.DATABASE_URL ||
  `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`

const client = new pg.Client({ connectionString })
await client.connect()
const result = await client.query(
  `UPDATE public.app_user_credentials c
   SET must_change_password = false, updated_at = now()
   FROM public.app_users u
   WHERE c.user_id = u.id AND lower(u.email) = lower($1)`,
  [email],
)
console.log(
  `cleared must_change_password for ${email} on ${database} (rows=${result.rowCount})`,
)
await client.end()
