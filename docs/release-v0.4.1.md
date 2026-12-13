# GrocyFlow v0.4.1

App-only UX and correctness release following the first standalone acceptance.

- #39: floating scan actions, Fälligkeit, round batch controls, product menu and separate OFF dialog.
- #40: clear scan feedback, distinct unknown/error tones and confirmed-persistence double beep; optional audio/vibration cannot affect bookings.
- #41: selected full-batch consumption without a quantity dialog, atomically version checked and protected against duplicates; partial backend consumption remains.
- #42: optional category, exact automatic identity/g/kg/ml/l conversions, explicit incompatible-unit errors.

No database migration: schema contract 4 and backup manifest 1 remain compatible.
Existing PostgreSQL, images, secrets, receipts and backup sets are preserved.
Only the AMD64 app image changes to `ghcr.io/timberlandre-de/grocyflow:0.4.1`.
PostgreSQL and operator images remain on their existing immutable 0.4.0 references.
The established process uses immutable version tags; no rolling app alias was
previously published, and this release does not introduce one or overwrite 0.4.0.

Full CI includes unit, real PostgreSQL, HTTP, mobile/desktop browser and historical
regressions, backup/restore, audit, hardened runtime, Trivy and CodeQL. The release
workflow tests the exact app with the published 0.4.0 database/operator images,
scans it, publishes the same artifact and verifies anonymous pulls and runtime.

See [update, rollback and acceptance instructions](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.4.1/docs/v0.4.1-review.md).
Compose and `.env`: `/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow`.
Persistent data: `/volume1/docker/grocyflow`.
Before owner-led deployment, verify a protected maintenance backup. Change only
the app image and recreate only app-m5. Normal app rollback needs no DB restore;
confirmed v0.4.1 movements remain in the database.

No TIMBERHOME deployment or production data change is performed by publication.
Physical smartphone acceptance and actual NAS performance remain owner checks.
Issues #39–#42 remain open until successful production acceptance.
