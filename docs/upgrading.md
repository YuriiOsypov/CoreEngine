# Upgrading an existing CoreEngine install

Upgrades track **`main`** (or a release tag when one is published). There is no LTS channel yet — see [`SUPPORT.md`](../SUPPORT.md) and [`SECURITY.md`](../SECURITY.md). Notable changes since the changelog was added are listed in [`CHANGELOG.md`](../CHANGELOG.md); older history is `git log` on `main`.

## What an upgrade is

For an **already provisioned** database, upgrade means:

1. Back up Postgres, Storage volumes if you use the all-in-one stack, and — if you run n8n — the `coreengine_n8n` volume plus `N8N_ENCRYPTION_KEY`
2. Pull the new code
3. Apply **kernel SQL** with `registry:migrate` / `registry:migrate:node` (idempotent via `public.schema_migrations`)
4. Rebuild / restart BFF (and optional web) containers or processes
5. Optionally re-apply or export domain packs if the release notes say so

**Do not** re-run `platform:provision` on a live customer DB as your default upgrade step. Provision is for **new** databases (JWT secret + migrate + admin password + packs). On an existing install, prefer **migrate-only**, then restart.

## Backup first

Full dump, restore, secrets, Storage, and n8n volume notes: [`backup-restore.md`](./backup-restore.md).

```bash
# Lightweight (docker-compose.minimal.yml) example — adjust names/ports for your .env
docker compose -f docker-compose.minimal.yml exec -T db \
  pg_dump -U postgres -d coreengine -Fc > coreengine-backup.dump
```

Keep a copy of `.env` and `supabase/.env` / `docker/supabase/.env` offline. They are not in the dump.

## Lightweight compose (`docker-compose.minimal.yml`)

```bash
git pull
docker compose -f docker-compose.minimal.yml build bff
docker compose -f docker-compose.minimal.yml run --rm --workdir /app bff \
  npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env \
  ./scripts/apply-registry-migration.mts
docker compose -f docker-compose.minimal.yml up -d bff
# If you use the UI profile:
# docker compose -f docker-compose.minimal.yml --profile ui up -d --build web
```

## All-in-one compose (root `docker-compose.yml`)

```bash
git pull
docker compose build bff
docker compose run --rm --workdir /app bff \
  npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env \
  ./scripts/apply-registry-migration.mts
docker compose up -d bff
```

Vendored Supabase images are pinned under [`docker/supabase/VENDOR.md`](../docker/supabase/VENDOR.md). Bumping that pin is a **separate** ops decision from CoreEngine kernel migrate (read the vendor notes before changing Postgres major versions).

## Local npm install

```bash
git pull
npm install
npm run bff:install
npm run registry:migrate:node   # or: npm run registry:migrate (Windows + psql)
# restart: npm run bff:dev / npm run dev
```

## Domain packs

| Situation | Command |
|-----------|---------|
| Apply a pack onto an existing kernel | `npm run platform:apply-pack -- <id>` |
| Export live Setup back to `supabase/domains/<id>` | `npm run platform:export-pack -- <id>` |

Pack apply is additive registry seed — review pack release notes before re-applying on production. Custom objects you created in Setup are not deleted by migrate; pack re-apply may upsert seeded entities/roles/layouts.

**Sales messaging (String/Text + FTS):** re-apply `sales` so `message.body` / `incoming_message.body` become **Text** with full-text search indexes (`…_body_fts_idx`). Details: [`fields-and-search.md`](./fields-and-search.md).

## Custom UI extensions

Keep vertical UI in a **sibling package** and wire it from gitignored `src/extensions/register.local.ts` so CoreEngine upgrades do not overwrite your imports — see [`docs/custom-blocks.md`](custom-blocks.md).

## Deployment notes (proxy, SSO secrets, pooling)

