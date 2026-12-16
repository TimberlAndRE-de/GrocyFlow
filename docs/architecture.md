# Architecture

The v0.5.1 security amendment prepares app/operator/PostgreSQL images together.
PostgreSQL remains 18 on the same cluster, data directory, roles and secrets;
only the Debian security packages change. Schema 5/manifest 1 and explicit-only
migrations are unchanged. See [controlled image replacement and recovery evidence](security-v0.5.1-postgres.md).

## v0.5.1 draft: calendar-aware planning

See [the full calculation, locking and read-boundary review](v0.5.1-review.md).
Positive physical batches are split into available/expired using the configured
household calendar day; real past best-before/use-by dates are excluded from
planning, without altering physical inventory. Exact type conversions and the
existing command/receipt transaction remain authoritative. HTTP view composition
may await idempotent daily derived shopping/notification maintenance; pure engine
list/type reads remain read-only. This narrow exception never reduces manual
demand or books stock. Day markers are process-local scheduling hints, not cached
quantities. Bulk queries and ordered type locks avoid N+1 reads and stale shortage
overwrites. Schema 5, backup manifest 1 and the two-service topology are unchanged.

## v0.5.0 draft: simple daily use, explicit administration

**Im Hintergrund intelligent. Im Vordergrund einfach.** Schema 5 is an explicit,
additive operator migration over the reviewed schema-4 engine. Existing
`product_types` gain nullable catalog/category identity plus icon/alias/taxonomy
metadata. Organizational categories reuse `categories`, distinguished from raw
OFF evidence. No second template/product-type model is introduced. Catalog
initialization has durable per-key decisions: existing homonyms are neither
merged nor overwritten; stable imported keys are unique and repeat-safe.
Stock, unit mappings, immutable movements, receipts, old rules and demand retain
their existing atomic semantics and exact rational arithmetic.

The local catalog is used only while staging unknown barcodes. Original taxonomy
IDs and ancestor relations are checked offline against a provenance-hashed
snapshot; runtime performs no taxonomy download. Local suggestions cannot alone
authorize automatic creation. Existing confirmed rules remain the automatic path.
Known barcode lookup returns before OFF/matching. No cache or extra persistent
service is introduced. Type/category administration uses the same command
executor, request hashing, durable receipts, epoch/cancellation fencing and
version CAS as other mutations. Used units cannot be changed and referenced
types/categories cannot be archived unsafely.

Shared preferences, notification conditions and bounded notification history are
PostgreSQL data. Per-condition advisory locking and generations coalesce repeated
checks, preserve read history and permit resolved conditions to recur. Due checks
run in the app process every five minutes even without a browser, using the
household timezone; minimum transitions use already-computed aggregates in the
stock/shopping transaction. No external job system or third container. Browser
polling reads only notification/preferences endpoints, never stock or images.
Backup success notices require verification of a completed set, not just a start
message. Optional lookup/image failures are reported outside stock transactions
and do not undo confirmed inventory. No email/push infrastructure is added.

Tiles and list render the same shopping entries and optimistic desired state.
View switching changes a versioned household preference; finishing/checking never
book stock. Product images remain immutable content-addressed local files. OFF
nutrition display never invents a basis, substitutes missing values with zero or
combines prepared and sold nutrition. About metadata is compiled from package.json
and the source SHA, while schema version comes from the validated database.

Manifest 1 already carries the schema contract. The updated operator verifies
schema-4 and schema-5 recovery sets using their respective digest, restores into
a fresh target, rotates epochs and validates the current DB/images before ACK.
Old backups can be restored first and explicitly upgraded afterwards. Schema-5
data cannot be downgraded by swapping only the app image. See
[disaster recovery](disaster-recovery.md) and
[catalog optimization](catalog-v0.5.0-optimization.md).

The [v0.4.2 draft](v0.4.2-review.md) reuses schema-4 type aggregates/commands for
visible minimums, adds an optional atomic initial minimum, coordinates scanning
and clarification in one modal, separates OFF taxonomy evidence from bounded owner
category suggestions and presents existing shopping quantities without changing
allocation. No migration, new service, persistent cache or per-product read is added.

