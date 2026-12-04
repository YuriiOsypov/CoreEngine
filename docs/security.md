# Security model

CoreEngine security is enforced by the **BFF** (GraphQL / REST / SOQL). The UI never stands alone — hiding a field or list filter in Setup does not replace API checks.

Vulnerability reporting: [`SECURITY.md`](../SECURITY.md). Support: [`SUPPORT.md`](../SUPPORT.md). Compliance expectations (audit, retention, encryption — **not** a certification): [`compliance-posture.md`](./compliance-posture.md).

## Layers

| Layer | Answers | Where you configure it | Enforced by |
|-------|---------|------------------------|-------------|
| **Authentication** | Who is signed in? | Local login and/or OIDC IdP | BFF JWT + optional IdP |
| **Object ACL** | May this role Create / Read / Update / Delete / Import / Export this object? | Setup → Roles | BFF `assertEntityPermission` |
| **Field sensitivity** | Which columns may this role see or edit? | Setup → Fields + Roles (Sensitive read/edit) | BFF FLS redaction / write deny |
| **Owner row security** | Which **rows** may this user reach? | Setup → Entity parameters + Roles View all / Modify all; optional same-role / **Teams** peer **read** | BFF owner / `resolveReadPeerOwnerIds` filters |
| **Location scope** | Which **sites** may this user reach? | Setup → Locations + Users home `location_id` / **Access all locations** | BFF `resolveLocationScope` (fail closed; no request header) |
| **Layouts / nav** | What does the UI show? | Role Block / Record / list layouts, nav apps | UX only (on top of the layers above) |

## Common SMB patterns

| Goal | Configure |
|------|-----------|
| Rep sees only own Accounts / Opportunities | Owner row security **on** for those objects; Rep has Read/Update (no View all) |
| Manager sees everyone’s book / reassigns a leaver’s rows | Same objects; Manager gets **View all** + **Modify all**, then **Change Owner** per record (cascades `inheritOwnerFrom` children). Admin: Setup → Users → **Transfer records** for bulk leaver handoff |
| Recipient can open Messages sent to them | Owner RLS on `message` + **Also grant read if** → `to_user` (Sales pack seeds this) |
| Peer queue (all Sales Reps read each other’s rows) | **Also grant read if same role as owner** on that object (coarser than Teams) |
| Doctor + nurse share one book | Setup → Teams; enable **Also grant read if same team as owner** |
| Multi-site / clinic partition | Setup → Regions; assign home `app_users.region_id` and/or explicit `access_all_regions` (audited); system `region_id` stamped/filtered from verified identity (fail closed; no request header) |
| Hide salary / cost from most roles | Mark field Restricted/Confidential; grant Sensitive read/edit only on trusted roles |
| SSO with IdP MFA | Enable OIDC; set `AUTH_LOCAL_LOGIN_ENABLED=false` so local password cannot bypass IdP MFA |

## Authentication

- BFF local login (`VITE_AUTH_MODE=bff`) issues verified Bearer access tokens (**15-minute** TTL) + refresh tokens (**30-day** TTL).
- Optional **OIDC SSO** (`OIDC_ENABLED`) — Authorization Code + PKCE against an external IdP (Keycloak, Auth0, Entra, …). See [`oidc-sso.md`](./oidc-sso.md).
- **Roles and admin flags stay in CoreEngine** (Setup → Users / Roles) — IdP groups/roles are not synced. MFA lives on the IdP.
- Local password login defaults **on**; set `AUTH_LOCAL_LOGIN_ENABLED=false` for SSO-only.
- Refresh-token **reuse** revokes all sessions for that user. Admin status comes from the **database**, not from JWT / IdP claims.
- Deactivate in Setup (`is_active = false`) for immediate API deny.

## Object-level ACL

- Per-role Create / Read / Update / Delete / Import / Export — **enforced by the BFF**. Without Read, the object is unreachable even if a layout or nav item points at it.
- Setup → Roles also grants optional **View all** / **Modify all** per object (only meaningful when owner row security is on).
- **Setup / registry** mutations require **admin** (`requireAdminAccess`), with one deliberate delegation: **`upsertLayoutSetting` / `deleteLayoutSetting`** allow non-admins who have **`canAuthorReports`** to edit **report** layouts (`groupKey=report`, `subGroup=full`) for **their own role** only (`authorizeLayoutSettingUpsert` / `authorizeLayoutSettingDelete`). All other layout groups and every other Setup mutation stay admin-only. Successful changes append to **`config_audits`** (GraphQL `configAudits`) — entities, fields, roles, permissions, users, layouts, **automations**, **org settings**.

