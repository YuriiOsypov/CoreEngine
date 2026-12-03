# CoreEngine — schema-driven, backend-agnostic development platform

Build internal tools, custom business apps, and operational systems from metadata—without hand-coding CRUD screens (Vue 3 + TypeScript + GraphQL BFF).

CoreEngine separates your **Control Plane** (schema registry, role-scoped layouts, automations, and document templates on Supabase/Postgres) from your **Data Plane** (Postgres/Supabase, Hasura, Directus, or any GraphQL backend). Define your objects, relations, and UI layouts once in Setup, and CoreEngine dynamically renders forms, tree/list views, resource schedulers, projects, and structured PDF/HTML documents (`@docengine/*`).

### Core capabilities

- **Schema-driven UI:** Object Manager, role-scoped edit/view forms, tree navigation + master-detail, conditional field/block rules, inline editing, barcode scanning, and cross-object file linking (D2D).
- **Backend-agnostic BFF:** Unified GraphQL & REST layer decoupling your UI configurations from underlying data providers.
- **Built-in operational modules:** Resource scheduling, Kanban/Gantt projects, tiered/campaign pricing engines, and scheduled background tasks.
- **Teams peer-read + Regions:** Same-team (and optional same-role) peer **read** on owner-secured objects; multi-site `region_id` from verified identity only (`access_all_regions` audited, fail closed). See [`docs/security.md`](docs/security.md).
- **Built-in MCP server:** Off by default (`MCP_HTTP_ENABLED`); Setup → MCP `ce_mcp_…` credentials; same object ACL / FLS / owner RLS / region scope as the UI. Doc: [`docs/mcp.md`](docs/mcp.md).
- **Structured documents:** [DocEngine](https://docengine.pro/) interactive editor — typed fields, `$payload` Mapping, in-document fill, HTML preview, and PDF from one `EditorDocument` model (sections/tables grow with data; not fixed-coordinate pixel grids). List Document reports and selected-group tree reports ship from the same templates. See [docengine.pro/docs](https://docengine.pro/docs).
- **Git-versioned domain packs:** Ship and version full vertical configurations as code (see [`docs/domain-packs.md`](docs/domain-packs.md) for starter packs including **Sales**, **Pricing**, **Clinic**, and **Documents**).

**License:** MIT ([`LICENSE`](LICENSE)). Other components: [`THIRD_PARTY.md`](THIRD_PARTY.md). Support: [`SUPPORT.md`](SUPPORT.md) (community, no SLA). Contributing: [`CONTRIBUTING.md`](CONTRIBUTING.md). Conduct: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). Changelog: [`CHANGELOG.md`](CHANGELOG.md) (no release tags yet; upgrades follow [`docs/upgrading.md`](docs/upgrading.md)). Vulnerabilities: [`SECURITY.md`](SECURITY.md).

**Audience:** early-stage, **SMB / mid-market** (tens to a few hundred users). Developers and architects building schema-driven internal tools; implementers who want Setup + packs + documents, with optional engineer-owned blocks. Clinic / Pricing packs are domain starters — **no** HIPAA, GDPR DPA, or SOC 2 certification is claimed (see [`docs/compliance-posture.md`](docs/compliance-posture.md)).

### Limitations

