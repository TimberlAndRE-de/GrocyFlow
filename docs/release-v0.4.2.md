# GrocyFlow v0.4.2

Owner-approved app-only release of PR #49, reviewed implementation
`679bee5074a44494da49a4c4431ff786d0bcb0b1`.

- #45: visible type minimum/aggregate, direct versioned edit, optional initial
  minimum atomically saved with a new type/purchase, separate compact management.
- #46: viewport-modal scanner with inert background, focus/scroll return, camera
  release and one coordinated clarification flow; confirmed feedback preserved.
- #47: fix the OFF category-list/owner-category count mismatch; bounded readable
  German suggestions or empty optional category, original evidence and overrides kept.
- #48: clear exact shopping totals, short units, separate unquantified packages,
  subtle origin, optional breakdown and checked state. Demand semantics unchanged.

No database migration: schema contract 4 and backup manifest 1 remain compatible.
Only `ghcr.io/timberlandre-de/grocyflow:0.4.2` changes. PostgreSQL and operator
remain at their existing immutable 0.4.0 digests; no structural Compose/env change,
new secret, role, dependency or service. Existing data/images/receipts are preserved.

Full CI covers unit, real PostgreSQL, HTTP/security, mobile/desktop browser,
historical integration/browser, backup/restore, audit, runtime smoke, Trivy and CodeQL.
Release gates require exact main HEAD and successful final CI. The exact AMD64 app
candidate is tested with the published 0.4.0 PostgreSQL/operator images, scanned,
published without rebuilding and verified by anonymous pull and runtime smoke.
Existing immutable image tags are never overwritten; no rolling alias is introduced.

See [update, rollback and acceptance](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.4.2/docs/v0.4.2-review.md).
Compose/.env: `/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow`.
Persistent data: `/volume1/docker/grocyflow`.
Before owner-led deployment, pause scans/reconcile and verify a protected maintenance
backup. Change only the app image, recreate app-m5 and reload browsers/PWAs.
App-only rollback to the recorded immutable 0.4.1 reference needs no DB restore;
confirmed movements and saved minimums/categories/shopping state remain.

No TIMBERHOME access, deployment, production data/credential change or household
import is performed by publication. Physical smartphone and real NAS performance
acceptance remain owner checks. Issues #42 and #45–#48 remain open.
