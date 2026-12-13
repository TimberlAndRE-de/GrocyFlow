# M5 validation, 13 December 2026

Candidate `0.4.0-m5.1` descends directly from reviewed M4
`9a4f078fbc73972207ff87ac327dc3f63ed94422`. Dependencies #32–#35 remain draft,
unmerged and unre-based. The [operator runbook](standalone-m5.md) is the current
deployment contract; no parallel TIMBERHOME stack is required.

## Local results

Reproduce the local candidate without publishing:

```sh
npm ci
npm run check
npm run check:ops
npm run lint
npm test
npm run build
npm run build:reference
docker build --platform linux/amd64 --target database -t grocyflow:m5-postgres-local .
docker build --platform linux/amd64 --target operator -t grocyflow:m5-operator-local .
docker build --platform linux/amd64 -t grocyflow:m5-local .
npm run test:m5
npm run test:postgres
npm audit --audit-level=moderate
```

| Check                                                       | Result                                        |
| ----------------------------------------------------------- | --------------------------------------------- |
| Unit/security/fault suite                                   | 399 passed, including 13 scheduling/DST cases |
| PostgreSQL 18.7 foundation / inventory / shopping / catalog | 20 + 25 + 23 + 18 passed                      |
| Standalone HTTP auth/security/cancellation                  | 6 passed                                      |
| Standalone desktop/mobile Chromium                          | 20 passed                                     |
| Historical Grocy 4.7.1 API suites                           | 7 + 19 + 16 + 20 passed                       |
| Historical RC3 Chromium desktop/mobile                      | 48 passed                                     |
| M5 deployment/snapshot/restore/fault/shutdown rehearsal     | 9 passed                                      |
| TypeScript operations and Svelte                            | Passed, zero Svelte errors/warnings           |
| ESLint / Prettier                                           | Passed                                        |
| Production and historical reference builds                  | Passed                                        |
| npm audit, moderate and above                               | Zero vulnerabilities                          |
| Local hardened application image smoke                      | Passed                                        |

Historical Grocy/API/browser checks and container/CodeQL CI conclusions are
reported by the draft PR for the exact final commit; do not infer them from the
M4 report. CI builds AMD64 app/operator images without publishing and repeats the
restore rehearsal plus Trivy scans of both images.

## Restore evidence and review

[Raw synthetic restore evidence](performance/standalone-m5-restore.json): actual
logical restore, image verification, epoch rotation and invariants took **489 ms**;
fresh PostgreSQL provisioning/bootstrap through restore took **15.77 s**;
gated application availability **17.39 s**; scripted acknowledgement and ready
state **25.08 s** from restoration start. These are one tiny local fixture,
not p95/RTO measurements. Owner diagnosis, archive retrieval, NAS provisioning,
physical reconciliation and human acknowledgement time are excluded. The
proposed two-hour RTO is unproven on TIMBERHOME.

The fixture compares every application table except the deliberately rotated
epoch table by sorted complete-row fingerprints. It includes stock, history,
exact quantities, all shopping demand variants, checked free text, OFF evidence,
owner fields/categories, images, receipts and cancellations. A post-backup
purchase is deliberately absent after restore; its old-epoch command is rejected.
New commands execute exactly once; historical UUID reuse cannot rebook stock.
Restore requires an empty target, rejects incorrect acknowledgement and blocks
HTTP mutations until acceptance. A held in-flight command completes once during
SIGTERM drain and the container exits without SIGKILL.

Additional fault assertions reject altered dumps, missing images, forged
manifests, corrupt source images and overlapping/stale backup locks. Concurrent
status changes preserve last success. Retention keeps two authenticated nightly
sets and protects maintenance sets. No real household data is in these fixtures.

Implementation review concentrated on the exported-snapshot boundary, image
durability ordering, role/secret separation, atomic publication, retention,
stale locks, fresh-target restore and stale browser references. Findings fixed:
restore role cannot recreate the schema (exclude only its CREATE SCHEMA TOC
entry), startup/stop scheduler signal ordering, stale idle readiness connections,
retention preservation of last good set, and Linux fixture ownership. This is
an implementation self-review; independent owner review remains an acceptance
gate. Stale locks and interrupted restore require explicit operator inspection.

