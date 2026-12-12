# Agent instructions

Target v0.3.0 (issues #11–#15), preserving accepted v0.2.0 functionality. Preserve draft PR #7 and the running TIMBERHOME installation. SvelteKit/Svelte 5, TypeScript, mobile-first PWA, Tailwind/shadcn-svelte, Lucide, ZXing. Grocy is the only persistent data source. Never expose API keys to browsers. No database, OCR, batch photos or user management. Require authenticated access before any API operation. Never retry ambiguous writes automatically. Stop scanner before booking. Use Grocy conversion factors and stock units; fail closed on missing conversion. Delegate FEFO to Grocy. Test before release; do not publish from develop.

## Writer ownership

Follow [the accepted exclusive Grocy backend ADR](docs/adr-exclusive-grocy-backend.md). Native concurrent writers are unsupported; all household writes go through one active GrocyFlow server. Preserve all remaining data integrity and recovery gates. Reassess before enabling any additional writer.
