# Standalone M2 atomic inventory engine

2026-12-13. Covers issues #23, #24 and #25 only. This branch is a descendant of
reviewed M0/M1 `bcf4713fe44c606d1e22d7735850de9a8381e915`. PR #32 is still an
unmerged dependency. `feat/standalone-m2` targets `standalone/v0.4.0`, which remains
at pinned RC3 `627db116f7647862e8c4a1199866e7332c8a10d5`. The PR therefore includes
the unchanged ancestor M0/M1 commits until the owner handles that dependency.
No merge, rebase or duplicate implementation of M0/M1 was performed.

PRs #7/#20/#32, main, develop and TIMBERHOME are unchanged. No household data,
private inventory exports, production credentials or source database are used.
No image is published. This is a server-side milestone, not a standalone deployment.

## Server integration boundary

- `src/lib/server/inventory/contract.ts`: strict DTO validation, transient draft
  preparation, canonical exact values and SHA-256 request hashing.
- `engine.ts`: typed purchase, consumption, opening-balance and receipt services;
  read-only barcode lookup (including zero stock), batches and immutable history.
- `services.ts`: future SvelteKit integration factory using existing structured
  logging, correlation context and LOG_LEVEL. It does not create an HTTP route.
- `tests/standalone/inventory-worker.mts`: disposable-only child process exercising
  the real command lifecycle across process death/restart. No production endpoint.

The working RC3 frontend/routes remain intact, still using their existing backend.
They are not switched to this engine. Future HTTP integration must authenticate,
check CSRF/origin, bound request bodies, stop scanners before booking, retain a
pending command key until reconciled and map internal errors to safe user messages.
Do not expose database exceptions or the test fault callback. Engine services accept
validated manual/synthetic product evidence only; full OFF integration is later work.

`prepareDraft` is pure: no database row, image or network request. Abandoning a scan
therefore leaves no permanent catalog entry. A confirmed unknown purchase creates
the draft, its barcode and explicit mapping, then its first batch, movement, active
state and receipt in one transaction. Duplicate names are allowed; duplicate barcode
creation conflicts without booking against an unexpectedly existing definition.
Different barcodes can reference one product in the schema. Catalog editing and
additional barcode-management UX are not introduced here.

Owner-confirmed package size/unit is required for a new definition. Repeat purchases
must use its stored version; there is no silent OFF/package overwrite. One barcode
purchase means one stored package, not one stock unit. Unit conversion reuses the
M1 exact kernel: identity, direct explicit product mapping or compatible canonical
physical scales. No graph guesses, mass/volume inference or global count equivalence.
Nonterminating/over-scale physical results refuse the command rather than round.

## Command and receipt protocol

Every intent has protocol 1, random stable command UUID, active persistent epoch,
action and normalized payload. Actions are `inventory.purchase`, `inventory.consume`
and `inventory.initial_balance`. Quantities and IDs are strings. Package/selected
batch versions are positive bigint strings, never floating point.

Normalization rejects unknown fields, unsupported versions, malformed IDs/UUIDs,
nonfinite/negative/overflowing quantities, invalid dates and missing owner confirmation.
It preserves opaque barcode strings, including leading zeros/case. Canonical decimal
strings normalize equivalent fractional spellings before hashing; object keys are
sorted recursively. Hash includes protocol, epoch, UUID, action and all normalized
business preconditions. There is one household installation/epoch; no user database.

One helper transaction performs the following:

1. Verify schema, role and durability configuration; lock/check active epoch.
2. Take transaction advisory lock for the command UUID; read committed receipt.
3. If matching epoch/action/hash exists, return that receipt **before** checking
   now-stale batch/catalog versions. A changed payload/action conflicts.
4. Otherwise acquire business locks and apply the exact inventory effect.
5. Insert completed receipt in the same transaction, then COMMIT once.

No committed pending/start/finish record, recovery journal or separate durable write.
Receipt keys are retained for installation lifetime. A failed pre-commit command has
no receipt or business effect; identity sequence gaps after rollback are normal.
Two physical scans with different intent UUIDs are distinct purchases. Idempotency
cannot infer whether a person accidentally rescanned; the future UI must preserve
the pending key instead of creating a new intent while the outcome is unknown.

## Locking, timeouts and concurrency

READ COMMITTED with explicit order:

