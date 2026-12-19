# TIMBERHOME: vorbereitetes Upgrade-Runbook 0.6.0

Status: Release vom Owner am 19.12.2026 nach erfolgreicher regulärer CI freigegeben.
Diese Anleitung ist für die manuelle Owner-Ausführung nach Veröffentlichung.
Der Agent greift weder auf TIMBERHOME noch dessen Daten/Secrets zu und führt
keine produktiven Änderungen aus.

## Voraussetzungen

- Ausgangspunkt nachweislich Schema 5/Manifest 1 und PG18 mindestens 18.7.
- Original-Secrets, Bilder, Rollen, Bestand, Migrationshistorie und Epoch erhalten.
- Veröffentlichte App-/Operator-Referenzen und offizielle DB-Tag-Referenz liegen
  mit getesteten Digests und vorhandener Recovery-Evidence vor. Eigene Image-Gates
  sind blockierend, offizielle DB-Scans reine Information und Überwachung.
- Haushalt pausiert; unklare Commands über die vorhandene Reconciliation klären.
  Keine blinde Wiederholung. Backupfenster und fünfminütigen Puffer beachten;
  externen Dockhand-Abschluss zusätzlich bestätigen.
- Private Sicherung von Compose/env/Secrets; Platz für vollständiges logisches
  Backup und konsistente kalte Clusterkopie vorhanden. Keine Tests an produktiven
  Volumes. Isolierte Implementierungstests verwenden ausschließlich synthetische Daten.
- Aus dem später freigegebenen 0.6.0-Artefakt `compose.production.yaml` sowie
  `ops/db-entrypoint.sh` und `ops/runbook-status.sh` in den Stack übernehmen.
  Vorherige Dateien privat archivieren. Der relative Bindpfad `./ops/db-entrypoint.sh`
  muss eine reguläre LF-Datei sein, kein versehentlich erzeugtes Verzeichnis.
  Die beiden öffentlichen Skripte müssen für UID 999 lesbar und dürfen nicht
  allgemein schreibbar sein (z. B. Modus 0644). Secret-Rechte bleiben unverändert.

Die folgenden Blöcke in eine private Skriptdatei übernehmen und als **separaten
`sh`-Kindprozess** ausführen. Nicht `set -eu` direkt in die interaktive SSH-Sitzung
einfügen. Bei Fehler bleibt die App gestoppt; keine automatische Reparatur.

## 1. Referenzen wählen und App stoppen

Nach erfolgreicher Veröffentlichung gelten die folgenden Referenzen. App-/Operator-
Release-Tags bleiben unveränderlich; deren konkrete Digests stehen zusätzlich in
den Release Notes. Der DB-Tag bleibt ausdrücklich beweglich für Dockhand.

```sh
set -eu
umask 077
GF_STACK_DIR=/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow
GF_DATA_DIR=/volume1/docker/grocyflow
COMPOSE_PROJECT_NAME=grocyflow
export COMPOSE_PROJECT_NAME
GF_NEW_APP_IMAGE=ghcr.io/timberlandre-de/grocyflow:0.6.0
GF_NEW_OPERATOR_IMAGE=ghcr.io/timberlandre-de/grocyflow:0.6.0-operator
GF_NEW_DATABASE_IMAGE=postgres:18-trixie
GF_BACKUP_OPERATOR_IMAGE=ghcr.io/timberlandre-de/grocyflow:0.5.1-operator@sha256:c0560d26fdd518ab9592141d6309361bb00fab468867057d73eef027a0501195
stack() { docker compose --project-name "$COMPOSE_PROJECT_NAME" --env-file "$GF_STACK_DIR/.env" -f "$GF_STACK_DIR/compose.yaml" "$@"; }
. "$GF_STACK_DIR/ops/runbook-status.sh"
stack stop app-m5
gf_assert_service_stopped app-m5
GF_OLD_DB_CONTAINER=$(gf_service_container db-m5)
GF_OLD_DATABASE_IMAGE=$(docker inspect "$GF_OLD_DB_CONTAINER" --format '{{.Config.Image}}')
GF_OLD_DATABASE_ID=$(docker inspect "$GF_OLD_DB_CONTAINER" --format '{{.Image}}')
GF_OLD_MOUNT=$(docker inspect "$GF_OLD_DB_CONTAINER" --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql"}}{{.Source}}{{end}}{{end}}')
test "$GF_OLD_MOUNT" = "$GF_DATA_DIR/postgres"
GF_OLD_VERSION=$(stack exec -T db-m5 psql -U postgres -d grocyflow -At -v ON_ERROR_STOP=1 -c "SELECT current_setting('server_version_num')")
case "$GF_OLD_VERSION" in ''|*[!0-9]*) exit 1 ;; esac
test "$GF_OLD_VERSION" -ge 180007 && test "$GF_OLD_VERSION" -lt 190000
GF_OLD_MINOR=$((GF_OLD_VERSION - 180000))
docker pull "$GF_NEW_DATABASE_IMAGE"
docker pull "$GF_NEW_OPERATOR_IMAGE"
GF_NEW_MINOR=$(docker run --rm --network none --read-only --user 999:999 --cap-drop ALL --security-opt no-new-privileges --entrypoint postgres "$GF_NEW_DATABASE_IMAGE" --version | sed -n 's/^postgres (PostgreSQL) 18\.\([0-9][0-9]*\).*/\1/p')
case "$GF_NEW_MINOR" in ''|*[!0-9]*) exit 1 ;; esac
test "$GF_NEW_MINOR" -ge "$GF_OLD_MINOR"
test "$(docker image inspect "$GF_NEW_DATABASE_IMAGE" --format '{{.Os}}/{{.Architecture}}')" = linux/amd64
docker run --rm --network none --read-only --user 999:999 --cap-drop ALL --security-opt no-new-privileges --entrypoint sh "$GF_NEW_DATABASE_IMAGE" -ec '
  for package in passwd login.defs; do
    version=$(dpkg-query -W -f="\${Version}" "$package")
    dpkg --compare-versions "$version" ge "1:4.17.5-0+deb13u1"
  done'
```

