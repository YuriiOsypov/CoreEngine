# Vertical domain packs

CoreEngine is a **schema-driven, backend-agnostic platform for internal tools and ops apps**. Domain packs are optional starter configurations — not the product identity (the **Sales** pack is one vertical example, not a CRM product claim). They ship git-versioned registry seed so the same lightweight kernel adapts to different industries without forking the Vue / GraphQL codebase.

First app without a vertical pack: [`build-your-app.md`](./build-your-app.md).

A pack is additive registry seed data under [`supabase/domains/<id>/`](../supabase/domains/): entities, roles, layouts, navigation, optional seed records, and related n8n / Connection keys. Business tables are created in `crm_schema` by DDL sync when objects are applied — vertical vocabulary stays out of the kernel SQL in `supabase/migrations/`.

```text
New customer DB  →  kernel  →  documents (always)  →  optional vertical pack  →  customize in Setup
```

Operational runbooks (provision, apply, export): [`../supabase/README.md`](../supabase/README.md). Install flags: [`setup.md`](./setup.md).

**Compliance note:** Clinic and Pricing packs are domain starters (scheduling, catalog, campaigns). They are **not** a GDPR, HIPAA, or SOC 2 certification. See [`compliance-posture.md`](./compliance-posture.md).

---

## Shipped packs

| Pack id | Apply | What you get |
|---------|-------|--------------|
| **`documents`** | Always on provision | Platform `profile` catalog + internal Document Templates (`doc_template`, snapshots, values) |
| **`sales`** | `--domain sales` | Accounts, Contacts, Opportunities (+ line items / messaging in commercial seed), roles **Sales Rep**, **Sales Manager**, **Pricing Manager** |
| **`pricing`** | Often with Sales / `--domain pricing` | Item groups, items, price groups, campaigns → promotions, promo price sync |
| **`clinic`** | `--domain clinic` | Patients, Practitioners, Visits, Appointments; roles **Clinician**, **Reception** |

### What each starter includes

- **Documents** — always applied. Registry objects for Setup → Document Templates (empty of sample templates until you add them). Enables structured DocEngine documents (interactive editor → HTML/PDF; see [docengine.pro/docs](https://docengine.pro/docs)).
- **Sales** — CRM-shaped starter: accounts & contacts, opportunities with line items, catalog wiring when Pricing is present, sample campaign/promotions in commercial seed, a few inbox messages. Roles: Sales Rep, Sales Manager, Pricing Manager. No quote rows in the default seed.
- **Pricing** — hierarchical catalogs (item groups / items / price groups / item prices), campaign → promotion rules, and promo price sync. Often provisioned with Sales.
- **Clinic** — appointment-oriented starter: patients, practitioners, visits, appointments; Clinician and Reception roles. Extend with Pricing + Document Templates for reports/consents.

Per-pack detail: [`sales`](../supabase/domains/sales/README.md) · [`pricing`](../supabase/domains/pricing/README.md) · [`clinic`](../supabase/domains/clinic/README.md) · [`documents`](../supabase/domains/documents/README.md).

---

## Vertical matrix

Status legend: **Shipped** = pack folder + provision allow-list today. **Example / roadmap** = industry shape you can model by forking a shipped pack — not a first-class `--domain` id yet.

| Domain / vertical | Status | Core objects & roles | Scheduling & projects | Pricing & DocEngine PDFs |
| :--- | :--- | :--- | :--- | :--- |
| **Sales & B2B commerce** | **Shipped** (`sales` + `pricing` + `documents`) | Accounts, Contacts, Opportunities, Line Items; *Sales Rep, Sales Manager, Pricing Manager* | Onboarding / delivery boards via platform Projects | Hierarchical catalogs, campaign promo pricing, Quote / list PDFs |
| **Clinics & appointments** | **Shipped starter** (`clinic`) | Patients, Practitioners, Visits, Appointments; *Clinician, Reception* | Appointment calendars; reminder Connection → n8n | Extend with Pricing pack + Document Templates for reports / consents |
| **Labs, spas & multi-resource care** | Example / roadmap | Patients/clients, practitioners, rooms, lab tests & results | Multi-resource booking (staff + room); multi-visit care plans | Service/panel price lists, package credits, consent & lab report PDFs |
| **Real estate agencies** | Example / roadmap | Properties, listings, buyers/tenants, landlords, viewings | Agent viewing calendars, inspection schedules, closing checklists | Commission / fee tiers, promo listing packages, Offer & Lease PDFs |
| **Insurance & advisory** | Example / roadmap | Policyholders, policies, claims, underwriters, agents (PII field sensitivity) | Adjuster appointment slots; claim investigation projects | Tiered coverage/premium tables, Policy Schedules & Settlement PDFs |

---

## Apply & export

```bash
# New DB: kernel + documents + vertical
npm run platform:provision -- --domain sales
npm run platform:provision -- --domain clinic
npm run platform:provision -- --domain none   # kernel + documents only

# Existing kernel DB
npm run platform:apply-pack -- sales

# After editing Setup on a domain DB, write back to git
npm run platform:export-pack -- sales
```

Windows: `npm run platform:provision:ps1 -- -Domain sales`. Minimal Docker install: `./scripts/install-minimal.sh --domain sales --with-ui` (see [`setup.md`](./setup.md)).

Outbound automation destinations for pack webhook keys are configured under **Setup → External Flows** (not raw URLs in Automations). See [`n8n-bff-flows.md`](./n8n-bff-flows.md).

---

## Building your own pack

1. Copy an existing folder under `supabase/domains/` (e.g. `clinic` or `sales`).
2. Edit `pack.json`, `entities.json`, `roles.json`, `layouts.json`, navigation, and optional `records.json`.
3. Register the pack id in the provision allow-lists (`scripts/provision-platform-db.mts` / `.ps1`).
4. Provision or `platform:apply-pack` onto a clean customer database.
5. Iterate in Setup (or via MCP `upsert_object_schema` / `export_domain_pack` — see [`mcp.md`](./mcp.md)), then `platform:export-pack` and commit.

Do **not** hand-write vertical `CREATE TABLE` into kernel migrations. Keep industry vocabulary in the pack (or customer Setup), so other customers stay on a shared kernel.

### `backendConfig.shareAcrossLocations`

Packs and environment snapshots may set `backendConfig.shareAcrossLocations: true` to omit system `location_id` (catalog-style objects visible in every site). Document catalogs (`profile`, `doc_*`) stay locationless via the documents pack / hardcoded list — prefer that path over ad-hoc share flags. `profile` is a normal (non-internal) object; `doc_*` remain internal.

For one release after the Location↔Region swap, the BFF still **reads** legacy `backendConfig.shareAcrossRegions` (and snake_case variants) when `shareAcrossLocations` is absent.

- **Enable** removes Location isolation for that object (config-audited in Setup; pack apply goes through the same `updateEntityMeta` sync).
- **Disable** restores the Location field and **backfills NULL `location_id` → Default** so scoped users do not lose rows created while shared.
- Do **not** enable on Patient / Appointment (or similar PII / booking) data unless cross-site visibility is intentional. Setup prompts before flipping the toggle.

Custom Vue blocks for a vertical UI: [`custom-blocks.md`](./custom-blocks.md) (`registerCustomBlock`) — packs still choose *where* those blocks appear in layouts.