1. Active epoch shared row lock, preventing an operator rotation during a command.
2. Command-key transaction advisory lock (namespace 470042).
3. Purchase barcode identity advisory lock (470043), fencing absent-row creation.
4. Discovered product type row, then product row; recheck membership after locking.
5. Barcode row and selected location; mappings/units are immutable during normal
   M2 operation. Maintenance must quiesce application traffic.
6. Candidate batch rows in ascending bigint ID. Allocation independently follows
   due date ascending, NULL last, received timestamp ascending, then ID.

Every command touches one product. Typed products take the type lock first and
increment its version; M3 will add type aggregate/shopping business effects. There
is no global inventory queue; unrelated untyped products can proceed concurrently.
Advisory-key hash collisions only add serialization; actual UUID/code uniqueness
and receipt identity remain separate constraints.

Pool remains bounded (default four, maximum ten); at most 32 queued checkouts per
pool, three-second acquisition/lock timeouts, ten-second statement timeout and
15-second transaction/idle transaction timeouts. Server transaction timeout also
bounds a callback stalled between queries. No automatic retry of business work,
including deadlock/serialization/timeout errors. An explicit same-key resubmission
first locks and checks the receipt. Ordinary validation/stale state causes rollback
and a conflict, never a global maintenance latch.

FEFO chooses at most 257 candidates, locks them by ID and permits at most 256
affected batches/command to bound receipt size. If fulfillment would require more,
the entire command refuses with `limit`; it never silently truncates or partially
consumes. Targeted consumption checks batch/product identity and optimistic version;
it must be entirely satisfied by that batch. Zero-stock products remain active and
discoverable after their last batch is depleted.

## Ambiguous outcomes and recovery

| Failure                                        | Result                                                                                                                       |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Validation or any pre-commit fault             | Rollback product/barcode/mapping/batches/history/receipt together; no global lockout.                                        |
| Process death before COMMIT                    | PostgreSQL aborts disconnected transaction; same-key resubmission waits for its lock, checks receipt, then may execute once. |
| COMMIT succeeds, reply lost                    | Fresh connection obtains the key lock and returns the matching durable receipt. No stock replay.                             |
| COMMIT delivery/response ambiguous             | One automatic **receipt-only reconciliation**, never an automatic business retry.                                            |
| Receipt absent after serialized reconciliation | Return honest `OutcomeUnknown`; explicit same-key execute will repeat the lock/receipt check before any work. No new key.    |
| Reconciliation unavailable/times out           | Preserve unknown status and original request; retry reconciliation after connectivity recovers.                              |
| Confirmed COMMIT, application reply lost       | Subsequent same-key execution/process restart returns the receipt.                                                           |
| Old epoch after controlled restore/rotation    | Reject; retain old receipts for evidence. Reconcile post-backup inventory separately.                                        |

The helper distinguishes server-confirmed constraint/serialization rejection from
transport ambiguity and destroys uncertain clients. No external HTTP/file effect
occurs in a business transaction. Fault injection is a server-side constructor test
dependency; no DTO/env/HTTP path enables it. A response-loss injection is deliberately
outside the committed transaction and cannot claim rollback of confirmed success.

## Forward migration and database invariants

Foundation SQL is unchanged. New explicit up migration
`1797120000001_inventory` applies `002_inventory.sql`, updates schema contract to
version 2 and a combined canonical-LF source checksum. Operator `npm run db:migrate`
can upgrade a compatible v1 or no-op a known v2. It refuses incompatible history,
checksum, downgrade, unsupported server/durability configuration and inconsistent
pre-M2 batch/movement state. It never repairs or discards data automatically.
Down migration refuses. Quiesce development traffic for operator migrations.

M2 runtime defaults to exact schema v2; v1 is supported only by explicit foundation
test configuration, and `InventoryEngine` refuses it. No startup migration or seed.
Existing generic M1 receipts remain untouched: the new inventory-action constraint
is NOT VALID for history but applies to every new receipt. No business data is
seeded by M2. Existing non-receipted operations cause migration refusal.

Deferred database constraints enforce nonnegative domain balances plus equality
of batch balance and summed immutable movements, movement direction for operation
kind, completed operation/receipt identity/action, and atomic first inventory before
active product state. Movements/operations/receipts remain insert/select only for
runtime; audit rows cannot be edited or deleted. Receipt line counts, batch/product/
unit identities and exact deltas must match the effects, preventing new effects
from being appended under an old completed operation. Movement snapshots preserve input,
stock units, package version and the exact applied conversion ratio.

