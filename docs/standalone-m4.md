# Standalone M4: catalog and continuous checkout

## Review boundary

This branch descends directly from reviewed M3
`2a232d567ca4ac089f9aecfafbe5c364a6da3c93`. The unmerged dependency chain is
PR #32 (M0/M1) → PR #33 (M2) → PR #34 (M3) → this M4 draft, all targeting
`standalone/v0.4.0`. Neither integration nor RC3 production is switched by merging
or deployment in this milestone. Issues #27/#28 remain open for owner acceptance.

The mandatory continuous-checkout amendment supersedes the older scanner-stop
sentence. PostgreSQL 18 is the standalone source of truth. No private inventory,
Grocy source database, initial population, production network or backup scheduling
is involved. M5 and final cutover need separate authorization.

## Transaction and command boundary

The M2 shared executor still locks the active epoch and command key, compares a
canonical request digest, and writes the result in the same transaction as the
business effect. There are no independent inventory/shopping journals. Existing
M1–M3 migrations and immutable receipts remain valid. Migration 004 is an explicit
operator action; startup never migrates or repairs household data.

An unknown purchase can select an existing versioned type or create a type with
minimum zero. Lock order remains type → product → ordered batches. Product,
barcode, confirmed package conversion, type assignment, batch, movement, exact M3
shopping allocation, optional prepared OFF metadata and receipt commit together.
No post-commit type assignment is used. Physical/count conversions require explicit
owner evidence. Mass/volume conversions are never inferred. Missing optional OFF
images, ingredients and nutrition do not prevent booking.

Batch date editing is a separate `batch.date` command with the batch revision.
It sets/removes best-before/use-by metadata and advances the product revision for
ordered frontend updates. It never writes an inventory movement or changes quantity.
NULL/unknown is the no-date representation; the historical sentinel is rejected.

Only command references (UUID, epoch, action) survive in browser session storage.
There is no persisted payload or offline mutation queue. While a command is pending,
its in-memory UUID/body remain unchanged. An ambiguous response triggers receipt
reads, not another business POST. Receipt absence alone is not proof of failure:
a delayed original HTTP request may still arrive. Explicit safe abandonment uses
a durable cancellation tombstone under the same advisory command-key lock.
It checks for a receipt first and prevents a late original command from executing.
Cancellation records are immutable runtime data and must be retained with receipts.
Browser restart does not reconstruct or resend lost command bodies.

## Scanner lifecycle

Opening the scanner unlocks a local Web Audio tone. The camera stays mounted during
normal successful scans and while processing/clarifying. At most one scan intent is
accepted at a time; no accepted intent is dropped and no unbounded queue exists.
The UI explicitly pauses acceptance while processing or reconciling. Manual barcode
entry remains available when the camera is unavailable.

A confirmed rejected clarification keeps its fields visible and requires another
explicit owner submission. That new intent receives a new key only after the previous
attempt is definitively rejected; ambiguous outcomes retain their original reference.
The displayed last product changes only on confirmed success.

Continuously visible decoded codes latch once. The same code rearms only after at
least 350 ms of observed absence; a new different code can be accepted immediately.
A brief failed decoder frame is insufficient to rearm. Decoder hints preserve
leading-zero EAN-13 representation instead of ZXing's default UPC-A shortening;
existing stored barcode strings are never rewritten or silently aliased.

Known purchase scans immediately book one confirmed package at the configured
Mini-Lädchen ID and create a NULL-dated batch. Known consumption scans use that
location exclusively, FEFO for dated stock and FIFO among undated batches. No
quantity/date/location/picker dialog is shown in normal scan mode. Explicit selected
batch/quantity consumption stays separate. Insufficient stock cannot become negative.

An unknown purchase first gets exact OFF evidence and evaluates explicit approved
rules. Complete identity, physical package, categories and exactly one compatible
approved type allow automatic atomic creation. Missing or ambiguous required evidence
opens one focused clarification, including an explicit unassigned choice. A new type
always starts with zero minimum. The camera resumes acceptance after confirmed booking.

Only confirmed commit/receipt results generate the success tone, nonblocking visual
feedback and confirmed-session count. Replayed results cannot beep/count twice.
Distinct failure feedback leaves inventory unchanged. Audio/vibration are optional;
visual feedback remains usable. Scan-to-confirmed-feedback measurements are separate
from camera startup, lookup and optional image fetching.

## OFF contract and metadata

The adapter pins OFF API v3.6 at `world.openfoodfacts.org`, sends an identifying
GrocyFlow User-Agent, checks the exact string barcode, bounds each read to 8 seconds
and 1 MiB, and rejects redirects, wrong MIME, malformed structures and excessive
nesting/numeric exponents. A process-wide adapter allows 15 product reads per rolling
minute; exhaustion falls back to manual clarification. Other applications sharing
the public IP remain outside this application's limiter. There is no lookup cache.

Lossless JSON parsing preserves numeric lexemes. Scalar and explicit multipack
quantities normalize exactly to g/ml (kg/l scale by 1000). Conflicting text/numeric
evidence, serving sizes and mass/volume ambiguity require clarification. OFF scan
counters have no inventory meaning. Bounded original JSONB, source, retrieval time,
API version, digest and ODbL/DbCL attribution are retained. Profile fields distinguish
value, missing, unknown, not applicable and explicitly absent states.

