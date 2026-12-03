# Engines (optional plugins)

ScheduleEngine, ArchiveEngine, and EnvironmentEngine are **optional sibling products**. They attach through stable CoreEngine contracts. CoreEngine boots without them.

Discover them in **Setup → Engines**. External Flows and MCP stay under **Setup → Automation** (built-in integrations, not sibling Engines).

## Contract (every Engine)

| Piece | Owner |
|-------|--------|
| Config / flags in CE | CoreEngine (Setup, env, `backend_config`, admin APIs) |
| Runtime workers, portal, dual-env CLI | Sibling repo |
| Identity, ACL, region | Always CoreEngine |
| Optional | Install works with Engine off |

**Do not** load siblings as in-process npm plugins inside the BFF or Vue app. **Do not** store EnvironmentEngine production + sandbox admin tokens in CoreEngine.

## Catalog

| Engine | CE contract | Sibling owns | Setup discovery |
|--------|-------------|--------------|-----------------|
| **ScheduleEngine** | `/api/v1/booking/*` + `BOOKING_API_KEY` / `BOOKING_SERVICE_USER_ID` | Portal, holds DB, notify | Setup → Engines; enable via BFF env ([booking-connector.md](./booking-connector.md)) |
| **ArchiveEngine** | `backend_config.archive` + `/api/v1/archive/*` | ClickHouse workers, purge | Setup → Engines + Object → Entity parameters ([archive-engine.md](./archive-engine.md)) |
| **EnvironmentEngine** | `/api/v1/snapshot*` + `APP_ENV=sandbox` | Seed / diff / deploy CLI+UI | Setup → Engines (status + docs only; promote in sibling) ([environment-snapshot.md](./environment-snapshot.md)) |

Admin status payload: `GET /api/v1/engines` (Bearer admin JWT) — booking configured booleans (never the key), archive-enabled entity list, this install’s `APP_ENV`.

## Product rules

1. Engines are optional and contract-driven.
2. Setup → Engines is the discovery hub; deep config stays on the existing CE surface (entity archive, booking env, snapshot API).
3. Siblings never become the system of record for business rows (except Archive cold copy after CE rules).
