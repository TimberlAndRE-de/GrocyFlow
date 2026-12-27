# GrocyFlow: Datensicherung und Wiederherstellung

F?r das sp?tere Upgrade ab Schema 5 ? [Installation und Recovery](deployment-v1.0.0.md) ? [Gate-Matrix](v1.0.0-m6-review.md). Die Produktionsfreigabe bleibt bei v0.6.0.

Ab v0.6.0 gilt das [konkrete Upgrade-Runbook](deployment-v0.6.0.md): offizielles
`postgres:18-trixie`, neue Non-Root-Clients und unveränderte Schema-5-/Manifest-1-
Recovery. Bestehende v0.5.1-Backups bleiben kompatibel. Die folgenden älteren
Image-Referenzen dokumentieren frühere Releases, keine neuen DB-Builds.

Der freigegebene v0.5.1-Release enthält zusätzlich ein gepatchtes PostgreSQL-18-
Image. Siehe [kontrollierter Imagewechsel](security-v0.5.1-postgres.md).
Schema 5 und Manifest 1 bleiben unverändert; Original-Secrets und PGDATA werden
nicht ersetzt. Neuer Operator 0.5.1 unterstützt weiter Schema-4/5-Sätze. Kein
produktiver Wechsel ohne gesonderte Freigabe. Frühere Anweisungen,
PostgreSQL 0.4.0 beizubehalten, sind für diesen vorgesehenen Security-Wechsel
überholt; das historische Image/Backup bleibt als private Rückfallevidenz erhalten.

Für v0.5.1 beschreibt das [schema-kompatible Update](deployment-v0.5.1.md) den
späteren Owner-Ablauf; die Release-Freigabe ist keine Installationsfreigabe. Schema 5, Manifest 1 und alle
Original-Secrets bleiben erhalten. Die unten beschriebene 4→5-Migration ist nur
für entsprechend alte Sicherungen, nicht für das Routine-Update 0.5.0→0.5.1.

