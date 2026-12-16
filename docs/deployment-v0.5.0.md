# v0.5.0: Upgrade, Operatorwechsel und Abnahme

**Korrektur vom 16.12.2026 (#64):** `gf.schema_migrations` wird separat geprüft,
da 4 → 5 dort genau einen erwarteten Eintrag ergänzt. Nicht die unveränderte
Fassung des historischen Tags v0.5.0 verwenden. Für ein bereits erfolgreich auf
Schema 5 migriertes System gilt stattdessen [v0.5.1](deployment-v0.5.1.md).

Der Owner hat den Release nach technischem Review freigegeben. Die produktive
Installation/Migration bleibt eine separate Owner-Aktion. Diese Anleitung führt
keine Änderung auf TIMBERHOME aus. Neue Image-Digests und Source-Commit stehen
nach Veröffentlichung in den [Release Notes](https://github.com/TimberlAndRE-de/GrocyFlow/releases/tag/v0.5.0).
Es werden ausschließlich App und Operator veröffentlicht, kein `latest` und kein
neues PostgreSQL-Image.

## Erforderliche Änderungen

- App auf das geprüfte v0.5.0-Image aktualisieren.
- Für Migration, Backup-/Restore-Werkzeuge und Datenprüfung den aktualisierten
  v0.5.0-Operator einsetzen. Der alte Operator 0.4.0 unterstützt Schema 5 nicht.
- PostgreSQL bleibt beim vorhandenen AMD64-Image
  `ghcr.io/timberlandre-de/grocyflow:0.4.0-postgres@sha256:5da6bd3805d2ab9be6a08519df19b1dd862c0a8c2a1d6823a8db35e3055553b6`.
- Einmalige explizite additive Migration von Schema 4 auf 5. Kein automatischer
  Migrationslauf beim Start. Unveränderte Secrets und bestehende Umrechnungen.
- Keine neue ENV-Pflichtvariable, kein zusätzlicher permanenter Dienst und kein
  struktureller Compose-Umbau. Die vorhandene `GF_APP_IMAGE`-Variable erhält nach
  Freigabe den verifizierten App-Digest. Der Operator bleibt temporär.

Die Dockhand-Dateien liegen unter
`/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow`; persistente Daten unter
`/volume1/docker/grocyflow`. Bestehende URL, Reverse Proxy, `127.0.0.1:8102`,
`restart: "no"`, private Datenbank und gemeinsame Anmeldung bleiben bestehen.
Die aktuelle Compose-Datei und lokale `.env` sind vor Änderungen zu archivieren.

## 1. SSH-Sitzung und unveränderte Original-Secrets

Nach separater Installationsfreigabe `ssh <NAS-Benutzer>@TIMBERHOME` öffnen.
Vorher freien Platz, Passwortmanager-Anhänge sämtlicher Original-Secrets und
Haushalts-Buchungspause sicherstellen. Keine neuen Secrets erzeugen. Alle Blöcke
als **eine private Skriptdatei in einem separaten `sh`-Prozess** der Reihe nach
ausführen, niemals interaktiv oder per `source`; bei einem Fehler abbrechen,
die App gestoppt lassen und Spuren sichern. Kein automatischer Buchungs-Retry.
Das [DR-Runbook](disaster-recovery.md) erklärt Secret-Escrow und externe Backups.
Seine SSH-Sicherheitsanleitung zeigt den Start mit deaktiviertem `errexit`/
`nounset` in der Eltern-Shell; `set -eu` bleibt ausschließlich im Kindskript.
Damit beendet ein Fehler den Ablauf, aber nicht die interaktive SSH-Sitzung.

```sh
set -eu
umask 077
COMPOSE_PROJECT_NAME=grocyflow
GF_STACK_DIR=/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow
GF_DATA_DIR=/volume1/docker/grocyflow
GF_UPGRADE_DIR=/volume1/docker/grocyflow-upgrade-$(date +%Y%m%d-%H%M%S)
OLD_OPERATOR=ghcr.io/timberlandre-de/grocyflow:0.4.0-operator@sha256:ad5eb2623bbbfccb4bc36abe2959b50c540c019cb551f4a7e9643792a5a3bf0d
test "$(readlink -f "$GF_STACK_DIR")" = "$GF_STACK_DIR"
test "$(readlink -f "$GF_DATA_DIR")" = "$GF_DATA_DIR"
test -f "$GF_STACK_DIR/compose.yaml"
test -f "$GF_STACK_DIR/.env"
test ! -e "$GF_UPGRADE_DIR"
mkdir -m 700 "$GF_UPGRADE_DIR"
cp -p "$GF_STACK_DIR/compose.yaml" "$GF_UPGRADE_DIR/compose.yaml"
cp -p "$GF_STACK_DIR/.env" "$GF_UPGRADE_DIR/.env"
stack() {
  docker compose --project-name grocyflow --project-directory "$GF_STACK_DIR" \
    --env-file "$GF_STACK_DIR/.env" -f "$GF_STACK_DIR/compose.yaml" "$@"
}
# POSIX sh. Read-only Docker state checks; no Compose ps flags required.
gf_service_container() {
  case "${1-}" in app-m5|db-m5) ;; *) printf 'Unbekannter Dienst\n' >&2; return 1 ;; esac
  gf_ids=$(docker ps --all --quiet \
    --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME:?}" \
    --filter "label=com.docker.compose.service=$1") || {
      printf 'Containerliste konnte nicht gelesen werden\n' >&2; return 1;
    }
  set -- $gf_ids
  if [ "$#" -ne 1 ]; then
    printf 'Genau ein vorhandener Dienstcontainer wird erwartet\n' >&2; return 1
  fi
  case "$1" in ''|*[!a-f0-9]*) printf 'Ungueltige Container-ID\n' >&2; return 1 ;; esac
  printf '%s\n' "$1"
}
gf_assert_container_stopped() {
  gf_state=$(docker inspect --format '{{.State.Status}}:{{.State.Running}}:{{.State.Restarting}}' "$1") || {
    printf 'Containerzustand konnte nicht gelesen werden\n' >&2; return 1;
  }
  case "$gf_state" in
    created:false:false|exited:false:false) return 0 ;;
    *) printf 'Container ist nicht nachweislich gestoppt\n' >&2; return 1 ;;
  esac
}
gf_assert_service_stopped() {
  gf_id=$(gf_service_container "$1") || return 1
  gf_assert_container_stopped "$gf_id"
}
gf_assert_stack_stopped() {
  gf_ids=$(docker ps --all --quiet \
    --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME:?}") || {
      printf 'Containerliste konnte nicht gelesen werden\n' >&2; return 1;
    }
  # Empty is valid only for a complete recovery with no existing containers.
  for gf_id in $gf_ids; do
    case "$gf_id" in *[!a-f0-9]*) printf 'Ungueltige Container-ID\n' >&2; return 1 ;; esac
    gf_assert_container_stopped "$gf_id" || return 1
  done
}
db_scalar() {
  stack exec -T db-m5 psql -X -U postgres -d grocyflow -v ON_ERROR_STOP=1 -At -c "$1"
}
backup_operator() {
  docker run --rm --read-only --user 1000:1000 --tmpfs /tmp:size=64m \
    --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/backup.json,target=/run/secrets/operator.json,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups" \
    "$GF_OPERATOR_IMAGE" "$@"
}
operator_with() {
  credential=$1; shift
  case "$credential" in operator|migration) ;; *) return 1 ;; esac
  docker run --rm --read-only --tmpfs /tmp:size=64m --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/$credential.json,target=/run/secrets/operator.json,readonly" \
    "$GF_OPERATOR_IMAGE" "$@"
}
restore_operator() {
  docker run --rm --read-only --tmpfs /tmp:size=64m --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/restore.json,target=/run/secrets/operator.json,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images" \
    "$GF_OPERATOR_IMAGE" "$@"
}
wait_database() {
  attempt=0
  until stack exec -T db-m5 pg_isready -U postgres -d grocyflow -h 127.0.0.1; do
    attempt=$((attempt + 1)); test "$attempt" -lt 60; sleep 2
  done
}
select_backup() {
  backup_operator list
  printf 'Vollständige ID des gerade erzeugten Backups eingeben: '
  read -r BACKUP_ID
  case "$BACKUP_ID" in ''|*[!A-Za-z0-9._-]*) return 1 ;; esac
  test -d "$GF_DATA_DIR/backups/$BACKUP_ID"
  backup_operator verify "/backups/$BACKUP_ID"
}
stack config --quiet
test "$(db_scalar 'SELECT version FROM gf.schema_contract WHERE singleton')" = 4
```

`stack config` niemals ohne `--quiet` öffentlich protokollieren. Bei abweichendem
Stack-Dateinamen/Projekt zuerst die vorhandene Dockhand-Konfiguration prüfen.
Keinen zweiten Stack erzeugen und weder PostgreSQL-Image noch Datenpfade ändern.

## 2. Schema 4 mit Operator 0.4.0 sichern, App stoppen

Zunächst einen geschützten manuellen Schema-4-Satz erstellen und verifizieren.
Dann die App geordnet stoppen; PostgreSQL bleibt an. Ein **zweiter abschließender
Satz nach dem Stoppen** erfasst auch eine während des ersten Snapshots noch
abgeschlossene Buchung. Nur diese letzte ID ist der Upgrade-Rollbackpunkt.
Beide manuellen Sätze werden nicht durch nächtliche Retention gelöscht.

```sh
GF_OPERATOR_IMAGE=$OLD_OPERATOR
docker pull "$GF_OPERATOR_IMAGE"
backup_operator backup
select_backup
stack stop app-m5
gf_assert_service_stopped app-m5
wait_database
backup_operator backup
select_backup
printf '%s\n' "$BACKUP_ID" > "$GF_UPGRADE_DIR/schema4-backup-id"
```

## 3. Vorhandene Daten vor Migration privat erfassen

Die folgenden Abfragen lesen ausschließlich. Sie vergleichen alle vorhandenen
fachlichen Tabellen einschließlich Bestände, Chargen, Belege, Einheiten, Minima,
Bilder und Einkaufsdaten. Für Arten/Kategorien werden nur vorherige IDs und
vorherige Spalten verglichen. Neue Katalogdaten sind zulässig; sie ersetzen keine
vorhandenen Daten. Schemavertrag und Befehls-Epoche werden gesondert behandelt:
Vertrag ändert sich bei Migration, Epoche beim Restore. Die Migrationshistorie
muss ihren vollständigen alten Prefix unverändert erhalten und genau die neue
Migration ergänzen; sie wird nicht pauschal ignoriert.

```sh
GF_OLD_TABLES=$(db_scalar "SELECT tablename FROM pg_tables WHERE schemaname='gf' AND tablename NOT IN ('schema_contract','command_epoch','schema_migrations') ORDER BY tablename")
GF_OLD_MIGRATION_MAX=$(db_scalar 'SELECT max(id) FROM gf.schema_migrations')
case "$GF_OLD_MIGRATION_MAX" in ''|*[!0-9]*) exit 1 ;; esac
printf '%s\n' "$GF_OLD_MIGRATION_MAX" > "$GF_UPGRADE_DIR/old-migration-max"
migration_prefix() {
  db_scalar "SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]'::jsonb) FROM gf.schema_migrations m WHERE id <= $GF_OLD_MIGRATION_MAX"
}
migration_prefix > "$GF_UPGRADE_DIR/before.migrations"
GF_OLD_TYPE_MAX=$(db_scalar 'SELECT coalesce(max(id),0) FROM gf.product_types')
GF_OLD_CATEGORY_MAX=$(db_scalar 'SELECT coalesce(max(id),0) FROM gf.categories')
case "$GF_OLD_TYPE_MAX:$GF_OLD_CATEGORY_MAX" in *[!0-9:]*) exit 1 ;; esac
printf '%s\n' "$GF_OLD_TABLES" > "$GF_UPGRADE_DIR/old-tables"
printf '%s\n' "$GF_OLD_TYPE_MAX" > "$GF_UPGRADE_DIR/old-type-max"
printf '%s\n' "$GF_OLD_CATEGORY_MAX" > "$GF_UPGRADE_DIR/old-category-max"
fingerprint_existing() {
  for table in $GF_OLD_TABLES; do
    case "$table" in ''|*[!a-z_]*) return 1 ;; esac
    projection='to_jsonb(t)'; predicate=''
    case "$table" in
      product_types)
        projection="to_jsonb(t)-ARRAY['catalog_key','category_id','icon','aliases','off_tags','excludes']"
        predicate="WHERE id <= $GF_OLD_TYPE_MAX" ;;
      categories)
        projection="to_jsonb(t)-ARRAY['app_group','display_name','position','version']"
        predicate="WHERE id <= $GF_OLD_CATEGORY_MAX" ;;
    esac
    db_scalar "SELECT '$table|'||count(*)||'|'||md5(coalesce(string_agg(($projection)::text,E'\\n' ORDER BY ($projection)::text),'')) FROM gf.$table t $predicate"
  done
}
fingerprint_existing > "$GF_UPGRADE_DIR/before.fingerprints"
```

Diese privaten Vergleichshashes sind kein Ersatz für das authentifizierte Backup.
Keinen Snapshot oder Vergleichsbericht in GitHub/Chat kopieren.

## 4. Operator 0.5.0 ausdrücklich auswählen und migrieren

Den **vollständigen verifizierten Operator-Digest und Release-Commit** aus den
offiziellen Release Notes übernehmen. Der alte Operator wird ab hier nicht mehr
für Schema 5 verwendet. Alle vorhandenen Secret-Dateien bleiben unverändert.

```sh
printf 'Verifizierten 0.5.0-Operator-Verweis mit @sha256: eingeben: '
read -r GF_OPERATOR_IMAGE
case "$GF_OPERATOR_IMAGE" in ghcr.io/timberlandre-de/grocyflow:0.5.0-operator@sha256:*) ;; *) exit 1 ;; esac
digest=${GF_OPERATOR_IMAGE##*@sha256:}
test "${#digest}" -eq 64
case "$digest" in *[!a-f0-9]*) exit 1 ;; esac
printf 'Verifizierten 40-stelligen Release-Commit eingeben: '
read -r GF_RELEASE_COMMIT
test "${#GF_RELEASE_COMMIT}" -eq 40
case "$GF_RELEASE_COMMIT" in *[!a-f0-9]*) exit 1 ;; esac
docker pull "$GF_OPERATOR_IMAGE"
test "$(docker image inspect "$GF_OPERATOR_IMAGE" --format '{{.Os}}/{{.Architecture}}')" = linux/amd64
test "$(docker image inspect "$GF_OPERATOR_IMAGE" --format '{{index .Config.Labels "org.opencontainers.image.version"}}')" = 0.5.0
test "$(docker image inspect "$GF_OPERATOR_IMAGE" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" = "$GF_RELEASE_COMMIT"
operator_with migration migrate
test "$(db_scalar 'SELECT version FROM gf.schema_contract WHERE singleton')" = 5
restore_operator validate
migration_prefix > "$GF_UPGRADE_DIR/after.migrations"
cmp "$GF_UPGRADE_DIR/before.migrations" "$GF_UPGRADE_DIR/after.migrations"
test "$(db_scalar "SELECT count(*) FROM gf.schema_migrations WHERE id > $GF_OLD_MIGRATION_MAX")" = 1
test "$(db_scalar "SELECT name FROM gf.schema_migrations WHERE id > $GF_OLD_MIGRATION_MAX")" = 1797120000004_experience
test "$(db_scalar 'SELECT count(*) FROM gf.catalog_seed_decisions')" = 391
test "$(db_scalar 'SELECT count(*) FROM gf.categories WHERE app_group')" = 16
test "$(db_scalar 'SELECT count(*) FROM gf.catalog_seed_decisions d JOIN gf.product_types t ON t.id=d.type_id WHERE t.catalog_key=d.key AND t.minimum<>0')" = 0
fingerprint_existing > "$GF_UPGRADE_DIR/after.fingerprints"
cmp "$GF_UPGRADE_DIR/before.fingerprints" "$GF_UPGRADE_DIR/after.fingerprints"
```

**Jeder Fehler beendet den Upgrade-Vorgang.** Die App bleibt aus. Weder Sperren
entfernen noch die App trotzdem starten. Fehlerzustand und Sicherungs-ID erhalten;
nach Untersuchung entweder denselben expliziten Migrationsstand erneut prüfen
oder den unten beschriebenen Schema-4-Restore durchführen. `validate` prüft auch
Schemadigest/Rollen/Durabilität, Chargen-/Bewegungsbilanz und sämtliche Bildhashes.

## 5. Erst jetzt App 0.5.0 starten und Schema 5 sichern

```sh
printf 'Verifizierten 0.5.0-App-Verweis mit @sha256: eingeben: '
read -r GF_APP_IMAGE
case "$GF_APP_IMAGE" in ghcr.io/timberlandre-de/grocyflow:0.5.0@sha256:*) ;; *) exit 1 ;; esac
digest=${GF_APP_IMAGE##*@sha256:}
test "${#digest}" -eq 64
case "$digest" in *[!a-f0-9]*) exit 1 ;; esac
docker pull "$GF_APP_IMAGE"
test "$(docker image inspect "$GF_APP_IMAGE" --format '{{.Os}}/{{.Architecture}}')" = linux/amd64
test "$(docker image inspect "$GF_APP_IMAGE" --format '{{index .Config.Labels "org.opencontainers.image.version"}}')" = 0.5.0
test "$(docker image inspect "$GF_APP_IMAGE" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" = "$GF_RELEASE_COMMIT"
test ! -e "$GF_STACK_DIR/.env.upgrade-tmp"
awk -v app="$GF_APP_IMAGE" -v op="$GF_OPERATOR_IMAGE" '
  /^GF_APP_IMAGE=/ { print "GF_APP_IMAGE=" app; a=1; next }
  /^GF_OPERATOR_IMAGE=/ { print "GF_OPERATOR_IMAGE=" op; o=1; next }
  { print }
  END { if (!a) print "GF_APP_IMAGE=" app; if (!o) print "GF_OPERATOR_IMAGE=" op }
' "$GF_STACK_DIR/.env" > "$GF_STACK_DIR/.env.upgrade-tmp"
chmod 600 "$GF_STACK_DIR/.env.upgrade-tmp"
mv "$GF_STACK_DIR/.env.upgrade-tmp" "$GF_STACK_DIR/.env"
stack config --quiet
stack up -d --no-deps app-m5
attempt=0
until curl -fsS http://127.0.0.1:8102/healthz; do
  attempt=$((attempt + 1)); test "$attempt" -lt 30; sleep 2
done
curl -fsS https://grocyflow.timberserver.synology.me/healthz
backup_operator backup
select_backup
test "$(db_scalar 'SELECT version FROM gf.schema_contract WHERE singleton')" = 5
restore_operator validate
stack ps
```

Bei einem Fehler nach App-Start die App mit `stack stop app-m5` wieder stoppen.
Die Änderung der `.env` betrifft nur die vorhandenen öffentlichen Image-Verweise;
Secrets, PostgreSQL, Port, URL und Struktur bleiben erhalten. Im Browser neu laden,
unter Über GrocyFlow Version **0.5.0**, Release-Commit und Schema **5** prüfen.
Erst nach Prüfung vorhandener Daten und erfolgreichem neuen Backup Buchungen
wieder zulassen. Einen fehlgeschlagenen Lauf niemals als abgeschlossen quittieren.

## Rollback: Schema-4-Backup auf frisches Ziel wiederherstellen

Ein Imagewechsel allein ist nach Migration nicht sicher. Die folgende Variante
stellt den **abschließenden gestoppten Schema-4-Satz aus Schritt 2** wieder her.
Alle späteren physischen Einlagerungen/Verbräuche/Einkaufsänderungen müssen privat
abgeglichen werden; sie werden nicht automatisch nach Schema 4 übertragen. Alle
Browser müssen alte Befehle verwerfen, niemals mit neuen UUIDs nochmals buchen.

In derselben Sitzung die obigen Funktionen verwenden. Nach Verbindungsabbruch
zuerst deren Definitionen und Variablen wiederherstellen, `GF_UPGRADE_DIR` auf
das vorhandene private Upgrade-Protokoll setzen und Tabellenliste/ID-Grenzen aus
den dortigen Dateien laden. Den neuen verifizierten Operator 0.5.0 auswählen;
er unterstützt den Schema-4-Restore. **Nicht erneut migrieren.**

```sh
BACKUP_ID=$(cat "$GF_UPGRADE_DIR/schema4-backup-id")
GF_OLD_TABLES=$(cat "$GF_UPGRADE_DIR/old-tables")
GF_OLD_TYPE_MAX=$(cat "$GF_UPGRADE_DIR/old-type-max")
GF_OLD_CATEGORY_MAX=$(cat "$GF_UPGRADE_DIR/old-category-max")
GF_OLD_MIGRATION_MAX=$(cat "$GF_UPGRADE_DIR/old-migration-max")
case "$GF_OLD_MIGRATION_MAX" in ''|*[!0-9]*) exit 1 ;; esac
case "$GF_OLD_TYPE_MAX:$GF_OLD_CATEGORY_MAX" in *[!0-9:]*) exit 1 ;; esac
case "$GF_OPERATOR_IMAGE" in ghcr.io/timberlandre-de/grocyflow:0.5.0-operator@sha256:*) ;; *) exit 1 ;; esac
case "$BACKUP_ID" in ''|*[!A-Za-z0-9._-]*) exit 1 ;; esac
backup_operator verify "/backups/$BACKUP_ID"
stack stop
gf_assert_stack_stopped
ROLLBACK_ARCHIVE=/volume1/docker/grocyflow-failed-upgrade-$(date +%Y%m%d-%H%M%S)
test ! -e "$ROLLBACK_ARCHIVE"
test "$(readlink -f "$GF_DATA_DIR")" = /volume1/docker/grocyflow
mv "$GF_DATA_DIR" "$ROLLBACK_ARCHIVE"
mkdir -m 700 "$GF_DATA_DIR"
cp -a "$ROLLBACK_ARCHIVE/secrets" "$GF_DATA_DIR/secrets"
cp -a "$ROLLBACK_ARCHIVE/backups" "$GF_DATA_DIR/backups"
mkdir -m 700 "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/images"
chown 999:999 "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/secrets/postgres-password"
chown -R 1000:1000 "$GF_DATA_DIR/images" "$GF_DATA_DIR/backups"
chown 1000:1000 "$GF_DATA_DIR/secrets/runtime.json" "$GF_DATA_DIR/secrets/backup.json"
chmod 700 "$GF_DATA_DIR/secrets"
chmod 600 "$GF_DATA_DIR/secrets/"*.json "$GF_DATA_DIR/secrets/postgres-password"
cp -p "$GF_UPGRADE_DIR/compose.yaml" "$GF_STACK_DIR/compose.yaml"
cp -p "$GF_UPGRADE_DIR/.env" "$GF_STACK_DIR/.env"
unset GF_APP_IMAGE
stack config --quiet
stack up -d db-m5
wait_database
operator_with operator bootstrap
restore_operator restore "/backups/$BACKUP_ID" --fresh
test "$(db_scalar 'SELECT version FROM gf.schema_contract WHERE singleton')" = 4
restore_operator validate
migration_prefix > "$GF_UPGRADE_DIR/rollback.migrations"
cmp "$GF_UPGRADE_DIR/before.migrations" "$GF_UPGRADE_DIR/rollback.migrations"
test "$(db_scalar "SELECT count(*) FROM gf.schema_migrations WHERE id > $GF_OLD_MIGRATION_MAX")" = 0
fingerprint_existing > "$GF_UPGRADE_DIR/rollback.fingerprints"
cmp "$GF_UPGRADE_DIR/before.fingerprints" "$GF_UPGRADE_DIR/rollback.fingerprints"
```

Jetzt privaten physischen Bestandsabgleich durchführen. Bei Abweichungen abbrechen
und nicht quittieren. Erst nach fachlicher Zustimmung fortfahren:

```sh
restore_operator ack "$BACKUP_ID" --accept-restored-state
GF_OPERATOR_IMAGE=$OLD_OPERATOR
backup_operator backup
select_backup
stack up -d --no-deps app-m5
attempt=0
until curl -fsS http://127.0.0.1:8102/healthz; do
  attempt=$((attempt + 1)); test "$attempt" -lt 30; sleep 2
done
curl -fsS https://grocyflow.timberserver.synology.me/healthz
stack ps
```

Die archivierte ursprüngliche Compose/.env wählt das vorherige unveränderte
App-Image (v0.4.2); dessen Referenz vor Start prüfen. Fehlgeschlagene Daten und
Sätze bleiben im Archiv zur Untersuchung. Keine Verzeichnisse löschen und das
historische Grocy-Verzeichnis überhaupt nicht verändern. Schema 4/5, frischer
Restore und Operatorwechsel sind lokal/CI mit synthetischen Daten geprüft;
die genaue Synology-SSH-Sequenz und NAS-RTO bleiben manuelle Owner-Abnahme.

## Manuelle produktive Abnahme

- [ ] Backup vor Migration verifiziert, alle Original-Secrets separat verfügbar.
- [ ] Genau zwei Dienste, privates PG, keine strukturelle ENV-/Compose-Änderung.
- [ ] Bestehende Bestände, Chargen, MHDs, Bilder und manuelle Regeln unverändert.
- [ ] About zeigt tatsächliche Version 0.5.0, freigegebenen SHA und Schema 5;
      Repository-, Release- und DR-Links passen zur installierten Version.
- [ ] Bekannte Barcodes: je Scan eine Packung, kein zusätzlicher Dialog/Klick,
      kein OFF-/Matching-Aufruf; direkter Verbrauch und genaue Charge wie bisher.
- [ ] Unbekannt: passender Vorschlag oder ausdrückliche Auswahl, Suche nach Name
      und Synonym, Kategorie aus Art, neue Art inline; g/ml nie ohne Nachweis.
- [ ] Katalogarten mit Mindestbestand 0 erzeugen keinen automatischen Bedarf;
      alte eigene Arten/Einheiten/Minima bleiben unverändert.
- [ ] Einkauf: Kachel/Liste, Kategorienreihenfolge, Such-/Hinzufügefunktion,
      ausgegrauter Wagen, schnelles Rückgängigmachen und ausdrücklicher Abschluss.
      Keine Bestandsänderung durch Haken/Abschluss; Mengen- und Packungswünsche
      bleiben korrekt getrennt. Zweites Haushaltsgerät sieht gemeinsame Änderungen.
- [ ] OFF-Dialog: echte Bezugsgrößen, fehlende Werte, Zutaten/Allergene, Bildstatus,
      Quellen/Lizenzen; optionaler Fehler lässt die bestätigte Buchung bestehen.
- [ ] Glocke: gemeinsamer Verlauf/gelesen, Vorlauf und Typen einstellbar;
      Mindestbestand/Fälligkeit/Backup wie konfiguriert. Scanner bleibt ungestört.
- [ ] Nur ein Produktmenü, Escape und Außentipp schließen sicher, keine Buchung
      durch einen Tipp hinter dem Menü; Tastaturfokus bleibt nachvollziehbar.
- [ ] Android/iOS real: Kamera, fortlaufende Scans, kleine Ansicht, Light/Dark,
      Tastatur und Scrollen. Desktop und reduzierte Bewegung kontrolliert.
- [ ] 23:30 Europe/Berlin: fertig verifizierter interner Satz vor Dockhand 00:30;
      Status, Fehler und Retention sichtbar. Reale NAS-Dauer separat messen.
- [ ] Wiederherstellung aus dem tatsächlichen Dockhand-Archiv separat geprobt;
      lokale/CI-Nachweise nicht als Synology-/Smartphone-Abnahme ausgeben.

Nach ausschließlich synthetischer Erstabnahme kann ein sauberer Schema-5-Stand
mit Katalog, aber ohne Testprodukte/Bestand/Einkaufsbedarf, auf frischen Volumes
explizit initialisiert werden; vorher Testzustand archivieren und danach einen
neuen verifizierten Ausgangssatz erstellen. Das ist bei bestehendem produktivem
Bestand **kein** zulässiger Reset. Der private Bootstrap der 91 freigegebenen
Produkte bleibt ein eigener externer Vorgang nach Abnahme und separater Freigabe.
