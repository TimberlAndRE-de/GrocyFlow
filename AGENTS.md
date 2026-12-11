# Agent instructions

Target v0.1.0. SvelteKit/Svelte 5, TypeScript, mobile-first PWA, Tailwind/shadcn-svelte, Lucide, ZXing. Grocy is the only persistent data source. Never expose API keys to browsers. No database, OCR, batch photos or user management. Require authenticated access before any API operation. Never retry ambiguous writes automatically. Stop scanner before booking. Use Grocy conversion factors and stock units; fail closed on missing conversion. Delegate FEFO to Grocy. Test before release; do not publish from develop.
