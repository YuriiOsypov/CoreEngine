/**
 * Sandbox stack: BFF on :4001 (kernel_sandbox) + Vite UI on :5174.
 * Reuses an already-running sandbox BFF. Production :4000 / :5173 stay untouched.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const bffPort = String(process.env.SANDBOX_BFF_PORT || '4001')
const uiPort = String(process.env.SANDBOX_UI_PORT || '5174')
const graphqlUrl =
  process.env.VITE_SANDBOX_GRAPHQL_URL ||
  `http://localhost:${bffPort}/graphql`

const children: ChildProcess[] = []

function spawnLogged(
  command: string,
  args: string[],
  extraEnv: NodeJS.ProcessEnv = {},
): ChildProcess {
  const child = spawn(command, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...extraEnv },
  })
  children.push(child)
  child.on('exit', (code, signal) => {
    if (signal) return
    for (const other of children) {
      if (other !== child && other.exitCode === null) other.kill()
    }
    process.exit(code ?? 1)
  })
  return child
}

async function sandboxBffUp(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${bffPort}/health`, {
      signal: AbortSignal.timeout(1500),
    })
    return res.ok
  } catch {
    return false
  }
}

if (await sandboxBffUp()) {
  console.log(`Sandbox BFF already on :${bffPort} — starting UI only`)
} else {
  console.log(`Starting sandbox BFF on :${bffPort}`)
  spawnLogged('npx', [
    '--prefix',
    './crm-bff',
    'tsx',
    './scripts/start-sandbox-bff.mts',
  ])
}

console.log(`Sandbox UI → http://localhost:${uiPort} (${graphqlUrl})`)
spawnLogged(
  'npx',
  ['vite', '--port', uiPort, '--strictPort'],
  { VITE_GRAPHQL_URL: graphqlUrl },
)

function shutDown() {
  for (const child of children) {
    if (child.exitCode === null) child.kill()
  }
}
process.on('SIGINT', shutDown)
process.on('SIGTERM', shutDown)