- Behind a TLS-terminating reverse proxy, set **`TRUST_PROXY`** (e.g. `loopback,uniquelocal`) so OIDC cookies get `Secure` from `X-Forwarded-Proto`. Without it, state / id-token cookies are issued without `Secure` even when users hit HTTPS.
- For SSO with `OIDC_CHECK_ON_REFRESH`, set a dedicated **`OIDC_TOKEN_ENCRYPTION_KEY`** in production. Falling back to a hash of `AUTH_JWT_SECRET` couples IdP-token seals to JWT rotation.
- **Advisory locks and pooling.** Scheduled tasks take a session-level `pg_try_advisory_lock` on a checked-out pool client and hold that client until the task run finishes. Point `DATABASE_URL` at Postgres directly (Compose does this) or at a pooler in **session** mode. **PgBouncer in transaction mode breaks these locks:** the server connection is returned after each transaction, so lock and unlock can land on different backends, the mutex does not hold across BFF instances, and a lock can stick on a recycled server session. Supavisor's transaction port does the same — do not send the BFF through it. A held lock also keeps one BFF pool connection for the whole run (node-pg's default pool size is 10). Size that pool and Postgres `max_connections` for API traffic plus in-flight tasks, and leave `TASK_SCHEDULER_ENABLED=true` on only one BFF.

## Prove the migrate is safe to re-run

`npm run registry:smoke-upgrade` runs the node migrate command twice against the database in `.env` / `supabase/.env`, then requires `public.app_flow_dispatches` and `GET /health` (default `http://127.0.0.1:4000/health`, override with `BFF_HEALTH_URL`).

The first pass applies any pending kernel SQL. The second pass must apply nothing. That is the upgrade path in this guide, exercised on the configured database — point `.env` at a copy if you are not ready to migrate production. It does not restore data.

```bash
npm run registry:smoke-upgrade
```

Archive and optional scratch-database restore (needs `pg_dump` / `pg_restore` on PATH):

```bash
npm run registry:smoke-backup-restore
```

## Locations (Teams / multi-site) upgrade

