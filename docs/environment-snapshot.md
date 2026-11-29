# Environment snapshot

Live configuration moves between a **production** CoreEngine install and a **sandbox** install (two databases). Git domain packs under [`supabase/domains/`](../supabase/domains/) remain the cold-start / product-distribution path.

## In this repo (BFF)

Admin snapshot API (Bearer admin JWT):

| Route | Purpose |
|-------|---------|
| `GET /api/v1/snapshot` | Export configuration + `kernelMigrations` from `public.schema_migrations` |
| `GET /api/v1/snapshot/relations?entity=` | Direct M2O relations for record-copy picking |
| `POST /api/v1/snapshot/records` | Export selected objects |
| `POST /api/v1/snapshot/records/import` | Import records — **only when `APP_ENV=sandbox`** |
| `POST /api/v1/snapshot/apply` | Apply whole configuration snapshot; **refuses `records`**; **409** if kernel migration lists differ |

Apply order: DDL → permissions (real matrix) → record automations + scheduled-task definitions → UI layouts / navigation / dashboards → reports → document template heads.

Set `APP_ENV=sandbox` on the sandbox BFF. `GET /health` returns `environment: "sandbox"` and the UI shows an **inline Sandbox label** in the top bar (next to the app name). That flag is not stored in the snapshot.

## Sibling tool (environment manager)

[`../coreEngine-env`](../../coreEngine-env) (GitHub: [YuriiOsypov/coreEngine-env](https://github.com/YuriiOsypov/coreEngine-env)) holds both BFF URLs and tokens. It seeds the sandbox, diffs by stable keys, and deploys configuration only after the kernel lists match. It never opens Postgres. Deploy never writes business records.

```bash
cd ../coreEngine-env
cp .env.example .env   # PRODUCTION_URL, SANDBOX_URL, tokens or login
npm install
npm run ui             # http://127.0.0.1:4100
```
