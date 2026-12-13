# M4 validation evidence, 13 December 2026

This is synthetic local evaluation of `0.4.0-m4.1`, not production acceptance.
See the [implementation contract and owner checklist](standalone-m4.md).
The reviewed dependency baseline is M3 `2a232d567ca4ac089f9aecfafbe5c364a6da3c93`.

## Local results

| Check                                                    | Result                                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------- |
| Unit/security/fault suite                                | 386 passed                                                                |
| Real PostgreSQL 18.7 M0/M1                               | 20 passed                                                                 |
| Real PostgreSQL M2                                       | 25 passed                                                                 |
| Real PostgreSQL M3                                       | 23 passed                                                                 |
| Real PostgreSQL M4                                       | 18 passed                                                                 |
| Standalone HTTP security/cancellation cases              | 6 passed                                                                  |
| Standalone Chromium desktop/mobile                       | 18 passed                                                                 |
| Historical RC3 Chromium desktop/mobile                   | 48 passed                                                                 |
| Historical real Grocy 4.7.1 recovery/application/RC2/RC3 | 7 + 19 + 16 + 20 passed                                                   |
| Svelte/TypeScript                                        | No errors or warnings                                                     |
| ESLint/Prettier                                          | Passed                                                                    |
| npm audit, moderate and above                            | 0 vulnerabilities                                                         |
| Production and separate reference builds                 | Passed                                                                    |
| Local AMD64 container hardening smoke                    | Passed; non-root, read-only, secure cookies, auth, CSRF, logout           |
| Linux image durability smoke                             | Passed; actual decode, file fsync, atomic rename, directory fsync, digest |

CI independently reruns tests, both builds, container smoke, Trivy and CodeQL.
Use the draft PR checks for the exact source SHA and current CI conclusions;
this local table is not a substitute for those checks. No image is published in M4.

## Full HTTP and browser measurements

Windows 11 / Node 24.14.0, Docker Desktop Linux VM, disposable PostgreSQL 18.7
named volume. `fsync`, synchronous commit and full-page writes remained enabled.
Other local builds/scans ran during evaluation; these are small household fixtures,
not an isolated hardware benchmark or TIMBERHOME measurements. OFF responses and
image bytes are injected synthetic fixtures; real WAN OFF performance is unmeasured.

| Full HTTP operation                    | Samples | p50 ms | p95 ms | Maximum ms |
| -------------------------------------- | ------: | -----: | -----: | ---------: |
| Known barcode lookup                   |      30 |   6.23 |   7.97 |       8.26 |
| Known purchase                         |      30 |  30.56 |  68.40 |     105.41 |
| Barcode consumption                    |      30 |  31.56 | 159.02 |     871.53 |
| Shared stock/due data                  |      30 |  10.44 |  12.00 |      12.19 |
| Shopping read                          |      30 |  10.03 |  12.59 |      12.62 |
| Checkbox persistence                   |      30 |  16.58 |  54.38 |     212.92 |
| Unknown lookup + atomic typed purchase |       5 |  73.58 | 125.81 |     125.81 |

The [raw HTTP evidence](performance/standalone-m4-http-windows.json) includes the
separate synthetic OFF timings (0.43–1.15 ms). Successful image HTTP timing is tested
on Linux CI. Windows intentionally refuses the directory-fsync step; it never commits
an image reference on that path. The local Linux image smoke separately proves the
successful decode/durable-file path, but is not an image HTTP latency benchmark.

| Scan acceptance → confirmed feedback/tone attempt | Samples | p50 ms | p95/max ms |
| ------------------------------------------------- | ------: | -----: | ---------: |
| Desktop Chromium                                  |      10 |   46.9 |      173.8 |
| Mobile Chromium emulation                         |      10 |   52.0 |      300.3 |

Camera startup is separately measured at 56.8/50.7 ms in these injected-camera runs.
Per-scan lookup timings are retained in the [desktop](performance/standalone-m4-scan-desktop.json)
and [mobile](performance/standalone-m4-scan-mobile.json) evidence. These timings end
at confirmed visual feedback/local tone invocation, before the affected-state refresh
and optional image request. They do not measure physical camera focus, decoder frame
arrival delay before detection, speaker hardware, or human clarification time.
All ten scans, live track state and one-feedback-per-receipt are asserted in the browser.

Checkbox browser tests hold a native write for 500 ms, assert the optimistic state
immediately, coalesce rapid intent, and verify persisted state after reload. Shopping
checks refresh only shopping/types; stock and image URLs remain untouched by that path.
Known mutation transactions retain one commit, not independent durable shopping writes.
Category association upserts use bounded bulk SQL, independent of the number of tags.

## Review findings resolved

- Actual camera coverage found ZXing shortening a leading-zero EAN-13 to UPC-A.
  Decoder format hints now preserve the exact EAN-13 lookup representation.
- Catalog receipt fast paths now use the shared active-epoch/key fence, including replay
  after staging-state loss. A real PostgreSQL epoch-rotation regression covers this.
- Batch date edits advance the product revision and return its ID, preventing stale
  focused refreshes and missing immediate UI updates without creating stock history.
- Lost responses reconcile receipts without another business POST. Durable cancellation
  fences a late original request; a browser restart preserves references only.
- Confirmed rejected clarification preserves input and waits for explicit correction;
  ambiguous results retain the key and pause acceptance. Failed scans do not replace
  the last successfully booked product or increment the counter.
- Optional images use bounded admission and fail independently. Runtime immutable image
  rows are inserted/read, never updated merely to get a reference ID.
- Owner package definitions and overrides survive OFF refresh. Category links are bulk
  upserts; flat source category tags never invent parent/type relationships.
- Logout remains POST; storage preference failures do not skip pending-reference recovery.
  Household-midnight regrouping and live reduced-motion changes remain client-side.

## Screenshots and remaining acceptance gates

[Continuous checkout, mobile](screenshots/m4-checkout-mobile.png) and
[shopping, desktop](screenshots/m4-shopping-desktop.png) contain synthetic data only.

Physical Android/iOS cameras, permissions, focus/lighting, audio unlock/speaker output,
vibration, installable PWA behavior and actual device touch acceptance remain owner
checks. Mobile emulation does not prove those hardware properties. No TIMBERHOME
latency target is claimed. Final storage, coordinated DB/image backups and restore,
deployment topology/cutover and any initial inventory population remain M5/separate
authorization gates. Existing RC3 production and private household files are untouched.
