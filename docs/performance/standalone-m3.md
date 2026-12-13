# M3 real PostgreSQL performance

2026-12-13. PostgreSQL 18.7, Docker Desktop Linux AMD64, disposable named volume in the host VM. fsync, synchronous_commit and full_page_writes enabled. Not tmpfs and not representative TIMBERHOME HDD/Btrfs storage.

| Operation | Samples | p50 ms | p95 ms | Maximum ms | SQL round trips / operation | Effect-bearing commits |
| --------- | ------: | -----: | -----: | ---------: | --------------------------: | ---------------------: |
| list      |      30 |   8.73 |  12.77 |      17.20 |                           8 |                      0 |
| check     |      30 |  13.35 |  53.15 |      84.60 |                          11 |                     30 |
| manual    |      30 |  20.12 | 142.49 |     331.25 |                          16 |                     30 |
| purchase  |      30 |  34.36 | 118.58 |     408.76 |                          31 |                     30 |
| aggregate |      30 |   7.19 |   9.57 |      11.03 |                           7 |                      0 |

Thirty samples per path, nearest-rank percentiles. Mutation totals are one confirmed business COMMIT per sample; reads introduce no business effects. Counts include helper BEGIN/schema verification/COMMIT, exclude connection handshake and trigger-internal server SQL. Service timings exclude HTTP/browser rendering. M2 physical inventory and M3 typed/shopping effects share one transaction and receipt.

All list/aggregate membership reads use a fixed number of bulk queries, regardless of product count. Stock allocation reuses a type-locked transaction-local aggregate and exact confirmed delta; there is no persisted stock cache.

This small synthetic test is not a household inventory or NAS performance acceptance. VM scheduling/storage tails and isolated sample counts limit conclusions. CI uploads independently generated evidence; do not compare these numbers directly with historical tmpfs M2 results.

[Raw sanitized JSON](standalone-m3-raw.json). [Protocol, fault matrix, limitations and owner checklist](../standalone-m3.md).
