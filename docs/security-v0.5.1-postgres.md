# v0.5.1 – PostgreSQL-Security-Image und kontrollierter Wechsel

## Freigabegrenze und Nachweis

Der Owner hat den v0.5.1-Release einschließlich aller drei Images freigegeben.
**TIMBERHOME-Zugriff, produktive Installation und private Imports bleiben
ausgeschlossen.** Alle nachfolgenden SSH-Befehle sind ausschließlich für
die spätere manuelle Owner-Ausführung; der Agent führt sie nicht auf dem NAS aus.

Der alte unveränderte Digest
`sha256:5da6bd3805d2ab9be6a08519df19b1dd862c0a8c2a1d6823a8db35e3055553b6`
enthält `CVE-2026-150246` in `passwd` und `login.defs` (HIGH). Neue App-, Operator-
und Datenbankimages verwenden denselben gepinnten PostgreSQL-18-Unterbau und
offizielle Debian-Security-Pakete, mindestens **1:4.17.5-0+deb13u1**. Build und
separate Prüfung der fertigen Images verwenden `dpkg --compare-versions`.
Ein alter Buildcache darf den Mindeststand nicht umgehen; nicht ausreichende
Paketstände führen zum Build-/Prüfabbruch. Keine CVE-Ausnahme, kein neues Repository,
kein Fremdpaket und unveränderte Trivy-Policy HIGH/CRITICAL, Exit 1, ignore-unfixed.

Tatsächliche Versionen, Plattform, Source, Docker-Image-IDs und Build-Manifest-Digests stehen
im CI-Artefakt `v051-image-evidence.json` unter `standalone-m5-restore`.
**Build-Digests/Image-IDs lokaler Kandidaten sind keine veröffentlichten GHCR-
Referenzen.** Nach späterem Publishing erzeugt die Pipeline alle drei unveränderlichen
Registry-Referenzen, prüft anonyme Pulls, Metadaten und Pakete erneut und verwendet
genau diese Digests für die erneute Restore-Probe. Release Notes enthalten diese
Nachweise automatisch. Für die spätere Installation ausschließlich die verifizierten
Registry-Digests im offiziellen v0.5.1-Release verwenden, keine CI-Kandidaten.

## Automatisierter Prüfstand der Security-Ergänzung

