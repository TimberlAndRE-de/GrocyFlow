# M3 real PostgreSQL performance

2026-12-13. PostgreSQL 18.7, Docker Desktop Linux AMD64, disposable named volume in the host VM. fsync, synchronous_commit and full_page_writes enabled. Not tmpfs and not representative TIMBERHOME HDD/Btrfs storage.

| Operation | Samples | p50 ms | p95 ms | Maximum ms | SQL round trips / operation | Effect-bearing commits |
| --------- | ------: | -----: | -----: | ---------: | --------------------------: | ---------------------: |
| list      |      30 |  10.61 |  12.49 |      12.85 |                           8 |                      0 |
| check     |      30 |  15.66 |  51.21 |     196.49 |                          11 |                     30 |
| manual    |      30 |  22.69 | 102.36 |     177.63 |                          16 |                     30 |
| purchase  |      30 |  41.63 | 109.00 |     153.48 |                          31 |                     30 |
| aggregate |      30 |   9.08 |  10.53 |      10.77 |                           7 |                      0 |

Thirty samples per path, nearest-rank percentiles. Mutation totals are one confirmed business COMMIT per sample; reads introduce no business effects. Counts include helper BEGIN/schema verification/COMMIT, exclude connection handshake and trigger-internal server SQL. Service timings exclude HTTP/browser rendering. M2 physical inventory and M3 typed/shopping effects share one transaction and receipt.

All list/aggregate membership reads use a fixed number of bulk queries, regardless of product count. Stock allocation reuses a type-locked transaction-local aggregate and exact confirmed delta; there is no persisted stock cache.

This small synthetic test is not a household inventory or NAS performance acceptance. VM scheduling/storage tails and isolated sample counts limit conclusions. CI uploads independently generated evidence; do not compare these numbers directly with historical tmpfs M2 results.

[Raw sanitized JSON](standalone-m3-raw.json). [Protocol, fault matrix, limitations and owner checklist](../standalone-m3.md).

Local verification: 352 unit tests, 20 M1 + 25 M2 + 23 M3 real PostgreSQL integration cases, 62 retained Grocy 4.7.1 checks and 48 desktop/mobile browser tests passed. Typecheck, lint, build and dependency audit passed; final CI links are recorded in Draft PR #34.
