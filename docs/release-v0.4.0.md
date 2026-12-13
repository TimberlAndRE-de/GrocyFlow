# GrocyFlow v0.4.0 Standalone

Official release of the reviewed M0–M5 standalone implementation (PRs #32–#36).
PostgreSQL 18 replaces Grocy as the application backend. Existing Grocy data is
not modified or imported. Continuous checkout scanning, exact atomic stock,
types/minimums/shared shopping, OFF, owner overrides and private images are included.

Production deployment uses exactly two AMD64 services, manually started with
`restart: "no"`. A separate operator image runs only for explicit short operations.
All three official image tags are immutable and versioned; no `latest` tag is pushed.

Use [the complete installation guide](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.4.0/docs/deployment-v0.4.0.md),
[Dockhand Compose](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.4.0/compose.production.yaml)
and [environment template](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.4.0/.env.production.example).
No source checkout, operator scripts or offline image transfer is required on the NAS.

The backup publication correction preserves completed signed recovery sets when
retention, status publication or shutdown fails afterward. Startup and explicit
operator reconciliation discover and verify complete sets independently of status.
Nightly default remains 23:30 Europe/Berlin, 45 minutes maximum, ahead of Dockhand
00:30. Two nightly sets and protected maintenance backups are retained. The owner
accepts the autumn 25-hour DST interval. Live PGDATA copies are not authoritative
recovery; use the signed logical database/image set and escrowed signing key.

Release gates include full unit, PostgreSQL, HTTP/auth, desktop/mobile browser,
historical Grocy/RC3, real backup/restore, audit, container smoke, Trivy and CodeQL.
The publish workflow tests and scans the actual three candidates, transfers those
exact images without rebuilding, refuses tag overwrite and verifies fresh pulls
and source/platform labels before creating this official release.

Remaining owner gates: actual Android/iOS camera/audio/PWA behavior; NAS storage,
latency and timed restore including physical reconciliation (two-hour RTO target
unproven). #29/#30 remain open. No TIMBERHOME deployment was executed by the agent.
Create an empty opening recovery set before synthetic acceptance and use a verified
fresh-state restore before separately authorized private inventory bootstrap (#31).
Standalone changes do not flow back to old Grocy on rollback.