Die [CI #127](https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/49766190200)
des Implementierungsstands `e6c3901d466b0cfd9c947bec6ad92c9f8296a623` bestand
vollständig: Test, Container/Restore/Trivy und CodeQL. Die jeweils letzte
Dokumentationsrevision wird zusätzlich am [Draft-PR #65](https://github.com/TimberlAndRE-de/GrocyFlow/pull/65/checks)
geprüft. Tatsächlicher Paketstand: **PostgreSQL 18.7 (18.7-1.pgdg13+5), Debian 13.8,
passwd und login.defs jeweils 1:4.17.5-0+deb13u1**.

| Prüfung                                                   | Ergebnis                                   |
| --------------------------------------------------------- | ------------------------------------------ |
| Unit-/Fehlerinjektion                                     | 515 Tests, 34 Dateien                      |
| Vollständiger PostgreSQL-Engine-Lauf auf gepatchtem Image | 131 Fälle                                  |
| HTTP-Security/Cancellation                                | 6 Fälle                                    |
| Standalone-Browser                                        | 62 Desktop-/Mobilfälle                     |
| Container/Backup/Verify/Restore/Wechsel                   | 17 Fälle                                   |
| Historische Grocy-4.7.1-/Browserregression                | 62 API- und 48 Browserfälle                |
| Typechecks/Lint/Build/Audit/Compose                       | grün; Audit ohne gemeldete Vulnerabilities |
| Trivy der drei tatsächlichen CI-Kandidaten                | bestehende HIGH/CRITICAL-Policy bestanden  |

Lokale Bootstrap-/Restore-/Imagewechselproben und der vollständige Engine-/Browser-
Wiederholungslauf bestanden ebenfalls. Ein erster lokaler Browserlauf überschritt
unter gleichzeitigem Image-Build die bestehende 5s-Assertion einer Stammdaten-
Dialogaktualisierung. Der vollständige frische Wiederholungslauf bestand ohne
Änderung des Tests oder Limits. Ein anfänglicher CI-Typecheck fand fehlende
JSDoc-Typen des neuen Prüfskripts; sie wurden korrigiert, keine Prüfung entfernt.
Die Proben sind keine NAS-/Dockhand- oder Smartphone-Abnahme.

## Voraussetzungen für den späteren Owner-Wechsel

- Schema 5 ist bereits erfolgreich installiert; kein `migrate`, `bootstrap`,
  `initdb`, Restore oder Secret-Neuerzeugen beim normalen Imagewechsel.
- Genau zwei permanente Dienste, `restart: "no"`, unveränderte URL/Ports/Netzwerke.
- Stack: `/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow`.
- Daten: `/volume1/docker/grocyflow`; der Mount `/postgres` nach
  `/var/lib/postgresql` und der tatsächliche interne PGDATA-Pfad bleiben gleich.
  Keine neue PGDATA-Variable und kein neues Datenverzeichnis anlegen.
- Haushalt pausiert Buchungen, alle unklaren Vorgänge sind vorab abgeglichen.
- Original-Secrets sind zusätzlich im Passwortmanager gesichert. Dockhand-Abschluss
  prüfen; ab 00:25 gilt der fünfminütige Schutzpuffer vor 00:30. 00:30 allein ist
  kein Nachweis des externen Abschlusses.
- Die Befehle setzen die Funktionen `stack`, `gf_service_container`,
  `gf_assert_service_stopped`, `backup_operator`, `restore_operator`
  und `wait_database` aus der [SSH-/Operator-Sektion der DR-Anleitung](disaster-recovery.md)
  voraus. Den gemeinsamen Funktionsblock und die folgenden drei Ablaufblöcke in
  **eine private Skriptdatei** übernehmen und mit separatem `sh` gemäß DR-Anleitung
  starten. Nicht direkt in die interaktive Root-Shell einfügen. `set -eu` bleibt
  im Kindskript; ein Fehler lässt die SSH-Sitzung bestehen, beendet aber den Ablauf.
  Zunächst den bisherigen Operator 0.5.0 auswählen.

## 1. App stoppen, geschütztes Backup und private Vergleichsbasis

```sh
set -eu
umask 077
stack stop app-m5
gf_assert_service_stopped app-m5
wait_database
backup_operator backup
printf 'Vollständige soeben erzeugte Backup-ID eingeben: '
read -r GF_PREVIOUS_BACKUP
case "$GF_PREVIOUS_BACKUP" in ''|*[!A-Za-z0-9._-]*) exit 1 ;; esac
backup_operator verify "/backups/$GF_PREVIOUS_BACKUP"
GF_UPGRADE_DIR="$GF_DATA_DIR/upgrade-v051-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$GF_UPGRADE_DIR"
cp -p "$GF_STACK_DIR/compose.yaml" "$GF_UPGRADE_DIR/compose.yaml"
cp -p "$GF_STACK_DIR/.env" "$GF_UPGRADE_DIR/.env"
printf '%s\n' "$GF_PREVIOUS_BACKUP" > "$GF_UPGRADE_DIR/backup-id"
db_scalar() { stack exec -T db-m5 psql -U postgres -d grocyflow -At -v ON_ERROR_STOP=1 -c "$1"; }
GF_DB_CONTAINER=$(gf_service_container db-m5)
GF_OLD_DATABASE_IMAGE=$(docker inspect "$GF_DB_CONTAINER" --format '{{.Config.Image}}')
GF_OLD_MOUNT=$(docker inspect "$GF_DB_CONTAINER" --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql"}}{{.Source}}{{end}}{{end}}')
test "$GF_OLD_MOUNT" = "$GF_DATA_DIR/postgres"
printf '%s\n' "$GF_OLD_DATABASE_IMAGE" > "$GF_UPGRADE_DIR/previous-database-image"
db_scalar "SELECT system_identifier::text||':'||current_setting('data_directory')||':'||current_setting('server_version_num') FROM pg_control_system()" > "$GF_UPGRADE_DIR/cluster-before"
db_scalar "SELECT tablename FROM pg_tables WHERE schemaname='gf' ORDER BY tablename" > "$GF_UPGRADE_DIR/tables"
fingerprints() {
  while IFS= read -r table; do
    case "$table" in ''|*[!a-z_]*) return 1 ;; esac
    printf '%s ' "$table"
    db_scalar "SELECT count(*)::text||':'||encode(sha256(convert_to(coalesce(string_agg(to_jsonb(t)::text,E'\n' ORDER BY to_jsonb(t)::text),''),'UTF8')),'hex') FROM gf.$table t"
  done < "$GF_UPGRADE_DIR/tables"
  db_scalar "SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(r) ORDER BY rolname)::text,'UTF8')),'hex') FROM pg_authid r"
  db_scalar "SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(r) ORDER BY roleid,member,grantor)::text,'UTF8')),'hex') FROM pg_auth_members r"
  db_scalar "SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(relname,relowner,relacl::text) ORDER BY relname)::text,'UTF8')),'hex') FROM pg_class WHERE relnamespace='gf'::regnamespace"
}
fingerprints > "$GF_UPGRADE_DIR/before"
```

Die Fingerprints enthalten alle fachlichen Tabellen **einschließlich** Epoch,
Migrationshistorie und Schemavertrag: Bei einem reinen Imagewechsel wird keine
Änderung daran erwartet. Dateien und Sicherungen bleiben privat.

## 2. Verifizierten PostgreSQL-Digest auswählen und Paketstand prüfen

```sh
printf 'Freigegebenes 0.5.1-postgres-Image einschließlich @sha256: eingeben: '
read -r GF_NEW_DATABASE_IMAGE
case "$GF_NEW_DATABASE_IMAGE" in ghcr.io/timberlandre-de/grocyflow:0.5.1-postgres@sha256:*) ;; *) exit 1 ;; esac
GF_NEW_DIGEST=${GF_NEW_DATABASE_IMAGE##*@sha256:}
test "${#GF_NEW_DIGEST}" -eq 64
case "$GF_NEW_DIGEST" in *[!a-f0-9]*) exit 1 ;; esac
docker pull "$GF_NEW_DATABASE_IMAGE"
test "$(docker image inspect "$GF_NEW_DATABASE_IMAGE" --format '{{.Os}}/{{.Architecture}}')" = linux/amd64
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
  --entrypoint sh "$GF_NEW_DATABASE_IMAGE" -ec '
  postgres --version
  for package in passwd login.defs; do
    version=$(dpkg-query -W -f="\${Version}" "$package")
    dpkg --compare-versions "$version" ge "1:4.17.5-0+deb13u1"
    printf "%s %s\n" "$package" "$version"
  done'
```

Zusätzlich Source-Label und Paket-/PostgreSQL-Version mit den späteren Release
Notes vergleichen. Der geprüfte Kandidat verwendet PostgreSQL 18.7; ein abweichender
Server-/Major-/Minorstand erfordert erneute Kompatibilitätsprüfung und ist kein
stillschweigend freigegebener Downgrade.

## 3. Nur Datenbankimage wechseln, dasselbe PGDATA wiederverwenden

```sh
stack stop db-m5
test "$(docker inspect "$GF_DB_CONTAINER" --format '{{.State.ExitCode}}')" = 0
test "$(awk '/^GF_DATABASE_IMAGE=/{n++} END{print n+0}' "$GF_STACK_DIR/.env")" = 1
awk -v image="$GF_NEW_DATABASE_IMAGE" '/^GF_DATABASE_IMAGE=/{print "GF_DATABASE_IMAGE=" image; next} {print}' \
  "$GF_STACK_DIR/.env" > "$GF_UPGRADE_DIR/new.env"
cat "$GF_UPGRADE_DIR/new.env" > "$GF_STACK_DIR/.env"
unset GF_DATABASE_IMAGE
stack config --quiet
stack up -d --no-deps --force-recreate db-m5
wait_database
GF_DB_CONTAINER=$(gf_service_container db-m5)
test "$(docker inspect "$GF_DB_CONTAINER" --format '{{.Image}}')" = "$(docker image inspect "$GF_NEW_DATABASE_IMAGE" --format '{{.Id}}')"
test "$(docker inspect "$GF_DB_CONTAINER" --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql"}}{{.Source}}{{end}}{{end}}')" = "$GF_OLD_MOUNT"
db_scalar "SELECT system_identifier::text||':'||current_setting('data_directory')||':'||current_setting('server_version_num') FROM pg_control_system()" > "$GF_UPGRADE_DIR/cluster-after"
cmp "$GF_UPGRADE_DIR/cluster-before" "$GF_UPGRADE_DIR/cluster-after"
test "$(db_scalar 'SELECT datcollversion IS NOT DISTINCT FROM pg_database_collation_actual_version(oid) FROM pg_database WHERE datname=current_database()')" = t
fingerprints > "$GF_UPGRADE_DIR/after"
cmp "$GF_UPGRADE_DIR/before" "$GF_UPGRADE_DIR/after"
restore_operator validate
stack restart db-m5
wait_database
fingerprints > "$GF_UPGRADE_DIR/after-restart"
cmp "$GF_UPGRADE_DIR/before" "$GF_UPGRADE_DIR/after-restart"
restore_operator validate
```

**Bei jedem Fehler abbrechen und App gestoppt lassen.** Keine Init-Verzeichnisse,
Migrationen, Sperrlöschungen oder neuen Secrets als vermeintliche Reparatur.
Bei einer Collation-Abweichung ebenfalls abbrechen; keine automatische
Versionsbestätigung oder Index-Neuerstellung als Teil dieses Imagewechsels.
Erst nach diesen Prüfungen App **und** Operator auf ihre verifizierten 0.5.1-
Digests umstellen, dann gemäß [Update-Anleitung](deployment-v0.5.1.md) App starten,
Health/About und Bestand prüfen, neuen geschützten Satz erzeugen und verifizieren.
Die Auswahl des Operators erfolgt durch `GF_OPERATOR_IMAGE` in der laufenden
SSH-Sitzung **und** durch den vorhandenen Wert in der lokalen `.env`.

## Rollback und Abnahme

Bei einem reinen Appfehler das gepatchte PostgreSQL bevorzugt behalten. Ein
Notfall-Rückwechsel auf das alte Datenbankimage ist nur nach sauberem Stop,
nachgewiesen gleichem PostgreSQL-Binärstand und privatem Backup zulässig. Lokal
wird genau 18.7→18.7 auf demselben Cluster geprüft. **Der alte Digest führt den
bekannten HIGH-CVE wieder ein**; er ist keine dauerhafte Security-Lösung.

Vor Wiederaufnahme von Buchungen kann der Owner in derselben Sitzung die alte
archivierte `.env` zurückspielen, das alte DB-Image auf demselben Mount starten
und die obigen Cluster-/Fingerprint-/Validate-Prüfungen wiederholen. Keine
Datenbank zurückspielen: bestätigte Daten sollen erhalten bleiben. Nach bereits
wieder aufgenommenen Buchungen sind alte Vorher-Fingerprints erwartungsgemäß
überholt; dann erst einen neuen Sicherungs-/Vergleichspunkt bilden. Falls echte
Daten beschädigt sind oder der Binärstand abweicht: keine In-place-Rückstufung,
sondern [verifizierter Restore in ein archiviertes/frisches Ziel](disaster-recovery.md),
Epoch/ACK und ausdrücklicher privater Abgleich späterer Buchungen.

- [ ] Alle drei freigegebenen Registry-Digests, Source, linux/amd64 und Paketstände geprüft.
- [ ] Geschütztes Vorher-Backup und Original-Secrets verfügbar; App/Haushalt pausiert.
- [ ] Gleiches Mount/PGDATA/Cluster, vollständige Daten-/Rollen-Fingerprints, Schema 5.
- [ ] Sauberer Stop, Neustart, Healthchecks und Operator-Validate erfolgreich.
- [ ] App 0.5.1 mit ursprünglichen Zugangsdaten, FEFO/Chargen/Bedarf geprüft.
- [ ] Neues Schema-5-Backup verifiziert, Restore-Rehearsal und Rollback-Verfahren verstanden.
- [ ] Smartphone-, NAS- und externe Dockhand-Recovery-Abnahme separat durchgeführt.

Die automatischen Proben verwenden ausschließlich entbehrliche lokale/CI-
Volumes. Sie belegen keine bereits erfolgte NAS-Installation oder NAS-RTO.
