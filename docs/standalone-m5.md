> Historical M5 candidate record. Official release installation and published images: [v0.4.0 deployment](deployment-v0.4.0.md). Offline local tags below describe the reviewed pre-release artifact only.

# M5: deployment and recovery candidate

This milestone follows M4 commit `9a4f078fbc73972207ff87ac327dc3f63ed94422`.
PRs #32–#35 remain unmerged dependencies. No production deployment, inventory
bootstrap, image publication or physical-device acceptance is performed by M5.
The operator replaces the old stack manually; a parallel TIMBERHOME instance is
not required. Local and CI disposable environments remain mandatory.

## Architecture and security

`compose.m5.yaml` has exactly two permanent AMD64 services: the non-root,
read-only GrocyFlow application and PostgreSQL 18. Both use `restart: "no"`.
PostgreSQL has no published port and belongs only to an internal database network.
Its reviewed local `database` image target applies OS security updates and runs
the unchanged upstream PostgreSQL initialization directly as UID/GID 999, without
the unused gosu privilege-switch binary. Application, database and one-shot
operator are three local image artifacts, still only **two permanent services**.
The application additionally has outbound access for OFF. There is no connection
to the old Grocy network. Existing URL and loopback port 8102 are preserved.
Persistent PostgreSQL, images, secrets and completed backups live below
`/volume1/docker/grocyflow`. Dockhand must include this directory in its backup.

Runtime, migration, backup and administrator credentials are separate files.
Only runtime and read-only backup credentials are mounted in the application.
Bootstrap, migrations and restore are explicit short-lived operator actions;
there is no third permanent service or automatic startup migration. The backup
role can read household data and the HMAC key; protect its file accordingly.
No credentials belong in Git, command arguments, screenshots or public artifacts.
PostgreSQL durability checks and exact command receipts remain unchanged.

## Consistent recovery sets

The backup worker exports a PostgreSQL repeatable-read, read-only snapshot and
uses PostgreSQL 18 `pg_dump --snapshot` against it. Image rows are selected in the
same snapshot. Every recorded image is copied and its byte count and SHA-256
verified. Images are immutable, durably published before database references and
not garbage-collected, so concurrent business writes do not break this set.
Unrecorded orphan files are not needed for recovery.

A custom-format logical dump, image files and versioned HMAC-SHA256 manifest are
written into a private `.partial-*` directory. Files and directories are fsynced;
only a completely verified set is renamed atomically into its final directory.
The backup root must support Linux file/directory fsync and atomic rename on the
same filesystem. A failed operation never replaces the last successful set.
The signing key is escrowed separately, not included in the set. This provides
integrity against accidental damage or an unauthenticated archive change, not
protection against a compromised application or privileged operator with the key.

Only two verified nightly sets are retained locally. Manual maintenance sets are
protected until the owner explicitly retires them after verifying external
retention. Partial or invalid sets are not automatically deleted. Dockhand owns
longer external retention; use a protected, preferably encrypted, destination.
There is no hourly backup or continuous WAL archive. Dockhand's live PGDATA copy
is **not** a verified PostgreSQL recovery method. The signed logical dump plus
referenced images is authoritative.

## Schedule, deadline and observability

The application schedules one nightly run, default `GF_BACKUP_TIME=23:30`, in
`Europe/Berlin`. Dockhand starts at 00:30. DST is automatic. **The owner explicitly
accepted the 25-hour interval between 23:30 backups at the autumn change; the
schedule is not advanced to 22:30.** The nominal daily RPO is therefore 24 hours
with this accepted seasonal exception. Failed jobs and backup duration can widen
the actual recoverable interval and require operator attention.

`GF_BACKUP_MAX_MINUTES=45` is configurable from 1 to 55. The worker must stop by
the earlier of this budget and five minutes before the next Dockhand deadline.
The scheduler terminates an overrun and escalates after five seconds. No failed
or ambiguous backup is promoted. The default leaves fifteen minutes before
Dockhand. Verify the NAS clock and Dockhand's Europe/Berlin scheduling separately.

`backups/status.json`, sanitized `backup.*` log events, authenticated
`/api/standalone/diagnostics` and `/healthz` report last success, successful
duration, latest attempt duration, failure, missed run and deadline status.
A first successful manual backup is needed for green production readiness.
A missed/failed backup marks health as needing attention without blocking stock
operations. A restored-state acknowledgement gate separately blocks mutations.
There is no outbound alert service: the owner must monitor health/logs and
Dockhand completion. Container health does not restart this manually operated stack.

`.backup-lock` prevents overlapping manual/nightly runs. `.status-lock` serializes
atomic status publication. Interrupted locks are deliberately not auto-deleted.
After a crash, stop the application and all one-shot backup workers, verify no
archiver session remains, preserve partial directories and inspect logs before
removing a stale lock. Never promote a partial set manually. Run a fresh manual
backup and verify it after fixing the cause (disk full, permissions, timeout).

## Owner deployment runbook (not executed by the agent)