- **No** manual share UI, role hierarchy, team-based update/delete, multi-region membership per user, **no SAML/SCIM**, no AppExchange-depth automation, **no in-product AI agents**
- Durability comes from **Activepieces (MIT)** or **n8n**; CoreEngine’s built-in automation has **no** durable queue — wire them via Setup → External Flows (see [`docs/features.md`](docs/features.md))
- Owner RLS covers “my rows / manager sees all” (Change Owner, bulk leaver transfer, inherit-owner cascade) plus optional **same-role** and **same-team** peer **read** (`resolveReadPeerOwnerIds`). Update/delete stay owner-only unless View/Modify all (see [`docs/security.md`](docs/security.md), [`docs/features.md`](docs/features.md))
- **Regions** (site / clinic partition): system `region_id` stamped/filtered from verified identity only (**Setup → Users** home region and/or audited **Access all regions**; **not** implied by Admin). Fail closed if neither is set. Enforced in shared owner helpers (lists, get-by-id, update/delete/restore/hard-delete, files, rollups, related filters/search) — legacy Setup flag `rowLevelFilterByUserRegion` is pack-only and ignored at runtime. Unique indexes lead with `region_id` + `NULLS NOT DISTINCT`. Upgrade migrate seeds **Default**, backfills legacy NULL rows/users, and grants all-regions to platform admins ([`docs/upgrading.md`](docs/upgrading.md#regions-teams--multi-site-upgrade)). User-menu Region updates the signed-in user’s home region / Access all regions on the profile (no request header). Independent of Owner RLS
- Scheduler / Message outbox: prefer one BFF process; details in [`docs/features.md`](docs/features.md)

**Not trying to be:** Twenty-style SDK CRM, Retool canvases, inbox/calendar CRM, full ERP accounting (see Frappe note), enterprise sharing hierarchies / SAML/SCIM, or a mature multi-tenant SaaS community yet.

### Quick comparison

*As of November 2026. Competitor SSO, AI, and packaging change often — re-check before relying on a cell.*

| Need | CoreEngine | NocoBase | Twenty | Retool | Salesforce |
|------|------------|----------|--------|--------|------------|
| Custom objects + relationships | Strong | Excellent | Strong | Query existing data | Excellent |
| Role layouts, list filters, object CRUD, field-level tiers | Strong (UX + BFF); owner RLS + View/Modify all; Teams peer read + Regions; no manual share yet | Role × collection/field/data-scope ACL ([NocoBase permissions](https://docs.nocobase.com/core/using-plugins/authorization/permissions/)); UI blocks follow ACL — not CoreEngine-style per-role layout variants | Strong object ACL | Build separate UIs | Excellent |
| Owner / row-level access | Opt-in owner RLS + View/Modify all + Change Owner + bulk leaver transfer + inherit-owner cascade + same-role / same-team peer read; Regions from DB identity (`region_id` / `access_all_regions`, fail closed; shared helpers + upgrade backfill) | Record / sharing rules | Org plan: row-level; free self-host: field-level roles | App logic | Sharing rules / teams / hierarchy |
| SSO (OIDC) / MFA | OIDC via external IdP; MFA on IdP; no SAML/SCIM | Auth plugins / IdP | **Organization** plan only — OIDC/SAML SSO (cloud *and* self-hosted) | **Enterprise** only (SAML/OIDC; not on Free/Team/Business) | Full |
| CRM pipeline | Sales starter pack | Build / plugins | Strong | Build it | Excellent |
| Campaign → promo pricing | Built-in | Build it | Custom objects | Build it | Custom / AppExchange |
| Resource scheduling | Built-in | Plugins / build | Limited | Build it | Service Cloud / custom |
| Projects (board / Gantt) | Built-in | Plugins / build | Limited | Build it | Custom / AppExchange |
| Document generation (PDF/HTML) | UI DocEngine + server generate (pinned **`@docengine/*@0.0.107`**). Default CI: BFF `npm run test:docengine-render` — real PDF/HTML against the lockfile pin (`DOCENGINE_REAL_RENDER=1`); stubs only via opt-in `workflow_dispatch` | Plugins / build | Limited | Build it | Good |
| Durable multi-step workflows | Durability comes from **[Activepieces](https://www.activepieces.com/)** (**MIT**) or **n8n** (Sustainable Use) via Setup → External Flows; CoreEngine’s built-in automation has **no** durable queue (Tasks: advisory lock; Message claim: `SKIP LOCKED` + lease → **manual_review**, no auto-resend) | Built-in | Built-in + AI | Built-in | Flow + Apex |
| AI / MCP assistants | Built-in MCP server ([`docs/mcp.md`](docs/mcp.md)): off by default; Setup → MCP `ce_mcp_…` (default **read**); same permissions as the UI (ACL/FLS/owner RLS/region); human approval for retry/schema writes — ordinary `create`/`update` run immediately with `write`; **no** in-product AI agents | Built-in MCP server + AI Employees plugins | In-product AI agents | Retool AI | Agentforce (Einstein brand still on some predictive features) |
| Config as code (packs in git) | Yes | Partial | Yes (SDK) | App source | Metadata / DX |
| Community / product maturity | Early-stage | Established OSS | Growing OSS CRM | Mature commercial | Mature enterprise |
| Price | Free / self-hosted (MIT) | Free Core / commercial | Free self-host core; Org license for SSO / row ACL | Paid (SSO on Enterprise) | Sales Cloud list ~**$195–$550**/user/month (Core–Max; [salesforce.com/sales/pricing](https://www.salesforce.com/sales/pricing/)) |

**Also consider [Frappe](https://frappe.io/) / [ERPNext](https://frappe.io/erpnext):** closest architectural peer (DocTypes, role/field permissions, Print Formats, approval workflows). Stronger on ERP accounting and in-app workflow; heavier than CoreEngine’s ops + domain-pack focus. Not a cell-by-cell column here — compare when the alternative is a full ERP stack rather than CRM/low-code builders.

---

## Quick start

Lightweight Postgres + BFF ([`docker-compose.minimal.yml`](docker-compose.minimal.yml)):

```bash
# Windows (PowerShell):
npm run install:minimal

# macOS / Linux:
chmod +x ./scripts/install-minimal.sh
./scripts/install-minimal.sh --domain sales --with-ui
```

**What `--domain sales` ships:** platform kernel + Documents pack (Document Templates objects, empty of sample templates) + Sales pack schema, roles (**Sales Rep** / **Sales Manager** / **Pricing Manager**), layouts, and demo data — accounts & contacts, opportunities (with line items), catalog (item groups / items / price groups / item prices), a sample campaign with promotions, and a few inbox messages. No quote rows in the seed. Use `--domain none` for kernel + Documents only.

- BFF: http://localhost:4000/health — UI (with `--with-ui`): http://localhost:8080  
- Login: `admin@example.com` (password printed by provision)

Full Supabase stack, local npm, env vars, and scripts: [`docs/setup.md`](docs/setup.md).

---

## Vertical domain packs

Starter packs under `supabase/domains/` are **optional configurations**, not the identity of the platform. They adapt the same kernel to an industry (entities, roles, layouts, seed data). Included: **sales**, **clinic**, **pricing**; **documents** is always applied on provision.

What each starter includes, compliance posture for Clinic/Pricing, vertical matrix, apply/export, and how to build your own: [`docs/domain-packs.md`](docs/domain-packs.md). Runbooks: [`supabase/README.md`](supabase/README.md).

---

## EnvironmentEngine (sandbox ↔ production)

Git packs are for cold starts. Day-to-day promote uses two databases and the sibling **EnvironmentEngine** tool ([`CoreEngine-env`](../CoreEngine-env), [GitHub](https://github.com/YuriiOsypov/CoreEngine-env)). CoreEngine keeps the snapshot API; the sibling owns seed / diff / deploy and never opens Postgres.

1. **Seed sandbox** — copy production configuration (DDL, permissions, automations, tasks, layouts, reports, document templates). Optionally copy selected business objects (e.g. `item_group`, `variant`, `item`) with FK remap.
2. **Change in sandbox** — edit Setup as usual. With `APP_ENV=sandbox`, the header shows an inline Sandbox label next to the app name.
3. **Diff & deploy** — compare by stable keys; deploy the **whole configuration** snapshot back to production. **No business-row writes** on deploy. Blocked when `schema_migrations` lists differ (`registry:migrate` first).

BFF endpoints and apply order: [`docs/environment-snapshot.md`](docs/environment-snapshot.md). Quick start for the tool:

```bash
cd ../CoreEngine-env
cp .env.example .env   # PRODUCTION_URL, SANDBOX_URL, admin tokens or login
npm install
npm run ui             # http://127.0.0.1:4100
```

---

## Documentation

| Doc | Contents |
|-----|----------|
| [`docs/features.md`](docs/features.md) | Capability overview, builders, automation, documents, packs |
| [`docs/fields-and-search.md`](docs/fields-and-search.md) | String vs Text lengths; Indexed vs full-text (GIN) list search |
| [`docs/domain-packs.md`](docs/domain-packs.md) | Vertical packs matrix, apply/export, building your own |
| [`docs/security.md`](docs/security.md) | Auth, object ACL, field sensitivity, owner RLS + Teams peer read, Regions (DB identity / access_all_regions, fail closed), Change Owner, static `audit:backend` script, deployment checklist |
| [`docs/compliance-posture.md`](docs/compliance-posture.md) | Audit / retention / encryption expectations — **not** a GDPR/HIPAA certification |
| [`docs/setup.md`](docs/setup.md) | Docker / local install, environment, scripts, CI (incl. `npm run audit:backend`) |
| [`docs/oidc-sso.md`](docs/oidc-sso.md) | External OIDC IdP (Keycloak, Auth0, Entra, …) |
| [`docs/n8n/README.md`](docs/n8n/README.md) | n8n profile, pack flows, Message outbox templates |
| [`docs/activepieces/README.md`](docs/activepieces/README.md) | Activepieces (MIT) — minimal Compose (`restart: always`); headless seed `registry:seed-activepieces-flows` (CE JWT + project variables; no Platform API keys) |
| [`docs/n8n-bff-flows.md`](docs/n8n-bff-flows.md) | Setup → External Flows + GraphQL write-back (n8n / Activepieces) |
| [`docs/mcp.md`](docs/mcp.md) | Opt-in BFF MCP: `ce_mcp_…` (default read), which writes need approval, prompt-injection warning, FLS, HTTPS, in-process rate limit |
| [`docs/engines.md`](docs/engines.md) | Optional Engines (Schedule / Archive / Environment); Setup → Engines catalog |
| [`docs/environment-snapshot.md`](docs/environment-snapshot.md) | EnvironmentEngine: BFF snapshot API, `APP_ENV=sandbox`, sibling `CoreEngine-env` (seed / diff / config-only deploy) |
| [`docs/booking-connector.md`](docs/booking-connector.md) | ScheduleEngine `/api/v1/booking/*` — enable, region stamp, **limitations** (trusted hub, advisory lock, caps) |
| [`docs/upgrading.md`](docs/upgrading.md) | Pull → migrate → rebuild; Regions Default backfill + admin all-regions grant; region profile / composite indexes |
| [`docs/backup-restore.md`](docs/backup-restore.md) | Postgres dump / restore |
| [`docs/generate-document-api.md`](docs/generate-document-api.md) | Automation `generateDocument` |
| [`docs/custom-blocks.md`](docs/custom-blocks.md) | `registerCustomBlock` extensions |
| [`supabase/README.md`](supabase/README.md) | Platform kernel + domain packs |
| [`supabase/domains/sales/README.md`](supabase/domains/sales/README.md) | Sales pack (CRM + messaging) |
| [`crm-bff/README.md`](crm-bff/README.md) | GraphQL / REST BFF |

**DocEngine:** [docengine.pro](https://docengine.pro/) · [docs](https://docengine.pro/docs) · pinned `@docengine/*@0.0.107` · pins / CI notes in [`docs/generate-document-api.md`](docs/generate-document-api.md).  
**External Flows:** [`docs/n8n-bff-flows.md`](docs/n8n-bff-flows.md) · SSRF / secret key rotation in [`docs/security.md`](docs/security.md).  
**MCP:** [`docs/mcp.md`](docs/mcp.md) (built-in server, off by default, same permissions as the UI).  
**Backend security audit:** `npm run audit:backend` ([`scripts/audit-backend.mjs`](scripts/audit-backend.mjs), allowlists in [`audit-backend.config.json`](audit-backend.config.json); CI job on every PR).  
**Engines:** [`docs/engines.md`](docs/engines.md) · Setup → Engines.  
**EnvironmentEngine:** [`docs/environment-snapshot.md`](docs/environment-snapshot.md) · sibling [`CoreEngine-env`](../CoreEngine-env) (`npm run ui`).
