# Container-Wartung ab 0.6.0

## Inventare und freigegebene Digests

`docker/images.json` führt den offiziellen beweglichen Standardtag
`postgres:18-trixie` und unveränderte v0.5.1-Referenzen für Upgrade-Tests.
Der Owner hat diesen Pfad am 19.12.2026 freigegeben und die bisherigen
Funktions-/Integritäts-/Recovery-Nachweise akzeptiert. Tatsächlich getestete
DB-Digests und Paketstände werden weiterhin in CI-/Release-Evidence aufgezeichnet.

`docker/approved-images.json` führt seit Veröffentlichung von v1.0.0 die beiden
verifizierten v1.0.0-App-/Operator-Referenzen mit unveränderlichen Digests aus der
[Release-Evidence](https://github.com/TimberlAndRE-de/GrocyFlow/releases/tag/v1.0.0).
Die beiden unveränderlichen 0.6.0-Versionstags bleiben für die noch laufende
Altinstallation und den Rückfall im täglichen Monitoring erhalten. Sie werden
erst nach praktischer Abnahme und separater Entscheidung zur Rückfallvorsorge
entfernt. Der bewegliche offizielle DB-Tag bleibt unverändert; ältere Upgrade-
Referenzen verbleiben in `docker/images.json`. Keine produktiven Credentials
oder Daten gehören in diese Inventare.

Die damalige Release-Pipeline für v0.6.0 baut und veröffentlicht ausschließlich App/Operator 0.6.0,
niemals einen `0.6.0-postgres`-Ableger. Sie prüft Source/main, erfolgreiche finale CI,
unbenutzte Tags, gescannte exportierte Artefakte, anonyme Pulls per Digest und die
Wiederherstellung nach Veröffentlichung. Die GitHub-Environment `release-v0.6.0`
behält ihre bestehenden Schutzregeln. Der Owner hat PR, Merge und Veröffentlichung
nach erfolgreicher regulärer CI freigegeben. Keine eigenständige Produktivänderung.

## Renovate

`renovate.json` begrenzt Node auf `24-bookworm-slim`, Debian auf `13.x-slim` (Trixie),
PostgreSQL auf `18-trixie` und Client-/libpq-Pakete auf 18.x. Exakte PG-Paketversionen
stehen in Dockerfile-ARGs mit Custom-Managern für das signierte PGDG-Repository.
npm-Lockfiles und aktive Actions werden ebenfalls vorgeschlagen.
Historische Workflows, Tests, Dokumentation, Restore-Referenzen und das freigegebene
Imageinventar werden nicht automatisch umgeschrieben. Compose konsumiert den
beweglichen DB-Tag über die env-Datei; dessen Digest wird absichtlich nicht von
Renovate gepinnt. Renovate ändert keinen laufenden Stack.

Kein Automerge und kein Autodeployment. CI validiert die Konfiguration und führt
einen lokalen Lookup-Dry-run ohne Branch-/PR-Erstellung aus. Zur Aktivierung muss
der Owner die Renovate-App für dieses Repository installieren bzw. aktivieren und
`develop` als Ziel bestätigen. Der lokale Dry-run ersetzt diese Aktivierung nicht.

## Security und Reproduzierbarkeit

`security-maintenance.yml` prüft täglich das freigegebene Inventar und wöchentlich
den einmal aufgelösten aktuellen offiziellen PostgreSQL-Tag; beide Modi sind
manuell ausführbar. Eigene App-/Operator-Scannerfehler bleiben blockierend;
offizielle DB-Scans einschließlich Fehlerstatus sind informatives Monitoring.
Vollständige JSON-Funde einschließlich ungefixter CVEs, CycloneDX-SBOMs,
Scanner-/DB-Version und die verwendeten Referenzen werden archiviert.
Das HIGH/CRITICAL-Gate eigener Images bleibt mit `ignore-unfixed` unverändert.
Offizielle DB-Funde blockieren gemäß Owner-Entscheidung nicht pauschal einen
GrocyFlow-Release. CodeQL und npm-Audit werden weiterhin in CI ausgeführt.

PGDG-Schlüssel: Fingerprint `B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8`, über
`signed-by` auf diese Quelle begrenzt. Die eingecheckte öffentliche ASCII-Keydatei
wurde mit `gpg --show-keys --with-colons` geprüft. SHA256:
`0144068502a1eddd2a0280ede10ef607d1ec592ce819940991203941564e8e76`.
Der Schlüssel ist kein Secret. APT prüft signierte Repository-Metadaten und die
darin referenzierten Paketprüfsummen. Kein `trusted=yes`, kein Download beliebiger
unsignierter Debian-Pakete, kein `apt-get upgrade` beim Containerstart.

PGDG-Pins am 18.12.2026: Client 18.7-1.pgdg13+5, libpq5 18.7-1.pgdg13+2,
Client-common 297.pgdg13+1. Der Client ist laut öffentlicher Paketliste
2.150.676 Bytes komprimiert und 11.357 KiB installiert; das ist **keine** Imagegröße.
Der Paketindex ist allein noch keine lokal bestandene Signatur-/Build-Prüfung.
Basis-/Node-Digests und npm-Lock bleiben festgelegt. Transitive OS-Pakete sind noch
nicht vollständig historisch gesnapshottet; diese Rebuild-Grenze bleibt offen.

## Dockhand und manuelle Updates

Standard ist `postgres:18-trixie` ohne Digest-Suffix. Dockhand kann damit den
beweglichen Tag direkt auf Updates prüfen. Die konkret eingesetzte Dockhand-Version
und Einstellung wurden nicht auf TIMBERHOME geprüft.

Automatische Updates bleiben deaktiviert. Eine Meldung ist keine Installation.
Der wöchentliche Workflow liefert zusätzlich einen Tag-Bericht ohne dritten
permanenten Container und ohne produktiven Zugriff.

Jedes Update läuft als: Meldung und Monitoring ansehen → Owner-Aktion → Backup
und bestehendes Runbook → Tag ausdrücklich pullen und Dienst kontrolliert neu
erstellen. Tatsächlichen Digest dokumentieren, Minor-Downgrades vermeiden und
Cluster-/Datenintegrität erhalten. Der Tag bleibt danach für Dockhand beweglich.

## Isolierter Prüfstand

Auf einem Linux/amd64-Docker-Runner vom festgeschriebenen Commit:

```sh
npm ci
npm run check
npm run check:ops
npm run lint
npm test
npm run build
npm run build:reference
npx playwright install --with-deps chromium
export GF_TEST_DATABASE_IMAGE=$(node -p "JSON.parse(require('fs').readFileSync('docker/images.json')).database")
docker pull --platform linux/amd64 "$GF_TEST_DATABASE_IMAGE"
npm run test:postgres
npm run test:e2e
docker build --platform linux/amd64 --build-arg GF_BUILD_COMMIT="$(git rev-parse HEAD)" --label org.opencontainers.image.revision="$(git rev-parse HEAD)" --label org.opencontainers.image.version=0.6.0 -t grocyflow:m5-local .
docker build --platform linux/amd64 --target operator --label org.opencontainers.image.revision="$(git rev-parse HEAD)" --label org.opencontainers.image.version=0.6.0 -t grocyflow:m5-operator-local .
export GF_M5_APP_IMAGE=grocyflow:m5-local
export GF_M5_OPERATOR_IMAGE=grocyflow:m5-operator-local
export GF_M5_DATABASE_IMAGE="$GF_TEST_DATABASE_IMAGE"
export GF_M5_PREVIOUS_DATABASE_IMAGE=$(node -p "JSON.parse(require('fs').readFileSync('docker/images.json')).previousDatabase")
export GF_M5_PREVIOUS_APP_IMAGE=$(node -p "JSON.parse(require('fs').readFileSync('docker/images.json')).previousApp")
export GF_M5_V051_OPERATOR_IMAGE=$(node -p "JSON.parse(require('fs').readFileSync('docker/images.json')).previousOperator")
export GF_M5_LEGACY_OPERATOR_IMAGE=ghcr.io/timberlandre-de/grocyflow:0.4.0-operator@sha256:ad5eb2623bbbfccb4bc36abe2959b50c540c019cb551f4a7e9643792a5a3bf0d
docker pull "$GF_M5_PREVIOUS_DATABASE_IMAGE"
node scripts/verify-v060-images.mjs "$GF_M5_APP_IMAGE" "$GF_M5_OPERATOR_IMAGE" "$GF_M5_DATABASE_IMAGE"
node scripts/test-v060-containers.mjs
npm run test:m5
node scripts/container-smoke.mjs "$GF_M5_APP_IMAGE"
# Requires Trivy 0.77.0, installed by the pinned CI action.
node scripts/security-v060.mjs candidates "$GF_M5_APP_IMAGE" "$GF_M5_OPERATOR_IMAGE" "$GF_M5_DATABASE_IMAGE"
```

Für lokale Kandidaten ist die komprimierte Registry-Größe noch nicht vorhanden.
`verify-v060-images.mjs` erfasst den rohen Docker-Inspect-Speicherwert ohne
Kompressionsannahme. `measure-v060-images.mjs` misst `SizeRootFs` an gestoppten,
markierten Messcontainern und liest die komprimierten Größen veröffentlichter
Registry-Manifeste. Unveröffentlichte Kandidaten erhalten keinen erfundenen
Registry-Kompressionswert.
M5 erfasst App-/DB-Start bis Health und Docker-RSS/CPU-Snapshots, zusätzlich zu
den bestehenden Restore- und Scanner-Performanceberichten. Das sind isolierte
Testmessungen, keine NAS-/Smartphone-Abnahme.

Der gepaarte Linux-Vergleich `node scripts/compare-v060-postgres.mjs` führt die
vollständige vorhandene PG-/HTTP-/Browser-Suite erst mit dem v0.5.1-DB-Digest,
dann mit dem offiziellen Kandidaten aus. Eigene frische Volumes, gleiche
Anwendungsquellen/Node-Laufzeit und unveränderte Schwellen; Bericht
`test-results/v060-postgres-comparison.json`. Ein einzelnes Messpaar ist keine
statistische Last- oder Hardwareabnahme.

Renovate 45.41.4 lädt für `deb` nur `Packages.gz`; Debian Security bietet hier
jedoch ausschließlich `Packages.xz`. Für glibc/zstd verwenden die Custom-Datasources
deshalb die offiziellen Debian-Security-Poolverzeichnisse, gefiltert auf
`deb13u*` und amd64. Die tatsächliche Installierbarkeit und signierte APT-Prüfung
bleiben Build-Gates. Keine externe Mirror-/Archiv-Infrastruktur.
Siehe [Debian-Index](https://deb.debian.org/debian-security/dists/trixie-security/main/binary-amd64/)
und [Renovate-Datasource](https://github.com/renovatebot/renovate/blob/45.41.4/lib/modules/datasource/deb/packages.ts).

Der lesende Linux-Dry-run nutzt
`RENOVATE_X_DOCKER_HUB_TAGS_DISABLE=1`, um die normale Registry-API statt des
anonym auf zehn Seiten begrenzten Hub-Tag-API zu verwenden; keine zusätzlichen
Credentials und keine Cross-Origin-Ausnahme. Diese experimentelle Option ist
für die gepinnte Renovate-Version erneut zu prüfen, bevor eine spätere externe
Instanz aktiviert wird. [Upstream-Dokumentation](https://docs.renovatebot.com/self-hosted-experimental/#renovate_x_docker_hub_tags_disable).
`verify-renovate-lookup.mjs` prüft strukturierte Logs auf Warnungen/Lookup-Ausfälle
und auf Abdeckung der aktiven Image-/Paketpins; Exit 0 allein ist kein vollständiger
Lookup-Nachweis. Nicht separat versionierte APT-Basispakete und variable Referenzen
werden vom Dockerfile-Manager übersprungen; die expliziten Paketpins werden über
Custom-Manager geprüft. `ubuntu-latest` ist eine unveränderte Runner-Auswahl.

## Prüfregeln ab v1.0.1

`node scripts/security-v060.mjs approved` prüft das freigegebene Inventar,
`tag` den aufgelösten PostgreSQL-Digest und `candidates` die explizit übergebenen
Images. Die optionale Tag-Angabe vor einem Digest entfällt nur beim Scanneraufruf.
Der Digest bleibt verbindlich. Kandidaten werden nie automatisch ins Inventar aufgenommen.

| Ausgabe | Umfang                                                                                     | Entscheidung für eigene Images               |
| ------- | ------------------------------------------------------------------------------------------ | -------------------------------------------- |
| all     | JSON, alle Klassen einschließlich UNKNOWN und ungefixter CVEs, Secrets ohne Match und Code | Secret blockiert unabhängig von der Klasse   |
| sbom    | CycloneDX mit vollständigem Paketbestand und Schwachstellen                                | fehlendes oder unlesbares Inventar blockiert |
| gate    | HIGH und CRITICAL, nur behebbare CVEs, Secret-Scanner aktiv                                | Fundcode 42 mit passendem Bericht blockiert  |

Unerwartete Exitcodes, Abbruch, fehlende Version, defekte oder widersprüchliche
Ergebnisse sind technische Fehler. Bei App und Operator sperren sie den Lauf.
Für das offizielle PostgreSQL bleiben die Sicherheitsbefunde und Scanfehler
informativ. Funktionale Datenbank-, Integritäts- und Startprüfungen bleiben verpflichtend.
Der Prozess bewertet alle Images. Die Step Summary zeigt pro Modus die Klassen,
Secret-Anzahl und den Grund. Die Dateien unter `test-results/security` sind
über die Reihenfolge in `inventory.json` zugeordnet. Bei Fehlern zuerst
`*-status.json` und `scanner-version.txt` prüfen. Keine Rohmeldungen mit
Geheimnissen in öffentliche Protokolle übernehmen.

### Temporärer Override für den Operator (#84)

`node-pg-migrate@9.0.1` verlangt `glob ~14.0.0`. Am 01.01.2027 gab es weder
einen neueren stabilen Treiber noch ein korrigiertes 14.x-Paket. Deshalb gilt
`glob 15.0.14` exakt unter `overrides.node-pg-migrate`. Den statischen Import
benötigt der Operator auch beim Start für Backup und Restore. Die Migration
verwendet das feste SQL-Verzeichnis und den readdir-Zweig. Der [Major-Wechsel](https://github.com/isaacs/node-glob/blob/v15.0.14/changelog.md)
entfernt Stream-APIs und ändert Iteratoren und Path-Objekte. Diese APIs
verwendet der Runner im geprüften Pfad nicht.

Beim nächsten Treiberupdate den Upstream-Bereich erneut prüfen. Sobald die
reguläre Auflösung korrigierte Pakete liefert, nur diesen Override entfernen,
Lockdatei aktualisieren und mit `npm ci`, `npm ls --all`, Image-Inspektion,
Trivy-Vergleich, Migration und Recovery erneut validieren. Die vorhandene
runed-Regel bleibt unabhängig davon bestehen. Für die versionsübergreifende
Probe `GF_M5_V100_OPERATOR_IMAGE` auf den in der CI fixierten öffentlichen
1.0.0-Operator-Digest setzen und `npm run test:m5` in der isolierten Testumgebung
ausführen. Nur synthetische Daten verwenden.
