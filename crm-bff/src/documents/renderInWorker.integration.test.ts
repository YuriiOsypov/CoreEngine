/**
 * Real DocEngine PDF/HTML render against the lockfile `@docengine/pdf-renderer` pin.
 * Skips only when ci/stubs is installed (DOCENGINE_ALLOW_STUBS / docengine:use-stub).
 * CoreEngine CI runs this on the BFF job after npm ci so a broken pin bump fails here,
 * not only in DocEngine package CI.
 */
import { existsSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderDocumentInWorker } from './renderInWorker.js'

function resolvedPdfRendererPath(): string {
  // Filesystem first: package is ESM-only (no exports.main), so createRequire fails,
  // and Vitest can return empty from import.meta.resolve even when Node resolves fine.
  const fromCwd = join(process.cwd(), 'node_modules', '@docengine', 'pdf-renderer')
  if (existsSync(join(fromCwd, 'package.json'))) {
    try {
      return realpathSync(fromCwd)
    } catch {
      return fromCwd
    }
  }
  try {
    const resolved = import.meta.resolve('@docengine/pdf-renderer')
    if (typeof resolved === 'string' && resolved) {
      return resolved.startsWith('file:') ? fileURLToPath(resolved) : resolved
    }
  } catch {
    // fall through
  }
  try {
    return createRequire(import.meta.url).resolve('@docengine/pdf-renderer')
  } catch {
    return ''
  }
}

const pdfRendererPath = resolvedPdfRendererPath()
const isStub = /ci[/\\]stubs[/\\]docengine-pdf-renderer/.test(pdfRendererPath)
const forceReal = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.DOCENGINE_REAL_RENDER || '')
    .trim()
    .toLowerCase(),
)
const runReal = forceReal || (Boolean(pdfRendererPath) && !isStub)

const TEMPLATE_BODY = {
  kind: 'template',
  blocks: [
    {
      id: 'b1',
      type: 'paragraph',
      data: { text: 'CoreEngine DocEngine CI smoke' },
    },
  ],
  fieldSchemas: {},
}

const FIELDS_EXPORT = {
  kind: 'field',
  version: 1,
  time: Date.now(),
  values: {},
}

describe.runIf(runReal)('DocEngine real render', () => {
  it('renders a non-stub PDF via the worker', async () => {
    expect(isStub, `expected real @docengine/pdf-renderer, got ${pdfRendererPath}`).toBe(
      false,
    )

    const rendered = await renderDocumentInWorker({
      template: TEMPLATE_BODY,
      document: FIELDS_EXPORT,
      outputFormat: 'pdf',
      title: 'ci-smoke',
    })

    expect(rendered.mimeType).toMatch(/pdf/i)
    expect(rendered.filename).toMatch(/\.pdf$/i)
    expect(rendered.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-')
    // Stub is literally "%PDF-1.4 stub" (~14 bytes). Real pdfmake output is larger.
    expect(rendered.buffer.byteLength).toBeGreaterThan(200)
    expect(rendered.buffer.toString('utf8')).not.toContain('%PDF-1.4 stub')
  }, 60_000)

  it('renders HTML via the worker', async () => {
    const rendered = await renderDocumentInWorker({
      template: TEMPLATE_BODY,
      document: FIELDS_EXPORT,
      outputFormat: 'html',
      title: 'ci-smoke',
    })

    expect(rendered.mimeType).toMatch(/html/i)
    const html = rendered.buffer.toString('utf8')
    expect(html.toLowerCase()).toContain('<html')
    expect(html).not.toContain('<body>stub</body>')
    // Real DocEngine HTML is a full document shell (stub is a tiny placeholder).
    expect(html.length).toBeGreaterThan(200)
    expect(html).toMatch(/preview-document|DOCTYPE/i)
  }, 60_000)
})

describe.runIf(!runReal)('DocEngine real render (skipped on stubs)', () => {
  it('skips real PDF coverage when only the CI stub is installed', () => {
    expect(isStub || !pdfRendererPath).toBe(true)
  })
})
