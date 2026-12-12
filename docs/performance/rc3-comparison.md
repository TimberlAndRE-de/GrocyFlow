# RC3 performance comparison

Local Windows-host Node 24 application, disposable Linux Grocy 4.7.1, exact published RC2 application artifact versus RC3 candidate; not TIMBERHOME. See [release report](../v0.3.0-rc.3.md) for reproduction, sources, verified production observations and limitations. All times are elapsed milliseconds. R/W/J = native API reads / all writes / journal writes (J is included in W).

## API operation timing

Main fixture starts with 120 products,100 batches and 50 shopping rows in each separate backend. Native n=10; injected-write n=5 per operation. Slow mode adds 1000/1500/2000ms before forwarding each write, without altering reads. p50/p95 use nearest rank. Post-submit verification is excluded. Manual product demand is a separate subsequent 15-type benchmark. Unknown product API timing deliberately uses explicit manual input and excludes initial external lookup and variable image/OFF networking.

### native

| Operation                  |   RC2 p50 / p95 |  RC3 p50 / p95 | RC2 R/W/J | RC3 R/W/J |
| -------------------------- | --------------: | -------------: | --------: | --------: |
| Check                      |  487.2 / 1125.3 | 178.4 / 1027.1 |     9/8/6 |     4/3/2 |
| Uncheck                    |   593.9 / 773.3 |  151.6 / 281.0 |     9/8/6 |     4/3/2 |
| Free-text entry            |  467.3 / 1125.5 |  351.9 / 806.5 |    10/9/7 |    10/5/3 |
| Known purchase             | 1117.9 / 1672.8 |  552.4 / 891.0 |  19/15/11 |    19/5/3 |
| Purchase + new parent      | 1307.1 / 2058.5 | 983.4 / 1379.0 |  27/15/11 |    28/8/4 |
| Unknown: create + purchase | 1168.2 / 2184.3 | 812.9 / 1394.1 |  25/14/11 |    25/8/5 |
| Barcode consumption        |   591.0 / 984.0 |  461.2 / 900.1 |    17/6/5 |    17/4/3 |
| Exact batch consumption    |  651.0 / 1480.9 |  505.3 / 759.3 |    18/6/5 |    18/4/3 |
| Quantified manual demand   |   613.8 / 896.0 |  423.8 / 826.8 |   10/10/8 |    10/6/4 |

### slow-1-2s

| Operation                  |     RC2 p50 / p95 |     RC3 p50 / p95 | RC2 R/W/J | RC3 R/W/J |
| -------------------------- | ----------------: | ----------------: | --------: | --------: |
| Check                      | 12417.5 / 12451.6 |   4860.5 / 4993.4 |     9/8/6 |     4/3/2 |
| Uncheck                    | 12727.8 / 13065.0 |   4747.0 / 4874.7 |     9/8/6 |     4/3/2 |
| Free-text entry            | 14687.0 / 15324.5 |   8168.2 / 8672.2 |    10/9/7 |    10/5/3 |
| Known purchase             | 24088.2 / 24615.4 |   8195.9 / 8643.2 |  19/15/11 |    19/5/3 |
| Purchase + new parent      | 24636.0 / 25478.4 | 13534.9 / 13887.0 |  27/15/11 |    28/8/4 |
| Unknown: create + purchase | 23767.5 / 23924.2 | 13206.4 / 13982.7 |  25/14/11 |    25/8/5 |
| Barcode consumption        | 10051.2 / 10347.6 |   7073.4 / 7363.3 |    17/6/5 |    17/4/3 |
| Exact batch consumption    |  9932.6 / 10212.7 |   6742.5 / 8071.3 |    18/6/5 |    18/4/3 |
| Quantified manual demand   | 16483.7 / 22233.5 |  9771.3 / 10596.5 |   10/10/8 |    10/6/4 |

### Durable bytes

Native-mode p50 journal payload bytes per operation (transport bodies only):

| Operation                  |  RC2 |  RC3 |
| -------------------------- | ---: | ---: |
| Check                      | 3589 | 1274 |
| Uncheck                    | 3589 | 1275 |
| Free-text entry            | 4910 | 2165 |
| Known purchase             | 7834 | 2765 |
| Purchase + new parent      | 6706 | 3690 |
| Unknown: create + purchase | 6361 | 3648 |
| Barcode consumption        | 2777 | 1910 |
| Exact batch consumption    | 3254 | 2387 |

The new-parent path adds one intentional verification read. Stock request/readback integrity remains mandatory. Reduced journal counts are not obtained by blindly retrying writes or deleting recovery evidence.

## Actual mobile-width browser checkbox

Five alternating check/uncheck samples per mode. Visible response requires the checked state and correct group to be painted. Persisted/reconciled timing includes automation click/waits and frontend refreshes. Initial load/login excluded.

| Mode      | RC2 visible p50 / p95 | RC3 visible p50 / p95 | RC2 saved p50 / p95 | RC3 saved p50 / p95 | RC2 R/W/J | RC3 R/W/J |
| --------- | --------------------: | --------------------: | ------------------: | ------------------: | --------: | --------: |
| native    |         730.8 / 912.7 |           13.6 / 14.1 |       756.8 / 935.6 |       219.5 / 519.5 |    18/8/6 |     4/3/2 |
| slow-1-2s |     13014.0 / 13328.4 |           13.6 / 13.9 |   13045.5 / 13350.0 |     4810.4 / 5274.7 |    18/8/6 |     4/3/2 |

## Interpretation and reproducibility

