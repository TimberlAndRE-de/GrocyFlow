# TIMBERHOME test deployments

**Standalone M5 supersedes the earlier parallel test-stack proposal.** The owner
will manually replace the existing stack after acceptance, preserving URL/8102.
Use [the two-service Compose](../compose.m5.yaml), [non-secret environment example](../.env.m5.example)
and [complete deployment/backup/restore/RC3 rollback runbook](standalone-m5.md).
The agent does not deploy, publish images or import inventory. Grocy remains untouched.

Standalone M4 is an isolated review milestone, not a TIMBERHOME deployment. See [configuration and M5 gates](standalone-m4.md). Existing RC3 Compose files and the running installation remain unchanged; do not use them to perform a standalone cutover.

Current candidate: **0.3.0-rc.2**. Use the [digest-pinned Dockhand Compose](../compose.v0.3.0-rc.2.yaml) and [current delivery/recovery requirements](v0.3.0-rc.2.md). Stop the old writer before starting exactly one new server; RC1 list/metadata/exclusivity settings remain required and unchanged. No household installation was changed by this task. Earlier deployment records below remain historical.

## Original 0.1.0-rc.1 preparation

Dies bereitet den Testbetrieb vor. GrocyFlow wird hier nicht auf TIMBERHOME gestartet. Keine Produktionsfreigabe, kein Merge, kein offizieller Release v0.1.0 und kein `latest`-Tag.

## Praktisch bestätigte Netzwerkvoraussetzungen

Vom Betreiber auf TIMBERHOME erfolgreich geprüft und am 11.12.2026 für diese Vorbereitung mitgeteilt; keine von Codex erneut durchgeführten Host-Prüfungen:

| Prüfung                     | Bestätigtes Ergebnis         |
| --------------------------- | ---------------------------- |
| Bestehender Grocy-Container | `Grocy`, Grocy 4.7.1         |
| Vorhandenes Docker-Netzwerk | `grocy_default`              |
| Interne Grocy-Adresse       | `http://grocy:80` erreichbar |
| Anfrage ohne API-Key        | HTTP 401 wie erwartet        |
| Host-Port                   | 8102 frei                    |

TLS/Reverse-Proxy, echte GrocyFlow-Buchungen, Bilder und physische Scanner/PWA-Geräte sind dadurch noch nicht abgenommen. Die [vollständige Abnahme](timberhome-acceptance.md) bleibt erforderlich.

## Veröffentlichung und Herkunft

Veröffentlicht am 11.12.2026 nach erfolgreicher CI und erneutem Kandidaten-Scan:

| Nachweis                    | Wert                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Image-Tag                   | `ghcr.io/timberlandre-de/grocyflow:0.1.0-rc.1`                                                                         |
| Registry-Digest             | `sha256:da546c547dbad8ea6d1305b341420ed7445bd019830d91ea68a1f9092b685c09`                                              |
| Quell-Commit / OCI-Revision | `3c29b852d615cd151e695dab6d8bf29fa92e3b08`                                                                             |
| Plattform                   | `linux/amd64`, einzelnes Image-Manifest                                                                                |
| Quell-CI                    | [CI #8 erfolgreich](https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/48748369185)                             |
| Publishing                  | [Manueller Publishing-Lauf #1 erfolgreich](https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/48748782034)      |
| Sichtbarkeit                | Öffentlicher, anonymer Manifest-/Konfigurationsabruf in Actions und lokal bestätigt; keine GHCR-Anmeldung erforderlich |

`compose.timberhome.yaml` pinnt den RC-Tag zusätzlich auf diesen Digest. Spätere Änderungen eines Registry-Tags ändern damit nicht das installierte Image. Der Image-Quell-Commit ist der beim Publishing geprüfte PR-Head; die anschließende Dokumentation des Ergebnisses und das Digest-Pinning erfordern keinen Image-Neubau.

Auch ein vollständiger `docker pull` mit separater Docker-Konfiguration ohne GHCR-Zugangsdaten ist lokal erfolgreich durchgelaufen. Der heruntergeladene Digest stimmt überein. Anschließend bestand das veröffentlichte Image den Container-Smoke-Test (Nicht-Root, read-only, Login, Cookie-Flags, geschützte APIs/Bilder, CSRF und Logout). Auf TIMBERHOME wurde dabei nichts gestartet.

- Einziger Image-Tag: `ghcr.io/timberlandre-de/grocyflow:0.1.0-rc.1`.
- Einzige Plattform: `linux/amd64`.
- Workflow: `.github/workflows/publish-test-image.yml`, bewusst manuell ausgelöst.
- Der Workflow akzeptiert nur den exakten Head des offenen Draft-PR #7 gegen `develop` und verlangt die erfolgreiche neueste PR-CI desselben Commits, einschließlich `test`, `container` und `codeql`.
- Er baut das Image ohne Push, prüft Plattform und Container-Laufzeit, scannt es mit Trivy und überträgt das geprüfte Image als SHA256-geprüftes Docker-Archiv an den Publishing-Job. Dieser lädt es ohne Neubau und pusht nur den RC-Tag. Vorhandene RC-Tags werden nicht überschrieben; keine automatischen Schreib-Retries.
- Nur der Publishing-Job erhält `packages: write`. Er nutzt das automatische kurzlebige GitHub-Workflow-Token, keine Grocy-Zugangsdaten, keine lokale `.env` und keinen persönlichen PAT.
- OCI-Labels dokumentieren Repository, Quell-Commit und RC-Version. Der Workflow protokolliert den veröffentlichten Registry-Digest in seiner Zusammenfassung.

### Manueller Start ohne Merge nach main

GitHub verlangt für `workflow_dispatch`, dass die Workflow-Datei bereits im Default-Branch vorhanden ist. Deshalb gibt es für die erste Veröffentlichung aus PR #7 zusätzlich genau eine manuelle Startmarkierung:

```sh
# Erst nach vollständig erfolgreicher PR-CI für genau diesen Commit:
git tag test-image/0.1.0-rc.1 <geprüfter-PR-Head-Commit>
git push origin refs/tags/test-image/0.1.0-rc.1
```

Diese Git-Markierung startet den Workflow; sie ist weder ein offizieller Versions-Tag `v0.1.0` noch ein GitHub Release. Keine Änderung des Default-Branchs erforderlich. Sobald der Workflow später regulär im Default-Branch verfügbar ist, kann alternativ „Actions → Publish test image (GHCR) → Run workflow“ mit dem geprüften PR-Branch verwendet werden. Die Schutzprüfungen gelten für beide Wege. Nach erfolgreicher Veröffentlichung den gleichen RC nicht neu bauen/überschreiben, sondern für Änderungen eine neue RC-Version vorbereiten.

Quellen: [GitHub: manueller Workflow-Start](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow), [GHCR-Zugriff und Sichtbarkeit](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility).

## GHCR-Sichtbarkeit und anonymer Abruf

Ein öffentliches GitHub-Repository garantiert nicht automatisch eine öffentliche GHCR-Paketsichtbarkeit. Die anonyme Prüfung verwendet ausschließlich ein anonym ausgestelltes Registry-Token, keine Docker-Anmeldung und kein GitHub-Benutzer-Token. Sie prüft Manifest-Digest und Plattform.

Falls das neue Paket zunächst privat ist, muss der Repository-/Paketbesitzer einmalig in GitHub **Profil → Packages → grocyflow → Package settings → Change visibility → Public** wählen und die Änderung bestätigen. Bei getrennten Paketberechtigungen außerdem den Repository-Zugriff für `TimberlAndRE-de/GrocyFlow` prüfen. Danach ohne erneutes Publishing testen:

```sh
node scripts/inspect-public-image.mjs
```

Alternativ auf einem Rechner ohne GHCR-Anmeldung oder mit leerer Docker-Konfiguration `docker pull ghcr.io/timberlandre-de/grocyflow:0.1.0-rc.1` ausführen. Die bestehende persönliche Docker-Anmeldung nicht mit `docker logout` verändern. Der Workflow meldet einen fehlgeschlagenen anonymen Test ausdrücklich in seiner Zusammenfassung; ein erfolgreicher Push allein bestätigt keine öffentliche Lesbarkeit.

## Dockhand und lokale .env

In Dockhand einen neuen Stack für GrocyFlow anlegen und den vollständigen Inhalt von [`compose.timberhome.yaml`](../compose.timberhome.yaml) verwenden. Kein lokaler Build und keine Grocy-Neuanlage nötig. Die Datei erwartet eine lokale `.env` im selben Stack-Verzeichnis, aus Sicht des Docker-Compose-Prozesses. Bei einem entfernten Dockhand-Agenten muss die Datei dort lokal verfügbar sein. Keine Zugangsdaten ins Git-Repository, in die Compose-Datei oder in GitHub-Actions-Secrets eintragen; auch keine Übernahme in Dockhands separate Secret-Datenbank für diesen Aufbau.

Die drei erforderlichen Zugangswerte ausschließlich in dieser lokalen `.env` hinterlegen:

```dotenv
GROCY_API_KEY=<bestehender-Grocy-API-Key>
GROCYFLOW_PASSWORD=<gemeinsames-starkes-Zugangspasswort>
GROCYFLOW_SESSION_SECRET=<zufälliges-Secret-mit-mindestens-32-Zeichen>
```

Ein Secret lässt sich lokal beispielsweise mit `openssl rand -hex 48` erzeugen. `.env` nur für den ausführenden lokalen Benutzer lesbar machen. Keine Ausgabe von `docker compose config` mit produktiven Zugangswerten protokollieren; zur Prüfung `--quiet` verwenden.

Die folgenden Nicht-Geheimnisse sind in der TIMBERHOME-Compose-Datei fest gesetzt und müssen dort nicht aus `.env` interpoliert werden:

```dotenv
GROCY_URL=http://grocy:80
ORIGIN=https://grocyflow.timberserver.synology.me
```

Bei Wiederverwendung von `.env.example` können diese Werte und `GROCY_DOCKER_NETWORK=grocy_default` zusätzlich in `.env` stehen; im Dockhand-Deployment haben die festen Compose-Werte Vorrang.

Stack zunächst speichern und Image ziehen. Container nur durch eine bewusste Start-/Deploy-Aktion starten. `restart: 'no'` bedeutet kein automatischer Wiederanlauf nach Fehlern oder Host-Neustart. Zusätzliche Dockhand-Autostart-/Update-Automatik für diesen Stack nicht aktivieren. Nur eine Replik betreiben.

Entsprechende manuelle CLI-Schritte im Stack-Verzeichnis:

```sh
docker compose -f compose.timberhome.yaml config --quiet
docker compose -f compose.timberhome.yaml pull
# Erst beim bewusst gewählten Testbeginn:
docker compose -f compose.timberhome.yaml up -d --no-build
# Testbetrieb beenden:
docker compose -f compose.timberhome.yaml stop
```

## Reverse-Proxy und erste Anmeldung

Den HTTPS-Reverse-Proxy für `grocyflow.timberserver.synology.me` auf `http://127.0.0.1:8102` auf TIMBERHOME richten. Gültiges Zertifikat verwenden. Der Port bleibt nur an Loopback gebunden. Falls der Reverse-Proxy selbst in einem anderen Container läuft, ist dessen `127.0.0.1` nicht der TIMBERHOME-Host; die hier vorgegebene Host-Anbindung muss dazu passend hergestellt werden, ohne den Port ungeschützt ins LAN zu öffnen.

Erst nach Prüfung des Proxy-Ziels `https://grocyflow.timberserver.synology.me` öffnen und mit dem lokalen Haushaltspasswort anmelden. `Secure`-Cookies nicht abschwächen. Erst isolierte Testprodukte verwenden; bei unklaren Buchungsantworten vor einem weiteren Scan in Grocy nachsehen. Keine automatischen Wiederholungen und keine automatische Bereinigung bestehender Grocy-Daten.

## v0.3.0 safety gate (2026-12-12)

Implementation is blocked before feature changes because the supported Grocy 4.7.1 writes do not protect the required shared-list operations from silent concurrent native edits. See the [source evidence, fault models, unblocking criteria and future acceptance checklist](v0.3.0-blocker.md). Existing v0.2 behavior, timeout logging fix and deployments are preserved; no 0.3 image is published.

## v0.3.0 upgrade requirements

Do not change the running installation during development. For later manual acceptance, back up Grocy and `.env`, stop RC1 and ensure no other active GrocyFlow process remains. Grocy must be the exclusive persistent backend: all household mutations through one GrocyFlow server; no native UI/API/integration/background business writes. Disable the API user's native automatic shopping-list additions. Identify an existing native shopping-list ID, preserving its entries. Add to the **local** `.env`:

```dotenv
GROCYFLOW_EXCLUSIVE_WRITER=true
GROCYFLOW_SHOPPING_LIST_ID=<verified existing list ID>
GROCYFLOW_METADATA_SECRET=<stable independent random secret, at least 32 characters>
```

Keep the original `GROCY_URL`, API key, password, session secret, HTTPS `ORIGIN`, `LOG_LEVEL` and timezone. The metadata secret must survive restarts/upgrades and be backed up with Grocy; do not reuse the session secret. Missing v3 setup blocks writes. The first valid mutation provisions only the namespaced native userfield. No stock migration occurs. Retain external `grocy_default`, loopback `127.0.0.1:8102:3000`, `restart: 'no'`, read-only filesystem and non-root container. The approved TIMBERHOME origin remains `https://grocyflow.timberserver.synology.me`.

Use the new digest-pinned RC Compose only after publication has passed all gates. Never run old and new servers concurrently against one backend. Read [quiesced recovery](v0.3.0.md) before acceptance. A write block is a maintenance signal, not permission to click again or bypass metadata. Do not run repair/archive against an active server. Rollback after v3 writes requires restoring a mutually consistent backend/config backup or explicit operator reconciliation; simply launching an old writer against v3-managed data is unsafe.

## RC2 upgrade and rollback

Use [compose.v0.3.0-rc.2.yaml](../compose.v0.3.0-rc.2.yaml) only after successful gated publication and digest verification. No local build. Network, localhost8102 binding, HTTPS origin, manual restart policy and hardening remain unchanged. Preserve RC1 metadata secret, session secret, native shopping-list ID, Grocy data and exclusive-writer contract; **no secret rotation, journal migration or database migration**. Optional new `.env` setting `GROCYFLOW_PRODUCT_DIAGNOSTICS=false` defaults off even when omitted. [RC2 delivery and diagnostic/privacy details](v0.3.0-rc.2.md).

Stop RC1 before starting RC2; never overlap writers. Back up backend plus .env and resolve pending operations first. Rollback requires stopping RC2 and checking pending intents and any new native product/type/conversion/demand changes; never bypass unknown commits with an old server. Restore a consistent backend/config snapshot or explicitly verify the resulting native state for RC1 before resuming. Old RC1 image tags and pinned Compose files remain untouched. No installation was performed by this task.

## v0.3.0-rc.3 reliability update

See [RC3 architecture, precision incident, compact durable protocol, signed row migration, verification, limitations and operator acceptance](v0.3.0-rc.3.md). Earlier release reports and exclusive-writer blocker evidence remain historical records. RC3 keeps the existing secrets/configuration and sole-writer contract; migration of owned shopping metadata is forward-only, so image-only RC2 rollback is unsupported.

### Published RC3 deployment

Use [the digest-pinned RC3 Compose](../compose.v0.3.0-rc.3.yaml), source `d12e1414626ce9970150abe7e9f07753c889eff0`, image digest `sha256:5e7f742df681b7eeb8a44189ebe4f7ca4ab224d8e33957447e6d24c21bdc6302`. Anonymous pull and downloaded-image runtime smoke succeeded; no GHCR login or visibility change is required. Update the existing Dockhand stack after stopping its old service; do not create an overlapping second writer. The earlier first-install userfield-provisioning description is historical: RC3 writes signed atomic notes and migrates legacy owned rows on first valid mutation, preserving their userfields. No new environment variable, secret rotation, stock migration, extra database or Grocy patch.

Preserve the existing local values; placeholders below are documentation, not replacement credentials:

```dotenv
GROCY_URL=http://grocy:80
GROCY_API_KEY=<unchanged local value>
GROCYFLOW_PASSWORD=<unchanged local value>
GROCYFLOW_SESSION_SECRET=<unchanged local value>
GROCYFLOW_METADATA_SECRET=<unchanged stable independent value>
GROCYFLOW_SHOPPING_LIST_ID=<unchanged native list ID>
GROCYFLOW_EXCLUSIVE_WRITER=true
ORIGIN=https://grocyflow.timberserver.synology.me
GROCYFLOW_TIMEZONE=Europe/Berlin
LOG_LEVEL=info
GROCYFLOW_PRODUCT_DIAGNOSTICS=false
```

1. Stop the old service, quiesce backend requests, back up Grocy plus .env/secrets and inspect/resolve pending operations using the documented stopped maintenance procedure. Upgrading does not automatically clear the RC2 incident. Do not repair/archive while a server is running.
2. Save the RC3 Compose and retain the same .env and existing Compose/Dockhand project. Pull explicitly: `docker compose --env-file .env -f compose.v0.3.0-rc.3.yaml pull`. Optional stopped read-only audit: `docker compose --env-file .env -f compose.v0.3.0-rc.3.yaml run --rm --no-deps grocyflow node scripts/recover-operation.mjs --audit`. Export plans only to a protected explicit mount; the container tmpfs is transient.
3. Only after a clean audit and verified state, start exactly one updated service manually in Dockhand (or explicitly `docker compose --env-file .env -f compose.v0.3.0-rc.3.yaml up -d`). Keep external grocy_default,127.0.0.1:8102:3000, approved HTTPS ORIGIN and restart:no.
4. Perform [RC3 household acceptance](v0.3.0-rc.3.md#deployment-and-manual-timberhome-acceptance), measure NAS latency and retain open issues/draft status. Forward-only shopping metadata means an image-only RC2 rollback is unsupported; restore a matching backend/config backup under maintenance and reconcile later bookings.

These are operator instructions only; no commands were executed on TIMBERHOME.
