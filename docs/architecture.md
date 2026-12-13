# Architecture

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
