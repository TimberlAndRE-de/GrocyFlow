# Standalone M3: product types, minimum stock and shared shopping

2026-12-13. Issue #26 only. `feat/standalone-m3` descends from the exact reviewed
M2 commit `307305a3e628f1c5035ba1a22b2cdd7353ac804a`. Dependency chain:
PR #32 (M0/M1 bcf4713) → PR #33 (M2 307305a) → this M3 draft. Both dependencies
remain unmerged. Target `standalone/v0.4.0` remains pinned RC3 627db11; the PR
therefore includes those unchanged ancestor commits until the owner handles them.
No merge, rebase or duplicate implementation was performed.

No production or private inventory data is used. RC3 routes/frontend, PRs #7/#20,
main, develop and TIMBERHOME remain unchanged. No release, image, deployment,
bootstrap, OFF/image client or taxonomy ingestion is part of this milestone.

## Shared transactional foundation

M2's transaction/epoch/advisory-lock/hash/receipt/reconciliation implementation is
extracted into `src/lib/server/inventory/commands.ts`, used by **both** inventory
and shopping services. There is one persistence layer and one M1 exact quantity
kernel. The full M1/M2 fault, concurrency and worker-restart suites remain active.

Every new mutation has one transaction and a completed durable receipt committed
with its effect. Same UUID/epoch/action/canonical body returns that receipt before
stale version checks. Changed body/action conflicts. Failed work leaves no receipt
or partial effect. Ambiguous COMMIT uses receipt-only reconciliation; no automatic
business retry, independent shopping reconciliation, global maintenance latch or
legacy journal. A receipt replay does not decrement manual demand/packages again.
Keys/epoch retain the M2 lifetime and restore rules.

## Product types and exact aggregation

Types are independent, non-stock-bearing entities with nonunique names and one
explicit canonical unit. Minimum defaults to zero and is changed only by an
explicit versioned command. One product has zero or one explicitly confirmed type.
No category, OFF tag/name or broad Pasta/Noodles grouping implies interchangeability.

Aggregates are derived from positive batch balances across all members, not a
second mutable stock-total column. Bulk queries load types, grouped product stock,
units and product-scoped mappings: four queries regardless of product/type count.
Arithmetic uses the existing bounded BigInt/rational kernel. Physical decimals,
canonical scales and product-specific count mappings remain exact; even a 1/3 type
balance or shopping residual stays a reduced fraction, independent of display.
No global Stück/Packung equivalence or implicit mass/volume conversion exists.

Validate compatibility even for a zero-stock member: zero does not prove a missing
mapping. An incompatible/missing/overflowing member yields `status: review`, NULL
available/automatic values and explicit incompatible product IDs. It never silently
disappears behind a partial total. The shopping DTO also exposes `reviewTypes`.
Assignment to an incompatible type fails atomically; an observable later mapping
problem blocks affected typed stock operations until explicitly corrected/unassigned.
This is a local review state, not a global stock-maintenance lock.

Assignment locks old/new types then product, checks product/type revisions and
explicit owner confirmation, optionally records a positive reduced product mapping,
and changes only membership/version. No batch quantity/unit/history changes. An
existing conflicting mapping is rejected, never overwritten (including a mapping
used by package purchase). Referenced type units remain immutable under the M1
database trigger; no ordinary type-unit edit endpoint is provided.

## Demand and purchase allocation

There is exactly one active household shopping list. Three independent quantities:

- A: derived automatic shortage = max(minimum − compatible available, 0).
- M: persisted additional manual rational quantity in the explicit type unit.
- P: persisted quantityless package requests, an exact integer from 0 to 10,000.

Manual requests may have M=0 and P>0. Changing a minimum or assignment never turns
M/P into automatic demand or silently fulfills them. Free-text entries have no type
or inventory quantity. No accounts/personal lists or cached automatic-demand field.

For a confirmed one-package purchase, convert actual purchased stock q into the
type unit under the same type lock. Use **pre-purchase** A/M/P:

```text
M' = max(0, M − max(0, q − A))
P' = P − 1 only when A=0 and M=0 and P>0 before the purchase; otherwise P
```

Excess quantity that finishes M does not also consume P in that purchase. Partial
shortage purchases preserve M/P. Consumption recalculates A and preserves M/P.
Explicit initial_balance does not fulfill manual shopping demand and remains
disabled in the normal factory. No final import or migration parser is added.

