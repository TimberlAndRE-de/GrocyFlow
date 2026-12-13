# v0.4.0: owner installation on TIMBERHOME

Exactly two permanent services, `app-m5` and `db-m5`; their stable service IDs
are retained from reviewed M5. Three official AMD64 images share release 0.4.0:

```text
ghcr.io/timberlandre-de/grocyflow:0.4.0
ghcr.io/timberlandre-de/grocyflow:0.4.0-postgres
ghcr.io/timberlandre-de/grocyflow:0.4.0-operator
```

Immutable digests and source SHA are recorded in the GitHub v0.4.0 release.
No `latest`, historical RC3 overwrite, package visibility change or offline image
transfer is required. If a registry requires authentication, use an existing
authorized read:packages login; do not make a private package public.

Use Docker Engine 20.10+ and Docker Compose plugin v2.20+ with linux/amd64 support.
Commands below use the Compose v2 `docker compose` interface; legacy Python
`docker-compose` v1 is not supported. Check the installed Synology Container
Manager/Dockhand Compose version before stopping anything. No repository checkout
or local operator scripts are needed. All commands are **owner actions**, executed
in a privileged NAS shell; none were executed remotely by this release task.

## First installation

1. Pull all images, verify versions and preserve the old stack configuration:

```sh
sudo -i
set -eu
umask 077
docker version
docker compose version
export GF_DATA_DIR=/volume1/docker/grocyflow
export GF_PROJECT=grocyflow
export GF_OPERATOR_IMAGE=ghcr.io/timberlandre-de/grocyflow:0.4.0-operator
docker pull ghcr.io/timberlandre-de/grocyflow:0.4.0
docker pull ghcr.io/timberlandre-de/grocyflow:0.4.0-postgres
docker pull "$GF_OPERATOR_IMAGE"
```

2. Stop only the existing GrocyFlow stack in Dockhand. Export its **actual** Compose
   and environment into its existing directory before archival, preserving secrets
   and permissions. Do not stop/change Grocy or its independent database directory.
   Verify there are no running old GrocyFlow containers before continuing. Archive
   the complete old application directory by moving it to a new unique name:

```sh
test "$(readlink -f "$GF_DATA_DIR")" = /volume1/docker/grocyflow
ARCHIVE=/volume1/docker/grocyflow-rc3-archive-$(date +%Y%m%d-%H%M%S)
test ! -e "$ARCHIVE"
mv "$GF_DATA_DIR" "$ARCHIVE"
test -d "$ARCHIVE"
printf '%s\n' "$ARCHIVE"  # Record privately for rollback.
mkdir -p "$GF_DATA_DIR/images" "$GF_DATA_DIR/backups" "$GF_DATA_DIR/postgres"
chmod 700 "$GF_DATA_DIR" "$GF_DATA_DIR/images" "$GF_DATA_DIR/backups" "$GF_DATA_DIR/postgres"
```

The operator must verify the archive includes the actual Compose/env and old
secrets. This is not authorization to move `/volume1/docker/grocy` or any Grocy DB.

3. Generate credentials, set permissions and obtain the exact release files:

```sh
docker run --rm --network none \
  --mount "type=bind,source=$GF_DATA_DIR,target=/provision" \
  "$GF_OPERATOR_IMAGE" secrets /provision/secrets
chown 1000:1000 "$GF_DATA_DIR/images" "$GF_DATA_DIR/backups" \
  "$GF_DATA_DIR/secrets/runtime.json" "$GF_DATA_DIR/secrets/backup.json"
chown 999:999 "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/secrets/postgres-password"
chmod 700 "$GF_DATA_DIR/secrets"
chmod 600 "$GF_DATA_DIR/secrets/"*.json "$GF_DATA_DIR/secrets/postgres-password"
cd "$GF_DATA_DIR"
curl -fL https://raw.githubusercontent.com/TimberlAndRE-de/GrocyFlow/v0.4.0/compose.production.yaml -o compose.yaml
curl -fL https://raw.githubusercontent.com/TimberlAndRE-de/GrocyFlow/v0.4.0/.env.production.example -o .env
chmod 600 compose.yaml .env
docker compose --env-file .env -f compose.yaml config --quiet
```

The credential target must not already exist. Never regenerate credentials on an
existing database. Escrow operator.json and the signing key separately in protected
storage. The generated shared access password is in private runtime.json; retrieve
it privately or deliberately replace only GROCYFLOW_PASSWORD before first startup.
Do not print secrets into terminal captures, tickets or CI logs. Runtime sees only
runtime.json and read-only backup credentials; PG runs as UID 999 and does not
repair root-owned bind directories. The application/image/backup owner is UID 1000.

