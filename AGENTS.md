# Agent instructions

## M4-UX local authorization (2026-12-23)

Owner approved the settings navigation and presentation redesign from 60ee50d,
runtime baseline 11afe3e, schema 9. Implement grouped mobile settings/subpages,
responsive desktop sidebar, unified supported notification channels, modern SMTP,
history/back/focus and unsaved-draft handling. Preserve all existing permissions,
API consent/security semantics and scan request counts. No schema/backend/business
changes unless a small compatible UX API adjustment is actually necessary and
documented. No stock/scanner/shopping/due/history redesign, M5, push/PR/merge/tag,
release/image publication/deployment/TIMBERHOME. Local commits, synthetic local
SMTP/PG/browser tests/screenshots and #76/#68 updates authorized. Finish
docs/v1.0.0-m4-ux-review.md and present key real screenshots directly, then stop
for Owner acceptance. Physical device/NAS, remote security and release gates stay open.

## M4 local implementation authorization (2026-12-22)

Owner approved docs/v1.0.0-m4-plan.md packages M4.1-M4.8 and all 16 criteria,
with the binding clarifications in the current M4 implementation attachment.
Implement additive schema 9, transactional facts, asynchronous projection and
bounded persistent outbox in the existing App process. Separate private SMTP
key, mandatory verified TLS, current personal consent, restore quarantine and
safe bounded retries/unknown semantics are mandatory. Local commits, synthetic
PG18/SMTP/container/recovery/performance/browser tests and #76 updates authorized.
Only local SMTP sinks; no external provider connections or real email.
Preserve M1-M3, historical migrations/receipts, scan requests and cumulative
p95 budget. No additional permanent services or automatic startup migrations.
No push/PR/merge/release/tag/image publication/deployment/TIMBERHOME, M5 or M6.
Genuine Gmail delivery, remote CI/security, physical device/NAS and final release
gates remain open. Finish docs/v1.0.0-m4-review.md and stop for Owner acceptance.
This explicitly supersedes the older M4 planning-only restriction below.

## M3 accepted; M4 planning only (2026-12-22)

Owner has given final local technical and optical acceptance for M3 #75,
including final presentation commit 129b39f and evidence/report commit 3a0be51.
No further M3 UX changes. Authorizes formal closeout, evidence/completeness audit,
documentation/local commits and updates to #75/#68. M4 #76 is planning only:
submit concrete architecture, work packages and acceptance criteria for approval.
No M4 source/schema/dependency/config implementation, push/PR/merge/release/tag,
image publication/deployment/TIMBERHOME access. Global remote CI/CodeQL/Trivy,
physical smartphone/NAS and final release gates remain open.
This supersedes historical statements that M3 is still pending Owner acceptance.

## v1.0.0 M3 UX authorization (2026-12-22)

Owner requests a dedicated compact history view, collapsed filters/details,
accessible whole-row disclosures, deterministic identity avatars and German
presentation, with real synthetic browser evidence. Local implementation,
tests/containers/screenshots, commits and progress in existing #75 authorized.
Schema 8, persistence, transactions, commands, auth, pagination and recovery stay
unchanged; a small documented additive read projection is permitted if necessary.
No push/PR/merge/release/tag/image publication/deployment/TIMBERHOME or M4.
M3 remains pending explicit Owner acceptance after UX correction.

## v1.0.0 M3 authorization (2026-12-21)

Owner accepted local M2 f4a593f/5419d00 and authorizes full local M3 history,
synthetic tests/containers/performance, necessary additive schema 8, local commits
and progress in #68/#74/#75. Preserve M1/M2, atomic history, exact quantities,
scan UX/request count and recovery contracts. No push/PR/merge/release/tag/image
publication/deployment/production access, M4-M6, undo or #69. Stop for M3 review.
Remote CI/CodeQL/Trivy and physical smartphone/NAS remain final gates.
This supersedes the M2-only authorization below.

## v1.0.0 M2 authorization (2026-12-21)

Owner accepted local M1 fa92820/7dca8f8 and authorizes full local M2, synthetic
tests, schema changes as needed, local commits and progress in #68/#73/#74.
Preserve all M1 security/scan/business contracts. No push/PR/merge/release/tag,
image publication, deployment, production access, M3-M6 or #69. Stop for M2 review.
Remote CI/CodeQL/Trivy and physical smartphone/NAS remain final gates.
This current authorization supersedes the M1-only restriction below.

