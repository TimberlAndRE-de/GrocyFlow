# Container-Wartung ab 0.6.0

## Inventare und freigegebene Digests

`docker/images.json` führt den offiziellen DB-Kandidaten und die unveränderten
v0.5.1-Referenzen für Upgrade-Tests. `candidateStatus: rejected-security` sperrt
die technische Abnahme; der Owner behält den offiziellen Pfad bei und wartet auf
einen korrigierten offiziellen Digest. Der am 18.12.2026 beobachtete AMD64-Digest ist
`sha256:7b85bf2b98fb1381966cd4ac59b82ac3a23280a76550c77be7e446a20a816394`;
der damalige Multiarch-Index lautet
`sha256:768da55bc59463b98ff61568830df30af8bd092a37cd58b96de65ce3ceb8b2a1`.
Eine spätere Renovate-Digeständerung muss neue Evidence erzeugen; historische
Beobachtungswerte sind kein Beleg für den neuen Digest.

`docker/approved-images.json` enthält ausschließlich bereits freigegebene
unveränderliche Images. Es beginnt mit v0.5.1 und wird nach technischer Freigabe
eines neuen Releases bzw. unabhängigen DB-Updates durch einen überprüften PR
aktualisiert. Vorherige Upgrade-Referenzen bleiben erhalten. Keine produktiven
Credentials oder Daten gehören in diese Inventare.

Die Release-Pipeline baut und veröffentlicht ausschließlich App/Operator 0.6.0,
niemals einen `0.6.0-postgres`-Ableger. Sie prüft Source/main, erfolgreiche finale CI,
unbenutzte Tags, gescannte exportierte Artefakte, anonyme Pulls per Digest und die
Wiederherstellung nach Veröffentlichung. Die GitHub-Environment `release-v0.6.0`
muss vor einer späteren Veröffentlichung vom Owner mit erforderlichen Reviewern
geschützt werden. Gegenwärtig sind weder Tag-Erstellung noch Publishing freigegeben.

## Renovate

`renovate.json` begrenzt Node auf `24-bookworm-slim`, Debian auf `13.x-slim` (Trixie),
PostgreSQL auf `18-trixie` und Client-/libpq-Pakete auf 18.x. Exakte PG-Paketversionen
stehen in Dockerfile-ARGs mit Custom-Managern für das signierte PGDG-Repository.
npm-Lockfiles und aktive Actions werden ebenfalls vorgeschlagen.
Historische Workflows, Tests, Dokumentation, Restore-Referenzen und das freigegebene
Imageinventar werden nicht automatisch umgeschrieben. Compose konsumiert den
manuell freigegebenen DB-Digest über die env-Datei; Renovate ändert keinen laufenden Stack.

Kein Automerge und kein Autodeployment. CI validiert die Konfiguration und führt
einen lokalen Lookup-Dry-run ohne Branch-/PR-Erstellung aus. Zur Aktivierung muss
der Owner die Renovate-App für dieses Repository installieren bzw. aktivieren und
`develop` als Ziel bestätigen. Der lokale Dry-run ersetzt diese Aktivierung nicht.

## Security und Reproduzierbarkeit

`security-maintenance.yml` prüft täglich das freigegebene Inventar und wöchentlich
den einmal aufgelösten aktuellen offiziellen PostgreSQL-Tag; beide Modi sind
manuell ausführbar. Scanner-/Registryfehler machen den Workflow rot.
Vollständige JSON-Funde einschließlich ungefixter CVEs, CycloneDX-SBOMs,
Scanner-/DB-Version und die verwendeten Referenzen werden archiviert.
Das HIGH/CRITICAL-Gate bleibt mit `ignore-unfixed` unverändert. Es gibt keine
neuen Ausnahmen. CodeQL und npm-Audit werden weiterhin in CI ausgeführt.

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

Bevorzugt bleibt `postgres:18-trixie@sha256:…` installiert. Der bewegliche Tag wird
beobachtet, ohne den laufenden Digest zu verändern. Dockhand dokumentiert eine
Korrektur für Tag-plus-Digest-Erkennung in 1.0.54 und eine konfigurierbare Meldung
ab 1.0.55 (`dockhand.pin.report`). Quellen: [Bug #1755](https://github.com/Finsys/dockhand/issues/1755),
[Option #1780](https://github.com/Finsys/dockhand/issues/1780).
Die auf TIMBERHOME eingesetzte Version und Einstellung sind nicht geprüft.

Owner-Prüfung: installierte Dockhand-Version notieren, automatische Updates
deaktiviert lassen, Digestmeldungen einschalten, bekannten älteren Test-Digest
gegen den aktuellen Tag auf entbehrlichem Teststack prüfen. Kein Produktionsstack
als Versuch. Dockhand darf den Pin nicht selbst ersetzen. Falls seine Version
keine passende Meldung zeigt, liefert der wöchentliche Workflow den separaten
Tag-Bericht ohne dritten permanenten Container.

Jedes Update läuft als: Meldung → Kandidat einmal auflösen → unveränderlichen
Digest scannen und Paket-/Minor-/Cluster-/Recovery-Gates prüfen → Owner-Freigabe →
Backup und geprüftes Runbook → genau diesen Digest manuell installieren.
Nach erfolgreichem Update den Minor-Mindeststand und das freigegebene Inventar
erhöhen. Nie den beweglichen Tag nach der Prüfung ungeprüft erneut auswählen.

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
