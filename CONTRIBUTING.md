# Contributing

Thanks for helping with CoreEngine. The project is early-stage and MIT-licensed. Community support has no SLA — see [`SUPPORT.md`](SUPPORT.md).

By participating you agree to the [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).

## What to open where

| Kind | Where |
|------|--------|
| Bug or install failure | [GitHub Issues](https://github.com/YuriiOsypov/CoreEngine/issues) — use the templates. Read “Before you open an issue” in [`SUPPORT.md`](SUPPORT.md). |
| Question or design discussion | GitHub Issues (label as question) until Discussions are enabled. |
| Security vulnerability | Private only — [`SECURITY.md`](SECURITY.md). Do **not** open a public issue. |
| Code change | A pull request against `main`, after the checks below. |

## Development setup

Local npm, Docker, environment variables, and scripts: [`docs/setup.md`](docs/setup.md).

Short path:

```bash
cp .env.example .env
cp supabase/.env.example supabase/.env
npm install
npm run bff:install
npm run platform:provision -- --domain sales --admin-password 'ChooseAUniqueSecret!'
npm run bff:dev   # :4000
npm run dev       # Vite
```

Use a new empty Postgres database. Do not commit `.env` files or secrets.

## Where changes belong

- **Platform kernel** (shared tables, admin, reserved entities): `supabase/migrations/`. Apply with `npm run registry:migrate` or `npm run platform:provision`. Do not put customer or industry vocabulary in kernel SQL.
- **Domain packs** (sales, clinic, pricing, documents): `supabase/domains/<id>/`. Documents is applied on every provision.
- **App:** `src/` — Vue 3 `<script setup lang="ts">`, OpenVue, `@/` aliases. User-visible strings go through `t()`.
- **BFF:** `crm-bff/`. Business data goes through the GraphQL bridges, not hand-written REST clients for collections.
- **Product docs:** `docs/`.

Each customer gets their own database. Do not add a shared multi-tenant schema.

UI work should be checked in the browser (the changed flow, and any page that shares the same state), not only by a screenshot.

## Before you open a pull request

Match CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)). Local `node_modules` is not enough; CI uses `npm ci`.

App / `src/**` / Vue / root lockfile:

```bash
npm ci
npm run build
npm test
```

BFF / `crm-bff/**`:

```bash
npm --prefix ./crm-bff ci
npm --prefix ./crm-bff run typecheck
npm --prefix ./crm-bff test
```

If both trees change, run both gates. Docs-only edits do not need the full gate.

Also:

- Restore npm `@docengine/*` pins before committing. `npm run docengine:use-local` and stub mode must not leave `file:` dependencies; CI runs `npm run assert:no-file-deps`.
- If `package.json` dependency pins change, update the lockfile with `npm install` (and `npm install` in `crm-bff/` when that package changes) so `npm ci` succeeds.
- Do not commit secrets, production dumps, or debug scripts that print credentials.
- Describe what you changed and how you tested it. The pull request template is a checklist, not a substitute for that.

Releases are not published yet. User-facing upgrade notes belong in [`CHANGELOG.md`](CHANGELOG.md) under **Unreleased**, and operators still follow [`docs/upgrading.md`](docs/upgrading.md).
