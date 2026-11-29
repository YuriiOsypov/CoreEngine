/**
 * Start crm-bff on :4001 against kernel_sandbox with APP_ENV=sandbox.
 * Does not mutate supabase/.env (production stays on kernel).
 */
import { spawn } from 'node:child_process'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(resolve(repoRoot, 'crm-bff/package.json'))
const { config: loadEnv } = require('dotenv') as typeof import('dotenv')

loadEnv({ path: resolve(repoRoot, '.env') })
loadEnv({
  path: resolve(repoRoot, 'supabase/.env'),
  override: process.env.RUNNING_IN_DOCKER !== '1',
})

const host = process.env.POSTGRES_HOST || 'localhost'
const port = Number(process.env.POSTGRES_PORT || 5434)
const user =
  process.env.POSTGRES_BOOTSTRAP_USER || process.env.POSTGRES_USER || 'postgres'
const password =
  process.env.POSTGRES_BOOTSTRAP_PASSWORD ||
  process.env.POSTGRES_PASSWORD ||
  '1'
const sandboxDb = (process.env.SANDBOX_POSTGRES_DB || 'kernel_sandbox').trim()
const bffPort = String(process.env.SANDBOX_BFF_PORT || '4001')

const databaseUrl = `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${sandboxDb}`

console.log(`Starting sandbox BFF on :${bffPort} → ${host}:${port}/${sandboxDb}`)

const child = spawn(
  'npx',
  ['tsx', 'watch', '--clear-screen=false', '--exclude', './tmp/**/*', '--exclude', './scripts/**/*', 'src/index.ts'],
  {
    cwd: resolve(repoRoot, 'crm-bff'),
    stdio: 'inherit',
    shell: true,
    env: {
      ...process.env,
      PORT: bffPort,
      APP_ENV: 'sandbox',
      DATABASE_URL: databaseUrl,
      POSTGRES_DB: sandboxDb,
      ALLOW_INSECURE_BOOTSTRAP: process.env.ALLOW_INSECURE_BOOTSTRAP || 'true',
    },
  },
)

child.on('exit', (code) => process.exit(code ?? 1))
