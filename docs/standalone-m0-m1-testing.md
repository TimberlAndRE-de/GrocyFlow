# Standalone M0/M1 verification

2026-12-13. Synthetic fixtures only. No production Grocy, household snapshot,
private inventory exports, production credentials or network configuration used.

## Local results

| Check                 | Result                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------ |
| TypeScript/Svelte     | `npm run check`: zero errors/warnings                                                      |
| ESLint/Prettier       | `npm run lint`: passed                                                                     |
| Unit regression suite | `npm test`: 329 passed, 18 files; 308 retained RC3 tests plus 21 exact quantity tests      |
| Real PostgreSQL       | `npm run test:postgres`: 20 named integration cases passed on PostgreSQL 18.7, linux/amd64 |
| Existing real Grocy   | Grocy 4.7.1: recovery 7, application 19, RC2 16, RC3 20 checks passed (62 total)           |
| Browser               | Playwright: 48 passed, desktop and mobile, final run exit 0                                |
| Build                 | `npm run build`: passed; retained RC3 runtime, not a finished standalone bundle            |
| Dependency audit      | `npm audit --audit-level=moderate`: zero vulnerabilities                                   |

The initial sandboxed Windows browser run completed all case assertions but hung
while stopping its fixture processes. Only its identified test processes were
stopped. Repeating with process-tree cleanup permitted completed normally: 48 passed
in 1.1 minutes. No test assertions or existing harness behavior were weakened.
Git LF attributes make Windows checkouts compatible with the existing Prettier
policy; unchanged RC3 files have no content changes.

## PostgreSQL integration cases

1. Missing schema refuses readiness.
2. Explicit fresh migration with a separate non-superuser migration login and
   repeated up as a no-op; checked source SQL digest.
3. Only necessary reference data seeded; no products, stock, shopping or receipts.
4. Privileged runtime credentials refused; backup read-only; runtime cannot migrate.
5. Every foreign key has a nonpartial leading index.
6. Readiness does not change application tuples; read helper rejects writes.
7. Runtime cannot create schemas/tables, escalate roles, alter epoch/schema,
   update immutable images or delete audit/receipts.
8. Duplicate names, draft default, zero minimum, unique barcodes preserving zeros,
   missing-reference rejection.
9. Parameterized hostile text, callback failure and transaction rollback.
10. Exact bigint/NUMERIC/DATE and string-valued JSON plus rational round trips.
11. Finite, scale, integer, sign and magnitude domain boundaries without rounding.
12. NULL dates, sentinel/negative stock/wrong-unit refusal.
13. Reduced rational demand, package request constraints and entry shape.
14. Unsupported version, checksum and unknown migration history refusal, including
    migration preflight refusal.
15. Category cycle, reduced positive conversion and referenced type-unit constraints.
16. Deferred COMMIT FK rejection is a confirmed server failure, not ambiguous success.
17. Epoch rotation retains old receipt references; missing active epoch refuses service.
18. Injected lost COMMIT acknowledgement after a real successful PostgreSQL commit:
    one callback, one durable effect, `CommitUnknown`, no retry. This is a deliberate
    response-loss interceptor, not a claim to have reproduced every network fault.
19. Disabled synchronous_commit refuses readiness.
20. Concurrent clients respect pool bounds; close drains an active transaction and
    refuses new work idempotently.

The exact kernel covers 750/333 g, canonical and reciprocal conversions, 1/3 and
1/333 residuals, repeated arithmetic, deterministic rational algebra samples,
aggregate quantities, tiny nonzero decimals, scale/magnitude/component overflow,
invalid/nonfinite/negative physical inputs, incompatible dimensions and explicit
product-only count conversions. No global Stück/Packung equivalence.

## Review and limitations

Implementation review corrected the following before delivery: missing foreign-key
indexes; ambiguity classification for server-confirmed deferred COMMIT failures;
privileged credentials accidentally usable through the runtime helper; and an epoch
FK model that would otherwise block rotation while retaining historical receipts.
Regression coverage now exercises these cases. No separate independent review agent
was commissioned for this milestone.

Cross-row business invariants deliberately remain M2 work: receipt/request conflict
semantics, draft activation with first purchase, atomic movement/balance equality,
stock/type lock ordering, exact typed aggregation and command recovery/reconciliation.
Profile schema semantics, OFF integration, taxonomy ingestion, immutable image file
storage and backup/restore execution are later milestones. Runtime SQL privileges
are not a replacement for those domain transactions.

CI runs the same tests plus container build/smoke/Trivy and CodeQL. The draft PR
contains links and final CI outcomes for its exact source SHA. Nothing is published
or deployed. Recommendation: ready for owner review of M0/M1; begin M2 only after
separate authorization and successful required CI.