Der Pakettest dokumentiert den vom Owner bestätigten Fix für CVE-2026-150246.
Offizielle DB-Security-Scans sind Monitoring; eigene App-/Operator-Gates bleiben
blockierend. Docker-Pull des Tags und Recreate sind bewusste Owner-Aktionen;
Dockhand zeigt Updates an, installiert sie nicht automatisch.
Bei mehr als einem Dienstcontainer oder Inspect-Fehler bricht der Statushelfer ab.

## 2. Vollständiges Backup, Verify und private Vergleichsbasis

```sh
backup_operator() {
  docker run --rm --read-only --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:size=64m \
    --network "${COMPOSE_PROJECT_NAME}_database" \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/backup.json,target=/run/secrets/operator.json,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups" \
    --entrypoint node "$GF_BACKUP_OPERATOR_IMAGE" ops/operator.mts "$@"
}
proof_operator() {
  docker run --rm -i --read-only --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:size=64m \
    --network "${COMPOSE_PROJECT_NAME}_database" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups" \
    --entrypoint node "$GF_NEW_OPERATOR_IMAGE" ops/operator-stdin.mjs proof "$@" < "$GF_DATA_DIR/secrets/operator.json"
}
validate_operator() {
  docker run --rm -i --read-only --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:size=64m \
    --network "${COMPOSE_PROJECT_NAME}_database" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups,readonly" \
    --entrypoint node "$GF_NEW_OPERATOR_IMAGE" ops/operator-stdin.mjs operator validate < "$GF_DATA_DIR/secrets/restore.json"
}
backup_operator backup
printf 'Vollständige soeben erzeugte Backup-ID: '
read -r GF_PRE_BACKUP
case "$GF_PRE_BACKUP" in ''|*[!A-Za-z0-9._-]*) exit 1 ;; esac
backup_operator verify "/backups/$GF_PRE_BACKUP"
GF_UPGRADE_NAME="upgrade-v060-$(date +%Y%m%d-%H%M%S)"
GF_UPGRADE_DIR="$GF_DATA_DIR/backups/$GF_UPGRADE_NAME"
test ! -e "$GF_UPGRADE_DIR"
mkdir -m 700 "$GF_UPGRADE_DIR"
chown 1000:1000 "$GF_UPGRADE_DIR"
cp -p "$GF_STACK_DIR/.env" "$GF_UPGRADE_DIR/previous.env"
cp -p "$GF_STACK_DIR/compose.yaml" "$GF_UPGRADE_DIR/previous-compose.yaml"
printf '%s\n' "$GF_OLD_DATABASE_IMAGE" > "$GF_UPGRADE_DIR/previous-database-image"
printf '%s\n' "$GF_OLD_DATABASE_ID" > "$GF_UPGRADE_DIR/previous-database-id"
docker image inspect "$GF_NEW_DATABASE_IMAGE" --format '{{json .RepoDigests}}' > "$GF_UPGRADE_DIR/new-database-digests.json"
printf '%s\n' "$GF_PRE_BACKUP" > "$GF_UPGRADE_DIR/pre-backup-id"
sha256sum "$GF_DATA_DIR/secrets/"*.json "$GF_DATA_DIR/secrets/postgres-password" > "$GF_UPGRADE_DIR/secrets.sha256"
proof_operator capture "/backups/$GF_UPGRADE_NAME/cluster-before.json"
validate_operator
```

