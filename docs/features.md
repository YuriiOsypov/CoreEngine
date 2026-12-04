# Features and capability overview

Product surface for operators and implementers. For security layers see [`security.md`](./security.md). For install see [`setup.md`](./setup.md).

## Capability overview

| Area | CoreEngine today |
|------|------------------|
| **Workflow engine** | Partial — flow **keys** + handlers (HTTP / update record), record-automation **conditions**, Setup → **Tasks**. Visual multi-step designer lives in **n8n** or **Activepieces** (MIT). |
| **Permissions** | Partial — layered BFF security (auth → object CRUD → field sensitivity → owner row security + read-share / Teams / location). Layouts/nav are UX only. No manual share / hierarchy. See [`security.md`](./security.md). |
| **Owner transfer** | Change Owner on record pages (per row) with activity/revision audit; parent Change Owner **cascades** to `inheritOwnerFrom` children; Setup → Users **Transfer records** bulk-reassigns a leaver’s owner-secured rows (admin). Manual share still later. |
| **Teams / peer groups** | **Partial** — Setup → Teams membership + entity flag **Also grant read if same team as owner** (peer read via `resolveReadPeerOwnerIds`). Same-role peer read remains. Update/delete stay owner-only. |
| **Locations** | **Partial** — System `location_id` (Lookup → Locations); stamp/filter from verified identity via **Setup → Users** (home location and/or audited **Access all locations**; not implied by Admin; fail closed). Objects can opt out via Setup → Entity parameters → **Share between locations** (retires `location_id`; document objects stay locationless; packs/snapshots may set `backendConfig.shareAcrossLocations`; disable backfills NULL → Default). Upgrade migrate seeds **Default**, backfills legacy NULL rows/users, grants all-locations to platform admins ([`upgrading.md`](./upgrading.md#locations-teams--multi-site-upgrade)). User-menu Location updates the signed-in user’s profile home location (and All locations when allowed). No request header. Multi-location membership per user later. Location profile (Address, Logo, **Region** → catalog Region M2O, Phone, Email, Note) edits on the layout-driven record page `/object/location/:id` (seeded Block / Compact / Page layouts; editable in Object Manager → Locations); create / delete stay in **Setup → Locations** (admin only). ScheduleEngine catalog geography uses clinic **Region** (`/api/v1/booking/regions`, `regionId`); partition sites are **Locations** (`app_locations`, stamped `location_id`). |
| **Authentication** | Partial — local JWT + optional **OIDC**. MFA on IdP. No SAML/SCIM. See [`oidc-sso.md`](./oidc-sso.md). |
| **Version control** | Partial — domain packs in git (`platform:export-pack` / `apply-pack`). No in-app config revision UI. |
| **Application builder** | Yes — Object Manager, Form / Record Page / list / tree designers, dashboards, role-scoped navigation, reports. |
| **Resource scheduler** | Yes — Scheduler block + Setup schedule slots. Clinic pack + optional ScheduleEngine `/api/v1/booking/*` (trusted hub; see [`booking-connector.md`](./booking-connector.md#limitations-shipped)). |
| **Projects** | Yes — `pm_project` List / Board / Gantt, templates, stages, services. |
| **Automation** | Partial — record automations, flow keys, Message outbox → External Flows, in-process scheduled jobs. **Durability comes from Activepieces or n8n**; CoreEngine’s built-in automation has **no** durable queue. |
| **Reliable operations** | Partial — advisory locks + SKIP LOCKED claim for scheduled Message dispatch; send lease + provider idempotency key; past-lease → **manual_review** (no auto-resend); failed-run monitoring; backup/upgrade smokes. Prefer one scheduler process; durable Postgres queue (pg-boss / Graphile Worker) is the next step. |
| **Validation & business rules** | Partial — required / unique / unique groups; automations often used as rules. No dedicated validation-rules designer. |
| **Admin config audit** | Yes — append-only `config_audits` + GraphQL `configAudits` + Setup → **Config audit** browser (filter/paginate/detail). Pack apply remains git-based. See [`security.md`](./security.md#known-gaps-close-or-test). |
| **Integrations** | Partial — GraphQL BFF + REST CRUD, SOQL `/api/v1/query`, n8n templates + Activepieces (MIT) destination, optional Hasura/Directus. No first-party SaaS connector catalog. |

## Schema-driven UI

- Object Manager, role-scoped Block Layouts, list/tree/table designers, Form Builder canvas.
- **Per-role edit and view forms** and **per-role list filters (views)**.
- **Tree navigation + master-detail**, **batch insert**, **in-context edit dialogs**.
- **String vs Text fields** — String (1–255, default 255 → `varchar`) vs Text (256–131 072, default 32 768 → `text`); list search uses **Indexed** (`ILIKE`) for short strings and **Full-text search** (Postgres GIN / `tsvector`) for Text. Details: [`fields-and-search.md`](./fields-and-search.md).
- **Rollup storage** — **Physical (stored)** only stays correct when every **Child filter** field belongs to the **Child object** (physical values refresh on child writes). If the filter uses a related (non-child) field — e.g. Quote item rollup filtered by **Quote / Status** — use **Virtual (on the fly)** only.
- **Custom palette blocks** (Attachments, DocEngine, Tree table, Scheduler). Vertical UI via `registerCustomBlock` — see [`custom-blocks.md`](./custom-blocks.md).
- Block Layout **show / readonly conditions**, **inline editor**, **child value lookup**, **soft delete**.

## Application builder

- **Dashboards**, **navigation apps**, Record / form / list / tree pages via `layout_settings`.
- **Highlights + Compact Layout views** — Inline (single-line header, default) or Panel (grid with field spans).
- **Message timeline** — merges configured outgoing + incoming collections (incoming left / outgoing right), peer Lookup filter, Compact Layouts per side, Display Template links. Wire objects and link fields in the Record Page Builder (no hardcoded collections).

## Resource scheduler

- Scheduler palette block: resources + events, day/week calendars, drag create/move, availability against `schedule` slots.
- **Setup → Schedule** — work-time templates and **Generate slots** (`generate_slots` job).
- **Public booking (ScheduleEngine)** — optional sibling Engine + `/api/v1/booking/*` connector; hub holds + email confirm. Discoverable in **Setup → Engines**. Trusted-hub only (static API key, patient match returns ids). Slot checks + per-practitioner advisory lock; no GiST exclusion yet. Limitations: [`booking-connector.md`](./booking-connector.md#limitations-shipped). Family: [`engines.md`](./engines.md).

## Projects

- Platform collections (`pm_project`, `pm_stage`, …): List / Board / Gantt, lifecycle, templates, stage services and dependencies.
- Entry: `/projects` → object list → workspace.

## Automation & workflows

- Record automations (conditions, set fields, notify, break, trigger flow).
- **Setup → External Flows** — `app_flow_triggers` (`http` to your n8n via `ce-{key}`, Activepieces via `flowId`, or custom URL). Failed runs in Setup; optional **Log recent runs** (`config.debug`) keeps the last 50 success+error rows per key.
- **Setup → Tasks** — scheduled jobs (**Call external flow** → Setup → External Flows / Activepieces or n8n, **Dispatch due messages**, purge archived, …). Promo price sync is External Flow key `sync_promo_prices` (Activepieces destination), not an in-process job. Runner uses a **Postgres advisory lock** per task; set `TASK_SCHEDULER_ENABLED=false` on extra BFF replicas.
- **Sales Message outbox** — one Message row per send; due rows are claimed with **`FOR UPDATE SKIP LOCKED`** (`sending` + `sending_since` lease + `attempts` + `provider_idempotency_key`). Concurrent `dispatch_due_messages` runs cannot claim the same row. Past-lease `sending` rows move to **`manual_review`** (not auto-resent); a human requeues after checking the channel. Flow payload carries the persisted provider key as `idempotencyKey` (SMTP `Message-ID` in the stock templates). Details: [`n8n-bff-flows.md`](./n8n-bff-flows.md). Seed: `npm run registry:seed-n8n-pack-flows -- --pack=sales`.
- Complex visual orchestration: optional **n8n** (compose profile `automation`) or **Activepieces** (MIT; starts with the minimal Compose stack). Headless AP import: `npm run registry:seed-activepieces-flows` (CE admin JWT + project variables; Platform API keys not required). License notes: [`THIRD_PARTY.md`](../THIRD_PARTY.md) — n8n Sustainable Use limits hosting/resale; Activepieces is MIT — see [`activepieces/README.md`](./activepieces/README.md). A built-in Postgres queue remains an option for “reliable ops” without an external designer.

## Reliable operations

- Backup / restore: [`backup-restore.md`](./backup-restore.md) (`npm run registry:smoke-backup-restore`).
- Upgrades: [`upgrading.md`](./upgrading.md) (`npm run registry:smoke-upgrade`).
- Failed-run monitoring: Setup → External Flows / Tasks; optional admin email (Setup → General or `FAILED_RUN_NOTIFY*`).
- **Scheduler today:** one enabled BFF + advisory lock + message claim locks. Enough for SMB single-node / careful HA.
- **Next (recommended):** Postgres-backed queue (**pg-boss** or **Graphile Worker**) for retries, failed-run history, and multi-instance workers — no new infra beyond the DB you already run, and no dependence on n8n for durable operations.

## Cold archive (ArchiveEngine)

- Completed parents (orders, POs, work orders, …) copy to sibling **[ArchiveEngine](./archive-engine.md)** (ClickHouse + cold blobs), configured via entity `backend_config.archive` (**Setup → Object Manager → Entity parameters**, listed on **Setup → Engines**).
- Warm retention in Postgres, then purge; location-scoped history/analytics. Implementation lives in [YuriiOsypov/ArchiveEngine](https://github.com/YuriiOsypov/ArchiveEngine), not in this repo. Family: [`engines.md`](./engines.md).

## Documents & list reports

- Document Templates + `$payload` Field Mapping; keep template (`kind: "template"`) separate from filled values (`kind: "field"`); list Document reports; tree-aware price lists.
- Interactive [DocEngine](https://docengine.pro/) via npm `@docengine/*` — Design → Fill → Preview → Export (HTML/PDF from one `EditorDocument` model: sections, typed fields, Mapping). Product docs: [docengine.pro/docs](https://docengine.pro/docs). Source: [docEngine](https://github.com/YuriiOsypov/docEngine) (local: `npm run docengine:use-local`). Automation generate: [`generate-document-api.md`](./generate-document-api.md).
- Template **Role** and optional clinic **Profile** scope; CrmDocEngine layout **Filter** pairs match template Profile to record fields (e.g. Visit `profile_id` / `practitioner_id.profile_id`).
- Cross-object file links (D2D).

## Reports, import/export, activity

- Pivot reports with drill-down to source records.
- Import / export for schema-driven objects.
- Per-entity Activity & Revision Tracking (mutations fail closed if audit write fails).

## Tree price lists

- Virtual payload: `item_group_tree_rows` (+ `$children`), DFS group shells, Tree `main.sort` within groups, currency formatting in docs. Legacy `$payload…` mapping paths still resolve.

## Platform kernel & packs

- New customer DB = new Postgres; kernel in `supabase/migrations/`, packs in `supabase/domains/` (Sales, Clinic, Pricing, Documents).
- Vertical matrix and how to build a pack: [`domain-packs.md`](./domain-packs.md).
- Runbooks: [`supabase/README.md`](../supabase/README.md) · [`sales`](../supabase/domains/sales/README.md).

## Data layer & integrations

- Registry in Supabase (`crm_schema`) via GraphQL BFF.
- Live records: pluggable `backend_target` (Supabase, PLATFORM, Hasura, Directus).
- REST: `/api/v1/:collection` CRUD, SOQL `/api/v1/query`, `expand=children`, `POST /api/v1/documents/generate`.
- GraphQL at `/graphql`.