## v1.0.0 M1 authorization (2026-12-21)

Owner approved the architecture and local implementation/commits for M1 only.
Start from verified origin/develop f00206f (same tree as released v0.6.0).
Implement additive identity schema, Argon2id, persistent sessions/login limits,
CSRF, role foundations, private operator bootstrap/recovery, forced password
change, actor-bound commands/receipts/cancellations/reconciliation and browser
isolation. Basic login/password UI is included; full M2 user/profile UI is not.
Public tracking issues #73–#78 and links to #68/#67/#52 were explicitly authorized.
Preserve scan UX/request count, exact quantities, backup architecture, two
permanent services and manual start. Synthetic isolated data only. No startup
migrations, TIMBERHOME access, push/PR/merge/release/image publishing/deployment
or M2–M6 implementation. Stop after M1 for Owner review. Current request
supersedes historical prohibitions on v1.0.0/schema changes below.

## v0.6.0 final release authorization (2026-12-19)

Owner approves official postgres:18-trixie as the moving default tag for Dockhand
update detection. Official DB security scans are informational monitoring;
App/operator security gates and all runtime hardening remain unchanged. No own
PostgreSQL images. Existing compatibility/integrity/recovery evidence accepted;
finalize CI/release/ADR/docs and run regular CI, without new DB investigations or
test concepts. After successful CI, PRs, merge through develop/main and v0.6.0
publication are authorized; close #70 after successful release. Provide complete
Compose/env changes and concrete TIMBERHOME upgrade instructions. No production
access or changes, external app activation, or 1.0.0 work. This supersedes earlier
v0.6.0 release prohibitions and official-DB security blocking policy below.

## v0.6.0 authorized local infrastructure implementation

Owner subsequently authorized pushing feat/v0.6.0-container-maintenance from
bb2898f and necessary in-scope technical correction commits to that branch, plus
complete isolated GitHub CI and updating docs/v0.6.0-review.md. No PR, merge,
tags, image publication, external app activation, production access or deployment.
This supersedes only the local-only/push prohibition below for that exact branch.

Owner approved issue #70 and the analysis report on 2026-12-18. Implement from
verified v0.5.1/main on a development branch. Local edits, builds, disposable
synthetic tests and commits are authorized. No push/PR, merge, tag, image/release
publication, TIMBERHOME access, production secrets/data or 1.0.0 implementation.
Keep schema 5, manifest 1, all migrations/business/frontend/scanner contracts and
existing test/security gates. Two permanent services, restart no. Official
postgres:18-trixie may contain gosu only with UID/GID 999:999, no-new-privileges
and existing private network/no published ports. App/operator remain without
server/privilege-switch tools. Failed official-image security gates require an
Owner decision, never automatic policy exceptions or a custom security image.
Report unexecuted Docker/CI gates honestly; request separate push permission only
after local implementation is reviewable.

## Official v0.5.1 release authorization

Owner approved PR #65 at 39d6dd31cbd0081854644203d70c0b2c3894007a and CI #129.
Correct interactive SSH error handling and Docker-inspect state checks, complete
green CI, merge through develop and a release PR to main, then publish official
v0.5.1 and immutable AMD64 app/operator/PostgreSQL images through the established
gates. Preserve schema 5, manifest 1, original PGDATA/roles/secrets and all old tags.
No TIMBERHOME access, production deployment/migration, private inventory or issue
closure. Productive acceptance remains with the owner. This authorization
supersedes the historical draft-only restrictions below.

## v0.5.1 security amendment

Owner authorizes preparing and testing a new linux/amd64 0.5.1-postgres image
for CVE-2026-150246, official Debian passwd/login.defs >=1:4.17.5-0+deb13u1.
App/operator/database release candidates must all be verified and scanned without
exceptions. Preserve PostgreSQL 18, existing PGDATA, roles, secrets, schema 5 and
manifest 1. Test controlled reuse/restart/rollback of an existing database and
backup/restore. This supersedes the earlier requirement to keep the database image
on 0.4.0. Keep PR #65 draft on fix/v0.5.1; no production access, merge, tag, release,
publishing or issue closure until renewed explicit owner approval.

## v0.5.1 authorized draft

