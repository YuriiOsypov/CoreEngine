/**
 * Minimal public.* DDL for isolation PGlite tests — column names/types match
 * kernel migrations (not a full migrate replay):
 * - 202610130002_platform_tables (app_roles, app_users, app_user_credentials)
 * - 202611110001_must_change_password / 202611110002_access_token_revocation
 * - 202611190002_app_roles_can_author_reports
 * - 202611300001_app_teams_and_regions
 * - 202611300004_region_fail_closed (access_all_locations)
 * - 202612040002_partition_region_to_location (app_locations / location_id)
 *
 * Omits indexes/comments/triggers that peer/fetchMe SQL does not need.
 */
import type { PGlite } from '@electric-sql/pglite'

export async function applyIsolationSchema(db: PGlite): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS public.app_roles (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      is_admin boolean NOT NULL DEFAULT false,
      backend_role_id text,
      can_author_reports boolean NOT NULL DEFAULT false,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.app_locations (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.app_users (
      id uuid PRIMARY KEY,
      auth_user_id uuid,
      email text,
      first_name text,
      last_name text,
      role_id uuid REFERENCES public.app_roles (id) ON DELETE SET NULL,
      backend_user_id text,
      is_active boolean NOT NULL DEFAULT true,
      location_id uuid REFERENCES public.app_locations (id) ON DELETE SET NULL,
      access_all_locations boolean NOT NULL DEFAULT false,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.app_user_credentials (
      user_id uuid PRIMARY KEY REFERENCES public.app_users (id) ON DELETE CASCADE,
      password_hash text NOT NULL,
      must_change_password boolean NOT NULL DEFAULT false,
      tokens_valid_after timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.app_revoked_access_tokens (
      jti text PRIMARY KEY,
      user_id uuid,
      expires_at timestamptz NOT NULL
    );

    CREATE TABLE IF NOT EXISTS public.app_teams (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.app_team_members (
      team_id uuid NOT NULL REFERENCES public.app_teams (id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES public.app_users (id) ON DELETE CASCADE,
      PRIMARY KEY (team_id, user_id)
    );
  `)
}

export async function truncateIsolationTables(db: PGlite): Promise<void> {
  await db.exec(`
    TRUNCATE
      public.app_team_members,
      public.app_teams,
      public.app_revoked_access_tokens,
      public.app_user_credentials,
      public.app_users,
      public.app_locations,
      public.app_roles
    CASCADE;
  `)
}