# Build your own app

Short path from empty kernel to a working internal tool. Domain packs are optional starters — this walkthrough builds without the Sales pack so the platform stays the product, not CRM.

Full install options: [`setup.md`](./setup.md). Pack format and export: [`domain-packs.md`](./domain-packs.md). Security layers: [`security.md`](./security.md).

## 1. Provision a kernel

```bash
# Windows:
npm run install:minimal
# or: powershell -File ./scripts/install-minimal.ps1 -Domain none -WithUi

# macOS / Linux:
./scripts/install-minimal.sh --domain none --with-ui
```

`--domain none` applies the platform kernel + **Documents** pack only (no vertical seed). Login as `admin@example.com` with the password printed by provision. UI: http://localhost:8080 · BFF health: http://localhost:4000/health.

## 2. Define objects in Setup

1. **Setup → Object Manager** — create objects (e.g. `work_order`, `asset`).
2. Add fields and relationships (Lookups / M2O). Set a **Display Template** on related objects (e.g. `{{name}}`) so lists and pickers show labels, not UUIDs.
3. Optionally enable **Owner row security**, **Teams** peer read, and system **`region_id`** when multi-site isolation matters — see [`security.md`](./security.md).
4. **Roles** — Create / Read / Update / Delete per object; field sensitivity tiers if needed.
5. **Form / Record Page / list** builders — role-scoped layouts (never hardcode detail forms).
6. **Navigation** — add menu items for the roles that should see the app.

Save, then open the object list and create a few records to confirm ACL and labels.

## 3. Add ops surfaces (optional)

| Need | Where |
|------|--------|
| Resource calendar | Scheduler block + Setup → Schedule |
| Board / Gantt | Platform Projects (`/projects`) |
| Tiered / campaign prices | Pricing pack or your own catalog objects |
| PDF / HTML documents | Setup → Document Templates ([DocEngine](https://docengine.pro/docs)) |
| Multi-step automation | Setup → External Flows → **n8n** or **Activepieces** ([`n8n-bff-flows.md`](./n8n-bff-flows.md)) |
| Assistants | Opt-in BFF MCP ([`mcp.md`](./mcp.md)) — default **read** |

## 4. Version the config as a pack

```bash
# After Setup looks right, write registry seed back to git
npm run platform:export-pack -- my_ops

# On another DB (after kernel migrate):
npm run platform:apply-pack -- my_ops
```

Copy a shipped folder under `supabase/domains/` as a template, register the id in provision allow-lists, and keep industry tables out of kernel SQL — details in [`domain-packs.md`](./domain-packs.md#building-your-own-pack).

Day-to-day promote between sandbox and production (EnvironmentEngine; config snapshot, no business-row deploy): [`environment-snapshot.md`](./environment-snapshot.md).

## 5. Upgrade the install

There is **no published release tag** yet — track `main` and [`CHANGELOG.md`](../CHANGELOG.md). On an existing DB: backup → pull → `registry:migrate` → rebuild/restart BFF (and web). **Do not** re-run `platform:provision` as the default upgrade. Full steps: [`upgrading.md`](./upgrading.md).

## Primary data plane

Control plane (registry, layouts, packs) runs on **Postgres / Supabase**. Live business rows default to the same store (`backend_target=SUPABASE` / PLATFORM). Optional Hasura / Directus adapters exist with documented gaps — see the root [README](../README.md#backend-support) and [`security.md`](./security.md).