One initial historical offline-browser run failed (47/48); waiting for explicit
service-worker control and browser offline state, then using a unique navigation
URL, removed the test race. The full repeated suite passed 48/48. The initial
container scan found fixable OS packages and an unused upstream gosu Go binary;
application/operator builds now apply OS security updates and remove that unused
privilege-switching/entrypoint code. No vulnerability suppression was added.
The separate database target also applies those fixes and uses the original
PostgreSQL entrypoint as UID 999 without gosu. CI scans all three local image
artifacts; there are still only two permanent services. A final recovery review
added an atomically published verified flag: interrupted restore cannot be
acknowledged, even when its backup ID/epoch happen to match.

## Local performance and honest limits

Windows 11, Node 24.14.0, Docker Desktop Linux VM, PostgreSQL 18.7 disposable
**persistent named volumes**, not tmpfs. fsync/full-page writes/synchronous commit
remain enabled. Other local tests/builds/scanning were active. The host volume
is not representative of TIMBERHOME HDD/Btrfs storage. OFF evidence is synthetic.

| Full HTTP path                                               | Samples | p50 ms | p95 ms | Max ms |
| ------------------------------------------------------------ | ------: | -----: | -----: | -----: |
| Known purchase                                               |      30 |  31.72 | 231.13 | 311.78 |
| Barcode consume                                              |      30 |  28.25 |  69.66 | 129.22 |
| Stock/due read                                               |      30 |  13.35 |  23.26 |  30.89 |
| Shopping read                                                |      30 |  10.51 |  13.78 |  14.05 |
| Checkbox persistence                                         |      30 |  23.10 |  38.31 | 106.53 |
| Unknown lookup and purchase                                  |       5 | 117.27 | 295.15 | 295.15 |
| Scan to confirmed feedback/tone invocation, desktop          |      10 |  57.90 | 195.10 | 195.10 |
| Scan to confirmed feedback/tone invocation, mobile emulation |      10 |  47.30 | 100.20 | 100.20 |

[HTTP data](performance/standalone-m5-http-windows.json),
[desktop scans](performance/standalone-m5-scan-desktop.json),
[mobile scans](performance/standalone-m5-scan-mobile.json),
[engine SQL counts](performance/standalone-m5-engine.json) and
[shopping SQL counts](performance/standalone-m5-shopping.json) are committed
synthetic evidence. Untyped purchase uses 21 SQL round trips and consume 17;
typed purchase in the shopping fixture uses 31, checkbox 11, each with one durable
business commit. These counts describe the named fixture paths, not all catalog
variants. No Grocy-style durable journal is added.

Ten consecutive checkout intents, intentional identical re-presentations,
continuous camera frames and consumption are automated browser regressions.
Audio measurements end at the local confirmed tone invocation, not physical
speaker output. Separate synthetic OFF samples take 0.74–1.28 ms and do not
measure internet latency. Authenticated image authorization is exercised locally;
successful directory-fsync image delivery requires Linux and is exercised in CI.
The Windows path fails closed and never records an undurable image reference.

## Reproducible owner storage/device performance acceptance

After separately authorized deployment, before private bootstrap, use only
synthetic products and retain the opening empty recovery set. Record CPU/RAM,
DSM/storage/filesystem, disk health/free space, Docker versions, network/client
and foreground/background load. Keep durability enabled. Set debug logging
temporarily; collect sanitized `database.timing` pool/lock/commit/command samples
and SQL counts alongside browser timings. Never export credentials/barcodes or
raw SQL to GitHub. Restore normal info logging afterward.

Measure at least 30 known purchases, 30 consumptions, 30 checks, 30 stock/due
reads and 30 authenticated image deliveries (include cache status), then ten
continuous checkout scans and five intentional same-barcode re-presentations.
Report count/p50/p95/max separately for visible acknowledgement, confirmed tone,
HTTP persistence, pool/lock/COMMIT and overall command. Measure real OFF lookup
separately without defeating its rate limits. Include manual clarification time
separately. Repeat during the nightly backup and at household concurrency.
Use the [phone checklist](standalone-m5.md) for focus, rear camera, permissions,
audible tones, poor networking, background/resume, PWA and keyboard/dialog access.
Time a fresh-volume restore from externally retrieved Dockhand recovery set,
including owner reconciliation/acknowledgement; report against the two-hour target.

No NAS latency, physical Android/iOS result, real OFF WAN performance, NAS
power-loss/fsync result or production capacity claim is made by this milestone.
Production inventory creation remains separately unauthorized.
