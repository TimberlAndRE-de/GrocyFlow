# ADR: Personal users in one independent household installation

Status (2026-12-22): architecture accepted; M1/M2 locally accepted, M3 finally
accepted technically and optically by the Owner. M4 implementation was explicitly
approved on 2026-12-22 and is locally implemented and verified on schema 9; M4 Owner
acceptance remains pending. Historical stage contracts below
describe their respective implementation scope, not current authorization.
Parent: [#68](https://github.com/TimberlAndRE-de/GrocyFlow/issues/68).
M1 [#73](https://github.com/TimberlAndRE-de/GrocyFlow/issues/73), M2 #74, M3 #75, M4 #76, M5 #77, M6 #78.

## Accepted product decisions

One household per installation, personal users sharing its inventory/catalog/shopping.
Separate stacks, databases, media, secrets, networks, hostnames/origins and backups.
No tenancy layer, synchronization or household-data import/export. Two permanent
containers, manual start, explicit operator migrations and existing backup architecture.
Existing scan UX, request/interaction count, FEFO/FIFO and exact quantities stay intact.
No new expiry/OCR/GS1 features, no redesign and no #69 features.

Normalized unique ASCII login names with Unicode display names. Accounts are
deactivated rather than deleted; names are never recycled. Admin and user roles;
normal catalog/inventory/shopping operations are available to both. System/backup/
SMTP/user administration is admin-only. No self-registration or public bootstrap.
Only administrator/operator password reset; no public email reset.

Argon2id through the maintained argon2 package: m=19456 KiB, t=2, p=1,
maximum two simultaneous hash/verify jobs, fail closed when busy. No custom primitive.
Passwords are 12 characters minimum and 1024 UTF-8 bytes maximum. Sessions expire
after twelve hours without persistence or 30 days with explicit remember-me opt-in.

Activity history remains permanent; security/delivery retention is separate.
SMTP secrets will be encrypted with a separate private externally backed-up key.
Personal opt-in is mandatory; daily digest defaults to 08:00 household timezone.
M4/M6 must test complete secret/config restoration, wrong/missing keys, no silent
key changes and no automatic old-mail delivery after restore. SMTP is not implemented in M1.

## M1 implementation contract

Schema 6 adds users, sessions, auth_state, login_rate_limits, user_preferences and
nullable actor foreign keys to operations, receipts and cancellations. Existing
SQL migrations and historical receipt JSON remain unchanged. Historical actors
remain NULL. Further versions up to planned schema 9 require actual functional
changes, not artificial numbering migrations.

The production identity cookie is __Host-grocyflow-v1, Secure, HttpOnly, SameSite=Lax,
Path=/, no Domain. PostgreSQL holds only a SHA-256 digest of its random 256-bit token.
An auth generation fences restored sessions. Legacy shared credentials/cookies
are never a fallback in the normal build; the historical rc3-reference build keeps
its isolated legacy regression contract.

HTTP command contract 2 requires X-GrocyFlow-Protocol: 2, the session's
X-GrocyFlow-Context and X-CSRF-Token. The existing internal quantity/receipt
protocol 1 is intentionally retained to preserve its SQL integrity checks and
all historical receipts. Actor identity is a separate trusted server context,
never a request field. All standalone reads also carry the session context.

Origin validation covers unsafe requests; authenticated writes additionally need
session-bound CSRF. Login uses a short-lived host-bound double-submit token and
Origin validation. Persistent per-user, address and global login budgets precede
password verification. No trust in arbitrary forwarded client-address headers.

Command execution revalidates and locks user then session before epoch, command
and business locks. Revocation/password changes acquire exclusive user/session
locks in the same order. No last-seen writes are added to scans. Replays and
reconciliation require the original user, not the original session, allowing
reauthentication by that same user. Cancellations retain global command-ID uniqueness.
Prepared OFF tokens and catalog replay prechecks are also actor-bound.

Pending references and feedback keys are scoped to installation, user and command
epoch; presentation state to installation and user. They contain references only,
not an offline write queue. Old unscoped references are quarantined. Shared local
context markers, storage/focus/pageshow/visibility events and response context
checks fence old tabs. No uncertain command is automatically posted again.
The previous stock/due/shopping tab can be restored after reauthentication.

Images retain private, no-cache, Vary: Cookie and authenticated revalidation
before both 200 and 304 responses. The service worker still caches public assets
only. Separate hostnames are required; different ports do not isolate cookies.

## Operator and recovery

admin-bootstrap and admin-recover consume a private JSON file with username,
displayName and password, never a password in argv. Bootstrap is globally serialized
and once-only. Temporary passwords expire in 24 hours and require change before
private application operations. Password change revokes all sessions and requires
fresh login. Recovery targets an existing active administrator. Physical recovery
from an all-disabled/corrupted account state remains an operator incident, not
an unauthenticated web bypass.

The new runtime accepts legacy runtime.json keys for file compatibility but ignores
and removes the shared password/session secret from the application environment.
Existing DB/backup credentials remain unchanged. No startup migration or automatic
secret rewrite. Fresh secret generation retains deprecated shared fields for
old-image recovery/fixture interoperability; the new runtime ignores them.

Backup manifest format 1 remains. The operator supports schema 4, 5 and 6; restore
rotates the command epoch and, for schema 6, the auth generation and session revocation.
Fresh-target validation and explicit RESTORE-ACK-REQUIRED remain mandatory.
Schema-5 restore followed by explicit migration requires first-admin provisioning.
An image-only rollback to 0.6.0 after schema 6 is unsupported; restore a matching
verified schema-5 backup and original private runtime file, then reconcile physical changes.

## Deferred work and acceptance

M2 implements complete user/profile UI and personal notification/read-state semantics;
M3 activity history; M4 mail; M5 #67/#52; M6 final deployment/regression. None of these
are implemented implicitly by accepting this ADR. The internal package version
remains 0.6.0 until release preparation; this branch is unreleased and not deployable
as an official 0.6.0 update.

Paired p95 regression budget is max(10%, 20ms), with separate physical smartphone
and NAS acceptance. Synthetic browser/engine tests are not physical-device evidence.

## M2 implementation decisions (2026-12-21)

The Owner accepted local M1 fa92820/7dca8f8 and authorized local M2 on
feat/v1.0.0-m2-users. Final remote and physical acceptance gates remain open.
Schema 7 adds optional account email, a public random session ID (separate from
token digest and context), positive preference versions and per-user notification
read state. It preserves migrations 1–6, existing account/actor references and the
last-admin/immutable-name triggers. No historical shared read markers are assigned
to people. Existing household notification/display values seed existing accounts;
theme defaults to system, scanner sound/vibration to enabled, name sorting A–Z,
email consent to false and future digest time to 08:00 in the household timezone.
Operator-created accounts without a preference row receive the same effective
defaults and persist them on their first explicit settings change.

Administrative mutations acquire the existing bootstrap/last-admin advisory lock
before sorted actor/target user locks and session locks. Each transaction rechecks
the actor through M1 lockActor; version conflicts reject stale profile changes.
Role/active changes and password resets revoke target sessions. Profile edits do
not revoke otherwise valid sessions. Administrative password payloads bypass the
business receipt system entirely; no automatic retry is offered after transport loss.
Session responses expose their new public ID, times, persistence and a current flag.

Business notification generation no longer consults an individual's preferences.
Due conditions cover the supported 30-day lead window; presentation filters each
user's lead time and enabled types. Technical notices remain admin-only including
read marking. Personal reads never modify the old shared seen_at field.
New event types and delivery rhythm/time/timezone/explicit future email consent
are stored as preparation only: no new events, SMTP, outbox or delivery worker.
The UI explicitly says that no email is currently sent.

Preferences use actor-bound profile.preferences commands under HTTP contract 2
and internal contract 1. User/profile/session endpoints use the same context,
Origin and CSRF checks with their own transactional authorization and bounded
bodies. Camera IDs remain device-local. Backup format 1 now supports schema 7
alongside 4/5/6; restore still rotates authentication generation and command epoch,
validates a fresh target and requires explicit ACK. Runtime remains schema-exact.
The functional schema number follows implemented needs, not a target of 9.

## M3 implementation decisions (2026-12-21)

Owner accepted M2 f4a593f/5419d00 for local continuation and authorized local M3.
Schema 8 adds grouped, permanent business history and separately scoped 30-day
administrative/security events. Fixed database trigger projections record actual
row effects in the same transaction, using the existing validated actor and lock
order; no raw request/receipt copies. Multiple changes to one object consolidate
only inside their creating transaction, then become immutable. Required history
failure rolls back business effects. Replays/cancellations do not append success.
Known server-side planning changes receive an explicit System actor; operator
bootstrap/recovery receive Operator, never an invented personal administrator.

Legacy operations are read directly with unknown actors/values left unknown.
Product-name adoption references are explicitly labelled and do not claim historical
names. Completed migrations and receipt JSON remain untouched. Snapshot keyset
pagination excludes late commits and concurrent incoming events. Restore-generation
metadata makes stored xid8 visibility references safe across fresh clusters and
invalidates old cursors without rewriting historical business rows.

See the complete [event matrix and contracts](v1.0.0-m3-event-matrix.md).
Schema 8 is functional, not a step manufactured to reach 9. Two permanent services,
manual start, explicit operator migrations, authenticated image revalidation and
backup format 1 remain. No SMTP/outbox/new M4 notification source, undo or #69.

## M3 acceptance and proposed M4 follow-up (2026-12-22)

The Owner accepted the complete local M3 result, including compact standalone
history and final quantity/detail/filter polish. See the authoritative
[M3 acceptance record](v1.0.0-m3-acceptance.md). This closes the M3 technical and
optical acceptance; global release/security/physical-device gates remain open.

[M4 technical plan](v1.0.0-m4-plan.md) is a proposal for approval, not an accepted
implementation decision. It proposes functional schema 9, bounded transactional
notification facts, asynchronous personal fan-out/outbox in the app process,
optional admin SMTP with separately backed-up private key, daily digests and
explicit restore mail fencing. No M4 migration, source, dependency or secret
configuration is implemented by this documentation change. The accepted exclusive
admin/operator password-reset policy remains; no public email-reset flow.