1. Complete application acceptance on synthetic data and review all CI results.
   Record the exact source SHA and checksums of the locally delivered application
   and operator image bundle. Load the reviewed images manually with `docker load`.
   No registry image is published in this milestone. The Compose default uses
   local tags and `pull_policy: never`; do not substitute an unreviewed tag.
2. Stop the old GrocyFlow stack. Archive its **complete** Docker directory,
   actual Compose configuration, `.env`, secrets and immutable image reference
   outside the new active directory. Verify the archive. Keep the existing Grocy
   backend and its database untouched. Do not reuse the old directory contents
   as PostgreSQL data or start both application writers.
3. Use a fresh `/volume1/docker/grocyflow`; create private `images`, `backups` and
   a `secrets` directory generated by the explicit operator command below.
   Images/backups must be writable by UID/GID 1000, directories mode 0700.
   The fresh `postgres` directory must be owned by UID/GID 999 (mode 0700): the
   database service deliberately cannot repair root-owned bind directories.
   Secret parent access must be restricted; runtime.json and backup.json must be
   readable by UID 1000, administrator/migration/restore files only by the owner.
   Do not make all secrets world-readable to work around Docker bind permissions.
4. Copy `.env.m5.example` to a private `.env`, set absolute paths and reviewed
   local image tags. Keep the existing HTTPS origin and loopback host port.
   Copy `compose.m5.yaml` as the Dockhand stack configuration. Validate with
   `docker compose --env-file .env -f compose.m5.yaml config --quiet`.
5. Start only `db-m5`; wait for healthy. Run explicit fresh bootstrap and explicit
   migration using the one-shot pattern below. Then start `app-m5`. No inventory
   is created by these operations. Preserve the generated secrets for recovery.
6. Make and verify a manual backup before allowing household use. Confirm health,
   secure cookie, HTTPS camera/PWA operation and NAS directory permissions.
   Verify that the 23:30 completed set is included in Dockhand's 00:30 archive.
7. Physical smartphone acceptance and NAS storage/disk-full/power-loss testing are
   owner gates. CPU/RAM limits are initial bounded settings, not measured NAS
   capacity claims. The 2-hour operator RTO remains an acceptance target until
   timed on the actual NAS including provisioning, verification and reconciliation.

Example owner shell commands (paths/images must be reviewed first):

```sh
umask 077
export GF_DATA_DIR=/volume1/docker/grocyflow GF_PROJECT=grocyflow
export GF_OPERATOR_IMAGE=grocyflow:m5-operator-local
# Parent exists; the secrets target itself must not exist yet.
docker run --rm --pull never --network none \
  --mount "type=bind,source=$GF_DATA_DIR,target=/provision" \
  "$GF_OPERATOR_IMAGE" secrets /provision/secrets
# Adjust ownership of runtime.json/backup.json and images/backups to UID 1000.
# Leave the other secrets protected for privileged one-shot operator use.
mkdir -p "$GF_DATA_DIR/images" "$GF_DATA_DIR/backups" "$GF_DATA_DIR/postgres"
chown 1000:1000 "$GF_DATA_DIR/images" "$GF_DATA_DIR/backups" \
  "$GF_DATA_DIR/secrets/runtime.json" "$GF_DATA_DIR/secrets/backup.json"
chown 999:999 "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/secrets/postgres-password"
chmod 700 "$GF_DATA_DIR/images" "$GF_DATA_DIR/backups" "$GF_DATA_DIR/postgres"
chmod 600 "$GF_DATA_DIR/secrets/"*.json "$GF_DATA_DIR/secrets/postgres-password"
docker compose --env-file .env -f compose.m5.yaml up -d db-m5
```

For `bootstrap`, use the generated `operator.json`; for `migrate`, use
`migration.json`. Mount the selected file read-only at
`/run/secrets/operator.json` and join network `grocyflow_database`:

```sh
docker run --rm --pull never --read-only --tmpfs /tmp:size=64m \
  --network grocyflow_database \
  --mount "type=bind,source=$GF_DATA_DIR/secrets/operator.json,target=/run/secrets/operator.json,readonly" \
  "$GF_OPERATOR_IMAGE" bootstrap
docker run --rm --pull never --read-only --tmpfs /tmp:size=64m \
  --network grocyflow_database \
  --mount "type=bind,source=$GF_DATA_DIR/secrets/migration.json,target=/run/secrets/operator.json,readonly" \
  "$GF_OPERATOR_IMAGE" migrate
docker compose --env-file .env -f compose.m5.yaml up -d app-m5
sh ops/manual-backup.sh
```

The shared access password is generated in private `runtime.json`; retrieve it
privately or replace only that password deliberately before first start. Keep
the session secret stable across ordinary upgrades. Never regenerate database
credentials on an existing cluster. Keep the signing key needed by old backups.

## Fresh restore and stale clients

Stop application writes. Preserve the failed/current directory and all backup
evidence. Provision a **new empty** PostgreSQL 18 cluster with bootstrap roles
and a **new empty** image directory. Do not run migrations before restoring the
dump, and do not restore over an existing inventory. Use the existing escrowed
signing key and matching runtime credentials; a newly generated unrelated key
cannot verify old sets. Source secrets remain private and must be available.

