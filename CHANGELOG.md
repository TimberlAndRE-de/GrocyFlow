# Changelog

## 1.0.1 (release candidate)

- Correct Trivy severity handling and distinguish infrastructure failures from
  findings. Keep full reports, secret checks and CycloneDX inventories.
- Pin glob 15.0.14 under node-pg-migrate only. The operator drops six package
  findings affecting five CVEs. No CVE exclusions.
- Verify backup and restore in both directions with 1.0.0. Schema 9, backup
  manifest 1, historical migrations and the PostgreSQL deployment stay unchanged.
- See [release notes](docs/release-v1.0.1.md) and
  [upgrade and rollback](docs/deployment-v1.0.1.md).

## 1.0.0

- Personal accounts, roles, persistent sessions and administrative recovery replace
  the shared password. Additive, explicit schema migrations 6–9.
- Personal profiles and settings, protected activity history and actor-bound
  command reconciliation. Existing stock, quantity and receipt contracts retained.
- Persistent in-app notifications and optional verified-TLS SMTP, personal
  consent, digest and restore quarantine.
- Manual barcode-free product creation, refill and later barcode binding.
- Optional household name; one independent installation per household.
- App and operator version 1.0.0; official PostgreSQL 18 Trixie remains independently
  maintained. No automatic migration or deployment. Upgrade requires a verified
  schema-5 backup and separate operator-managed migration and admin bootstrap.
- Physical NAS, Dockhand, smartphone/PWA and actual Gmail delivery remain open.
  See [release notes](docs/release-v1.0.0.md) and [upgrade](docs/deployment-v1.0.0.md).

## 0.5.1 — 2026-12-16

- Security amendment: 0.5.1-postgres with official Debian passwd/login.defs
  fixes for CVE-2026-150246. Verify finished package versions, scan all three images
  and rehearse controlled existing-cluster replacement/restart/rollback. No PGDATA,
  role/secret/schema migration; production access remains excluded.
- Runbook correction: read-only Docker inspect checks replace Compose ps status
  decisions; strict procedures execute in a child shell so an error preserves the
  interactive SSH session. Fail-closed state/error and parent-shell regressions.

- #61: cover-cropped camera preview and matching decoder ROI, global 2000ms
  camera cooldown in addition to observed absence; aligned 48px batch actions.
- #62: hide physical-zero stock cards without deleting metadata; exact shared
  physical/available/expired planning, date edits and local midnight/resume refresh.
- #63: safe `insufficient_backup_window` rejection status and CLI exit 3, preserving
  the last verified backup and all existing deadline/recovery protections.
- #64: verify migration-history prefix and expected append separately from the
  full old business-data fingerprint; corrected executable upgrade documentation.
- App/operator/PostgreSQL images 0.5.1; schema 5/manifest 1 and PostgreSQL 18 retained.
  No new migration, mandatory configuration, secrets or production actions.

## 0.5.0 — 2026-12-15

- #55: additive schema 5, 391 reviewed household product types in 16 editable
  categories, local licensed symbols, aliases and verified original OFF taxonomy.
  Existing IDs, units, minimums and assignments are preserved; homonyms remain
  explicit conflicts rather than automatic merges.
- #56: deterministic local suggestions for unknown barcodes, multilingual synonyms
  and conservative taxonomy specificity; confirmed rules retain their existing
  automatic path. Known scans require no additional OFF or matching requests.
- #57: category-grouped shopping tiles and list presentation share the existing
  exact demand/cart semantics, optimistic checks and explicit finish.
- #51/#52: readable OFF details with verified nutritional bases, absence states,
  local image status and durable optional-error warnings; stock remains committed.
- #53/#58: shared persistent notification history/preferences, server-side due
  checks, minimum transitions, verified backup outcomes and central settings.
  About displays actual package/build/schema metadata and license attribution.
- #54: one product context menu, Escape and safe outside closing.
- German independent disaster-recovery instructions and schema-4/5 operator support,
  including validation before ACK. Schema migration requires updated app **and**
  operator; PostgreSQL 0.4.0 remains compatible. No app-only downgrade after migration.
- Owner-authorized release of app and operator for AMD64, retaining PostgreSQL
  0.4.0. Explicit executable operator switch, schema-4 rollback and release gates.
  No production deployment, migration or private inventory import is performed.

## 0.4.2 — 2026-12-13

- #45: visible type minimum/aggregate, direct versioned edit and optional atomic
  initial minimum for new types; separate compact type/rule management from stock.
- #46: viewport-modal scanner with inert background, focus/scroll return and a
  coordinated single-dialog clarification flow preserving continuous camera/receipts.
- #47: fix OFF taxonomy/owner-category count mismatch; bounded readable German
  suggestions, optional empty fallback, original evidence and manual overrides kept.
- #48: concise exact shopping totals and short units, separate package requests,
  subtle origin, optional breakdown and clear checked state; no demand logic changes.
- App-only release: no schema/backup/config/dependency migration. PostgreSQL and
  operator remain at their existing immutable 0.4.0 references.

## 0.4.1 — 2026-12-13

- #39: floating safe-area scan actions, Fälligkeit tab, round per-batch controls,
  product action disclosure and separate OFF information dialog.
- #40: prominent scanner close button; brief green/yellow/red frame, symbol and
  text; optional distinct tones and confirmed-persistence double beep. Missing
  audio/vibration never changes booking outcomes; held-barcode gate is retained.
- #41: one-click complete selected-batch consumption with server-locked remaining
  quantity, stale version checks, idempotency, exact movement and demand updates.
  Partial backend consumption remains supported.
- #42: optional category, exact automatic same-unit/standard physical conversions
  from the shared quantity kernel, manual factors only when required, explicit
  physical incompatibility and clearer field-specific validation.
- No schema migration, new dependencies or infrastructure/configuration change.
  App-only release; PostgreSQL and operator images remain at 0.4.0.

## 0.4.0 — 2026-12-13

Official standalone edition integrating reviewed M0–M5, PRs #32–#36.

- PostgreSQL 18 is the sole persistent backend; exact quantities, atomic stock,
  durable receipts/cancellations and command-epoch recovery.
- Continuous checkout scanning: one package in Mini-Lädchen, confirmed beep,
  intentional repeated scans, conservative OFF auto-creation and focused clarification.
- Stock/due views, FEFO/exact batch consumption, independent product types,
  minimums, shared automatic/manual/quantityless demand and free text.
- Private immutable images, owner overrides, mobile PWA, secure shared login.
- Two manually started AMD64 services; separate short-lived operator tooling.
- Consistent signed PostgreSQL/image nightly backups at 23:30 Europe/Berlin,
  before Dockhand 00:30; two nightly sets and protected maintenance sets.
- Fix completed-backup classification: post-publication retention/status failures
  cannot invalidate or delete the committed recovery set. Completed directories
  are discoverable; startup/operator reconciliation repairs lost status after shutdown.
- Fresh-target restore verifies integrity, rotates epochs and requires explicit
  acknowledgement of a completely verified restore.
- Official versioned GHCR application, database and operator images; no offline
  archive or source checkout required for Dockhand deployment.

Physical Android/iOS acceptance, real NAS performance and operator-led two-hour
RTO remain open under #29/#30. The accepted autumn DST interval is 25 hours.
Private inventory bootstrap (#31) is separately authorized and not executed.