Vor Fortsetzung den gerade gesicherten Satz nach dem bestehenden
[DR-Verfahren](disaster-recovery.md) auf einem **anderen isolierten Ziel** mit
neuem Operator wiederherstellen und validieren. Original-Ziel nicht leeren und
keinen Restore gegen den laufenden Originalcluster ausführen. Die Restore-Epoch
wird dort absichtlich rotiert und verlangt explizites Ack. Erfolg und Backup-ID
privat dokumentieren. Eine Verify-Prüfung allein reicht nicht.

Für root-eigene Restore-Credentials verwendet der neue Operator den oben gezeigten
stdin-Adapter (Tool `operator`, Aktion `restore … --fresh`, Images-Ziel schreibbar).
Das isolierte Ziel muss bereits explizit initialisiert, gebootstrapped und sein
Images-Verzeichnis für UID 1000 vorbereitet sein. Die bestehende DR-Anleitung
bleibt für Schema-4/5-Sätze und Epoch-Fencing maßgeblich; keine Startup-Migration.

## 3. Kalte Sicherung und alleiniger DB-Wechsel

Erst nach erfolgreicher isolierter Vorher-Restore-Probe fortsetzen:

```sh
test "$(stack exec -T db-m5 psql -U postgres -d grocyflow -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_tablespace WHERE spcname NOT IN ('pg_default','pg_global')")" = 0
stack stop db-m5
gf_assert_service_stopped db-m5
test "$(docker inspect "$GF_OLD_DB_CONTAINER" --format '{{.State.ExitCode}}')" = 0
# Vollständiger sauber gestoppter Cluster, nicht während des Betriebs kopieren.
# Falls externe Tablespaces existieren: deren Ziele separat konsistent sichern;
# das folgende Tar allein reicht dann nicht. Vorher entsprechende Inventur prüfen.
tar -cpf "$GF_UPGRADE_DIR/pgdata-before.tar" -C "$GF_DATA_DIR/postgres" .
sha256sum "$GF_UPGRADE_DIR/pgdata-before.tar" > "$GF_UPGRADE_DIR/pgdata-before.tar.sha256"
set_env() (
  gf_key=$1; gf_value=$2
  case "$gf_key" in GF_DATABASE_IMAGE|GF_DATABASE_MODE|GF_DATABASE_MIN_MINOR|GF_APP_IMAGE|GF_OPERATOR_IMAGE) ;; *) exit 1 ;; esac
  case "$gf_value" in ''|*[!A-Za-z0-9_./:@-]*) exit 1 ;; esac
  gf_count=$(awk -F= -v key="$gf_key" '$1==key{n++} END{print n+0}' "$GF_STACK_DIR/.env")
  test "$gf_count" -le 1
  awk -F= -v key="$gf_key" -v value="$gf_value" '$1==key{print key "=" value;seen=1;next} {print} END{if(!seen)print key "=" value}' "$GF_STACK_DIR/.env" > "$GF_STACK_DIR/.env.v060.tmp"
  chmod 600 "$GF_STACK_DIR/.env.v060.tmp"
  mv "$GF_STACK_DIR/.env.v060.tmp" "$GF_STACK_DIR/.env"
)
set_env GF_DATABASE_IMAGE "$GF_NEW_DATABASE_IMAGE"
set_env GF_DATABASE_MODE existing
set_env GF_DATABASE_MIN_MINOR "$GF_NEW_MINOR"
unset GF_DATABASE_IMAGE GF_DATABASE_MODE GF_DATABASE_MIN_MINOR
stack config --quiet
stack up -d --no-deps --force-recreate db-m5
attempt=0
until stack exec -T db-m5 pg_isready -U postgres -d grocyflow -h 127.0.0.1; do
  attempt=$((attempt + 1)); test "$attempt" -lt 60; sleep 1
done
GF_NEW_DB_CONTAINER=$(gf_service_container db-m5)
test "$(docker inspect "$GF_NEW_DB_CONTAINER" --format '{{.Image}}')" = "$(docker image inspect "$GF_NEW_DATABASE_IMAGE" --format '{{.Id}}')"
test "$(docker inspect "$GF_NEW_DB_CONTAINER" --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql"}}{{.Source}}{{end}}{{end}}')" = "$GF_OLD_MOUNT"
proof_operator compare "/backups/$GF_UPGRADE_NAME/cluster-before.json"
sha256sum -c "$GF_UPGRADE_DIR/secrets.sha256"
validate_operator
stack restart db-m5
attempt=0
until stack exec -T db-m5 pg_isready -U postgres -d grocyflow -h 127.0.0.1; do
  attempt=$((attempt + 1)); test "$attempt" -lt 60; sleep 1
done
proof_operator compare "/backups/$GF_UPGRADE_NAME/cluster-before.json"
validate_operator
```