OFF refresh replaces source metadata, not confirmed barcode/package definitions.
Owner name/brand/ingredient/allergen overrides remain separate and authoritative.
Explicit owner category choices persist across refreshes. Categories describe products;
interchangeability belongs to types. Narrow approved name-variant rules require a
compatible dimension, support exclusions and explain suggestions. Generic Pasta and
other broad rules are rejected. No taxonomy hierarchy is invented from flat tag sets.

No OFF or image network request occurs inside a PostgreSQL business transaction.
Prepared lookup tokens are bounded, expire in 15 minutes and are process-local. A
restart before an unknown command reaches the server requires fresh clarification;
a previously committed receipt still reconciles without the vanished token.

## Images and authenticated delivery

Images are optional and requested after the stock confirmation path. Only HTTPS
`images.openfoodfacts.org/images/products/…` is allowed, without credentials, query,
fragment or redirects. Downloads are limited to 5 MiB/8 seconds. Sharp validates the
actual JPEG/PNG/WebP decoder format, dimensions ≤4096 and ≤16M pixels, single page,
and fully decodes/re-encodes stripped WebP at ≤1000 px. No arbitrary URL is accepted
from browser commands.

Optional image processing admits at most two concurrent downloads/decodes, with no
unbounded waiting queue. Saturation leaves a missing-image fallback and never delays
the already confirmed stock operation.

The encoded content digest is the file name. A private exclusive temp file is fsynced,
closed, renamed atomically, and its directory fsynced **before** any PostgreSQL image
reference commits. Files left by an interrupted/failed transaction are harmless orphans;
there is no destructive GC. Immutable image rows retain source and CC-BY-SA attribution.
The authenticated image endpoint checks a live product reference and content digest,
uses private revalidation/ETag, and never returns 304 before authentication. Missing or
corrupt images fall back without blocking inventory.

A local POSIX filesystem supporting directory fsync is required for successful image
storage. The Windows test path intentionally fails closed if directory fsync is not
supported; Linux CI exercises successful durable storage. This is not a storage
durability claim for TIMBERHOME or its future volume arrangement.

## Runtime, regressions and operational gates

The default production build uses standalone services only. Historical Grocy UI/API
regressions use an explicit compile-time `rc3-reference` mode with separate
`build-rc3` output. There is no production environment switch to re-enable native
Grocy mutation routes. Existing secure session cookies, origin checks, bounded bodies,
sanitized logs and correlation IDs remain. Fixed endpoint templates and upstream header
timings do not log barcode queries, raw OFF responses, SQL or credentials. PostgreSQL
command/lock/commit timings remain available at debug level.

Standalone evaluation requires the existing shared password/session secret plus
`GF_DATABASE_URL` (restricted runtime role), `GF_IMAGE_DIR` (durable private writable
directory), HTTPS `ORIGIN` and `GROCYFLOW_TIMEZONE`. Legacy Grocy variables in the
historical `.env.example` do not configure the standalone backend. Apply migrations
with the separate migration role. Do not copy production secrets into a disposable
test. No M4 image is published and no production Compose switch is authorized.

M5 gates: accepted application behavior, coordinated PostgreSQL+image restore proof,
backup retention/scheduling, final storage permissions/durability verification, approved
deployment topology, explicit cutover and a separately authorized inventory bootstrap
reconciled against post-review changes. Do not import legacy types, shopping/history
or dates. Those gates are not implemented as part of M4.

## Reproducible validation and owner acceptance

Run `npm run check`, `npm run lint`, `npm test`, `npm run build`,
`npm run build:reference`, install Playwright Chromium, then `npm run test:postgres`.
The latter owns a labelled disposable PostgreSQL 18 container/volume, exercises
M0–M4 and starts the standalone HTTP/browser fixture using synthetic OFF only.
Run historical real Grocy integration tests and `npm run test:e2e` against the
reference build. CI also runs audit, a hardened container smoke, Trivy and CodeQL.
Performance reports and screenshots contain synthetic data only.

- [ ] Ten known purchases in one camera session, without normal dialogs.
- [ ] Five identical scans after removing/re-presenting the package; a held barcode books once.
- [ ] Different barcodes, slow backend and pending commands show clear backpressure.
- [ ] Consumption selects Mini-Lädchen FEFO/FIFO; insufficient stock is a visible failure.
- [ ] Complete unknown evidence auto-creates; unclear evidence offers focused clarification.
- [ ] Explicit unassigned/new type works; zero minimum and exact shopping allocation hold.
- [ ] Missing images/nutrition never block purchase or confirmation tone.
- [ ] Lost response, page reload and safe abandonment never create a second booking.
- [ ] Set/change/remove batch date leaves quantity and movement history unchanged.
- [ ] Search/categories, name/date sorting, tabs/swipe, light/dark and keyboard access work.
- [ ] Checkbox feedback is immediate; stock/images do not reload on checkbox changes.
- [ ] OFF refresh preserves owner fields, package definitions and category decisions.
- [ ] Phone speaker/camera/audio permissions and reduced-motion behavior pass on actual devices.

Synthetic browser/VM latency is not a TIMBERHOME or physical-phone performance claim.
Review final reports and CI results in the M4 draft before authorizing later milestones.
