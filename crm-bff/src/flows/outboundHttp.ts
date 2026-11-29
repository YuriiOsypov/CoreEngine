/**
 * SSRF guard for admin-configured HTTP flow URLs.
 * - http(s) only, no credentials in the URL
 * - hostname resolved before connect; private / link-local / metadata ranges blocked
 *   (RFC1918 private may be waived only for FLOWS_HTTP_ALLOWED_HOSTS and configured
 *   n8n / Activepieces bases — link-local / loopback / metadata are never waived
 *   except loopback under the narrow local-dev rules below)
 * - connect-time DNS pin via undici Agent lookup (no DNS rebinding mid-request)
 * - redirects are **not** followed (manual mode + reject 3xx with Location)
 *
 * Private RFC1918 targets need FLOWS_HTTP_ALLOWED_HOSTS (e.g. "n8n" or "n8n:5678"
 * on a Docker/compose network). Loopback (127.0.0.0/8, ::1) is hard-blocked by
 * default; local host-BFF → published n8n/Activepieces is allowed when the URL host
 * matches N8N_BASE_URL / N8N_WEBHOOK_URL / ACTIVEPIECES_BASE_URL (non-production),
 * or FLOWS_ALLOW_LOOPBACK=true. Also allowed: those same configured hosts on private ranges.
 */
import { lookup as dnsLookup, promises as dnsPromises, type LookupAddress } from 'node:dns'
import { BlockList, isIP } from 'node:net'
import { Agent, fetch, type Response } from 'undici'

const REQUEST_TIMEOUT_MS = 15_000

/** Private ranges that an allowlisted host may target (n8n on Docker network, etc.). */
const privateRanges = new BlockList()
for (const [network, prefix] of [
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['fc00::', 7],
] as const) {
  privateRanges.addSubnet(network, prefix, network.includes(':') ? 'ipv6' : 'ipv4')
}

/**
 * Always-blocked: loopback, link-local, CGNAT, documentation, multicast, unspecified,
 * and cloud-metadata (169.254.169.254). Never waived by allowlist.
 */
const hardBlocked = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['192.0.0.0', 24],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  hardBlocked.addSubnet(network, prefix, 'ipv4')
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
] as const) {
  hardBlocked.addSubnet(network, prefix, 'ipv6')
}
// AWS IMDS IPv6 (link-local unique-local metadata endpoint).
hardBlocked.addAddress('fd00:ec2::254', 'ipv6')

function normalizeIp(address: string): { address: string; family: 4 | 6 } | null {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  if (mapped) return { address: mapped[1]!, family: 4 }
  const family = isIP(address)
  if (family === 4 || family === 6) return { address, family }
  return null
}

export function isHardBlockedAddress(address: string): boolean {
  const normalized = normalizeIp(address)
  if (!normalized) return true
  return hardBlocked.check(normalized.address, normalized.family === 4 ? 'ipv4' : 'ipv6')
}

export function isLoopbackAddress(address: string): boolean {
  const normalized = normalizeIp(address)
  if (!normalized) return false
  if (normalized.family === 4) {
    return normalized.address.startsWith('127.')
  }
  return normalized.address === '::1'
}

export function isPrivateAddress(address: string): boolean {
  const normalized = normalizeIp(address)
  if (!normalized) return false
  return privateRanges.check(normalized.address, normalized.family === 4 ? 'ipv4' : 'ipv6')
}

/** True when the address must not be contacted (hard block, or private without allowlist). */
export function isBlockedAddress(
  address: string,
  allowPrivate = false,
  allowLoopback = false,
): boolean {
  if (allowLoopback && isLoopbackAddress(address)) return false
  if (isHardBlockedAddress(address)) return true
  if (!allowPrivate && isPrivateAddress(address)) return true
  return false
}

const CONFIGURED_FLOW_BASE_ENVS = [
  'N8N_BASE_URL',
  'N8N_WEBHOOK_URL',
  'ACTIVEPIECES_BASE_URL',
] as const

function configuredFlowHosts(): Set<string> {
  const out = new Set<string>()
  for (const envName of CONFIGURED_FLOW_BASE_ENVS) {
    const raw = (process.env[envName] || '').trim()
    if (!raw) continue
    try {
      const url = new URL(raw)
      out.add(url.host.toLowerCase())
      out.add(url.hostname.toLowerCase())
    } catch {
      // ignore malformed env
    }
  }
  return out
}

/** Loopback to a configured automation origin — local host BFF → published Docker port. */
export function allowLoopbackForUrl(url: URL): boolean {
  const flag = (process.env.FLOWS_ALLOW_LOOPBACK || '').trim().toLowerCase()
  if (flag === '1' || flag === 'true' || flag === 'yes') {
    return hostAllowsPrivate(url)
  }
  if ((process.env.NODE_ENV || '').toLowerCase() === 'production') return false
  const hosts = configuredFlowHosts()
  return hosts.has(url.host.toLowerCase()) || hosts.has(url.hostname.toLowerCase())
}