4. Configure Dockhand with the supplied Compose and `.env`, preserving project
   name `grocyflow`, existing proxy and URL. Avoid duplicate CLI/Dockhand projects:
   use this same project identity and files. Start only PostgreSQL, then initialize:

```sh
docker compose --env-file .env -f compose.yaml up -d db-m5
until docker compose --env-file .env -f compose.yaml exec -T db-m5 pg_isready -U postgres -d grocyflow -h 127.0.0.1; do sleep 2; done
operator_with() {
  credential=$1; shift
  docker run --rm --read-only --tmpfs /tmp:size=64m \
    --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/$credential.json,target=/run/secrets/operator.json,readonly" \
    "$GF_OPERATOR_IMAGE" "$@"
}
operator_with operator bootstrap
operator_with migration migrate
```

Bootstrap is fresh-cluster only. Migration is explicit and repeat-safe, never an
application startup effect. No household products are seeded.

5. Before synthetic tests, verify the opening DB has no products/stock/history,
   and create the protected empty recovery set. The DO statement fails on data:

```sh
docker compose --env-file .env -f compose.yaml exec -T db-m5 psql -U postgres -d grocyflow -v ON_ERROR_STOP=1 -c 'DO $$ BEGIN IF EXISTS(SELECT 1 FROM gf.products) OR EXISTS(SELECT 1 FROM gf.stock_batches) OR EXISTS(SELECT 1 FROM gf.inventory_movements) THEN RAISE EXCEPTION '\''Opening database is not empty'\''; END IF; END $$;'
backup_operator() {
  docker run --rm --read-only --user 1000:1000 --tmpfs /tmp:size=64m \
    --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/backup.json,target=/run/secrets/operator.json,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups" \
    "$GF_OPERATOR_IMAGE" "$@"
}
backup_operator backup
backup_operator list
```

Record the returned full timestamp/UUID **OPENING_BACKUP_ID** privately. Verify
that exact directory (the only deliberate placeholder below is the returned ID):

```sh
read -r OPENING_BACKUP_ID
backup_operator verify "/backups/$OPENING_BACKUP_ID"
printf '%s\n' "$OPENING_BACKUP_ID" > "$GF_DATA_DIR/opening-backup-id"
chmod 600 "$GF_DATA_DIR/opening-backup-id"
docker compose --env-file .env -f compose.yaml up -d app-m5
curl -fsS http://127.0.0.1:8102/healthz
curl -fsS https://grocyflow.timberserver.synology.me/healthz
docker compose --env-file .env -f compose.yaml ps
```

Verify login in the existing HTTPS URL, secure cookie and camera access. The
first manual backup makes backup readiness green. All future maintenance backups
use `backup_operator backup`, followed by list/verify. No source/helper download is
needed. Treat genuine health errors as failures, not permission to disable durability.

## Nightly backup and repairable publication status

Default schedule is 23:30 Europe/Berlin; maximum 45 minutes, cut off at least five
minutes before Dockhand 00:30. Automatic DST keeps 23:30; the owner accepts the
25-hour autumn interval. No third permanent container, hourly backup or WAL archive.
Two verified nightly sets and protected manual sets live under backups. Dockhand
must include completed sets and secrets, with protected/encrypted external retention;
maintain separate signing-key escrow. Account for PGDATA, two full dump/image sets,
one staging set, protected maintenance sets and growth/free-space headroom.

Live PostgreSQL-directory copying by Dockhand is not a verified recovery method.
The signed logical dump and referenced immutable images form the authoritative set.
Monitor `/healthz`, authenticated `/api/standalone/diagnostics`, status.json and
sanitized backup logs. Missed/failed/deadline jobs require owner attention; no
automatic container restart or outbound alert is added. Real NAS RTO is unproven.

After file fsync/atomic rename/directory fsync, a set is committed. Retention and
status publication are post-commit housekeeping: their failures log warnings and
do not delete/reclassify the committed set. Startup discovers/verifies final
directories and reconciles stale status. `backup_operator list` and
`backup_operator reconcile` provide explicit recovery after a lost response or
shutdown. A directory-rename/fsync ambiguity is resolved by verification and root
fsync on restart. Never treat `.partial-*` as completed or manually promote one.
Stale `.backup-lock`/`.status-lock` are not auto-removed: stop all workers, verify
no archiver is active, preserve evidence and inspect before owner removal.