Diese Anleitung ist für den Owner auf TIMBERHOME bestimmt. Die SSH-Befehle
werden **manuell auf dem NAS** ausgeführt. Sie sind keine Aufforderung an einen
Agenten, auf TIMBERHOME zuzugreifen. Produktive Wiederherstellung, Upgrade und
Datenabgleich benötigen eine eigene Owner-Freigabe. Der v0.5.0-Release ist
freigegeben; Images und verifizierte Digests stehen nach Veröffentlichung in den
[Release Notes](https://github.com/TimberlAndRE-de/GrocyFlow/releases/tag/v0.5.0).
Den ausdrücklichen Operatorwechsel 0.4.0 → 0.5.0 und Schema-4-Rollback beschreibt
die eigenständig ausführbare [Upgrade-Anleitung](deployment-v0.5.0.md).

## Was eine wiederherstellbare Sicherung enthält

Ein abgeschlossenes internes Backup enthält einen konsistenten PostgreSQL-Dump,
die zum Datenbanksnapshot gehörenden unveränderlichen Produktbilder und ein
signiertes Manifest mit Dateigrößen, SHA-256-Prüfsummen und Schemaversion.
Manifestformat 1 bleibt erhalten. Der neue Operator unterstützt Schema 4 und 5;
der Operator 0.4.0 unterstützt Schema 5 **nicht**. PostgreSQL bleibt auf dem
geprüften 0.4.0-Image mit PostgreSQL 18. Eine Sicherung enthält auch Produktarten,
Regeln, Mindestbestände, Einkaufsbedarf, Buchungsbelege und ab Schema 5
Katalogentscheidungen, Einstellungen und Benachrichtigungsverlauf.

Ein Backup ist erst nach atomarer Veröffentlichung und erfolgreichem `verify`
als Wiederherstellungspunkt verwendbar. `.partial-*` sind keine Backups.
Ein gestarteter Job oder ein erfolgreicher Dockhand-Dateikopierlauf beweist das
nicht. Eine Live-Kopie des PostgreSQL-Datenverzeichnisses ist kein hier
verifiziertes PostgreSQL-Wiederherstellungsverfahren.

Produktiv verwendete Pfade:

| Zweck                        | Pfad                                                   |
| ---------------------------- | ------------------------------------------------------ |
| Compose und `.env`           | `/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow` |
| Sämtliche persistenten Daten | `/volume1/docker/grocyflow`                            |
| PostgreSQL                   | `/volume1/docker/grocyflow/postgres`                   |
| Bilder                       | `/volume1/docker/grocyflow/images`                     |
| Fertige interne Backups      | `/volume1/docker/grocyflow/backups`                    |
| Secrets                      | `/volume1/docker/grocyflow/secrets`                    |

Genau zwei permanente Dienste: `app-m5` und `db-m5`, `restart: "no"`.
Der Operator ist ein temporärer Container. Die App bleibt unter
`https://grocyflow.timberserver.synology.me` und `127.0.0.1:8102` erreichbar.
Der alte Grocy-Backend-Container und seine Datenbank bleiben unberührt.

## Secrets im Passwortmanager hinterlegen

Vor einem Ausfall müssen folgende Dateien als **vollständige, unveränderte
private Dateianhänge** im Passwortmanager hinterlegt werden:

- `operator.json`: Host, Datenbank, Admin-, Runtime-, Migrations-, Backup-Passwort
  und Backup-Signierschlüssel (`backupKey`).
- `migration.json`, `backup.json`, `restore.json`: die entsprechenden begrenzten
  Zugangsdaten und, wo vorhanden, derselbe Backup-Signierschlüssel.
- `postgres-password` und `runtime.json`: Datenbankzugang, Bildpfad, gemeinsames
  Anmeldepasswort und `GROCYFLOW_SESSION_SECRET`.
- Die tatsächlichen `compose.yaml` und `.env` des Dockhand-Stacks einschließlich
  aller lokal ergänzten Variablen, Pfade, Image-Digests und Projektkennung.
- Verwendete Versionen, Backup-ID und eine geschützte Kopie dieser Anleitung.
  Falls der Stack zusätzliche lokale Proxy-/Zugangssecrets referenziert, gehören
  auch diese in den privaten Wiederherstellungssatz.

Den Passwortmanager samt Wiederherstellungsschlüssel unabhängig vom NAS verfügbar
halten. Eine Kopie aller Secrets ausschließlich auf demselben NAS reicht nicht.
Keine Secrets in Git, Tickets, Screenshots, Shell-History oder Chat kopieren.
Nach Passwortänderungen die Anhänge aktualisieren und die Abhängigkeiten prüfen.
Bestehende Backups benötigen ihren **ursprünglichen** Signierschlüssel.
`secrets` ist ausschließlich eine Erstprovisionierung und darf beim Restore
bestehender Sicherungen nicht zum Ersetzen verlorener Schlüssel verwendet werden.

Dateien nach einem Verlust über die sichere Exportfunktion des Passwortmanagers
auf einen vertrauenswürdigen Rechner und von dort per geschütztem Dateitransfer
auf das NAS übertragen. Die folgenden Befehle setzen voraus, dass die
Originaldateien wieder im richtigen Verzeichnis liegen. Keine Datei mit einem
anderen Inhalt aus einer frischen Installation vermischen.

## SSH-Sitzung und Operator-Funktionen

**Wichtig für Synology Compose v2.20.1 und interaktive SSH-Sitzungen:** Die
folgenden `sh`-Blöcke sind **Dateiinhalt eines separaten POSIX-Shell-Skripts**,
nicht direkt in die interaktive Root-Shell einzufügen. Zuerst diesen gemeinsamen
Funktionsblock und anschließend genau den benötigten Ablauf (Backup oder Restore;
für das 0.5.1-Upgrade Abschnitte 1–3 des PostgreSQL-Runbooks) in eine private Datei
`/root/grocyflow-procedure.sh` übernehmen. Keine alternativen Restore-Verfahren
zusammenkopieren. Die Datei vollständig prüfen, Modus 600 setzen und erst dann
als eigenen Prozess starten:

```console
sudo -i
set +e
set +u
(
  set -eu
  chmod 600 /root/grocyflow-procedure.sh
  exec sh /root/grocyflow-procedure.sh
)
GF_RESULT=$?
printf 'Runbook beendet, Status %s. Bei Fehler nicht fortfahren oder blind wiederholen.\n' "$GF_RESULT"
```

`set -eu` und `exit 1` wirken ausschließlich im Kindprozess. Bei einem Fehler
endet der gewählte Ablauf vor dem nächsten Schritt; die interaktive Root-/SSH-
Sitzung bleibt bestehen. Das Skript nicht mit `source`/`.` einlesen und nicht in
`if sh …`, `sh … || …` oder andere Bedingungen verpacken. Nach einem Fehler die
letzte erfolgreich beendete Phase und private Sicherungen/Fingerprints prüfen;
keine automatischen Wiederholungen und keine ungeprüfte Fortsetzung.

Containerzustände werden über Projekt-/Dienstlabels mit `docker ps --all --quiet`
ermittelt und anschließend mit `docker inspect` verifiziert. Kein
`docker compose ps --status …` wird für Sicherheitsentscheidungen verwendet.
Fehlende/mehrere Dienstcontainer, unbekannte Zustände und Docker-Fehler brechen
das Upgrade ab; nur `created`/`exited`, nicht laufend und nicht neu startend,
gelten als gestoppt. Lediglich die vollständige Recovery darf einen leeren Stack
vorfinden. Das reproduzierte Compose-Fehlerverhalten und die Eltern-Shell werden
automatisiert geprüft; eine echte NAS-Ausführung wird nicht behauptet.

Auf einem vertrauenswürdigen Rechner `ssh <NAS-Benutzer>@TIMBERHOME` öffnen,
anschließend die oben beschriebene Skriptdatei vorbereiten. Beim `read` den **geprüften
vollständigen Operator-Image-Verweis einschließlich Digest** aus den Release Notes
einfügen. Für Schema 5 den freigegebenen Operator 0.5.0 oder nach seiner
Veröffentlichung 0.5.1 verwenden; keinen Operator 0.4.0.

```sh
set -eu
umask 077
export GF_STACK_DIR=/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow
export GF_DATA_DIR=/volume1/docker/grocyflow
export COMPOSE_PROJECT_NAME=grocyflow
printf 'Geprüften Operator-Image-Verweis mit @sha256: eingeben: '
read -r GF_OPERATOR_IMAGE
export GF_OPERATOR_IMAGE
case "$GF_OPERATOR_IMAGE" in
  ghcr.io/timberlandre-de/grocyflow:*operator@sha256:*) ;;
  *) printf 'Ungültiger Operator-Verweis\n' >&2; exit 1 ;;
esac
GF_OPERATOR_DIGEST=${GF_OPERATOR_IMAGE##*@sha256:}
test "${#GF_OPERATOR_DIGEST}" -eq 64
case "$GF_OPERATOR_DIGEST" in *[!a-f0-9]*) exit 1 ;; esac
docker version
docker compose version
docker pull "$GF_OPERATOR_IMAGE"
test "$(readlink -f "$GF_STACK_DIR")" = "$GF_STACK_DIR"
test "$(readlink -f "$GF_DATA_DIR")" = "$GF_DATA_DIR"
test -f "$GF_STACK_DIR/compose.yaml"
test -f "$GF_STACK_DIR/.env"
stack() {
  docker compose --project-name "$COMPOSE_PROJECT_NAME" \
    --project-directory "$GF_STACK_DIR" --env-file "$GF_STACK_DIR/.env" \
    -f "$GF_STACK_DIR/compose.yaml" "$@"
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
operator_with() {
  credential=$1; shift
  case "$credential" in operator|migration) ;; *) return 1 ;; esac
  docker run --rm --read-only --tmpfs /tmp:size=64m \
    --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/$credential.json,target=/run/secrets/operator.json,readonly" \
    "$GF_OPERATOR_IMAGE" "$@"
}
backup_operator() {
  docker run --rm --read-only --user 1000:1000 --tmpfs /tmp:size=64m \
    --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/backup.json,target=/run/secrets/operator.json,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups" \
    "$GF_OPERATOR_IMAGE" "$@"
}
restore_operator() {
  docker run --rm --read-only --tmpfs /tmp:size=64m \
    --network grocyflow_database \
    --mount "type=bind,source=$GF_DATA_DIR/secrets/restore.json,target=/run/secrets/operator.json,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups,readonly" \
    --mount "type=bind,source=$GF_DATA_DIR/images,target=/images" \
    "$GF_OPERATOR_IMAGE" "$@"
}
wait_database() {
  attempt=0
  until stack exec -T db-m5 pg_isready -U postgres -d grocyflow -h 127.0.0.1; do
    attempt=$((attempt + 1))
    test "$attempt" -lt 60
    sleep 2
  done
}
select_v050_app_image() {
  printf 'Freigegebenen v0.5.0-App-Verweis mit @sha256: eingeben: '
  read -r GF_APP_IMAGE
  case "$GF_APP_IMAGE" in
    ghcr.io/timberlandre-de/grocyflow:0.5.0@sha256:*) ;;
    *) return 1 ;;
  esac
  app_digest=${GF_APP_IMAGE##*@sha256:}
  test "${#app_digest}" -eq 64
  case "$app_digest" in *[!a-f0-9]*) return 1 ;; esac
  docker pull "$GF_APP_IMAGE"
  export GF_APP_IMAGE
  # Nur den öffentlichen App-Verweis ersetzen; alle Secrets/anderen Werte erhalten.
  test ! -e "$GF_STACK_DIR/.env.restore-tmp"
  awk -v ref="$GF_APP_IMAGE" '
    BEGIN { found=0 }
    /^GF_APP_IMAGE=/ { if (!found) print "GF_APP_IMAGE=" ref; found=1; next }
    { print }
    END { if (!found) print "GF_APP_IMAGE=" ref }
  ' "$GF_STACK_DIR/.env" > "$GF_STACK_DIR/.env.restore-tmp"
  chmod 600 "$GF_STACK_DIR/.env.restore-tmp"
  mv "$GF_STACK_DIR/.env.restore-tmp" "$GF_STACK_DIR/.env"
  stack config --quiet
}
stack config --quiet
```

`stack config` niemals ohne `--quiet` in öffentliche Logs schreiben. Eine neue
SSH-Sitzung benötigt die Variablen und Funktionen erneut. Bei abweichendem
Stack-Dateinamen/Projekt zuerst die tatsächliche Dockhand-Konfiguration prüfen;
keinen parallelen Compose-Stack erzeugen.

## Manuelles Backup vor Wartung oder Upgrade

```sh
backup_operator backup
backup_operator list
printf 'Vollständige ID des gerade abgeschlossenen Backups eingeben: '
read -r BACKUP_ID
case "$BACKUP_ID" in ''|*[!A-Za-z0-9._-]*) exit 1 ;; esac
test -d "$GF_DATA_DIR/backups/$BACKUP_ID"
backup_operator verify "/backups/$BACKUP_ID"
```

ID, Schemaversion, Zeitpunkt und verwendete Images privat festhalten. Ein manuelles
Backup ist gegen die automatische nächtliche Retention geschützt. Solche
Wartungspunkte nach erfolgreicher produktiver Abnahme kontrolliert aufräumen,
nicht blind nach Datum löschen. Die interne Retention bewahrt zwei nächtliche
Sätze; Dockhand übernimmt die längerfristige externe Retention, Verschlüsselung
und externe Kopien. Freien Platz für Datenbank, zwei fertige Bild-/Dump-Sätze,
einen Staging-Satz und geschützte manuelle Sicherungen vorsehen.

Standard: 23:30 `Europe/Berlin`, Dockhand 00:30. `GF_BACKUP_TIME` ist konfigurierbar;
der interne Lauf hat standardmäßig 45 Minuten Budget und einen Sicherheitspuffer
vor Dockhand. Sommer-/Winterzeit wird automatisch berücksichtigt; der Owner
akzeptiert das 25-Stunden-Intervall beim Herbstwechsel. Keine stündlichen Backups,
kein WAL-Archiv und kein dritter permanenter Dienst. `status.json`, `/healthz`,
die angemeldeten Einstellungen und `/api/standalone/diagnostics` zeigen letzten
Erfolg, Dauer und Fehler/Fristverletzung. Verpasste Backups müssen untersucht
werden. Ein Fehlversuch ersetzt niemals den letzten fertigen Satz.

### Abgelehnter Start vor Dockhand

Der feste fünfminütige Schutzpuffer bleibt unverändert. Ein manueller Start im
Zeitfenster **00:25 bis vor 00:30 Europe/Berlin** kann wegen eines nicht positiven
Restbudgets sofort abgelehnt werden. Der bestätigte Vorfall vom 16.12.2026 um
00:25:21 war diese Schutzentscheidung, kein nachgewiesener Datenbankfehler.
Auch kurz davor kann das verbleibende positive Budget für einen vollständigen
Satz zu klein sein; ein begonnener Lauf wird weiterhin fristgerecht abgebrochen.

Ab v0.5.1: CLI-Exitcode **3**, Ereignis `backup.rejected`, Fehlercode
`insufficient_backup_window`. `status.json` enthält `phase: rejected` und
`attemptStarted: false`; es wurde kein DB-/Bild-Snapshot begonnen. Letzter
verifizierter Erfolg, Sperr-/Signatur-/Retention-Regeln und bestehende fertige
Sätze bleiben erhalten. Begonnene Fehler bleiben `phase: failed` mit
`attemptStarted: true`, beispielsweise `deadline_or_shutdown` oder `backup_failed`.
Diagnostik und UI übersetzen die Codes; keine Verbindungsdaten werden ausgegeben.

Maßnahme: lokale Zeit/`lastDeadline` und den Dockhand-Status prüfen. **Erst nach
nachgewiesenem Abschluss des externen Dockhand-Backups** darf der Owner einen
neuen manuellen Lauf veranlassen. Allein 00:30 auf der Uhr beweist den Abschluss
nicht. GrocyFlow hat keine Schnittstelle, die diesen externen Abschluss automatisch
bestätigt. Ein neu veranlasster manueller Lauf nach dem externen Fenster verwendet
die nächste Deadline; ein alter geplanter Lauf behält seine alte Frist. Es gibt
keinen automatischen Retry, Override-Schalter oder verkürzten Sicherheitspuffer.
Bei Teilfehlern zuerst `list`/`reconcile`/`verify`, Protokolle und fertige Sätze
prüfen; niemals pauschal `.partial-*` oder Sperren löschen und blind wiederholen.

Für Schema-4-Restore→Migration die **korrigierte aktuelle** Upgrade-Anleitung
verwenden: `schema_migrations` nicht als unveränderte fachliche Tabelle behandeln,
sondern alten vollständigen Prefix und exakt erwarteten neuen Eintrag prüfen.
Der technische Schemadigest sowie alle bestehenden fachlichen Fingerprints bleiben
verbindlich. Der historische Git-Tag v0.5.0 ist unveränderlich und enthält diese
Runbook-Korrektur noch nicht.

Nach verlorenem Backup-Ergebnis zuerst `backup_operator list` und
`backup_operator reconcile`, anschließend `verify` verwenden. Keine `.partial-*`
manuell als fertig umbenennen. Bei einer liegengebliebenen Sperre zunächst alle
Backup-Worker stoppen, laufende Prozesse ausschließen und Beweise sichern;
Sperren nicht pauschal löschen.

## Beliebigen verifizierten Stand wiederherstellen

Dies gilt ausdrücklich auch für Sicherungen **mit** Bestand, Bildern und
Einkaufsbedarf. Das leere Ausgangsbackup ist kein Ersatz für ein aktuelles Backup.
Vorher Zeitpunkt und Datenverlustfenster mit dem Haushalt abstimmen. Alle seit
dem Sicherungszeitpunkt erfolgten Einlagerungen, Verbräuche und Einkaufsänderungen
müssen nachher physisch abgeglichen werden. Alte Befehle niemals mit einer neuen
UUID nochmals buchen.

1. Mit obigen Funktionen ein Backup auswählen und verifizieren:

```sh
backup_operator list
printf 'Wiederherzustellende verifizierte Backup-ID eingeben: '
read -r BACKUP_ID
case "$BACKUP_ID" in ''|*[!A-Za-z0-9._-]*) exit 1 ;; esac
test -d "$GF_DATA_DIR/backups/$BACKUP_ID"
backup_operator verify "/backups/$BACKUP_ID"
```

2. Beide Dienste in Dockhand oder mit `stack stop` stoppen. Den gesamten aktuellen
   Zustand einschließlich Stack-Dateien unverändert archivieren. Dieser Schritt
   kopiert die **gestoppte** Installation als zusätzliche Rückfallebene; das
   verifizierte interne Backup bleibt der maßgebliche Restore-Satz.

```sh
stack stop
gf_assert_stack_stopped
ARCHIVE=/volume1/docker/grocyflow-before-restore-$(date +%Y%m%d-%H%M%S)
test ! -e "$ARCHIVE"
test "$(readlink -f "$GF_DATA_DIR")" = /volume1/docker/grocyflow
mv "$GF_DATA_DIR" "$ARCHIVE"
mkdir -m 700 "$GF_DATA_DIR"
cp -a "$GF_STACK_DIR" "$ARCHIVE/dockhand-stack-config"
cp -a "$ARCHIVE/secrets" "$GF_DATA_DIR/secrets"
cp -a "$ARCHIVE/backups" "$GF_DATA_DIR/backups"
chown -R 1000:1000 "$GF_DATA_DIR/backups"
mkdir -m 700 "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/images"
chown 999:999 "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/secrets/postgres-password"
chown 1000:1000 "$GF_DATA_DIR/images" "$GF_DATA_DIR/backups" \
  "$GF_DATA_DIR/secrets/runtime.json" "$GF_DATA_DIR/secrets/backup.json"
chmod 700 "$GF_DATA_DIR/secrets"
chmod 600 "$GF_DATA_DIR/secrets/"*.json "$GF_DATA_DIR/secrets/postgres-password"
```

Nicht `/volume1/docker/grocy` verschieben oder bearbeiten. Der Archivname muss
neu sein; bei einem Fehler abbrechen und die Verzeichnisse kontrollieren.

3. Frisches PostgreSQL starten, nur Rollen/Leerschema bootstrappen und den
   vollständigen Dump einspielen. **Nicht vorher migrieren.**

```sh
stack up -d db-m5
wait_database
operator_with operator bootstrap
restore_operator verify "/backups/$BACKUP_ID"
restore_operator restore "/backups/$BACKUP_ID" --fresh
restore_operator validate
```

Der Restore verweigert nichtleere Ziele, rotiert die Befehls-Epoche und setzt
`images/RESTORE-ACK-REQUIRED`. Die App bleibt dadurch für Buchungen gesperrt.
Unterbrochene/fehlgeschlagene Restores nicht quittieren; erneut in frische
Zielverzeichnisse wiederherstellen und die Fehlerspuren erhalten.

4. Bei einem Schema-4-Backup, das anschließend mit v0.5.0 verwendet werden soll,
   jetzt ausdrücklich migrieren. Bei Schema 5 ebenfalls ausführbar und idempotent:

```sh
operator_with migration migrate
restore_operator validate
stack exec -T db-m5 psql -U postgres -d grocyflow -v ON_ERROR_STOP=1 \
  -c 'SELECT version,migration_sha256 FROM gf.schema_contract;'
```

`validate` prüft Rollen, Schemavertrag und Durabilität, alle Bilddateien samt
Hash/Größe und die Übereinstimmung von Chargen und unveränderlichen Bewegungen.
Die ausgegebenen Anzahlwerte mit dem gewählten Backup/Rehearsal-Protokoll
abgleichen. Bei Schema-Upgrade dürfen neue Katalog-/Einstellungstabellen entstehen,
Bestände, bestehende Produktarten, Einheiten, Zuordnungen und alte Belege dürfen
sich nicht ändern. Fachliche Richtigkeit erfordert zusätzlich den privaten
Abgleich aller tatsächlichen Haushaltsänderungen seit dem Sicherungszeitpunkt.

5. Erst nach erfolgreichem technischen und fachlichen Abgleich quittieren und
   unmittelbar einen neuen verifizierten Sicherungspunkt anlegen:

```sh
restore_operator ack "$BACKUP_ID" --accept-restored-state
backup_operator backup
backup_operator list
printf 'ID der neuen Sicherung nach Wiederherstellung eingeben: '
read -r NEW_BACKUP_ID
case "$NEW_BACKUP_ID" in ''|*[!A-Za-z0-9._-]*) exit 1 ;; esac
backup_operator verify "/backups/$NEW_BACKUP_ID"
select_v050_app_image
stack up -d app-m5
curl -fsS http://127.0.0.1:8102/healthz
curl -fsS https://grocyflow.timberserver.synology.me/healthz
stack ps
```

In allen Browsern neu laden, alte offene Befehle ausdrücklich verwerfen und
Anmeldung, tatsächliche Version/Build/Schemaversion unter „Über GrocyFlow“, Bilder,
Bestand, Chargen und Einkauf kontrollieren. Die App muss das zur Schemaversion
passende Image verwenden. Archive erst nach Abnahme und externer Sicherung löschen.

## Aus externen Dockhand-Backups wiederherstellen

Bei Verlust des NAS-Verzeichnisses zuerst einen **vertrauenswürdigen vollständigen
Dockhand-Sicherungsstand in ein separates privates Staging-Verzeichnis** über die
Dockhand-Wiederherstellungsfunktion extrahieren, niemals über die laufenden Daten.
Container vorher stoppen. Archivinhalt, Pfade, Symlinks und Dateirechte vor einer
manuellen Extraktion prüfen. Dockhand-Archivformat, Verschlüsselung und konkrete
Exportpfade hängen von der installierten Dockhand-Version ab; hierfür keine
ungeprüften generischen `tar`-Befehle über Produktionspfade ausführen.

Aus dem Staging benötigt werden: fertige interne `backups/<ID>`-Verzeichnisse,
Original-Secrets und Stack-Konfiguration. Fehlende Secrets aus dem Passwortmanager
wiederherstellen. Eine externe Kopie von `postgres/` ersetzt nicht den Dump.
Den vom Owner geprüften absoluten Staging-Pfad im folgenden Prompt angeben; darunter
werden die wiederhergestellten Unterverzeichnisse `backups` und `secrets` erwartet.
Bei erhaltenen aktuellen Daten zuerst die obige Archivierung durchführen.

```sh
printf 'Absoluten geprüften privaten Dockhand-Staging-Pfad eingeben: '
read -r DOCKHAND_STAGE
case "$DOCKHAND_STAGE" in /volume1/*) ;; *) exit 1 ;; esac
test "$DOCKHAND_STAGE" != "$GF_DATA_DIR"
test -d "$DOCKHAND_STAGE/backups"
test -d "$DOCKHAND_STAGE/secrets"
test ! -e "$GF_DATA_DIR/postgres"
test ! -e "$GF_DATA_DIR/images"
test ! -e "$GF_DATA_DIR/backups"
test ! -e "$GF_DATA_DIR/secrets"
mkdir -p "$GF_DATA_DIR"
chmod 700 "$GF_DATA_DIR"
cp -a "$DOCKHAND_STAGE/backups" "$GF_DATA_DIR/backups"
cp -a "$DOCKHAND_STAGE/secrets" "$GF_DATA_DIR/secrets"
chown -R 1000:1000 "$GF_DATA_DIR/backups"
mkdir -m 700 "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/images"
chown 999:999 "$GF_DATA_DIR/postgres" "$GF_DATA_DIR/secrets/postgres-password"
chown 1000:1000 "$GF_DATA_DIR/images" "$GF_DATA_DIR/backups" \
  "$GF_DATA_DIR/secrets/runtime.json" "$GF_DATA_DIR/secrets/backup.json"
chmod 700 "$GF_DATA_DIR/secrets"
chmod 600 "$GF_DATA_DIR/secrets/"*.json "$GF_DATA_DIR/secrets/postgres-password"
stack config --quiet
stack up -d db-m5
wait_database
backup_operator list
```

Die tatsächliche `compose.yaml`/`.env` vorher privat am Stack-Pfad wiederherstellen
und gegen Release-Images/Volumes prüfen. Danach ab Schritt 1 Backup-ID auswählen
und verifizieren, **Schritt 2 überspringen**, weil das Ziel bereits frisch ist,
und ab Schritt 3 bootstrappen/restoren/validieren/migrieren/abgleichen/ACK ausführen.

## Rollback und Grenzen

Nach Schema-5-Migration ist das Zurücksetzen nur des App-Image-Tags auf 0.4.2
kein unterstützter Rollback. Ein Schema-4-Backup mit passendem alten App-/Operator-
Image auf frischem Ziel wiederherstellen; dann **nicht** auf Schema 5 migrieren.
Die geprüften früheren Digests und originale Compose/.env aus dem privaten Archiv
verwenden. Alle nach dem Backup erfolgten physischen Änderungen abgleichen.
Eine Rückkehr zum historischen Grocy-Backend übernimmt keinerlei später in
Standalone-PostgreSQL gebuchte Änderungen automatisch.

## Nachweisstand und Abnahme

- Bereits für v0.4.2 lokal/CI mit synthetischen Daten geprüft: konsistenter
  DB-/Bild-Snapshot, Restore in frische PostgreSQL-/Bild-Volumes, Manifest-/Datei-
  Manipulationserkennung, fehlende Bilder, Epochenwechsel, ACK-Sperre und
  Buchungsschutz nach Restore; neun M5-Szenarien. Kein Nachweis auf NAS-Hardware.
- Für v0.5.0 am 15.12.2026 lokal erfolgreich: elf M5-Prüfungen einschließlich
  befülltem Schema-4-Backup → Restore → Migration 5 mit Vergleich der alten Daten,
  Schema-5-Backup → Restore, Schema-Prüfung vor ACK und frischem verifiziertem
  Backup danach. Die Shell-Blöcke dieser Anleitung wurden mit `sh -n` geprüft;
  das ist keine Ausführung der SSH-Kommandofolge auf Synology. Details und
  CI-Ergebnisse stehen im [Reviewbericht](v0.5.0-review.md).
- Noch nicht praktisch auf TIMBERHOME geprüft: vollständiger NAS-Verlust,
  Wiederherstellung aus dem tatsächlichen Dockhand-Archiv, Passwortmanager-
  Dateitransfer, SSH-Kommandofolge auf Synology, HDD/Btrfs-Dauer und tatsächliche
  RTO. Der Owner prüft dies separat. Lokale Docker-Zeiten belegen keine NAS-RTO.
- Release-Abnahme: tatsächliche Version, Source-Commit und Schema im About-Dialog,
  verifizierter Vorher-/Nachher-Sicherungspunkt, keine unerklärten Mengenänderungen,
  unveränderte Secrets, Healthchecks, physischer Haushaltsabgleich und dokumentierte
  Freigabe. Keine privaten Bestandsdaten in öffentliche Abnahmeprotokolle aufnehmen.

## Vorbereitung auf 0.6.0

Das [0.6.0-Runbook](deployment-v0.6.0.md) ergänzt den unabhängigen DB-Imagewechsel,
Startschutz und Rollback-Grenzen. Der neue Operator startet standardmäßig als
UID 1000. Root-eigene unveränderte Admin-/Restore-Secrets werden über
`ops/operator-stdin.mjs` in eine private Container-tmpfs-Datei übergeben; keine
Aufweichung der Originalrechte. Bestehende Backup-/Restore-Verträge, expliziter
Bootstrap und Epoch-Fencing bleiben erhalten. Die historischen Befehle oben
beziehen sich auf ihre jeweiligen Release-Images. Kein 0.6.0-Produktivwechsel
ohne separate technische und produktive Freigabe.
