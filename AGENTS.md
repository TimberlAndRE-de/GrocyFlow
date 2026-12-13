# Agent instructions

## Standalone M0/M1 scope (this branch)

The operator authorizes only issues #21 and #22 against pinned RC3
627db116f7647862e8c4a1199866e7332c8a10d5. The approved standalone contract
in docs/adr-standalone-foundation.md supersedes the historical Grocy-only/no-database
rules below for this foundation. PostgreSQL 18 is the standalone source of truth.
Keep the RC3 application paths functioning as an explicitly transitional regression
baseline; do not connect them to PostgreSQL or implement later milestone workflows.
Never access production credentials, networks, volumes, SMB data or private inventory
exports. Use synthetic isolated fixtures only. No publishing, merge, issue closure,
bootstrap/import tooling, OFF requests or production deployment in M0/M1.

All database migrations are explicit operator actions, never startup effects. Preserve
parameterized access, exact numeric strings/fractions, least privilege and no blind
mutation retries. No JavaScript floating-point authority for business quantities.

Target v0.3.0 (issues #11–#15), preserving accepted v0.2.0 functionality. Preserve draft PR #7 and the running TIMBERHOME installation. SvelteKit/Svelte 5, TypeScript, mobile-first PWA, Tailwind/shadcn-svelte, Lucide, ZXing. Grocy is the only persistent data source. Never expose API keys to browsers. No database, OCR, batch photos or user management. Require authenticated access before any API operation. Never retry ambiguous writes automatically. Stop scanner before booking. Use Grocy conversion factors and stock units; fail closed on missing conversion. Delegate FEFO to Grocy. Test before release; do not publish from develop.

## Writer ownership

Follow [the accepted exclusive Grocy backend ADR](docs/adr-exclusive-grocy-backend.md). Native concurrent writers are unsupported; all household writes go through one active GrocyFlow server. Preserve all remaining data integrity and recovery gates. Reassess before enabling any additional writer.
