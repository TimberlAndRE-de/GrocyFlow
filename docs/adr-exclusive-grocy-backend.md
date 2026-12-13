# ADR: Grocy as an exclusive GrocyFlow backend

Accepted by the household operator on 2026-12-12 for v0.3.0.

## Decision

Grocy is used exclusively as persistent backend storage for GrocyFlow. All household members use GrocyFlow, including concurrent use by multiple devices. One active GrocyFlow server is the sole supported application writer for stock, product master data, conversions, minimums, shopping lists and GrocyFlow metadata. Native Grocy UI, other API clients, integrations and background jobs must not independently mutate these data during normal operation. Read-only inspection is permitted. Maintenance writes require quiescing GrocyFlow, resolving pending operations, and validating/reconciling state before resuming.

## Rationale and limits

Grocy 4.7.1 lacks conditional individual shopping-row/userfield writes. See [original safety gate](v0.3.0-blocker.md). The operator explicitly accepts exclusive writer ownership instead of guaranteeing preservation of simultaneous native edits. This is an operational contract, not an API-enforced fence. Restrict native UI/API access and credentials to administration and backend use; document deployment checks. Do not claim protection against arbitrary external writers. Preserve unrelated existing data; detect observable unexpected changes and fail safely, without claiming every race is detectable.

## Remaining requirements

Serialize conflicting GrocyFlow requests, handle stale browser state, duplicate scans, delayed requests, ambiguous commits, partial failures and restarts. Validate durable recovery against actual Grocy API; never blindly retry stock writes or silently lose/reduce demand twice. Surface unresolved outcomes. No own database or additional Grocy patches. Test with disposable Grocy before household deployment. This decision removes the specific native-writer scope blocker, not all implementation safety gates.

## Future reconsideration

Before enabling native Grocy editing, other integrations, additional active GrocyFlow instances or other writers, revisit this ADR and #14/#15. Require verified conditional mutations or equivalent enforceable fencing and concurrency tests before supporting shared writers. Do not silently relax the ownership contract.
