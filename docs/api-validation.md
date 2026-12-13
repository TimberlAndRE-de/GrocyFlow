# API validation

Standalone M4 uses a versioned direct OFF adapter and real isolated PostgreSQL 18 validation; the preserved Grocy findings below are historical RC3 evidence. See [M4 contracts, exact evidence, and limitations](standalone-m4.md). No household API/data access is used for M4 validation.

Manual tests on Grocy 4.7.1, 2026-12-11. API key header GROCY-API-KEY: unauthenticated requests 401, authenticated system/info and stock 200. Same-origin Grocy session reads also work; not selected architecture.

## Reads

GET /api/stock returns positive stock; zero-stock Nutella disappeared. GET /api/objects/quantity_units, locations, product_barcodes; GET /api/stock/products/{id}/entries; GET /api/stock/products/{id}; GET /api/stock/products/by-barcode/{barcode}. Unknown barcode returned 400 with No product with barcode ... found; do not classify all 400s as unknown.

## Product creation

GET /api/stock/barcodes/external-lookup/{barcode} returned name, location_id, qu_id_purchase, qu_id_stock, __barcode, __image_url, __qu_factor_purchase_to_stock for Nutella. POST /api/objects/products with name, location_id, qu_id_purchase, qu_id_stock, qu_id_consume, qu_id_price returned created_object_id string. POST /api/objects/product_barcodes with product_id, barcode, qu_id, amount returned ID. PUT /api/files/productpictures/{base64 filename} raw JPEG returned 204; PUT /api/objects/products/{id} picture_file_name returned 204; GET file returned identical SHA256. Visual verification not reported.

## Stock

POST /api/stock/products/{id}/add or /api/stock/products/by-barcode/{barcode}/add with amount, best_before_date, location_id returned 200. Omitted date produced today's date; explicit 2999-12-31 worked as no-date sentinel. Identical batches merged. POST /api/stock/products/by-barcode/{barcode}/consume with amount and transaction_type consume returned 200; earliest dated batches consumed across locations; shared transaction ID. Excess and zero stock returned 400 without stock changes. No blind retries: accidental duplicate add demonstrated non-idempotency.

## Units

Created gram unit and product with purchase/consume pack, stock gram. Grocy created reciprocal conversions; PUT /api/objects/quantity_unit_conversions/1 factor 500 automatically set reciprocal .002. Barcode amount 1, qu_id pack. Details returned qu_conversion_factor_purchase_to_stock 500. Barcode add amount 2 booked 2g, not 1000g. Added 998g, consumed amount 1 leaving 999g, consumed 500 leaving 499g; another 500 rejected. API expects stock units in tested payloads. Resolve exact barcode unit and amount; do not blindly use purchase factor for other units. Arbitrary unit graphs and missing factors remain untested.

## Open

Test cleanup not confirmed. Authentication of frontend on TIMBERHOME, real mobile scanner, arbitrary conversions and failure recovery remain open. Subsequent operator-confirmed network checks: existing Grocy 4.7.1 container `Grocy`, external network `grocy_default`, internal `http://grocy:80` reachable, expected 401 without API key, host port 8102 free. See [TIMBERHOME deployment](timberhome-deployment.md). Automated application tests are recorded separately in [testing.md](testing.md).

## v0.3.0 safety gate (2026-12-12)

Implementation is blocked before feature changes because the supported Grocy 4.7.1 writes do not protect the required shared-list operations from silent concurrent native edits. See the [source evidence, fault models, unblocking criteria and future acceptance checklist](v0.3.0-blocker.md). Existing v0.2 behavior, timeout logging fix and deployments are preserved; no 0.3 image is published.

## v0.3.0 disposable validation (2026-12-12)

Additional API behavior was checked against a clean local Grocy **4.7.1** container, never household inventory. Image digest, exact scenarios and the reproducible fixture scripts are in [v0.3 validation](v0.3.0.md). Verified: zero-amount productless journal row creation; signed multiline userfield round trips; list-scoped bulk reads; immutable-event readback after simulated lost replies; actual native virtual-parent shortage calculations; product-specific piece-to-gram conversion without stock migration; unrelated fields/rows retained. Public OFF barcode 3017620422003 provided `400 g e`, numeric 400 and unit g, validating the EU suffix normalization. These checks do not establish native conditional writes or external-writer fencing. Historical counterexamples remain applicable outside the accepted ownership contract.

## RC2 API validation

[RC2 verification](v0.3.0-rc.2.md) records real isolated Grocy 4.7.1 tests of the exact EAN4311501166369 zero-stock scenario, product-specific count conversion and optional237ml volume mapping. Exact consumption uses `stock_entry_id=stock_id` plus explicit location, validated with different dates/locations and transferred lots sharing a token. Numeric stock row ID is only the frontend selection/revision key. No FEFO fallback. Receipt token/location/date and other-row readback are checked. Synthetic read faults exercise ambiguity/null/default/nonfinite targets; these are explicitly distinguished from actual native responses. Product-label images were read as test evidence, not uploaded, committed or used for OCR. No TIMBERHOME write or additional Grocy patch.

## v0.3.0-rc.3 reliability update

See [RC3 architecture, precision incident, compact durable protocol, signed row migration, verification, limitations and operator acceptance](v0.3.0-rc.3.md). Earlier release reports and exclusive-writer blocker evidence remain historical records. RC3 keeps the existing secrets/configuration and sole-writer contract; migration of owned shopping metadata is forward-only, so image-only RC2 rollback is unsupported.

Actual final RC3 native validation also confirms HTTP200/null on ordinary external barcode lookup misses; GrocyFlow treats this as empty optional evidence and allows manual creation. A subsequent333g product creation, persisted barcode lookup and exactly one333g stock purchase pass against Grocy 4.7.1. Rounded conversion creation readback uses the same bounded numerical comparison as parent conversion validation. No product images or household data are written by these fixtures.
