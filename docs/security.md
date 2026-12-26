# Security

Lokale Sicherheitsnachweise f?r v1.0.0 ? [Installation und Recovery](deployment-v1.0.0.md) ? [Gate-Matrix](v1.0.0-m6-review.md). Die Produktionsfreigabe bleibt bei v0.6.0.

Für Version 0.6.0 gilt die Owner-Entscheidung vom 19.12.2026 und die
[unabhängige Container-Wartung](container-maintenance.md) mit täglichen
Inventar- und wöchentlichen offiziellen PostgreSQL-Kandidatenscans. Die bisherigen
Gates für eigene App-/Operator-Images bleiben erhalten. Scans des offiziellen
`postgres:18-trixie` sind Information und Überwachung, kein pauschales Release-Gate.
Die folgenden v0.5.1-Regeln dokumentieren den historischen eigenen DB-Release.

The owner approved preparing `0.5.1-postgres` for CVE-2026-150246, superseding
the earlier unchanged-0.4.0 database-image boundary. All three finished images
must have official passwd/login.defs >=1:4.17.5-0+deb13u1 and pass the existing
HIGH/CRITICAL Trivy gate. Build assertions, independent runtime dpkg comparison,
platform/source metadata checks and digest-based post-publication recovery tests
fail closed. No ignore entry, lower severity threshold or old tag overwrite.
Publishing is owner-authorized through the release gates; production remains separate.

## v0.5.1 boundary

The [v0.5.1 review](v0.5.1-review.md) preserves authentication, Origin checks,
receipts, epoch fencing, exact quantities and least-privilege roles. Authenticated
view composition can trigger bounded idempotent derived day maintenance, never
inventory/manual-demand mutations. Restore-pending gates exclude this maintenance.
Backup diagnostics expose allowlisted codes and fixed safe messages only; rejected
starts never start a dump, weaken the deadline or replace the last successful set.
No production/NAS access, private inventory, extra secrets or new migrations.

## v0.5.0 draft boundary

All new master-data, preference, About and notification endpoints use the existing
authenticated cookie, Origin/CSRF checks, bounded JSON bodies and private-cache
policy. Administrative writes share atomic command receipts, cancellation,
epoch fencing and per-row version checks. Runtime cannot migrate; schema 5 is
explicit. No additional credentials, user accounts or permanent services.
Existing units with products, shopping entries or enabled rules are protected;
archival never cascades through inventory/history. Homonymous catalog entries
are reported without changing old IDs, quantities or manual choices.

Catalog assets are local, provenance-hashed and allowlisted. Original SVGs are
checked for active/external content; user-supplied arbitrary icon paths are
rejected. OFF text is rendered as text, never raw HTML/JSON. Image SSRF, bounded
streaming, real decoder checks, immutable hashes and durable publication remain
enforced. Optional image errors have explicit invalid/download/storage/unavailable
classes; ambiguous commands and confirmed revision conflicts are not falsely
classified as download failures. A failed enrichment never reverses confirmed stock.

Only the expressly requested `catalog.optional` diagnostic event may include
bounded numeric product IDs and numeric 8–14-digit barcodes for tracing an optional
failure. This is a narrow exception to the earlier default no-barcode logging
rule. No provider response, arbitrary exception, cookie, secret, token, SQL value
or raw source URL is logged. Protect local log retention as household diagnostic
data. Notification titles/targets/history are authenticated household data and
never service-worker cached or sent to external notification infrastructure.

Backups include schema-5 configuration/history and preserve manifest-1 signatures.
The operator supports old/new contracts, verifies recovery sets before restore
and rechecks current schema, image files and ledger before ACK. Secret recovery
uses the original password-manager attachments; rotating a lost signing key
cannot make old signatures valid. See the German
[disaster-recovery runbook](disaster-recovery.md). No private household files are
part of this repository, CI fixtures or screenshots.

The [v0.4.2 draft](v0.4.2-review.md) preserves authentication, roles, epochs and
receipt hashes for existing drafts. Category validation remains bounded; only
allowlisted category/minimum validation messages are exposed, never SQL/provider
exceptions. Background UI is inert while dialogs are active; clarification pauses
scan acceptance without losing the mounted camera or ambiguous command reference.
No production access or release publication is authorized by this draft.

M5 separates runtime, read-only backup and operator credentials. Read the
[backup integrity, secret escrow and restore interlock requirements](standalone-m5.md).
Recovery sets contain private household data and require protected external storage.
Only the owner performs cutover; no production action or inventory import is authorized.

