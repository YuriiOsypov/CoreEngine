import type { DocTemplateRecord } from '@/interfaces'
import {
  parseSettingRoleId,
  parseSettingRoleName,
} from '@/core/settingRoleUtils'

/** Templates visible to the current user: role empty (all) or role matches. */
export function docTemplateAccessFilter(
  roleId: string | null,
): Record<string, unknown> {
  const parts: Record<string, unknown>[] = [{ role: { _null: true } }]
  if (roleId) {
    parts.push({ role: { _eq: roleId } })
  }
  return { _or: parts }
}

/**
 * Profile scope: empty profile (all) or profile in the resolved id set.
 * Pass `undefined` to skip profile filtering entirely.
 */
export function docTemplateProfileAccessFilter(
  profileIds: string[] | undefined,
): Record<string, unknown> {
  if (profileIds === undefined) return {}
  const parts: Record<string, unknown>[] = [{ profile: { _null: true } }]
  for (const id of profileIds) {
    const trimmed = id.trim()
    if (!trimmed) continue
    parts.push({ profile: { _eq: trimmed } })
  }
  return { _or: parts }
}

/**
 * @deprecated Unsafe on Hasura when `doc_value.template` is a scalar FK.
 * Prefer client-side `canAccessDocTemplate` after loading nested template fields.
 */
export function docValueTemplateAccessFilter(
  roleId: string | null,
): Record<string, unknown> {
  const parts: Record<string, unknown>[] = [
    { template: { role: { _null: true } } },
  ]
  if (roleId) {
    parts.push({ template: { role: { _eq: roleId } } })
  }
  return { _or: parts }
}

export function parseDocTemplateRoleId(
  role: DocTemplateRecord['role'],
): string | null {
  return parseSettingRoleId(role as never)
}

export function parseDocTemplateRoleName(
  role: DocTemplateRecord['role'],
): string | null {
  return parseSettingRoleName(role as never)
}

export function parseDocTemplateProfileId(
  profile: DocTemplateRecord['profile'],
): string | null {
  return parseSettingRoleId(profile as never)
}

export function parseDocTemplateProfileName(
  profile: DocTemplateRecord['profile'],
): string | null {
  return parseSettingRoleName(profile as never)
}

export function canAccessDocTemplate(
  record: Pick<DocTemplateRecord, 'role' | 'profile'>,
  roleId: string | null,
  profileIds?: string[] | undefined,
): boolean {
  const templateRoleId = parseDocTemplateRoleId(record.role)
  if (templateRoleId !== null && templateRoleId !== roleId) return false

  if (profileIds === undefined) return true
  const templateProfileId = parseDocTemplateProfileId(record.profile)
  if (templateProfileId === null) return true
  return profileIds.some((id) => id === templateProfileId)
}