function allowedPrivateHosts(): Set<string> {
  const out = new Set<string>()
  for (const raw of (process.env.FLOWS_HTTP_ALLOWED_HOSTS || '').split(',')) {
    const value = raw.trim().toLowerCase()
    if (value) out.add(value)
  }
  for (const envName of CONFIGURED_FLOW_BASE_ENVS) {
    const raw = (process.env[envName] || '').trim()
    if (!raw) continue
    try {
      out.add(new URL(raw).host.toLowerCase())
    } catch {
      // ignore malformed env
    }
  }
  return out
}

function hostAllowsPrivate(url: URL): boolean {
  const allowed = allowedPrivateHosts()
  return allowed.has(url.host.toLowerCase()) || allowed.has(url.hostname.toLowerCase())
}

export function hostnameFromUrl(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '')
}

export function assertOutboundUrlShape(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('Flow URL is not a valid absolute URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Flow URL must use http or https')
  }
  if (url.username || url.password) {
    throw new Error('Flow URL must not embed credentials (use flow auth settings)')
  }
  // Node normalizes decimal/hex/octal IPs; reject anything that still isn't a
  // hostname or a plain IP after that (blocks odd parser differences).
  const host = hostnameFromUrl(url)
  if (!host || host.includes(' ')) {
    throw new Error('Flow URL host is invalid')
  }
  return url
}

/** True when a 3xx response would leave this origin (SSRF via Location). */
export function isDisallowedFlowRedirect(status: number, locationHeader: string | null): boolean {
  if (status === 304) return false
  if (status < 300 || status >= 400) return false
  return Boolean(locationHeader && locationHeader.trim())
}

/**
 * Resolve hostname (or validate literal IP) and ensure at least one address is
 * allowed. Throws when every resolution is private/link-local/metadata (or the
 * literal IP itself is blocked).
 */
export async function assertResolvedHostAllowed(
  hostname: string,
  allowPrivate: boolean,
  allowLoopback: boolean,
): Promise<LookupAddress[]> {
  const host = hostname.replace(/^\[|\]$/g, '').trim()
  if (!host) throw new Error('Flow URL host is invalid')

  if (isIP(host)) {
    if (isBlockedAddress(host, allowPrivate, allowLoopback)) {
      throw new Error(`Flow URL host "${host}" is a blocked address`)
    }
    return [{ address: host, family: isIP(host) as 4 | 6 }]
  }

  let addresses: LookupAddress[]
  try {
    addresses = await dnsPromises.lookup(host, { all: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Flow URL host "${host}" could not be resolved: ${message}`)
  }
  const usable = addresses.filter(
    (entry) => !isBlockedAddress(entry.address, allowPrivate, allowLoopback),
  )
  if (!usable.length) {
    throw new Error(`Flow URL host "${host}" resolves to a blocked address`)
  }
  return usable
}

function guardedAgent(allowPrivate: boolean, allowLoopback: boolean): Agent {
  return new Agent({
    connect: {
      lookup(hostname, options, callback) {
        dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
          if (error) {
            callback(error, '', 0)
            return
          }
          const list = (Array.isArray(addresses) ? addresses : []) as LookupAddress[]
          const usable = list.filter(
            (entry) => !isBlockedAddress(entry.address, allowPrivate, allowLoopback),
          )
          if (!usable.length) {
            callback(
              Object.assign(
                new Error(`Flow URL host "${hostname}" resolves to a blocked address`),
                { code: 'EBLOCKEDADDRESS' },
              ),
              '',
              0,
            )
            return
          }
          if ((options as { all?: boolean }).all) {
            ;(callback as unknown as (e: null, a: LookupAddress[]) => void)(null, usable)
          } else {
            callback(null, usable[0]!.address, usable[0]!.family)
          }
        })
      },
    },
  })
}

/**
 * fetch() for flow handlers. `headersFor(url)` is evaluated once for the
 * original URL — redirects are rejected, not followed.
 */
export async function guardedFlowFetch(
  rawUrl: string,
  init: { method: string; body?: string },
  headersFor: (url: URL) => Record<string, string>,
): Promise<Response> {
  const url = assertOutboundUrlShape(rawUrl)
  const allowPrivate = hostAllowsPrivate(url)
  const allowLoopback = allowLoopbackForUrl(url)
  const host = hostnameFromUrl(url)
  await assertResolvedHostAllowed(host, allowPrivate, allowLoopback)

  const dispatcher = guardedAgent(allowPrivate, allowLoopback)
  try {
    const response = await fetch(url, {
      method: init.method,
      headers: headersFor(url),
      body:
        init.method === 'GET' || init.method === 'HEAD' ? undefined : init.body,
      redirect: 'manual',
      dispatcher,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const location = response.headers.get('location')
    if (isDisallowedFlowRedirect(response.status, location)) {
      throw new Error(
        `Flow URL redirected (${response.status}); redirects are disabled for SSRF protection`,
      )
    }
    return response
  } finally {
    void dispatcher.close()
  }
}
