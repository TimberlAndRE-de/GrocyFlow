# Standalone M0/M1 contract and development guide

Status: accepted architecture, implementation foundation only; 2026-12-13.
References: issues [#21](https://github.com/TimberlAndRE-de/GrocyFlow/issues/21)
and [#22](https://github.com/TimberlAndRE-de/GrocyFlow/issues/22), approved
[assessment at 2754163](https://github.com/TimberlAndRE-de/GrocyFlow/blob/2754163688407ad671d85f70a4c21cbc1d63b353/docs/standalone-architecture-assessment.md).
The assessment is copied unchanged to this branch for review alongside implementation.

## Baseline and transitional boundary

Integration branch `standalone/v0.4.0` points to exact RC3
`627db116f7647862e8c4a1199866e7332c8a10d5`; implementation branch
`feat/standalone-m0-m1` starts there. Its PR targets the integration branch.
PRs #7/#20, main, develop and TIMBERHOME are unchanged. Historical Grocy ADRs
remain evidence for RC3, not the standalone persistence design.

**This is not yet a standalone application or deployable replacement.** The current
UI/routes still use their RC3 Grocy backend. None imports the new database library.
Retain them intact for regression coverage until separately authorized milestones
replace their service contracts. Package version and RC deployment files therefore
still identify RC3; no v0.4 image or productive runtime is claimed here.
Only the separate foundation test runner creates a PostgreSQL container. No
production credentials, volumes, network, SMB snapshot or household fixtures are used.

## Confirmed decisions

- Retain SvelteKit/Svelte 5/TypeScript, mobile PWA and existing household authentication.
- PostgreSQL 18 is authoritative. Exactly two permanent services: GrocyFlow and
  PostgreSQL. No permanent Grocy, Redis/Valkey, extra backend, queue or dual writes.
- Exact quantity arithmetic, atomic business transactions and durable command
  idempotency; duplicate product/type names, unique opaque barcode strings.
- New products remain drafts until their initial purchase is confirmed. No draft
  creation UI or activation command is implemented in this milestone.
- Product types express interchangeability and minimum demand; categories express
  taxonomy and organization. Reviewable OFF-based type suggestions, no automatic
  minimum thresholds. Minimum defaults to zero.
- Persistent immutable product images, and initial location **Mini-Lädchen**.
- One consistent database/image backup nightly and before upgrades/significant
  maintenance. Accepted RPO 24 hours; proposed RTO two hours **from operator
  restoration start**, not an unattended availability promise. No continuous WAL
  archiving or hourly backups required; never disable PostgreSQL durability.
- Manual container startup after NAS reboot (`restart: "no"`). Production Compose,
  backup scheduling and tested database/image restore belong to later milestones.
- One-time external inventory bootstrap, entirely outside the application. No legacy
  tables, imported source IDs, decoder, route, UI or compatibility adapter.

## Implemented foundation and future responsibilities

The schema implements structure and local constraints, not complete business
commands. Future command transactions must atomically lock rows, validate mappings,
change batches, append movements, activate drafts and insert a completed command
receipt. There is intentionally no persisted pending command or secondary stock
total. The movement-sum/balance invariant, receipt/action equivalence, draft activation,
image-file-before-reference protocol, effective override policy, type assignment
compatibility and shopping allocation must be implemented/tested by M2–M5, before
any real use. Foundation constraints and permissions alone do not claim these
cross-row business invariants.

No application startup migration, startup seed, background job, stock command,
shopping allocation, OFF network client, suggestion workflow or bootstrap tooling
is introduced. Readiness is a server-side library method, not a public endpoint;
authentication and server lifecycle wiring are later integration work.

## PostgreSQL schema

`db/migrations/001_foundation.sql` is reviewed SQL, run by a thin pinned
node-pg-migrate wrapper. New bigint identities stay strings in TypeScript/JSON.

| Group            | Entities and invariants                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quantities       | `quantity_units`: mass/volume/count; reduced positive canonical physical scales, no global count conversion. `quantity_conversions`: explicit product scope, canonical unordered unit pair, positive reduced rational and provenance. Canonical physical scales live on units.                                                                                                                             |
| Master data      | `locations`, `product_types`, `products`, `barcodes`: duplicate names; default draft; unique exact barcode with leading zeros preserved; positive package size; stock/purchase/consume units, location, optional independent type. Referenced type unit changes refused; product stock-unit changes refused by composite batch FK once batches exist.                                                      |
| Taxonomy         | `categories`, `category_edges`, `product_categories`, `type_suggestion_rules`: OFF/local provenance, multiple-parent DAG, cycle/self-edge refusal, excluded manual category links, confirmed/enabled rule distinction. Category ingestion remains migration/operator-owned until its workflow is authorized.                                                                                               |
| External profile | `product_external_snapshots`, `product_profile`, `product_images`: bounded JSONB raw evidence/digests, provenance and separate overrides; immutable content-hash file references with constrained MIME/path/dimensions. No images or network metadata are seeded/downloaded.                                                                                                                               |
| Inventory        | `stock_batches`: nonnegative exact physical balances; product-stock-unit composite FK, location, nullable real date and date kind, FEFO index with NULL dates last. `inventory_operations`, `inventory_movements`: append-only runtime audit, signed nonzero deltas, exact unit/conversion snapshot. `stock_totals` is a derived view returning numeric text.                                              |
| Shopping         | `shopping_lists`, `shopping_entries`, `manual_shopping_demand`: one active list, type/free-text shape constraints, unique list/type, checked state separate from demand, exact additional rational demand and quantityless package requests (0–10,000). Automatic shortage is never separately persisted. No list is seeded.                                                                               |
| Command/schema   | `idempotency_records`: UUID key, epoch, action, hash and bounded completed receipt; insert/select only at runtime. `command_epoch`: operator-owned UUID history with one active epoch; rotation preserves referenced old receipts. `schema_contract` + tool-managed `schema_migrations`: exact supported version/digest/history. `application_settings`: timezone only initially; no secrets/legacy state. |

All foreign-key access paths have indexes (including automatically generated
single-leading-column FK indexes). Delete is restricted for referenced master/audit
data. Runtime can delete only shopping entries/demand and category links; it cannot
erase inventory, receipts, images or external snapshots. JSONB is structural and
size-bounded where recorded; field-level OFF/profile validation is later work.
Dates use PostgreSQL DATE, never 2999-12-31 or infinity; unknown is NULL. Date parsing
returns YYYY-MM-DD strings, not timezone-adjusted JavaScript Date objects.

## Exact quantity representation and limits

`src/lib/standalone/quantity.ts` is a small BigInt-only kernel. Physical decimals
parse canonical decimal strings to reduced rationals. Never accept Number, exponent,
whitespace, NaN or Infinity. No arithmetic uses floating point; integer loop/scale
counters and display decisions do not carry quantity values.

- Input decimal magnitude ≤ 10^9; at most 30 fractional digits, checked before
  normalization. Aggregate/signed arithmetic magnitude ≤ 10^12.
- Stored physical decimal: unconstrained NUMERIC plus domain checks for finite
  value, magnitude ≤ 10^12 and scale ≤ 30. Nonnegative/positive subdomains enforce
  physical balance/package shape. No NUMERIC(p,s) coercion silently rounds input.
- Reduced rational numerator magnitude and positive denominator each < 10^60.
  Zero normalizes to 0/1; SQL demands gcd=1 too. Ratios preserve 1/3 and 1/750
  independently of formatting. Decimal conversion refuses nonterminating fractions
  or scale >30; overflow throws without state changes.
- The 60-digit bound comfortably covers 30-digit physical fractions with household
  aggregate limits. Repeated mutually prime conversions may exceed it: fail closed
  and ask for an explicit unit/model correction rather than rounding. Intermediate
  BigInt products are bounded by bounded operands, then reduced before result checks.
- Database physical aggregate range is broader than per-input range deliberately:
  later command validation must parse each input with the 10^9 bound. M1 has no
  booking endpoint through which to bypass it.
- JSON uses `{numerator: "1", denominator: "3"}`; bigint IDs, NUMERIC and DATE use
  strings. Per-pool driver parsers preserve these. **Cast authoritative numeric/id
  fields to text before SQL JSON/JSONB aggregation**, as default JSON parsers use
  Number. Arbitrary external OFF numeric JSON is evidence, not quantity authority.
- Conversion is identity, direct explicit product mapping (either orientation), or
  canonical same-dimension physical scale. No graph guesses. No global Stück/Packung
  equivalence, no implicit mass/volume mapping; product count-to-physical mappings
  require explicit positive evidence. Duplicate mappings fail closed.

Selected bounds implement the assessment proposal rather than silently increasing
old input magnitudes. Native BigInt avoids a decimal dependency and its global
rounding context. UI rounding/locale formatting is intentionally not an authority
and remains separate future work.

## Roles, bootstrap and explicit migrations

Use a **new dedicated development cluster/database**, never the production Grocy
database or any household secret. Four privilege boundaries:

| Role                                                                    | Authority                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bootstrap operator (cluster administrator, e.g. initial postgres login) | Creates the dedicated database/schema and three NOLOGIN privilege roles using `db/bootstrap.sql`. Credentials never reach the app. Not used for ordinary migrations.                                                                 |
| `gf_migration`                                                          | NOLOGIN schema owner; migration login is a member and explicitly SET ROLE. Creates/alters schema, performs reviewed maintenance. No superuser/database/role creation or replication.                                                 |
| `gf_runtime`                                                            | NOLOGIN privilege group; runtime login is its member only. CONNECT/USAGE, SELECT, narrowly listed DML and identity sequence USAGE. No CREATE, TRUNCATE, DDL, role changes, audit/image/receipt update/delete or epoch/schema writes. |
| `gf_backup`                                                             | NOLOGIN group, CONNECT/USAGE and SELECT on tables/sequences; no DML or runtime membership. Used by a separate backup login. Restore remains an operator action.                                                                      |

Do not grant bootstrap/migration memberships to runtime. Use distinct generated
login credentials, provisioned privately by the operator. Supply passwords via a
protected secret channel/psql prompt, never committed SQL or shell history. Role
names assume a dedicated cluster; a second bootstrap fails safely rather than
silently reusing arbitrary existing roles. Do not blindly rerun/bootstrap a database
with existing application objects. Migration clients use the migration login URL,
not the bootstrap URL; tests alone use their disposable cluster administrator.

Typical explicit development sequence (URLs contain **new local** credentials):

```sh
npm ci
# Operator: create dedicated DB/login memberships and run bootstrap.sql through psql.
# GF_MIGRATION_DATABASE_URL is set only in this operator process.
npm run db:migrate
npm run test:postgres
```

`GF_MIGRATION_DATABASE_URL` is independent of every RC3 variable. No `.env` file is
loaded by the migration/test scripts. The CLI requires `--apply` (included in the
npm command); only up migrations are exposed. node-pg-migrate supplies an advisory
lock, ordered history and one transaction. Explicit repeated up is a no-op; down
throws. The foundation SQL checksum is canonical UTF-8/LF, recorded in schema
contract and compared to `src/lib/server/database/schema.ts`; integration verifies
that the compiled digest matches actual SQL. Shipped migration files are immutable;
future changes require a new migration and supported contract, never rewriting an
applied file. Operator maintenance quiesces application traffic.

Readiness and each helper transaction verify PostgreSQL major 18, exact known
migration history/version/checksum and enabled `fsync`, `full_page_writes` and
`synchronous_commit`. Unknown, older, newer, missing or tampered contract states
refuse service; readiness reports only false. There is no automatic repair/seed.
This detects incompatible declared schema states, not malicious DBA DDL: the
bootstrap/migration operator is trusted and must use reviewed migrations.

## Database helper lifecycle and security

`Database` requires an explicit URL, a pool of 1–10 clients (default 4), connection
acquisition timeout 3 seconds, statements 10 seconds, locks 3 seconds and idle
transactions 15 seconds. Use parameterized values; dynamic identifiers must be
fixed/allowlisted code, not user strings. No caller-supplied SQL endpoint exists.
Read methods run REPEATABLE READ READ ONLY and cannot mutate data. Readiness is a
short read-only transaction; it performs no timestamps, migration or usage writes.
Queries within a transaction always use its checked-out client, never pool.query.

Transaction callback runs once. Errors roll back and release; broken clients are
discarded. Lost COMMIT outcomes raise `CommitUnknown`; never blindly retry. Known
server constraint/serialization rejection is distinguished from ambiguous transport
failure. The later command service must reconcile the completed receipt using the
same epoch/key/hash before retrying anything. M1 does not implement that service.
`close()` stops new checkouts and drains the pool idempotently; later server wiring
must first stop accepting HTTP requests. Pool errors are not logged with raw server
messages/credentials. Future sanitized readiness/operation metrics integrate with
existing structured logging instead of exposing database errors to clients.

Durability settings are never weakened. Operator URLs/TLS/certificate handling
remain server-only. No database URL, password, SQL parameters, signed metadata or
private household contents are added to browser code or logs. Authentication,
CSRF, scanner safety and session protections in the RC3 paths remain unchanged.

## Reproducible tests and remaining gates

`npm run test:postgres` runs pinned PostgreSQL 18 in a unique labelled container
with synthetic ephemeral credentials, tmpfs storage, an automatically allocated
loopback port, no production network/mounts and label-checked cleanup even on error.
It prints server version, not URLs/passwords. Docker is required. CI runs this
alongside the unchanged RC3 test/build/security/browser pipeline, now triggered for
PRs targeting `standalone/**`. `npm test` includes exact kernel tests. No production
data or private analysis is needed.

Before M2: owner review of these bounds/schema/roles; inspect test evidence; retain
the explicit transition boundary. M2 must add atomic command receipts, row lock
ordering, operation/movement consistency, exact typed aggregation, draft activation
and server lifecycle integration. Later milestones validate bounded profile fields,
taxonomy update concurrency, immutable file persistence, backup/restore epoch
rotation and restore duration on the intended hardware. No claim is made that M1
provides a finished standalone runtime, backup implementation or household latency
measurement. No intentional deviation from the approved M0/M1 scope.

Sources: [PostgreSQL 18 NUMERIC](https://www.postgresql.org/docs/18/datatype-numeric.html),
[constraints](https://www.postgresql.org/docs/18/ddl-constraints.html),
[node-postgres transactions](https://node-postgres.com/features/transactions),
[types](https://node-postgres.com/features/types),
[node-pg-migrate](https://salsita.github.io/node-pg-migrate/migrations/).
