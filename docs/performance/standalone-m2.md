# M2 verification and tmpfs benchmark

2026-12-13. Real PostgreSQL 18.7 in Docker Desktop, linux/amd64, tmpfs. fsync, synchronous_commit and full_page_writes enabled. Synthetic fixtures only. Not a TIMBERHOME HDD/Btrfs measurement.

| Operation              | Samples | p50 ms | p95 ms | Maximum ms | Client SQL round trips / command | Effect-bearing commits |
| ---------------------- | ------: | -----: | -----: | ---------: | -------------------------------: | ---------------------: |
| Known package purchase |      30 |  21.20 |  35.02 |      38.04 |                               21 |                     30 |
| FEFO consumption       |      30 |  17.64 |  29.64 |      40.47 |                               17 |                     30 |

Nearest-rank percentiles. Counts include helper BEGIN/schema verification/COMMIT and bulk update/insert requests; exclude connection handshake and trigger-internal server queries. Each command changes one product and commits its receipt with its effects. No pending journal commits. Command duration includes validation, pool/locks and SQL/COMMIT; no HTTP/browser rendering. No HDD/Btrfs claim.

Raw sanitized evidence: [JSON](standalone-m2-tmpfs.json). CI uploads its own independently generated performance artifact; run-to-run scheduling/storage/cache variation is expected.

Local checks: 341 unit tests; 20 retained M1 plus 25 M2 real PostgreSQL integration cases; 48 desktop/mobile browser tests; Svelte/TypeScript check, ESLint/Prettier, build and dependency audit passed. Retained Grocy live regression and final CI outcomes are recorded in Draft PR #33.

See [M2 command protocol, fault matrix and owner checklist](../standalone-m2.md). No household data, production deployment, final bootstrap, new OFF client or later milestone functionality.