Kernel migrations `202611300001`–`202611300006` introduced site partition (then named **Regions**: system `region_id`, `access_all_regions`). After `202612040001`–`202612040003` the product vocabulary is **Location** (`app_locations`, `location_id`, `access_all_locations`) — see [Location ↔ Region swap](#location--region-swap-202612040001202612040003) below. Steps in this section describe what each migration did when applied; operators use **Setup → Locations** today.

### Maintenance window (`202611300005`)

`202611300005_region_unique_nulls_not_distinct` (and the rebuild loop in `0004`) **DROP**s each matching `uq_*` index and recreates it with `region_id` first + `NULLS NOT DISTINCT`. On large tables that takes an **ACCESS EXCLUSIVE**-class lock while the new index builds, and the old unique index is gone until recreate finishes. Run this migrate in a **maintenance window** (or on a copy first via `registry:smoke-upgrade`). Fresh installs that never applied the weak `0004` rebuild still pay the same cost once on `0005` when indexes need repair.

### Upgrade backfill (`202611300006`)

1. Seeds an active **Default** row in `app_regions` when none named `Default` exists
2. Backfills `NULL` / blank `region_id` on every `crm_schema.*` column and on `public.business_records` JSONB to that Default id
3. Assigns home `app_users.region_id = Default` for users who have neither a home region nor `access_all_regions`
4. Sets `access_all_regions = true` for **every** user whose role has `app_roles.is_admin` (platform admins)

Without that backfill, scoped users would see **no** legacy rows (filter is `region_id = home`), and users with neither home nor all-regions — **including admins** — would be denied on every region-scoped entity.

**Review the admin grant.** Step 4 is permanent until an operator clears it in Setup → Users. It is intentional for a smooth single-site upgrade, but it is **not** the long-term fail-closed posture (admins are not implicitly all-locations at runtime). After migrate, review which admins should keep **Access all locations** and turn it off for the rest if you want them scoped to a home location only.

**Upsert / import vs unique indexes:** REST `?upsert=true&by=<uniqueField>` and CSV import match existing rows with a region-scoped list query (`findMany` / bridge read), **not** SQL `ON CONFLICT` against `uq_*` column lists. No conflict-target rewrite is required when indexes lead with `region_id`; lookups already inherit the caller’s region filter. DB uniqueness is per-region (`region_id` + fields, `NULLS NOT DISTINCT`).

**After migrate (ops):**

| Goal | Action |
|------|--------|
| Stay single-site | Confirm Default location + lists; **review** which admins keep `access_all_locations` |
| Split into clinics / sites | **Setup → Locations**: create locations; reassign users’ home location; move or re-stamp business rows’ `location_id`; grant **Access all locations** only to operators who need cross-site lists/reports (audited). Clear auto-granted admin all-locations where you want fail-closed admins |
| Unique-index conflicts on backfill | Pre-existing duplicate unique keys that only collided once partition id was filled can abort migrate — dedupe those rows, then re-run `registry:migrate` |

### Location profile + catalog Region (`202612010001` / `202612010002`)

- **`202612010001`** — partition profile columns on `app_regions` (later `app_locations`): `address`, `logo` → `files`, `phone`, `email`, `note`; unhides PLATFORM partition entity; seeds Block / Compact / Page layouts. Idempotent field upserts; layouts use `ON CONFLICT DO NOTHING` (customized layouts are kept).
- **`202612010002`** — partition pointer to catalog geography (column renamed through the `20261204*` swap to `app_locations.region` M2O → clinic pack **Region**). Patches seeded layouts. Needed for ScheduleEngine catalog `regionId` → partition `location_id` stamp.

Apply the clinic pack (or create a **Region** catalog object) before expecting the Location → Region lookup to resolve. Profile edits stay on `/object/location/:id`; create/delete remain **Setup → Location**.

### Location ↔ Region swap (`202612040001`–`202612040003`)

Three idempotent kernel steps (interim **Area** on clinic catalog) rename partition **Region** ↔ catalog **Location**:

| Migration | Effect |
|-----------|--------|
| **`202612040001`** | Clinic `location` entity → `area`; `service` / `appointment` FKs → `area_id`; partition pointer `app_regions.location` → `area` |
| **`202612040002`** | `app_regions` → `app_locations`; `region_id` → `location_id` on `app_users` and `crm_schema.*`; `access_all_regions` → `access_all_locations`; registry entity `regions` → `locations`; field `region_id` → `location_id`; `_rgn_*` composite indexes → `_loc_*`; `backend_config.shareAcrossRegions` → `shareAcrossLocations` |
| **`202612040003`** | Catalog `area` → `region`; FKs `area_id` → `region_id`; `app_locations.area` → `region` (M2O to catalog Region); clinic layouts point at `region` |

**Maintenance window (`202612040002`):** Renames columns, registry rows, and index **names** (`ALTER INDEX … RENAME`, plus per-table `_rgn_*` → `_loc_*`). Unique indexes that already lead with the partition column do **not** need DROP/CREATE after a column rename in Postgres. On very large databases, still plan a window — the migration header warns about exclusive locks while renaming indexes. Fresh **ddlSync** / Schema sync afterward emits `_loc_*` standard indexes (`planStandardIndexes` in `ddlSync.ts`), not `_rgn_*`.

**ScheduleEngine:** Cut over in the **same release** — catalog `GET /api/v1/booking/regions` + `regionId`; partition stamp `location_id`. See [`booking-connector.md`](./booking-connector.md#breaking-rename-region--location).

**Page Layout canvas:** Block Layout **regions** (header / column / tab areas) are unchanged — only partition and clinic catalog vocabulary moved.

### Appointment no-overlap (`202612020002` + ddlSync)

Adds `btree_gist` + partial GiST `EXCLUDE` on `crm_schema.appointment` (`practitioner_id` + `tstzrange(starts_at, ends_at)`) for non-deleted, non-canceled rows. Covers booking API, Setup UI, and multi-replica (in-process booking lock alone is single-instance only).

**Fresh install:** kernel migrate often skips this file because the clinic pack creates `appointment` afterward. `ddlSync` (during `platform:apply-pack` / `platform:provision --domain clinic` / Schema sync) adds `appointment_practitioner_no_overlap` idempotently once the table and required columns exist — no manual re-run of the migration is required.

**Existing DB that already has overlapping live rows:** migrate / Schema sync **fails** until those rows are deduped, then re-apply clinic pack or Schema-sync `appointment`.

On local Postgres where `postgres` is **not** superuser (common Supabase-style installs; superuser is often `supabase_admin`), create the extension once before migrate / pack apply:

```bash
psql -h localhost -p 5434 -U supabase_admin -d kernel -c "CREATE EXTENSION IF NOT EXISTS btree_gist;"
```

Then re-run `registry:migrate` (upgrade path) or `npm run platform:apply-pack -- clinic` (fresh / missed constraint). Without `btree_gist`, the ensure step fails with a clear exception instead of a raw `permission denied for language c`.

### Booking auth rate-limit buckets (`202612030001`)

Creates `public.app_rate_limit_buckets` so booking failed-API-key limits (`booking-auth:<ip>`) are shared across BFF replicas. Without this table the BFF falls back to in-process buckets (per instance only) and logs a one-time warning. Apply with `registry:migrate`, then restart BFF.

### Appointment ends-after-starts (`202612030002`)

Adds CHECK `appointment_ends_after_starts` (`ends_at > starts_at`) so UI/API cannot store inverted ranges that would make `tstzrange` raise a data exception when building the no-overlap EXCLUDE. **Fails migrate** if any row already has `ends_at <= starts_at` — fix those rows, then re-run. ddlSync also ensures the CHECK after clinic pack / Schema sync.

### Location-first indexes (`202612020001` + ddlSync)

Scoped reads always filter `location_id = …`, so on every location-scoped `crm_schema` table the migrate (and Schema sync for new objects) builds:

| Index | Purpose |
|------|---------|
| `<table>_loc_updated_at_idx` `(location_id, updated_at DESC)` | Default scoped list sort |
| `<table>_loc_status_idx` / `<table>_loc_is_deleted_idx` | Envelope columns (scoped lists filter non-archived rows) |
| `<table>_loc_<field>_idx` `(location_id, <field>)` | Each non-FK field with **Indexed** set in Setup |

Databases that applied `202612020001` before `202612040002` may still have had `_rgn_*` names until that swap renames them to `_loc_*`. It then drops the superseded `<table>_<field>_idx` for those fields and the standalone `<table>_location_id_idx` (formerly `_region_id_idx`). Kept on purpose: FK indexes (`<table>_<fk>_idx` — joins / cascades have no location), `(updated_at DESC)` (all-locations and system reads), FTS / `data` GIN indexes, and `uq_*` (already location-first). Objects without `location_id` keep single-column indexes. `CREATE INDEX` blocks writes per table while it builds — use a maintenance window on large tables.

Runtime rules (DB identity only, no request header): [`security.md`](./security.md).

## After upgrade smoke checks

1. `GET http://localhost:4000/health`
2. Sign in as admin (or SSO)
3. Open one list + one record detail for a pack object you care about
4. If Location migrations just applied: confirm **Setup → Locations** shows **Default**, admin can open lists, and a non-admin user with a home location sees legacy rows
5. If you use server document generate, run one generate smoke (real PDF uses published `@docengine/pdf-renderer@0.0.107`, or `npm run docengine:use-local`)

## Rollback

1. Stop BFF / web
2. Restore the Postgres dump taken before upgrade
3. Check out the previous git revision / image tag
4. Start services again

Kernel migrations are forward-only in the tracker; rolling back code without restoring the DB can leave schema ahead of the app.