M4 retains authentication/origin/receipt/epoch checks for the new standalone API. Read the [M4 image, metadata and cancellation boundaries](standalone-m4.md) before evaluation. External I/O never runs in business transactions; runtime roles cannot alter audit history. No production cutover is authorized. Earlier scope statements below are historical.

Standalone M3 retains the [same receipt/epoch/role boundary](standalone-m3.md)
for catalog and shopping commands. No new HTTP route or credentials are introduced.

Standalone M2 adds the [command, epoch, role and reconciliation boundaries](standalone-m2.md)
without exposing a new HTTP route or changing the existing authentication.

The standalone M0/M1 foundation uses the new
[role, migration, exact-value and lifecycle boundaries](adr-standalone-foundation.md).
It is not yet wired to HTTP routes. The historical Grocy security contract below
continues to protect the unchanged RC3 regression runtime.

Current supported RC2 follows the accepted exclusive-writer contract; see [delivery and safety evidence](v0.3.0-rc.2.md). Earlier blocked-status sections below are historical findings, retained as evidence, not current publication status.

v0.1.0 uses a shared household password, configured with GROCYFLOW_PASSWORD in the runtime .env alongside GROCY_API_KEY and GROCYFLOW_SESSION_SECRET. No user database. Future Grocy user integration is out of scope. Fail closed if secrets are missing. Use constant-time password verification, rate-limit login attempts, signed expiring session cookies (30 days proposed default), Secure, HttpOnly, SameSite=Lax, logout, and origin/CSRF checks for mutations. Authenticate all private pages, endpoints and image routes. Never expose API key or session secret to client bundles or logs. Restrict external image downloads against SSRF. No arbitrary proxy paths or blind write retries. HTTPS required; test direct port bypass, unauthorized requests, session expiry and logout. Do not cache private data in service worker. Production release requires security acceptance.

## v0.2.0-rc.1 extension

See [RC implementation, verification, deployment and acceptance](v0.2.0-rc.1.md) for issues #8, #9 and #10. Existing v0.1.0 booking and security requirements continue to apply. This is a draft test candidate; household acceptance remains pending.

## v0.3.0 safety gate (2026-12-12)

Implementation is blocked before feature changes because the supported Grocy 4.7.1 writes do not protect the required shared-list operations from silent concurrent native edits. See the [source evidence, fault models, unblocking criteria and future acceptance checklist](v0.3.0-blocker.md). Existing v0.2 behavior, timeout logging fix and deployments are preserved; no 0.3 image is published.

## v0.3.0 security extension

Normal operation requires one GrocyFlow server as the sole application writer. Restrict native UI/API credentials and disable business integrations; maintenance requires stopping and quiescing writers. This is an operating contract, not fencing. Concurrent household clients are serialized; one-use session tokens, CSRF, secure cookies and server-only API communication are preserved. A stable separate `GROCYFLOW_METADATA_SECRET` signs owned state and immutable recovery events. Back up this key; never replace it automatically. Tampering, incompatible schema, unexpected native row state and unresolved writes block mutations. Recovery plans contain private API intent bodies and must remain local. See [recovery and limitations](v0.3.0.md). No secret or raw payload is added to structured logs.

## RC2 security and privacy

`GROCYFLOW_PRODUCT_DIAGNOSTICS` is a separate explicit opt-in, default false. It exposes bounded product/barcode/selected OFF/conversion details; protect log retention and disable after diagnosis. Credentials, headers, cookies and raw OFF responses are never logged. Ordinary debug timings remain privacy-safe. Conversion proofs are purpose-bound, HMAC-signed and checked against fresh native metadata inside the writer queue. New batch/conversion/stock-demand endpoints use existing authentication, CSRF, body limits and one-use mutation tokens. Native target token `default`, absent/zero/non-numeric location and nonfinite stock amounts are rejected before stock mutation. [RC2 details](v0.3.0-rc.2.md).

## v0.3.0-rc.3 reliability update

See [RC3 architecture, precision incident, compact durable protocol, signed row migration, verification, limitations and operator acceptance](v0.3.0-rc.3.md). Earlier release reports and exclusive-writer blocker evidence remain historical records. RC3 keeps the existing secrets/configuration and sole-writer contract; migration of owned shopping metadata is forward-only, so image-only RC2 rollback is unsupported.
