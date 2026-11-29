## Summary

<!-- What changed and why. Link the issue if there is one. -->

## Test plan

- [ ] App gate if `src/**`, Vue, root `package.json`, or the root lockfile changed: `npm ci`, `npm run build`, `npm test`
- [ ] BFF gate if `crm-bff/**` changed: `npm --prefix ./crm-bff ci`, `npm --prefix ./crm-bff run typecheck`, `npm --prefix ./crm-bff test`
- [ ] No `file:` dependency pins left behind (`npm run assert:no-file-deps`)
- [ ] No secrets, `.env` values, or production data in the diff
- [ ] UI changes exercised in the browser (changed flow and any page that shares the same state)

## Notes

<!-- Upgrade or operator impact, if any. Add a line under Unreleased in CHANGELOG.md when users need it. Security fixes stay private until the maintainer coordinates disclosure (SECURITY.md). -->