Implement #61–#64 from current develop: camera cover/visible ROI, global 2000ms
camera cooldown plus existing absence/idempotency protection, aligned batch actions,
hide physical-zero products without deletion, exact date-aware available/expired
planning shared by shopping/minimum notices, midnight/resume refresh, safe backup
start-rejection diagnostics and corrected upgrade-history validation. Schema 5 and
manifest 1 stay unchanged; ask before any new migration. App/operator version 0.5.1,
PostgreSQL 0.4.0, no new mandatory configuration. One draft PR to develop only;
no merge/tag/release/image publishing, TIMBERHOME access, private inventory or issue
closure. Existing history/tests/security/FEFO and manual demand remain protected.

## Official v0.5.0 release authorization

The owner completed technical review of PR #59 and authorizes executable upgrade/
operator-switch/rollback documentation, full green CI, merge through develop and
a release PR to main, then official v0.5.0 and immutable AMD64 app/operator images.
Keep PostgreSQL on its existing 0.4.0 digest. Preserve all data/secrets and explicit
schema-4/5 recovery; no startup migration. Do not access TIMBERHOME, deploy/migrate
production, import household data or close issues. Physical smartphone, NAS and
external Dockhand restore remain unverified owner acceptance. This authorization
supersedes the historical draft-only release restrictions below.

## v0.5.0 draft scope and permanent product principle

Im Hintergrund intelligent. Im Vordergrund einfach.
Keep known-barcode purchase/consume at the existing interaction/request count:
no OFF/matching/admin dialogs, no disruption from optional enrichment failures.
The current owner assignment authorizes #51–#58, additive explicit migrations,
local catalog/icons/matching, shared notifications, settings and recovery docs.
The owner approved the initial 327-type/16-category catalog in principle and
requested the documented optimization, additions and private coverage check if
the review files are available. 350 is not a hard limit. Provide the full revised
catalog and optimization report. Preserve all stock, types, assignments, exact units, minimums, receipts,
history, secrets and backups. No startup migration or unsafe auto-merge of types.
One draft PR against develop only; no merge/tag/release/image publication, issue
closure, TIMBERHOME access or private household data/import. Exactly two permanent
services. Test old/new backup restore, migration, metadata and recovery explicitly.

## Official v0.4.2 app-only release authorization

The owner approved PR #49 at 679bee5074a44494da49a4c4431ff786d0bcb0b1.
Finalize release documentation and app-only publishing gates, merge through develop
and a release PR to main, then publish v0.4.2 and its immutable AMD64 app image.
Keep PostgreSQL/operator at their existing 0.4.0 digests and #42/#45–#48 open until
productive acceptance. No TIMBERHOME access or household import. Preserve schema 4, manifest 1,
all data/secrets/receipts and existing exact transaction/quantity semantics.
App-only update; no structural Compose/env change, new services or dependencies.
Use disposable synthetic test environments only. Keep #42 open for production retest.

## Official v0.4.1 app-only release authorization

The owner approved PR #43 and reviewed implementation 47dda59dac7e496f083fb04dcbba47e28c59709f.
Finalize release documentation and app-only publishing gates, mark PR #43 ready,
merge through develop/main, and publish v0.4.1 and its immutable AMD64 app image.
Keep PostgreSQL/operator images at 0.4.0 and issues #39–#42 open until production acceptance.
Preserve schema 4, existing stock/images/secrets, exact quantities, atomic receipts,
FEFO, partial backend consumption, shopping and backup/restore. No TIMBERHOME
access, household import or production data changes. No structural Compose/env changes.
Test synthetic disposable
PostgreSQL and browser fixtures only; document app-only update/rollback.

## Official v0.4.0 release authorization

The owner's final release assignment supersedes historical milestone restrictions
on integration, publication and issue closure. Merge reviewed PRs #32–#36 in
dependency order, fix the concrete backup publication/status finding, release
exact version 0.4.0 through develop/main and publish only its three versioned
AMD64 app/PostgreSQL/operator images. Close #21–#28 after release; keep #29–#31
open. No TIMBERHOME access/deployment, Grocy database changes or private inventory
bootstrap. Physical-device and NAS performance acceptance remain owner gates.

## Standalone M5 scope

The operator authorizes issues #29/#30 from reviewed M4
9a4f078fbc73972207ff87ac327dc3f63ed94422 on feat/standalone-m5.
Keep PRs #32–#35 as unmerged stacked dependencies. Implement two permanent
services, private PG18, explicit migrations, consistent authenticated DB/image
backups and isolated restore rehearsal. Rotate restored command epochs and require
explicit operator acknowledgement; never replay pre-restore commands. Use synthetic
isolated credentials/volumes only. No TIMBERHOME access, private inventory files,
bootstrap/import, production/proxy changes, publishing, merge or issue closure.
Report hardware/storage and physical-device acceptance gaps honestly. Stop at M5.

