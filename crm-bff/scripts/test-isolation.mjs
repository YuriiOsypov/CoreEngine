#!/usr/bin/env node
/**
 * Isolation smoke runner (peer active-filter + fetchMe region + region suites + audit).
 *
 *   node scripts/test-isolation.mjs --tests
 *   node scripts/test-isolation.mjs --tests --skip-audit
 *
 * Requires @electric-sql/pglite (devDependency) for *.db.test.ts files.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const crmBffRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = join(crmBffRoot, '..')
const args = process.argv.slice(2)
const skipAudit = args.includes('--skip-audit')

if (!args.includes('--tests')) {
  console.error('Usage: node scripts/test-isolation.mjs --tests [--skip-audit]')
  process.exit(2)
}

const pglite = join(crmBffRoot, 'node_modules', '@electric-sql', 'pglite')
if (!existsSync(pglite)) {
  console.error('Missing @electric-sql/pglite — run: npm i -D @electric-sql/pglite')
  process.exit(1)
}

const targets = [
  'src/services/peerLookups.db.test.ts',
  'src/adapters/postgresFetchMe.db.test.ts',
  'src/services/rowLevelSecurity.test.ts',
  'src/services/regionIsolation.test.ts',
  'src/auth/regionContext.test.ts',
].filter((rel) => existsSync(join(crmBffRoot, rel)))

if (targets.length === 0) {
  console.error('No isolation test files found under src/')
  process.exit(1)
}

function run(label, command, commandArgs, cwd, { shell = false } = {}) {
  console.log(`\n==> ${label}`)
  const result = spawnSync(command, commandArgs, {
    cwd,
    stdio: 'inherit',
    shell,
  })
  if ((result.status ?? 1) !== 0) {
    process.exit(result.status ?? 1)
  }
}

console.log('Running isolation tests:\n  ' + targets.join('\n  '))
run(
  'vitest isolation suites',
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['vitest', 'run', ...targets],
  crmBffRoot,
  { shell: process.platform === 'win32' },
)

const auditScript = join(repoRoot, 'scripts', 'audit-backend.mjs')
if (!skipAudit && existsSync(auditScript)) {
  // No shell — Windows paths with spaces break when shell-quoted via execPath.
  run('backend security audit', process.execPath, [auditScript], repoRoot)
} else if (!skipAudit) {
  console.warn(
    `Skip audit: ${auditScript} not found (copy scripts/audit-backend.mjs to the repo root if needed)`,
  )
}

console.log('\nIsolation runner OK.')
