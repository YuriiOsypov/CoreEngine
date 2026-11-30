-- Teams membership (peer-read) + Regions (criteria partition on owner-secured objects).

CREATE TABLE IF NOT EXISTS public.app_regions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS app_regions_name_lower_uidx
  ON public.app_regions (lower(name));

CREATE TABLE IF NOT EXISTS public.app_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS app_teams_name_lower_uidx
  ON public.app_teams (lower(name));

CREATE TABLE IF NOT EXISTS public.app_team_members (
  team_id uuid NOT NULL REFERENCES public.app_teams (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.app_users (id) ON DELETE CASCADE,
  PRIMARY KEY (team_id, user_id)
);

CREATE INDEX IF NOT EXISTS app_team_members_user_id_idx
  ON public.app_team_members (user_id);

ALTER TABLE public.app_users
  ADD COLUMN IF NOT EXISTS region_id uuid REFERENCES public.app_regions (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS app_users_region_id_idx
  ON public.app_users (region_id)
  WHERE region_id IS NOT NULL;