## Standalone M4 scope and continuous scanner amendment

The operator authorizes issues #27/#28 on feat/standalone-m4 descending from
reviewed M3 2a232d567ca4ac089f9aecfafbe5c364a6da3c93. Preserve the unmerged
M0–M3 dependency stack. PostgreSQL 18 is the standalone source of truth.
Implement direct OFF, durable private images, conservative owner-confirmed
classification, atomic first purchase/type selection and the standalone mobile UI.
The mandatory amendment supersedes the historical scanner-stop instruction:
keep the camera mounted, accept one intentional scan at a time, book one package
in Mini-Lädchen with no due date, and signal success only after confirmed commit.
Consumption scans use Mini-Lädchen FEFO with undated FIFO. Require observed
barcode absence to rearm; pause acceptance for ambiguous outcomes and reconcile
the same durable command. Batch date edits are versioned metadata operations.
Use only synthetic isolated fixtures. No private inventory files, bootstrap,
production deployment, M5 backup/cutover, merge, issue closure or publishing.
Stop after M4 for owner review.

## Standalone M3 scope

The operator authorizes only issue #26 on feat/standalone-m3 descending from
reviewed M2 307305a3e628f1c5035ba1a22b2cdd7353ac804a. PRs #32/#33 remain
unmerged stacked dependencies. Preserve RC3 routes, production and all existing
branches. Use the M1 exact kernel and shared M2 command executor. Type assignment,
minimums, manual demand, cart/finish and typed stock effects must obey the same
type-first lock order and transaction/receipt boundary. No OFF, images, frontend
switch, bootstrap, deployment, merge, publishing or issue closure. Synthetic PG18
fixtures only; no private inventory access. Stop after M3 for owner review.

## Standalone M2 scope

The operator now authorizes issues #23, #24 and #25, descending from reviewed
M0/M1 commit bcf4713fe44c606d1e22d7735850de9a8381e915 on feat/standalone-m2.
PR #32 remains an explicit unmerged dependency; do not merge or rebase it.
Implement the atomic server-side inventory engine, not later milestone features.
Keep production/RC3 routes unchanged. Synthetic disposable PG18 fixtures only.
Do not access household data or run the external bootstrap. No merge, publishing,
deployment or issue closure. See docs/standalone-m2.md for the command contract.

## Standalone M0/M1 scope (this branch)

The operator authorizes only issues #21 and #22 against pinned RC3
627db116f7647862e8c4a1199866e7332c8a10d5. The approved standalone contract
in docs/adr-standalone-foundation.md supersedes the historical Grocy-only/no-database
rules below for this foundation. PostgreSQL 18 is the standalone source of truth.
Keep the RC3 application paths functioning as an explicitly transitional regression
baseline; do not connect them to PostgreSQL or implement later milestone workflows.
Never access production credentials, networks, volumes, SMB data or private inventory
exports. Use synthetic isolated fixtures only. No publishing, merge, issue closure,
bootstrap/import tooling, OFF requests or production deployment in M0/M1.

All database migrations are explicit operator actions, never startup effects. Preserve
parameterized access, exact numeric strings/fractions, least privilege and no blind
mutation retries. No JavaScript floating-point authority for business quantities.

Target v0.3.0 (issues #11–#15), preserving accepted v0.2.0 functionality. Preserve draft PR #7 and the running TIMBERHOME installation. SvelteKit/Svelte 5, TypeScript, mobile-first PWA, Tailwind/shadcn-svelte, Lucide, ZXing. Grocy is the only persistent data source. Never expose API keys to browsers. No database, OCR, batch photos or user management. Require authenticated access before any API operation. Never retry ambiguous writes automatically. Stop scanner before booking. Use Grocy conversion factors and stock units; fail closed on missing conversion. Delegate FEFO to Grocy. Test before release; do not publish from develop.

## Writer ownership

Follow [the accepted exclusive Grocy backend ADR](docs/adr-exclusive-grocy-backend.md). Native concurrent writers are unsupported; all household writes go through one active GrocyFlow server. Preserve all remaining data integrity and recovery gates. Reassess before enabling any additional writer.