Die Proof-Prüfung vergleicht Cluster-ID/PGDATA, sämtliche erfassten Datentabellen,
Sequenzen, Schema-Dump, Rollen inklusive privater Passwort-Fingerprints,
Mitgliedschaften, Besitzer/ACLs/Default-ACLs, Collations, Extensions, Large Objects
und Bilddateien. Der PG-Minor darf steigen; die übrigen Zustände bleiben identisch.
Bei Collation-/Extension-Abweichung stoppen; kein automatisches Refresh/REINDEX.
Keine Initialisierung, neue Migration oder Secret-Neuerzeugung als Reparatur.

## 4. App/Operator separat wechseln und nachsichern

```sh
set_env GF_APP_IMAGE "$GF_NEW_APP_IMAGE"
set_env GF_OPERATOR_IMAGE "$GF_NEW_OPERATOR_IMAGE"
unset GF_APP_IMAGE GF_OPERATOR_IMAGE
GF_BACKUP_OPERATOR_IMAGE=$GF_NEW_OPERATOR_IMAGE
stack config --quiet
stack up -d --no-deps --force-recreate app-m5
```

Health/About (Version/Commit/Schema 5), Rollen und manuelle Funktionsabnahme prüfen.
Danach mit `backup_operator backup` einen neuen vollständigen Satz erzeugen,
seine ID auswählen und Verify ausführen. Auch diesen Satz auf einem anderen
isolierten Ziel mit neuem Operator wiederherstellen und validieren. Scheduler,
Zeitfenster und externen Dockhand-Abschluss prüfen. Erst danach Buchungen freigeben.
Keine synthetischen Testbuchungen in den produktiven Bestand einfügen.

## Neuinstallation und Recovery

Neuinstallation ist ein anderer Ablauf: leerer ausdrücklich gewählter Zielpfad,
passende UID-/Dateirechte und neue private Secrets gemäß bestehendem Provisioning,
einmal `GF_DATABASE_MODE=initialize`, DB starten, nach erfolgreichem Init auf
`existing` wechseln und DB kontrolliert neu erzeugen. Danach ausdrücklich
Operator-Bootstrap und Migration 1–5. Kein solcher Schritt beim Upgrade.
Der neue Operator startet UID 1000; neue Verzeichnisse vorher auf dem Host für
diese UID anlegen. Keine automatischen Besitzkorrekturen am vorhandenen Cluster.

## Rollback

Appfehler: bevorzugt alte App/Operator-Digests bei der geprüften neuen DB verwenden.
Die CI prüft die alte App vor dem DB-Wechsel und neue Clients auf beiden DB-Ständen;
die konkrete Fehlerlage und Vertragskompatibilität trotzdem prüfen.

DB noch nicht neu gestartet: alter Digest und unverändertes PGDATA sind erhalten.
Nach Start mit nachweislich identischem PG-Binärstand ist ein sauber gestoppter,
isoliert geprobter Image-Rückwechsel möglich. Nach Minor-Wechsel **kein alter
Minor auf dem bereits berührten Verzeichnis**. Stattdessen neue DB reparieren oder
die private kalte Vorwechselkopie in ein separates Verzeichnis mit altem Image
wiederherstellen und vollständig validieren. Originalpfad niemals unkontrolliert
überschreiben. Bei Tablespaces alle zusammengehörigen Kopien verwenden.

Nach wieder aufgenommenen Buchungen würde eine alte Kopie bestätigte Daten
verlieren. Dann aktuellen Zustand sichern und eine gesonderte Owner-Entscheidung
mit Datenabgleich treffen. Kein automatischer Restore, kein `pg_resetwal`, kein
Löschen von PG_VERSION/Locks, keine Wiederholung alter Commands. Ein logischer
Restore erfolgt ausschließlich nach DR-Vertrag mit Epoch-Fencing und Ack.

Den tatsächlich eingesetzten DB-Digest im privaten Upgrade-Protokoll festhalten.
`GF_DATABASE_IMAGE=postgres:18-trixie` bleibt danach absichtlich beweglich für
Dockhand. Pull und Recreate bleiben manuelle Owner-Aktionen;
[Wartungsablauf](container-maintenance.md).