Inventory purchase/consumption, immutable movement, demand allocation, shopping
revision and durable receipt commit together. At all-zero needs, remove the empty
interaction/demand row so a later shortage starts unchecked. Otherwise preserve
the checked flag until an explicit check/finish action. Type aggregate versions
increment on inventory, assignment and minimum changes; interaction versions
increment whenever the persisted row is affected.

For stock commands, load the exact type aggregate/mapping once while holding its
type lock. After the confirmed in-transaction stock change, derive its new available
and shortage from that snapshot and the exact delta. This is transaction-local
arithmetic, **not a persisted or cross-request cache**. No sibling writer can change
stock/membership/minimum under that held type lock. This avoids rereading the full
aggregate and unit/mapping tables after each stock change. Pure reads still derive
their results afresh in one read-only repeatable-read transaction.

## Cart, finish and optimistic versions

Checking means "in cart", never "fulfilled". List reads order unchecked first,
then checked, with stable IDs. Checks update only the selected entry and receipt;
no stock movement, automatic/manual fulfillment or inventory refresh occurs.

Finish accepts an explicit nonempty set of checked entry IDs **and their versions**,
maximum 256. Lock all affected types then entries in deterministic ID order. Validate
every selection before changes. A stale/unchecked/missing entry rejects the whole
command; no partial deletion. Selected checked free text is removed. Selected typed
entries reopen when unresolved A/M/P (or review) remains; none of that demand is
discarded. Unchecked/unselected rows remain untouched. No ordinary confirmation
dialog is introduced; the full frontend switch is still out of scope.

Typed stock changes bump interaction versions, so a stale tab cannot finish/check
against an old aggregate revision. Concurrent manual edits require the current
type and entry revisions; no silent lost update. Rapid checks use stable command
keys plus optimistic versions: conflicting old versions fail safely. M4 must coalesce
latest checkbox intent and reconcile the pending key before submitting another
version, rather than weakening server preconditions or manufacturing new intent.

## Service DTOs and integration boundary

`shopping/contract.ts` defines narrow validated commands:

| Action          | Required business data                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| type.create     | Name, canonical unit, optional minimum default zero                                                                  |
| type.minimum    | Type ID/version and exact new minimum                                                                                |
| type.assign     | Product ID/version, nullable type, target type version, explicit owner confirmation and optional explicit conversion |
| shopping.demand | Type/version, current entry version or NULL, exact additional rational amount and package count string               |
| shopping.text   | Bounded free-text label                                                                                              |
| shopping.check  | Entry ID/version and explicit desired boolean                                                                        |
| shopping.finish | Explicit selected ID/version pairs                                                                                   |

All commands also require protocol 1, stable UUID and epoch. Unknown fields,
nonfinite/negative/overflowing quantities, invalid IDs and unconfirmed assignment
are rejected. Output receipts contain the action, identity and narrow result metadata
(IDs/versions or finish changes); no raw product/snapshot/userfield records. Type
and list DTOs include unit metadata, exact values, separate M/P and review state.
Inventory lookup now includes product version/type ID; typed stock receipts include
the affected shopping entry revision or deletion.

`createInventoryServices` and `createShoppingServices` are server-only factory
boundaries requiring schema v3. Direct legacy schema modes remain available only
for foundation/M2 regression tests; no environment flag chooses them. No HTTP
route or existing frontend is switched. M4 must add authentication/CSRF/origin/body
limits, DTO error mapping, scanner/pending-intent lifecycle and targeted read updates.
Never expose raw PostgreSQL errors to clients or enable the constructor fault hook
from an HTTP body/environment. Preparing an unknown scan remains transient; inline
type selection for a new draft is future adapter work, not an implicit assignment.
Until an atomic first-purchase/type-selection extension is separately authorized,
first purchases remain unassigned; assigning already-owned stock never retroactively
fulfills manual shopping requests. M4 must not emulate that with post-purchase
demand reductions or a second independently committed reconciliation.

## Lock order and schema v3

Retain M2's active epoch and command-key locks. Type operations lock type rows in
ascending bigint order; reassignment locks both discovered old/new types before the
product and rechecks membership. Inventory commands take the same type lock before
product/catalog/batch locks. Shopping rows follow product/batch locks. Check/finish
take type locks before entry locks; multi-type finish uses sorted type and entry IDs.
Free-text commands lock only their own rows. There is no global list/FIFO lock.

Type locks serialize purchases of different products in one interchangeable group,
including the pre-purchase shortage, manual allocation and absent interaction row.
Use the existing bounded pool/admission/connection/lock/statement/transaction limits.
No automatic business retry, schema migration or startup repair.

