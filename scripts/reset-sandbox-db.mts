/**
 * Drop + recreate kernel_sandbox (empty).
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

const admin = new pg.Client({
  host,
  port,
  user: 'postgres',
  password,
  database: 'postgres',
})
await admin.connect()
await admin.query(
  `
  SELECT pg_terminate_backend(pid)
  FROM pg_stat_activity
  WHERE datname = $1 AND pid <> pg_backend_pid()
  `,
  [sandboxDb],
)
await admin.query(`DROP DATABASE IF EXISTS "${sandboxDb}"`)
await admin.query(`CREATE DATABASE "${sandboxDb}" OWNER "${appUser}"`)
console.log(`Reset database ${sandboxDb} on ${host}:${port}`)
await admin.end()