Run the one-shot operator with `restore.json` mounted as operator.json, the backup
root read-only at `/backups`, empty target images read-write at `/images`, on the
private target database network. Run `verify /backups/BACKUP_ID` first, then
`restore /backups/BACKUP_ID --fresh`. The source and target networks must not be
confused. On a replacement machine, preserve database login credentials or
explicitly provision matching restored ACL/login aliases.

Example for the fresh replacement stack (stop the app first; review target paths):

```sh
restore_operator() {
  docker run --rm --pull never --read-only --tmpfs /tmp:size=64m \
    --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/restore.json,target=/run/secrets/operator.json,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images" \
    "$GF_OPERATOR_IMAGE" "$@"
}
restore_operator verify /backups/BACKUP_ID
restore_operator restore /backups/BACKUP_ID --fresh
# Only after complete owner reconciliation:
restore_operator ack BACKUP_ID --accept-restored-state
```

Restore verifies the HMAC and every file before applying the dump in a single
transaction. It checks stock ledger invariants, image references, schema/roles
and durability, then rotates the active command epoch. All historical receipts
and cancellations remain, but pre-restore browser commands are rejected with
`stale_epoch` and must never be resubmitted under a new UUID automatically.
The durable `RESTORE-ACK-REQUIRED` marker keeps readiness and mutations blocked.
Only a completely verified restore atomically marks this gate as acknowledgeable;
an interrupted/failed restore cannot be accepted just by supplying its backup ID.

Before acknowledgement compare the backup timestamp with household activity,
review old pending browser commands/receipts and physically reconcile changes
after the backup. No software can reconstruct confirmed purchases absent from
the recovered snapshot. Only after owner review run the same mounted operator
with `ack BACKUP_ID --accept-restored-state`. This validates backup ID and new
epoch before removing the interlock. Reopen clients; explicit discard of an old
reference refreshes the page and epoch. New adjustments require new intentional
commands after review. Interrupted restore is not automatically resumed: keep
evidence and repeat into another fresh target.

## Rollback to Grocy-backed RC3

Stop standalone, archive its complete PostgreSQL/images/backup/secret state and
verify a manual recovery set if operational. Restore the **original** archived
GrocyFlow Compose, directory and environment, using the original Grocy network
and unchanged backend. The historical immutable application is:

`ghcr.io/timberlandre-de/grocyflow:0.3.0-rc.3@sha256:5e7f742df681b7eeb8a44189ebe4f7ca4ab224d8e33957447e6d24c21bdc6302`

Check port 8102 ownership before manually starting the old stack. Keep the proxy
URL unchanged. **Inventory and shopping changes made in standalone PostgreSQL
after cutover do not appear in Grocy after rollback.** Review and reconcile
physical household changes manually; there is no reverse migration or dual write.
Do not delete the standalone archive after reverting the application.

## External inventory bootstrap boundary

EXT-01 remains a separate future owner-authorized operation: 93 owner decisions,
91 approved products, two exclusions. Owner-confirmed package counts/quantities
are authoritative opening estimates, not historical scan counts. Reconcile all
changes since the review before bootstrap. Only future `initial_balance` at
`Mini-Lädchen` is intended; no old types, minimums, shopping lists, history or
expiry dates. Fresh OFF may enrich names/images but must not overwrite confirmed
package facts; optional categories/images cannot block initialization. M5 contains
no private inventory, import tool or executed bootstrap.

## Manual acceptance checklist

- [ ] Reviewed source, CI, application/operator image checksums; no published tag.
- [ ] Old stack stopped and full directory/Compose/env archive verified.
- [ ] Grocy backend/database untouched; rollback immutable reference available.
- [ ] Exactly two manually started services; PG private; correct URL/8102.
- [ ] Private persistent paths, least-privilege files, stable escrowed secrets.
- [ ] Fresh explicit bootstrap/migration; no production opening inventory yet.
- [ ] Phone Android/iOS: login/PWA, light/dark, continuous scans, one package,
      duplicate suppression, FEFO/exact batch, offline/ambiguous recovery.
- [ ] Desktop keyboard, stock/due tabs, quantities/dates, types/minimums,
      optimistic shopping checks, manual demand/free text and multi-client use.
- [ ] Manual signed backup verified; corrupted/missing image set rejected.
- [ ] Nightly 23:30 completes before 00:30; Dockhand includes completed set.
- [ ] Missed/failed/overrun status visible; last good set preserved; no overlap.
- [ ] Fresh isolated restore timed on NAS; all data/images checked; new epoch,
      old pending references rejected; explicit owner acknowledgement only.
- [ ] RPO autumn 25-hour exception accepted; actual RTO measured against 2 hours.
- [ ] Rollback rehearsed/documented; post-cutover physical differences reviewed.
- [ ] Separate owner approval before any production inventory bootstrap.
