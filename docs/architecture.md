# Architecture

Current: [v0.3 implementation and published RC evidence](v0.3.0.md), under the accepted exclusive-writer contract. The original safety-gate section below records historical findings; it does not describe current publication status.

SvelteKit server adapter Node, Svelte 5, TypeScript, PWA, Tailwind/shadcn-svelte, Lucide, ZXing. Server-side Grocy API only. Docker AMD64, same compose network as Grocy, internal http://grocy:80, frontend port 3000 mapped to 8102. No own database. Shared household password and signed expiring session cookie; runtime .env contains GROCY_API_KEY, GROCYFLOW_PASSWORD and GROCYFLOW_SESSION_SECRET. Browser accesses narrow authenticated frontend endpoints, never arbitrary Grocy proxy. Product pictures served via authenticated server route. No persistent frontend image directory. Future Grocy user authentication is out of scope. No public deployment until access protection verified.

## v0.2.0-rc.1 extension

See [RC implementation, verification, deployment and acceptance](v0.2.0-rc.1.md) for issues #8, #9 and #10. Existing v0.1.0 booking and security requirements continue to apply. This is a draft test candidate; household acceptance remains pending.

## v0.3.0 safety gate (2026-12-12)

The original implementation safety gate stopped feature changes because the supported Grocy 4.7.1 writes do not protect the required shared-list operations from silent concurrent native edits. See the [source evidence, fault models, unblocking criteria and future acceptance checklist](v0.3.0-blocker.md). Existing v0.2 behavior, timeout logging fix and deployments are preserved; no 0.3 image is published.

## Accepted writer ownership decision (2026-12-12)

See [ADR: exclusive Grocy backend](adr-exclusive-grocy-backend.md). The operator explicitly excludes concurrent native writers. The specific scope blocker is resolved; implementation and remaining safety gates are pending. GrocyFlow is the sole supported application writer, not an API-enforced fence.

## v0.3.0 operating extension

The implementation now follows the accepted [exclusive-writer ADR](adr-exclusive-grocy-backend.md). Native virtual parents, conversions and minimum calculations supply product types; native shopping rows plus a namespaced signed userfield and immutable journal supply shared demand and durable unresolved operations. [v0.3 architecture and recovery](v0.3.0.md) describes the queue, package-allocation semantics, fixed-count bulk reads, failure boundaries and manual reconciliation. The original blocker analysis remains historical evidence and must not be interpreted as API-enforced fencing.