## Field-level security (sensitivity)

- Mark a field **None / Restricted / Confidential** in Setup → Fields; grant a per-role max **Sensitive read** / **Sensitive edit** tier in Setup → Roles. Platform default is open (new fields = None) until an admin marks them. Admins bypass. **UI hide alone is not enough**.
- **Entity / pack default:** Setup → Entity parameters → **Default field security level** (`backend_config.defaultFieldSensitivity`).
- **Column-level only.** Flags do **not** by themselves cover “Sales can see salary only for their own team” — combine with owner row security or keep that data on a separate object.
- **Covered (unit-tested):** record reads & writes; filters, sorts, aggregates (`assertReadableQuery` before every store); dotted SOQL keys; list search; revision snapshot redaction; export/import; upsert / unique-key lookups; `expand=children`; bulk update; unique-violation API text (no Postgres `detail`); formula/rollup inherit max source sensitivity (value field, **rollup child filters**, formula sources); live rollup omit on filter FLS deny; child value lookup filter/value FLS; ddlSync sensitivity column comments; production boot refuses missing sensitivity columns; hard delete audits **before** erase; GraphQL strips / admin-gates automation rules; presets/dashboards/panels list visibility.
- **Documents vs FLS:** GraphQL/REST `generateDocument` is auth-only at the route guard; `assertGenerateDocumentAllowed` requires source-entity **read** (+ **update** when persisting) and source-row owner RLS. Persist writes `doc_value` as system after that (matrix often admin-only). The frozen snapshot is the caller’s readable fields; later `doc_value` / PDF/HTML access follows **document-object ACL**. See [`generate-document-api.md`](./generate-document-api.md).
## Owner row security (record-level)

