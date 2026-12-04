# ArchiveEngine

Cold archive for completed CoreEngine records lives in a **separate sibling project**, same pattern as ScheduleEngine:

- Local: `../ArchiveEngine` (next to this repo)
- GitHub: [YuriiOsypov/ArchiveEngine](https://github.com/YuriiOsypov/ArchiveEngine)

Discoverable in **Setup → Engines** (objects with `archive.enabled`). Full contract family: [`engines.md`](./engines.md).

**Do not** implement ClickHouse workers or cold blob storage inside CoreEngine. This repo only:

1. Stores admin archive config on entities (`backend_config.archive`) — **Setup → Entity parameters → ArchiveEngine**
2. Proxies history reads through the BFF (`GET /api/v1/archive/records`) with **location from verified identity** (`resolveLocationScope`) — Account record **Order history** button
3. Links here for operators

## Locked product decisions

- Hot path: Postgres (open + warm completed rows)
- Cold: one ClickHouse; `region_id` on every row; filter analytics/history by `resolveRegionScope`
- Copy completed packages ASAP; purge from Postgres after separately configured `hotRetentionDays` (default ~90)
- Re-upsert while warm; read-only after purge
- Admin lists **parent object**, **conditions**, and explicit **includes** (objects + fields), including files + DocEngine snapshots/values
- Party masters stay in Postgres; package holds frozen field copies

## Config shape (`backend_config.archive`)

See Setup UI or `crm-bff/src/schema/archiveConfig.ts`: `enabled`, `when[]`, `hotRetentionDays`, `dateField`, `partyField`, `parentFields[]`, `includes[]` (`kind`, `source`, `entity`, `fields`, `includeTemplateSnapshot`).

ArchiveEngine loads enabled rows from `public.entities` when `COPY_ENABLED=true` and `DATABASE_URL` points at this database. It builds JSON packages (party/record/items/files/docs), upserts ClickHouse (`ReplacingMergeTree` by `version`), and optionally purges hot rows when `PURGE_ENABLED=true` after `hotRetentionDays` and CH verification.

### Multiple parents (orders, POs, work orders)

Same machinery for any parent object. Sales pack seeds a **disabled** example on `opportunity`. Create `purchase_order` / `work_order` (and line items) in Object Manager, then enable Archive with files + DocEngine includes — examples: ArchiveEngine repo `examples/archive-config-examples.md`.

- Catalog: `GET /api/v1/archive/catalog?partyEntity=account`
- Account UI **Archive history** merges all enabled parents for that party

See the ArchiveEngine README for run instructions.