The active epoch is not writable by runtime. PostgreSQL row locking itself requires
UPDATE privilege; a fixed SECURITY DEFINER function owned by the migration role
provides **only** the expected-active-epoch shared lock. Explicit schema/search path,
no dynamic SQL and runtime-only EXECUTE avoid granting epoch modification rights.
Bootstrap/migration credentials remain outside runtime.

`initial_balance` is a generic explicit opening-balance operation, not a fake
historical purchase. The capability is disabled in the default service factory,
requires explicit server-side authorization and refuses products with existing
movement history. It provides no import parser, migration UI or inventory bootstrap.
No confirmed household inventory is read or populated in this milestone.

## Verification and performance

`npm run test:postgres` runs original M1 cases against v1, then explicitly upgrades
to v2 and runs the M2 fault/concurrency/worker suite. All fixtures are synthetic,
loopback-only, randomly named/labelled ephemeral containers with tmpfs storage.
Cleanup is label checked. CI repeats this and retains the sanitized performance
JSON as an artifact alongside existing RC3 regressions and security checks.

Failure matrix includes all before/after product, batch, movement and receipt
stages, before COMMIT, lost COMMIT after execution, COMMIT never delivered, failed
reconciliation, process exit before commit and response loss after commit. Tests
also cover same-key concurrency, delayed original requests, distinct same-barcode
purchases, same-barcode creation, last-stock races, stale batches, incompatible and
recurring conversions, FEFO/NULL dates/locations and guarded initial balances.
Injected faults assert the specific injected exception to avoid accidentally passing
because an unrelated earlier SQL error prevented reaching the tested stage.

Pool, lock, transaction, COMMIT, command and reconciliation timings are emitted as
allowlisted numeric metrics and fixed phase labels. The SvelteKit adapter uses
existing LOG_LEVEL/correlation logging. It includes no barcode, name, request/hash,
SQL, URL, database error or credentials. Read-only lookup/history never materializes
or updates business state. SQL round-trip counts include BEGIN/schema verification/
COMMIT, exclude connection authentication/startup and count one bulk query per
batch-update/movement insertion; trigger-internal SQL is server-side, not another
client round trip. `durableCommits` counts effect-bearing successful COMMITs; receipt
replay/reconciliation may close a transaction without a new business effect.

Performance runs 30 known purchases and 30 consumptions against actual PG18 with
fsync/full_page_writes/synchronous_commit on. p50/p95 use nearest-rank percentiles;
raw sanitized results are `test-results/standalone-m2-performance.json`. Measurements
include service/validation/transaction work, not HTTP/browser rendering. Docker
tmpfs demonstrates code/SQL behavior, **not NAS HDD/Btrfs durability latency or
TIMBERHOME performance**. The PR reports the final local numbers and CI results.

## Owner acceptance checklist and later milestones

- [ ] Review descendant branch/dependency on unmerged PR #32 and v2 migration diff.
- [ ] Run synthetic PG18 suite; confirm v1 refusal before explicit migration, repeat
      migration no-op and no automatic schema/data repair.
- [ ] First purchase creates exactly one active product/package/batch/history/receipt;
      cancelling preparation creates none; duplicate names and leading zeros work.
- [ ] Same key/body returns same receipt after restart; changed body conflicts.
- [ ] Two intended package scans use different keys; lost replies keep the old key.
- [ ] FEFO and explicit batch/version consumption select the intended location/date;
      no dates sort last; invalid or insufficient commands leave everything unchanged.
- [ ] Inspect fault/timeout/last-stock race evidence and exact movement/balance checks.
- [ ] Verify sanitized logs; no household identifiers or credentials.
- [ ] Review tmpfs measurements without treating them as NAS performance acceptance.
- [ ] Confirm initial_balance remains disabled; no household bootstrap/production use.

M3–M5 remain unauthorized: type-based demand/shopping reconciliation, OFF enrichment,
category suggestions, image files, full frontend migration, backup/restore execution,
production deployment and the external one-time bootstrap. No database/API fencing
against an unsupported administrator is claimed. PostgreSQL roles/constraints plus
the approved application-writer protocol define the supported boundary. Stop after
M2 for owner review; no merge, issue closure, publishing or deployment.

Sources: [PostgreSQL 18 isolation](https://www.postgresql.org/docs/18/transaction-iso.html),
[locking](https://www.postgresql.org/docs/18/explicit-locking.html),
[deferred triggers](https://www.postgresql.org/docs/18/sql-createtrigger.html).