M5 adds the [deployment and consistent recovery contract](standalone-m5.md):
two permanent services, explicit migrations, exported PostgreSQL snapshots with
immutable referenced images, authenticated atomic backup sets and restored-epoch
acknowledgement. No business schema or booking semantics change.

The current [M4 contract](standalone-m4.md) adds prepared OFF evidence, content-addressed images, atomic first-purchase/type selection and the standalone HTTP/mobile runtime. It supersedes the earlier milestone runtime boundaries below; historical RC3 uses a separate compile-time reference build.

The [standalone M3 contract](standalone-m3.md) extends the same atomic executor
with exact type aggregation, shared shopping and transactional purchase allocation.
The RC3 HTTP/UI runtime remains unchanged.

The [standalone M2 engine](standalone-m2.md) extends the M0/M1 foundation with
atomic inventory commands and forward schema v2. The existing HTTP/UI runtime
is retained for regression coverage and has not been switched.

Standalone M0/M1 on the dedicated integration branch follows the
[standalone foundation contract](adr-standalone-foundation.md). The Grocy-only
sections below describe the retained RC3 regression runtime, not the standalone
target or its PostgreSQL foundation.

Current: [v0.3 implementation and published RC evidence](v0.3.0.md), under the accepted exclusive-writer contract. The original safety-gate section below records historical findings; it does not describe current publication status.

SvelteKit server adapter Node, Svelte 5, TypeScript, PWA, Tailwind/shadcn-svelte, Lucide, ZXing. Server-side Grocy API only. Docker AMD64, same compose network as Grocy, internal http://grocy:80, frontend port 3000 mapped to 8102. No own database. Shared household password and signed expiring session cookie; runtime .env contains GROCY_API_KEY, GROCYFLOW_PASSWORD and GROCYFLOW_SESSION_SECRET. Browser accesses narrow authenticated frontend endpoints, never arbitrary Grocy proxy. Product pictures served via authenticated server route. No persistent frontend image directory. Future Grocy user authentication is out of scope. No public deployment until access protection verified.

## v0.2.0-rc.1 extension

See [RC implementation, verification, deployment and acceptance](v0.2.0-rc.1.md) for issues #8, #9 and #10. Existing v0.1.0 booking and security requirements continue to apply. This is a draft test candidate; household acceptance remains pending.

## v0.3.0 safety gate (2026-12-12)

The original implementation safety gate stopped feature changes because the supported Grocy 4.7.1 writes do not protect the required shared-list operations from silent concurrent native edits. See the [source evidence, fault models, unblocking criteria and future acceptance checklist](v0.3.0-blocker.md). Existing v0.2 behavior, timeout logging fix and deployments are preserved; no 0.3 image is published.

## Accepted writer ownership decision (2026-12-12)

See [ADR: exclusive Grocy backend](adr-exclusive-grocy-backend.md). The operator explicitly excludes concurrent native writers. The specific scope blocker is resolved; implementation and remaining safety gates are pending. GrocyFlow is the sole supported application writer, not an API-enforced fence.

## v0.3.0 operating extension

The implementation now follows the accepted [exclusive-writer ADR](adr-exclusive-grocy-backend.md). Native virtual parents, conversions and minimum calculations supply product types; native shopping rows plus a namespaced signed userfield and immutable journal supply shared demand and durable unresolved operations. [v0.3 architecture and recovery](v0.3.0.md) describes the queue, package-allocation semantics, fixed-count bulk reads, failure boundaries and manual reconciliation. The original blocker analysis remains historical evidence and must not be interpreted as API-enforced fencing.

## RC2 action and conversion extension

[RC2 architecture, API evidence and limits](v0.3.0-rc.2.md): shared conversion planning for purchase and stock assignment; operator-approved product-specific single-package Stück/Packung assumption; bounded OFF evidence and signed preview validation; exact stock-token/location batch targeting. Serialized mutations, journal v3 and secrets remain compatible with RC1. Only within-request reads are reused; no inventory cache or database is introduced.

## v0.3.0-rc.3 reliability update

See [RC3 architecture, precision incident, compact durable protocol, signed row migration, verification, limitations and operator acceptance](v0.3.0-rc.3.md). Earlier release reports and exclusive-writer blocker evidence remain historical records. RC3 keeps the existing secrets/configuration and sole-writer contract; migration of owned shopping metadata is forward-only, so image-only RC2 rollback is unsupported.
