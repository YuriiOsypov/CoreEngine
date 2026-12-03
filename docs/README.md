# Docs

Active product/ops docs belong here.

- [Features & capability overview](./features.md)
- [Engines](./engines.md) — optional sibling plugins (Schedule / Archive / Environment); Setup → Engines
- [ArchiveEngine](./archive-engine.md) — sibling cold archive (ClickHouse); not inside this repo
- [Fields & list search](./fields-and-search.md) — String vs Text, Indexed vs Postgres full-text (GIN)
- [Vertical domain packs](./domain-packs.md) — shipped packs, industry matrix, apply/export, fork guide
- [Security model](./security.md) — auth, ACL, FLS, owner RLS, Teams peer read, Regions (DB identity, fail closed), deployment checklist
- [Compliance posture](./compliance-posture.md) — audit / retention / encryption (not a GDPR/HIPAA certification)
- [MCP server](./mcp.md) — Claude/Cursor tools (`/api/v1/mcp`); default read scope; retry/schema approvals vs immediate record writes; prompt-injection warning; in-process rate limit
- [EnvironmentEngine](./environment-snapshot.md) — sibling sandbox ↔ production ops (`CoreEngine-env`); BFF keeps snapshot API
- [Setup & development](./setup.md) — Docker, local npm, env, scripts, CI |
- [OIDC SSO](./oidc-sso.md) — external IdP (Keycloak, Auth0, Entra, …)
- [n8n ↔ BFF flows](./n8n-bff-flows.md) — webhook trigger + GraphQL write-back (`target=n8n` → `/webhook/ce-{key}`; `target=activepieces` → `/api/v1/webhooks/{flowId}`)
- [n8n templates](./n8n/README.md) — Docker profile `automation`, pack keys, quote/reminder write-back, failed-execution alert
- [Activepieces (MIT)](./activepieces/README.md) — alternative orchestrator; Setup → External Flows Destination **Your Activepieces**; headless import via `npm run registry:seed-activepieces-flows` (project variables, no Platform API keys)
- [Backup and restore](./backup-restore.md)
- [Upgrading](./upgrading.md)
- [Generate Document API](./generate-document-api.md) — server DocEngine fill/export (template + values → HTML/PDF); product docs at [docengine.pro/docs](https://docengine.pro/docs)
- [Custom blocks](./custom-blocks.md) — `registerCustomBlock`

Record automations live in Setup → Object Manager → Automations (`backend_config.automations`). Scheduled tasks live in Setup → Tasks.

Historical Directus cutover notes live under `archive/` (not current runbooks).
