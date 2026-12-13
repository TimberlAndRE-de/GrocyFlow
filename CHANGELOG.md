# Changelog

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