Explicit forward migration `1797120000002_shopping` applies `003_shopping.sql` and
schema contract v3 with a cumulative canonical-LF checksum. v1/v2 SQL is unchanged.
It ensures one active list and interaction rows for pre-existing positive minima,
preserving all existing entries/manual demand/history. Reads never materialize or
clean rows. Inactive-list or existing unrelated entries are not discarded.
If entries already exist but there is no active list, migration refuses for operator
review rather than hiding them behind a newly created empty list.

The supported receipt-action constraint admits the new catalog/shopping actions.
The deferred receipt validator keeps strict envelope/epoch checks; inventory actions
still require their matching operation, while catalog/shopping actions require an
object result and must have no inventory operation. Inventory movement/balance/
receipt-effect constraints remain intact. Existing generic historical receipts are
preserved via NOT VALID history policy, with checks applying to every new receipt.
No role/DDL privilege is granted to runtime; existing least-privilege table rights
suffice. Schema-v3 readiness also requires exactly one active household list;
observable loss of that state refuses service without silently recreating it.
No legacy tables, signed shopping-note fields or journals are introduced.

## Verification, performance and owner acceptance

The PostgreSQL runner executes original M1 cases on v1, M2 cases on v2, then the
explicit v3 upgrade and M3 cases. It now uses a **disposable labelled Docker named
volume**, not tmpfs, to verify an actual PostgreSQL container restart with data
retained. Container and volume are removed only after checking their task labels.
No production mount/network is used. Docker may reassign an automatically allocated
host port during restart; the test verifies the fixture identity/binding, reconnects
with bounded readiness and checks unchanged epoch, stock, shopping and receipts.
This is not a power-loss, production restore or NAS storage benchmark.

Tests cover 500 g/250 g aggregation, differing pack sizes, minima, incompatible and
missing evidence/review state, explicit count conversions and exact thirds, type
reassignment, manual independence, all A/M/P allocation boundaries, typed consumption,
sibling purchase races, concurrent edits/checks, stale selections, selected free text,
faults before/after catalog/demand/cart changes, stock/demand rollback, lost COMMIT,
receipt replay, readonly views and actual database restart. Fault assertions prove
the intended injected stage was reached. Final stock still equals immutable movements.

Timing model remains sanitized, correlated and LOG_LEVEL controlled. Read metrics
add fixed shopping.read/types.read phases; no barcode/name/payload/SQL/credentials
are logged. Aggregate/list queries have constant SQL round-trip counts independent
of membership size. Finish bulk-loads states and bulk-updates/deletes selected rows,
not one aggregate query per entry. No API read triggers a full inventory refresh.

Performance evidence: [method/results](performance/standalone-m3.md) and sanitized
raw JSON. Thirty real-PG samples each for list read, check, manual update, typed
purchase and aggregate read, with fsync/synchronous_commit/full_page_writes enabled.
Count client SQL round trips including BEGIN/schema verification/COMMIT and
effect-bearing durable commits; reads have zero new business commits. Exclude
connection handshake, trigger-internal server SQL and HTTP/browser rendering.
Docker Desktop VM volume latency is **not TIMBERHOME HDD/Btrfs latency**. CI repeats
the measurements and uploads its own artifact alongside the retained regression suite.

- [ ] Review the unmerged #32 → #33 → M3 chain and explicit v3 migration.
- [ ] Confirm duplicate names, independent types, zero minimum and explicit assignment.
- [ ] Verify 500+250 g at 1000 g minimum yields exactly 250 g shortage.
- [ ] Verify incompatible/empty missing mappings yield review/refusal, never partial totals.
- [ ] Verify minimum/reassignment preserve stock and additional manual demand.
- [ ] Verify A/M/P allocation, excess purchase and quantityless request eligibility.
- [ ] Verify concurrent sibling purchases and receipt replay reduce demand once.
- [ ] Verify checks/finish never write stock; selected free text disappears, unresolved
      typed demand reopens and unchecked entries survive.
- [ ] Verify stale revisions and rapid intent conflict/reconciliation without lost work.
- [ ] Review fault/restart evidence, sanitized timings and storage limitations.
- [ ] Keep production/bootstrap/frontend switch disabled; separately authorize M4.

Remaining M4/M5 gates: authenticated UI integration and optimistic feedback, optional
OFF/category/image work, immutable image consistency, real backup/restore and target
storage acceptance. Current server helpers assume the approved exclusive application
writer protocol; unsupported administrator/catalog writes are not fenced by API.
Mapping corruption is detected where observable and fails safely. This milestone
does not authorize any productive inventory, bootstrap, merge, publishing or deployment.