## Clean opening-state restoration after synthetic acceptance

Only before separately authorized household bootstrap, with **synthetic data only**:
stop both standalone services, preserve the complete test state and use fresh PG
and images directories. Keep secrets/backups and the recorded opening ID unchanged.

```sh
docker compose --env-file .env -f compose.yaml stop
TEST_ARCHIVE="$GF_DATA_DIR/synthetic-state-$(date +%Y%m%d-%H%M%S)"
test ! -e "$TEST_ARCHIVE"
mkdir "$TEST_ARCHIVE"
mv "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/images" "$TEST_ARCHIVE/"
mkdir "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/images"
chown 999:999 "$GF_DATA_DIR/postgres"
chown 1000:1000 "$GF_DATA_DIR/images"
chmod 700 "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/images"
docker compose --env-file .env -f compose.yaml up -d db-m5
until docker compose --env-file .env -f compose.yaml exec -T db-m5 pg_isready -U postgres -d grocyflow -h 127.0.0.1; do sleep 2; done
operator_with operator bootstrap
restore_operator() {
  docker run --rm --read-only --tmpfs /tmp:size=64m \
    --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/restore.json,target=/run/secrets/operator.json,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images" \
    "$GF_OPERATOR_IMAGE" "$@"
}
OPENING_BACKUP_ID=$(cat "$GF_DATA_DIR/opening-backup-id")
restore_operator verify "/backups/$OPENING_BACKUP_ID"
restore_operator restore "/backups/$OPENING_BACKUP_ID" --fresh
```

Do not migrate before restoring the complete schema dump. Verify the empty counts
again with the above DO check. After owner reconciliation, acknowledge explicitly:

```sh
restore_operator ack "$OPENING_BACKUP_ID" --accept-restored-state
backup_operator backup
docker compose --env-file .env -f compose.yaml up -d app-m5
curl -fsS http://127.0.0.1:8102/healthz
```

The restore rotates command epochs. Old browser references require explicit
discard and reload; never replay them under new UUIDs. General disaster recovery
uses the same fresh-target procedure, preserves current state and requires physical
reconciliation of every post-backup household change before acknowledgement.
Interrupted or failed restore cannot be acknowledged and must use another fresh
target. The two-hour RTO target includes owner work and remains to be measured.

No private inventory is imported here. #31 remains separate: 93 reviewed decisions,
91 approved products, two exclusions, owner-approved package quantities/counts,
fresh OFF enrichment, Mini-Lädchen only, no historical movements/dates/types/shopping.
Reconcile inventory changes since review before any separate bootstrap authorization.

## Rollback

Stop both new services. Preserve the **entire** new standalone directory and its
PostgreSQL data, images, secrets and backups by archiving it under a new unique
name; never delete PGDATA. Restore the privately recorded original RC3 directory
to `/volume1/docker/grocyflow`, its actual Compose/env and Dockhand project settings.
Manually start only the old application, keeping the unchanged Grocy backend and
original `grocy_default` network. Immutable rollback image:

```text
ghcr.io/timberlandre-de/grocyflow:0.3.0-rc.3@sha256:5e7f742df681b7eeb8a44189ebe4f7ca4ab224d8e33957447e6d24c21bdc6302
```

Keep URL and loopback port 8102. Standalone changes after cutover **do not** appear
in old Grocy on rollback; reconcile physical household changes manually. No reverse
migration or dual writer is provided. Retain the standalone archive after reverting.

## Household acceptance still open (#29/#30)

- Android/iOS rear camera, realistic focus/lighting, permission, continuous camera,
  success/error sound, held-barcode suppression and intentional repeated scans.
- Known purchase/consume: one package in Mini-Lädchen, no routine dialog; beep
  after persistence only. Unknown auto-creation versus necessary clarification.
- Poor networking, lost responses, background/resume, PWA install/reopen, stale
  browser recovery; no duplicate booking or blind retry.
- Stock/due dates, exact batches/FEFO, date edits, types/minimums, quantityless/manual
  shopping, rapid checkboxes, concurrent clients, keyboard/dialog and dark/light.
- Manual/23:30 backup verified, Dockhand 00:30 inclusion, failed/missed monitoring,
  actual NAS storage/latency/durability and timed fresh restore with acknowledgement.
- Clean empty opening state before separate private bootstrap. Actual smartphone
  behavior and TIMBERHOME performance are not claimed as tested by the release.
