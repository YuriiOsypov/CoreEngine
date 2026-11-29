/**
 * Create empty Postgres database kernel_sandbox (same host/role as supabase/.env).
 * Usage: npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./scripts/ensure-sandbox-db.mts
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

const host = process.env.POSTGRES_HOST || 'localhost'
const port = Number(process.env.POSTGRES_PORT || 5434)
const password =
  process.env.POSTGRES_BOOTSTRAP_PASSWORD ||
  process.env.POSTGRES_PASSWORD ||
  '1'
const appUser =
  process.env.POSTGRES_BOOTSTRAP_USER || process.env.POSTGRES_USER || 'postgres'
const sandboxDb = (process.env.SANDBOX_POSTGRES_DB || 'kernel_sandbox').trim()
if (!/^[a-z][a-z0-9_]*$/.test(sandboxDb)) {
  throw new Error(`Invalid SANDBOX_POSTGRES_DB: ${sandboxDb}`)
}

async function connectAs(user: string) {
  const client = new pg.Client({ host, port, user, password, database: 'postgres' })
  await client.connect()
  return client
}

// Prefer a role with CREATEDB (often `postgres`); fall back to app role.
let admin: import('pg').Client | null = null
for (const user of ['postgres', appUser]) {
  try {
    admin = await connectAs(user)
    console.log(`Connected as ${user} to ${host}:${port}`)
    break
  } catch (error) {
    console.log(
      `Skip ${user}:`,
      error instanceof Error ? error.message : error,
    )
  }
}
if (!admin) throw new Error('Could not connect to Postgres to create sandbox DB')

const existing = await admin.query<{ datname: string }>(
  'select datname from pg_database where datname = $1',
  [sandboxDb],
)
if (existing.rowCount) {
  console.log(`Database ${sandboxDb} already exists on ${host}:${port}`)
} else {
  await admin.query(`CREATE DATABASE "${sandboxDb}" OWNER "${appUser}"`)
  console.log(`Created database ${sandboxDb} owned by ${appUser}`)
}
await admin.end()