Checkbox painting meets the 200ms target in this local sample; it does not prove a TIMBERHOME result. Even the native API check p95 is 1027.1ms, so a universal under-one-second durable guarantee is not claimed. Slow-write durable operations exceed both1s and2s targets because each required serial native write itself takes1-2s. Queue waiting, browser/device load, NAS SQLite/PHP contention and real network conditions can add latency. Small empirical samples, growing journal histories and subsequent browser fixture growth limit inference; injected delay reproduces latency pressure, not the NAS implementation.

API measurements and checkbox measurements were collected before the final optional-null-lookup and product-creation refresh fixes; their measured handlers/read-write paths are unchanged by those final fixes. Full stock-browser measurements below use the final application build. The exact final published source is recorded in the release report. Baseline is published RC2 source2705995f7d939061810789515329e3ff8019134d, digest sha256:3e1920a1fcf79d78aec60b498f1dab1d5bffc416323f522b8562b8654c483cab.

Harnesses: `tests/integration/rc3-performance.mts`, `rc3-demand-performance.mts`, `rc3-browser-performance.mts`, `rc3-stock-browser-performance.mts`. Require `GROCY_TEST_DISPOSABLE=1`, guarded loopback fixture URL and `BENCH_LABEL`; exact baseline via `BENCH_APP_BUILD=.cache/rc2-published-build`. Never target household inventory. Raw results are committed next to this report.

## Full stock and shopping browser flows

Three samples per mode/flow, real mobile-width Chromium and actual Grocy. Counts include frontend refreshes; pending feedback is click to aria-busy paint, not confirmed stock. Timings exclude initial lookup, typing and previews except unknown creation-to-purchase, which includes the intermediate known lookup. Baseline and final candidate run after their API/checkbox scenarios on their respective growing fixtures; final candidate also follows investigation runs. Initial API seed sizes are matched; final browser histories are not identical, and simultaneous host test/build load can affect results. Native UI p50 is not uniformly faster (notably barcode consumption); no broad per-path latency guarantee is inferred.

RC2 native external lookup returned HTTP200/null and blocked the manual unknown-product dialog in all six samples. Its zero successful samples and3 reads/0 writes are failure evidence, not a fast purchase. RC3 completes all six unknown-product samples. The separate API comparison above exercises explicit creation in both versions.

### Browser native

| Operation                  |    RC2 complete p50 / p95 | RC3 complete p50 / p95 |     RC2 pending p50 / p95 | RC3 pending p50 / p95 | RC2 R/W/J | RC3 R/W/J |
| -------------------------- | ------------------------: | ---------------------: | ------------------------: | --------------------: | --------: | --------: |
| Free-text entry            |           1011.0 / 1024.6 |          679.4 / 734.1 |                 8.8 / 8.9 |            9.3 / 12.9 |    19/9/7 |    15/5/3 |
| Quantified manual demand   |            928.3 / 1237.5 |          901.9 / 942.8 |               10.9 / 11.6 |           10.5 / 11.4 |   19/10/8 |    15/6/4 |
| Known purchase             |           1721.3 / 1770.7 |         984.6 / 1173.9 |               15.5 / 21.8 |           16.3 / 25.5 |  28/15/11 |    23/5/3 |
| Purchase + new parent      |           1651.6 / 2163.2 |        1313.7 / 2327.3 |               13.8 / 18.8 |           22.3 / 33.5 |  36/15/11 |    32/8/4 |
| Unknown: create + purchase | unavailable / unavailable |        1738.8 / 1975.1 | unavailable / unavailable |           25.6 / 26.9 |     3/0/0 |    34/8/5 |
| Barcode consumption        |            981.3 / 1154.4 |        1146.5 / 1147.5 |               14.1 / 24.7 |           23.3 / 25.7 |    26/6/5 |    21/4/3 |
| Exact batch consumption    |             874.2 / 978.5 |         891.4 / 1857.5 |               10.6 / 13.1 |             9.6 / 9.9 |    27/6/5 |    22/4/3 |

### Browser slow-1-2s

| Operation                  |    RC2 complete p50 / p95 | RC3 complete p50 / p95 |     RC2 pending p50 / p95 | RC3 pending p50 / p95 | RC2 R/W/J | RC3 R/W/J |
| -------------------------- | ------------------------: | ---------------------: | ------------------------: | --------------------: | --------: | --------: |
| Free-text entry            |         14594.8 / 14701.4 |        8489.9 / 8757.4 |                9.3 / 12.0 |           11.5 / 12.3 |    19/9/7 |    15/5/3 |
| Quantified manual demand   |         16394.1 / 16728.2 |      10775.7 / 14844.6 |                 8.6 / 8.9 |           12.5 / 15.9 |   19/10/8 |    15/6/4 |
| Known purchase             |         24755.4 / 25759.9 |        9279.8 / 9429.2 |               12.6 / 12.6 |           18.2 / 26.3 |  28/15/11 |    23/5/3 |
| Purchase + new parent      |         24694.5 / 25381.1 |      13733.4 / 14679.6 |               24.2 / 31.2 |           18.0 / 23.7 |  36/15/11 |    32/8/4 |
| Unknown: create + purchase | unavailable / unavailable |      15658.9 / 18968.9 | unavailable / unavailable |           22.8 / 29.7 |     3/0/0 |    34/8/5 |
| Barcode consumption        |         10501.7 / 10520.7 |        7305.6 / 7647.4 |               16.8 / 18.8 |           17.8 / 29.5 |    26/6/5 |    21/4/3 |
| Exact batch consumption    |          9924.0 / 10800.2 |        7479.3 / 7618.1 |                5.0 / 10.9 |           11.4 / 12.1 |    27/6/5 |    22/4/3 |