- Opt-in per object so users without View/Modify all only reach rows they **own** (`owner_id`). Kernel default is **off**. The **Sales pack** turns it **on** for `account`, `contact`, `opportunity`, `message`, and `opportunity_item`.
- **Enable:** Setup → Entity parameters → **Owner row security**, or `backendConfig.rowLevelSecurity = "owner"` in pack JSON.
- Optional **Inherit owner from parent** (`backendConfig.inheritOwnerFrom`) copies parent `owner_id` on create after the caller can **read** that parent (owner RLS / View all). The parent FK is **immutable on update**. **Created By** (`user_created`) stays the creating actor.
- **Change Owner:** record action + `updateRecord` with `owner_id` (one row). Allowed for **Modify all** / admin / system, and for the **current owner**. The new id must be an **active** `app_users` row (`is_active`, `backend_user_id` or id); typos and deactivated users are rejected. Unauthorized reassignment returns **Permission denied** (it is not dropped). Activity/revision audit includes the new `owner_id`. **`inheritOwnerFrom`** copies parent owner on **create**, and parent Change Owner **cascades** to existing children that inherit from that parent (recursive). **Bulk leaver transfer:** Setup → Users → Transfer records (admin GraphQL `transferOwnedRecords`) moves all owner-secured rows from a user (may be inactive) to an active user; parent updates cascade children. Manual share UI and team-based **update/delete** remain later — Teams today is peer **read** only (see below).
- Managers with Modify all are not limited to “edit others’ fields while leaving ownership stranded.”
- **Also grant read if** (`rowLevelReadAlsoIf`): UUID/M2O → Users fields (e.g. Message `to_user`). Matching users may **read**; update/delete stay owner-only.
- **Also grant read if same role as owner** (`rowLevelReadAlsoIfSameRole`): peers with the owner’s app Role may **read**. Coarser than Teams. BFF resolves peers via `resolveReadPeerOwnerIds` → `owner_id IN peerOwnerIds` (no second filter path). Peer SQL requires `app_users.is_active = true` (covered by PGlite test `peerLookups.db.test.ts`); a deactivated peer drops out of the share set. Use **Transfer records** / Change Owner for handoff; managers with **View all** still see those rows.
- **Also grant read if same team as owner** (`rowLevelReadAlsoIfSameTeam`): Setup → Teams membership; teammates may **read**. Additive with same-role (union in `resolveReadPeerOwnerIds`). Same `peer.is_active = true` filter as same-role peers.
- **Location identity** (system `location_id`): stamped/filtered from verified `app_users.location_id`. **Fail closed** when neither home location nor `access_all_locations` is set — including admins (admin bypass does **not** skip location scope). `access_all_locations` is an explicit Setup grant and is audited. Never taken from header/query/body. User-menu Location updates the signed-in profile (`app_users.location_id` / `access_all_locations`, audited); `updateMyLocation` only accepts locations from `listAvailableLocationIdsForMe` unless the caller is admin or already has `access_all_locations` (picking a concrete location clears the all-locations grant). Scoped users cannot change `location_id` on record update; all-locations creates must supply `location_id`. Enforced inside shared owner helpers (`assertOwnerAccessIfNeeded` / `applyOwnerFilterIfNeeded` / related filter SQL) so files, rollups, restore/hard-delete, and related-field filters cannot skip it. Unique indexes on location-scoped tables lead with `location_id` and use `NULLS NOT DISTINCT` (PG15+). Objects with Setup → **Share between locations** (`backend_config.shareAcrossLocations`; also settable from domain packs / snapshots) or document objects have no `location_id` and are not location-filtered. Setup confirms before enabling (especially Patient / Appointment). Config audit records the toggle. Turning share off restores `location_id` and backfills NULL rows to **Default** so scoped users do not lose visibility. Automation / n8n / MCP users need a home location or explicit all-locations. **Upgrade:** migrate seeds **Default**, backfills legacy `NULL` row/`user` locations, and grants `access_all_locations` to platform-admin users — see [`upgrading.md`](./upgrading.md#locations-teams--multi-site-upgrade).
- **Typical setup:** Reps = Read/Update (owner filter). Managers = same CRUD **plus View all** (and **Modify all** if needed). Platform admins bypass.
- **Enforced:** list, get-by-id, update, soft-delete, restore, aggregates, live rollups, M2O list search (Supabase/Hasura), file read/write on parent records, generateDocument source access. Directus applies owner filters on the queried object itself; nested/dotted filters that hop through an owner-secured related object are **refused** (Directus cannot AND a related-row owner predicate the way Supabase/Hasura M2O search can).
- **Bypass:** admins; `SYSTEM_RECORD_ACCESS`; role **View all** / **Modify all** (still need Read / Update / Delete).
- **Not yet (after leaver transfer / cascade):** multi-location membership per user, manual share UI, role hierarchy, or list-selection bulk Change Owner. Role list filters/views are UX-only. Directus has no related-row owner filter implementation (fail closed instead).
- **n8n / Activepieces / automation:** any active app user JWT works for record APIs. Seed helper defaults to non-admin **Integration**. With owner RLS on, creates stamp `owner_id` to that user. Provision `location_id` or `access_all_locations` — missing both fails closed on location-scoped objects.
- **Tests:** `crm-bff/src/services/rowLevelSecurity.test.ts`, `fieldSecurity.test.ts`, `resolverAccessPolicy.test.ts`.

## Layouts, preview, and UX

- **Admin “View as role”** — `X-Role-Preview` applies the selected role’s object ACL, FLS, and owner rules without logging out. Setup mutations and GraphQL `me` keep real admin identity; audits still stamp the admin.
- Per-role layouts, list filters/views, and navigation apps are UX on top of API security — they do not grant access by themselves. Report authors (`canAuthorReports`) may edit their own-role **report** layouts via GraphQL; that is API-enforced delegation, not UI-only.

## Accepted product limits

No open high-priority FLS/ACL gaps. Buyer notes:

- **Record automations** — Setup → Automations are **trusted server policy** (like formulas/rollups). create/update/delete/open `setFields` apply after the caller passes object Update + owner RLS; caller FLS does not block automation keys. **`notify`** is toast-only. Automation definition changes go to `config_audits`.
- **FLS cache** — Setup field/role writes call `clearFieldSecurityCache()` (DB epoch); peers reload on next request. In-memory TTL is a fallback only.
- **Owner RLS “Not yet”** — manual share UI, role hierarchy, general criteria sharing beyond user location (Teams peer-read + location filter are shipped; see Owner row security above). Directus related-row owner filters are fail-closed, not implemented.

Keep Confidential data on objects with tight object ACL / owner RLS. Config history: GraphQL `configAudits` or DB `public.config_audits`.

## Deployment checklist

| Topic | Behavior |
|-------|----------|
| **JWTs** | HMAC-signed, algorithm-pinned, verified on each guarded request. Access TTL **15 minutes**; refresh rotates. Reuse of a rotated refresh token revokes **all** sessions. Placeholder / too-short `AUTH_JWT_SECRET` refused at every BFF start. |
| **OIDC SSO** | Optional external IdP. Discovery endpoints must share the issuer (or `OIDC_INTERNAL_ISSUER`) origin. IdP **429/5xx** → refresh **503**, no revoke/deactivate. Real IdP reject may revoke sessions; `OIDC_DEACTIVATE_ON_IDP_REJECT` never deactivates admins. JIT default role must be non-admin. See [`oidc-sso.md`](./oidc-sso.md). |
| **Admin status** | From the **database**, not JWT / IdP claims. |
| **Setup mutations** | Require **admin**, except report layouts: non-admins with **`canAuthorReports`** may upsert/delete `groupKey=report` / `subGroup=full` for their own role (`authorizeLayoutSettingUpsert` / `Delete`). Config changes → `config_audits` / `configAudits` query (includes automations + org settings). BFF start + `registry:check-cutover` refuse missing append-only triggers (`config_audits_append_only` / `_truncate`) — migrate can NOTICE-skip them when the role does not own the table. |
| **Automation rules** | Admin-only schema read; create/update/delete/open `setFields` are trusted server policy (caller needs Update + owner RLS). JWT flow patches are FLS-checked. |
| **Presets / dashboards** | Non-admins see global + own-user / own-role presets; dashboards/panels scoped like layoutSettings (`role_id` null or matching role). |
| **Object ACL** | Per-role CRUD matrix. Missing Read blocks the object on API paths. |
| **Field tiers** | Sensitivity `0` / `1` / `2` + per-role max read/edit. Production refuses to start if sensitivity columns are missing. |
| **Owner row security** | Opt-in `owner_id` + optional read-share / same-role / **Teams peer read** (`resolveReadPeerOwnerIds`). Managers: View all / Modify all. Bulk leaver transfer + inherit-owner cascade. Update/delete stay owner-only unless View/Modify all. |
| **Locations** | System `location_id` stamped/filtered from verified identity (`app_users.location_id` / audited `access_all_locations`; fail closed). Independent of Owner RLS. Omitted when Setup **Share between locations** / document objects. Not the legacy `rowLevelFilterByUserRegion` pack flag. |
| **Static backend audit** | `npm run audit:backend` ([`scripts/audit-backend.mjs`](../scripts/audit-backend.mjs)) checks GraphQL/REST guards, known FLS leak paths, and common lints. Allowlists: [`audit-backend.config.json`](../audit-backend.config.json). Runs in CI (`backend-audit` job). Heuristic safety net — not a penetration test. |
| **Document render** | Worker thread + hard kill on timeout; V8 heap/stack `resourceLimits`; `DOC_RENDER_*` caps. Uses published `@docengine/pdf-renderer`. Default CI: `crm-bff` `npm run test:docengine-render` with `DOCENGINE_REAL_RENDER=1` (real PDF/HTML vs lockfile pin; stubs only via opt-in `workflow_dispatch`). |
| **Hasura / Directus** | Optional record backends — keep admin consoles / secrets off public networks. Clients talk to the BFF only. Directus: nested/dotted filters through owner-secured related objects are refused (no related-row owner filter). Prefer Supabase/Hasura when owner RLS + relation filters are required. |
| **Scheduler** | In-process with **Postgres advisory locks** per task + Message **SKIP LOCKED** claim (lease + provider idempotency key; past-lease → `manual_review`, no auto-resend). Prefer **one** BFF with `TASK_SCHEDULER_ENABLED=true`; disable on replicas. Durable multi-instance queue (pg-boss / Graphile Worker) is planned. |
| **External Flows** | Setup → External Flows (`app_flow_triggers`). Outbound HTTP: resolve host before connect, block private/link-local/metadata IPs (private waived only via `FLOWS_HTTP_ALLOWED_HOSTS` / configured n8n·Activepieces bases), pin DNS at connect, **do not follow redirects**. Custom-URL auth secrets AES-GCM sealed at rest (`FLOWS_SECRET_ENCRYPTION_KEY` or derived from `AUTH_JWT_SECRET`) — see key rotation below. Admin list redacts secrets. Failed-run / notify text strips URLs and credential-like substrings. Shared n8n/Activepieces webhook secrets stay in env. `FLOWS_TRIGGER_REQUIRE_AUTH=false` refused in production. |
| **CORS** | Explicit origin allowlist; `CORS_ORIGIN=*` ignored / refused in production. |
| **TLS & rate limiting** | Terminate TLS at the reverse proxy. Login uses per-IP and per-IP+email **in-process** failure windows. Booking connector (`/api/v1/booking/*`) rate-limits failed API-key attempts per IP in Postgres (`app_rate_limit_buckets`, shared across replicas; in-process fallback) and logs `booking_api_key_rejected`; rotate `BOOKING_API_KEY` via env. Trusted hub only — patient match is an existence oracle (location-scoped); double-book uses in-process lock + GiST `EXCLUDE` on appointment (ensured by migrate and ddlSync after clinic pack). See [`booking-connector.md`](./booking-connector.md#limitations-shipped). |
| **Bootstrap** | Weak bootstrap admin passwords refused unless `ALLOW_INSECURE_BOOTSTRAP=true`. |
| **n8n / Activepieces automation user** | Any active app user JWT; seed helper defaults to non-admin Integration. Must have `location_id` or explicit `access_all_locations` (no silent unrestricted location). |
| **MCP (`/api/v1/mcp`)** | Off unless `MCP_HTTP_ENABLED=true`. Opaque `ce_mcp_…` credentials only (default scope **read**; see [`mcp.md`](./mcp.md)). **Isolated:** `ce_mcp_` refused on GraphQL/REST/Setup Bearers. Password change / admin reset / deactivate revokes all MCP credentials for that user. Admin tools → `requireAdminAccess`; schema/layout writes need `MCP_SCHEMA_WRITE_ENABLED=true` (default off) and queue for Setup → MCP approval. `retry_message` also queues; **`create_record` / `update_record` run immediately** with `write` (no pending approval). Prefer read-only tokens; untrusted inbound message text + write in the same session is a prompt-injection risk. Record tools → same facade FLS/RLS as GraphQL. Per-user **in-process** rate limit (one BFF, or accept N× across replicas) + `query_records` row cap. `inspect_flow_logs` admin-only, omits request bodies. Model/`confirm` is **not** human approval. Audits use `MCP …` / `mcp:…` comments. |

## External Flows secret key rotation

Custom-URL auth on Setup → External Flows is sealed with **AES-256-GCM** (`flowv1:` blobs in `app_flow_triggers`). Prefer a dedicated **`FLOWS_SECRET_ENCRYPTION_KEY`** in production (raw/base64 **32-byte** key, or any passphrase hashed with SHA-256). If unset, the seal key is derived from `AUTH_JWT_SECRET` — rotating the JWT secret then makes existing seals unreadable.

**Rotate `FLOWS_SECRET_ENCRYPTION_KEY`:**

1. Keep the **old** key available (do not delete it from secrets manager yet).
2. In Setup → External Flows, open each custom-URL trigger that has auth, **re-enter** the secret (or toggle auth off/on and paste again), and **Save** so the row is sealed with the **new** key. There is no bulk re-seal migration.
3. Deploy the BFF with only the new `FLOWS_SECRET_ENCRYPTION_KEY`.
4. Smoke a flow dispatch. Corrupt or wrong-key `flowv1:` seals **throw** from `openFlowSecret` (dispatch fails closed — no silent empty auth header / unauthenticated outbound call). Reseal every custom-URL secret after key rotation.

**If you only rotate `AUTH_JWT_SECRET`** and never set `FLOWS_SECRET_ENCRYPTION_KEY`, reseal every custom-URL secret the same way (or set a dedicated flows key first, reseal once, then rotate JWT freely).

Generate a dedicated key example:

```bash
openssl rand -base64 32
```

Put the value in `.env` as `FLOWS_SECRET_ENCRYPTION_KEY=…` and restart the BFF.
