# GrocyFlow Standalone

Vorschau v1.0.0 unter lokaler Pr?fung ? [Installation und Recovery](docs/deployment-v1.0.0.md) ? [Gate-Matrix](docs/v1.0.0-m6-review.md). Die Produktionsfreigabe bleibt bei v0.6.0.

Infrastrukturrelease 0.6.0:
[Implementierungsbericht](docs/v0.6.0-review.md),
[Container-ADR](docs/adr-container-maintenance.md) und
[manuelles Upgrade-Runbook](docs/deployment-v0.6.0.md).
Offizielles `postgres:18-trixie` als beweglicher Tag für Dockhand; keine eigenen
DB-Images mehr. Eigene App-/Operator-Security-Gates bleiben blockierend,
offizielle DB-Scans dienen dem Monitoring. Keine automatische Produktivumstellung.
Vollständige [Compose-Datei](compose.production.yaml) und [.env-Vorlage](.env.production.example).

Previous release: [v0.5.1 report](docs/v0.5.1-review.md) and
[schema-5 update/acceptance guide](docs/deployment-v0.5.1.md).
The owner authorizes v0.5.1 publication; production deployment remains separate.
The [security amendment](docs/security-v0.5.1-postgres.md) prepares a patched
PostgreSQL 18 image alongside app/operator, with a controlled existing-cluster
image switch and unchanged data directory, roles and secrets.

The owner approved the v0.5.0 release after technical review of PR #59. Its permanent
product principle is **“Im Hintergrund intelligent. Im Vordergrund einfach.”**
See the [architecture plan](docs/v0.5.0-plan.md),
[implementation and verification report](docs/v0.5.0-review.md),
[complete catalog](docs/catalog-v0.5.0-review.md),
[catalog optimization](docs/catalog-v0.5.0-optimization.md),
[upgrade instructions](docs/deployment-v0.5.0.md) and the independent German
[backup/restore runbook](docs/disaster-recovery.md). Production changes and private
household initialization remain separate owner actions. Published image digests
and source metadata are recorded in the [v0.5.0 release](https://github.com/TimberlAndRE-de/GrocyFlow/releases/tag/v0.5.0).

Official standalone release: PostgreSQL 18 is the persistent backend.
Use [production Dockhand Compose](compose.production.yaml),
[the environment template](.env.production.example) and
[the complete installation/backup/rollback guide](docs/deployment-v0.4.0.md).
Reviewed M0–M5 functionality includes continuous checkout scanning and shared
stock/shopping. The following milestone notes are historical. The owner performs
deployment and phone/NAS acceptance; private inventory bootstrap remains separate.

> M5 prepares [two-service deployment, coordinated 23:30 backups, verified restore
> and owner acceptance](docs/standalone-m5.md). Use [Dockhand Compose](compose.m5.yaml)
> with the [non-secret environment example](.env.m5.example). PostgreSQL 18 is the
> standalone source of truth. [Validation and limitations](docs/standalone-m5-validation.md)
> distinguish local synthetic evidence from pending NAS/phone acceptance.
> M0/M1 → M2 → M3 → M4 → M5 remain unmerged drafts. The owner performs direct
> replacement after archival; no parallel TIMBERHOME stack is required. No image
> publishing, agent deployment or inventory bootstrap is authorized. The earlier
> milestone and Grocy-backed instructions below are historical reference material.

> Standalone M4 integrates [direct OFF, private durable images and continuous checkout](docs/standalone-m4.md) on reviewed M3. The default build is standalone; `build:reference` preserves RC3 regression behavior. M0/M1 → M2 → M3 → M4 remain unmerged drafts. No production deployment or inventory bootstrap is authorized.

> Standalone M3 adds [independent types, minimum stock and shared shopping](docs/standalone-m3.md)
> on the reviewed M2 descendant branch. PRs #32/#33 remain unmerged dependencies.
> The existing RC3 frontend/routes are retained; no standalone deployment is authorized.

> Standalone M2 now adds the [atomic inventory engine](docs/standalone-m2.md),
> descending from the unmerged M0/M1 PR #32. Existing RC3 routes remain unchanged;
> this is not a production deployment or authorization for later milestones.

> The **v0.4.0 Standalone M0/M1 foundation** is documented in the
> [foundation contract and development instructions](docs/adr-standalone-foundation.md).
> The existing RC3 runtime and deployment instructions below are retained for
> regression testing; they are not a standalone deployment. Do not use production
> Grocy credentials or data on this branch.

Mobile Oberfläche für Grocy: Bestand ansehen, per Barcode einlagern und direkt verbrauchen. Deutsche Oberfläche mit hellem und dunklem Farbschema; installierbare PWA für Android, iOS und Desktop. Grocy ist die einzige persistente Datenquelle.

Current test candidate: [v0.3 delivery, digest and verified tests](docs/v0.3.0-rc.3.md). Package purchases, native product types/minimums and shared shopping require [exclusive writer ownership](docs/adr-exclusive-grocy-backend.md), one active server and the existing RC1 metadata/list settings (unchanged for RC3). [Dockhand Compose](compose.v0.3.0-rc.3.yaml).

## Entwicklung

Node.js 24 LTS und npm verwenden:

```sh
npm ci
cp .env.example .env
# .env mit Grocy-Adresse, API-Schlüssel, Zugangspasswort und Session-Secret ausfüllen
npm run dev -- --host 127.0.0.1
```

Für die Anmeldung und Kamera einen lokalen HTTPS-Reverse-Proxy einsetzen. `Secure`-Cookies werden auch in der Entwicklung nicht abgeschwächt. Die Browser-Testumgebung nutzt ausschließlich Loopback und Testdaten; Chromium unterstützt sichere Cookies auf `localhost`.

```sh
npm run check
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Die Tests benötigen keine echte Grocy-Instanz und verändern TIMBERHOME nicht. Sie starten für die Browserprüfung einen eigenen API-Testserver auf Loopback-Port 4174 und die gebaute Anwendung auf 4173. [Testbericht und Grenzen](docs/testing.md), [Review](docs/implementation-review.md), [TIMBERHOME-Abnahme](docs/timberhome-acceptance.md).

## Docker Compose

1. `.env.example` nach `.env` kopieren. `GROCY_URL=http://grocy:80` bezeichnet den internen Grocy-Dienst; bei anderem Dienstnamen anpassen.
2. `GROCY_API_KEY`, `GROCYFLOW_PASSWORD` und ein zufälliges `GROCYFLOW_SESSION_SECRET` mit mindestens 32 Zeichen setzen. Beispiel zur lokalen Erzeugung: `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`.
3. `ORIGIN` auf die exakte externe HTTPS-Adresse ohne Pfad und `GROCY_DOCKER_NETWORK` auf das vorhandene Grocy-Netzwerk setzen.
4. `docker compose build` und `docker compose up -d` ausführen. Der Build zielt auf AMD64. Der Host-Port ist ausschließlich `127.0.0.1:8102`; ein HTTPS-Reverse-Proxy auf demselben Host leitet dorthin weiter.

Ein Reverse-Proxy im Container kann stattdessen über ein bewusst konfiguriertes gemeinsames Netzwerk den internen Port 3000 erreichen. Host-Port nicht öffentlich freigeben. Die Anwendung verlangt auch bei direktem Zugriff ein Passwort. Keine ungeprüften Forwarded-Header konfigurieren. Standardmäßig zählt der Login-Schutz anhand der direkten Gegenstelle; hinter einem Proxy teilen sich Geräte damit ein Fehlversuchsfenster.

Der Container läuft als `node`, mit schreibgeschütztem Dateisystem und ohne zusätzliche Linux-Capabilities. Grocy muss die erforderlichen Produkt-, Barcode-, Umrechnungs-, Datei- und Bestandsrechte erlauben. Keine Datenbank und kein Volume für Anwendungsdaten erforderlich. Nur **einen Node-Prozess / eine Replik** betreiben: Anmeldebegrenzung und Einmal-Token gelten pro Prozess; signierte Vorgangsprotokolle und Einkaufsmetadaten bleiben dauerhaft in Grocy erhalten. Unklare Schreibvorgänge werden nie automatisch wiederholt.

## Bedienung

- Bestand: alphabetische Suche, Bilder aus Grocy, Mengen und MHD; Produkt aufklappen für Chargen und Lagerorte.
- Grünes Plus: Barcode scannen oder eingeben. Bekanntes Produkt öffnet den Einlagerungsdialog; unbekanntes Produkt bietet Vorschläge aus Grocy / Open Food Facts und manuelle Anlage. Produktanlage und Einlagerung sind getrennte bestätigte Schritte.
- Rotes Minus oberhalb des Plus: genau eine Barcode-Menge sofort verbrauchen. Scanner und Kamera stoppen vor der Buchung. Grocy übernimmt FEFO über Lagerorte hinweg.
- MHD leer lassen für „Ohne MHD“, oder `TTMMJJ` / `JJJJ-MM-TT` eingeben. Ohne MHD wird ausdrücklich `2999-12-31` gebucht.
- Umrechnung ausschließlich anhand exakter Barcode-Einheit und -Menge sowie direkter Grocy-Faktoren. Fehlende / widersprüchliche Umrechnungen müssen in Grocy geklärt werden.

Android/Chrome: Browsermenü → App installieren. iOS/Safari: Teilen → Zum Home-Bildschirm. Desktop: Installationsoption des Browsers. HTTPS und Kamerafreigabe sind erforderlich. Offline erscheint eine Hinweisseite; Bestände und Buchungen werden nicht offline gespeichert oder vorgemerkt.

## Fehler und Sicherheit

Bei unklarem Buchungsergebnis zuerst den Bestand und das Grocy-Transaktionsprotokoll prüfen. Nicht erneut buchen. Teilfehler der Produktanlage nennen Schritt und bekannte Produkt-ID; in Grocy vervollständigen. Es gibt keinen automatischen Rollback. Bildfehler lassen Produkt und Barcode bestehen. Details und Neustartverhalten stehen im [Review](docs/implementation-review.md).

Die Anmeldung verwendet ein gemeinsames Haushaltspasswort, signierte Sitzungen mit 30 Tagen Laufzeit und `Secure`, `HttpOnly`, `SameSite=Lax`. Alle privaten Seiten, API- und Bildzugriffe verlangen eine gültige Sitzung. Grocy-Schlüssel, Bilderabruf und Produktsuche bleiben serverseitig. Externe Bilder sind auf JPEGs von `https://images.openfoodfacts.org` begrenzt; Weiterleitungen sind gesperrt.

SvelteKit 3 / Svelte 5, TypeScript, Tailwind 4, angepasste shadcn-svelte-Komponente, Bits UI, Lucide und ZXing. Das `runed`-Override hält die transitive Bits-UI-Abhängigkeit mit SvelteKit 3 kompatibel. [Lizenzhinweise](THIRD_PARTY_NOTICES.md).

GitHub Actions prüfen Typen, Lint, Unit-/API- und Browser-Tests, Build, Compose, Container-Laufzeit, npm-Sicherheitsmeldungen, das AMD64-Image mit Trivy und JavaScript/TypeScript mit CodeQL. Die normale CI veröffentlicht keine Images. Der separate manuelle Workflow `publish-test-image.yml` veröffentlicht ausschließlich `ghcr.io/timberlandre-de/grocyflow:0.3.0-rc.3` nach erfolgreicher PR-CI und erneutem Scan des exakten Images. Kein `latest`, kein offizieller Release und kein automatischer Merge.

## Erste TIMBERHOME-Testinstallation

Die [Dockhand-Compose-Datei für v0.2.0-rc.1](compose.v0.2.0-rc.1.yaml) verwendet das veröffentlichte RC-Image ohne lokalen Build, das externe Netzwerk `grocy_default`, `127.0.0.1:8102:3000`, die feste Origin `https://grocyflow.timberserver.synology.me` und `restart: 'no'`. Auch die Entwicklungs-Compose-Datei startet Container nach einem Neustart nicht automatisch.

[Anleitung, bestätigte Netzwerkprüfungen, lokale .env und GHCR-Sichtbarkeit](docs/timberhome-deployment.md). Die Veröffentlichung des Testimages ist keine Installation auf TIMBERHOME und keine Produktionsfreigabe.

## v0.2.0-rc.1

Issues #8-#10 add sanitized structured timings, persistent stock sorting and a batch-based due date tab with mobile swipe navigation. See [implementation, deployment and acceptance](docs/v0.2.0-rc.1.md). The original RC1 deployment remains available; this RC never deploys itself to TIMBERHOME.

v0.3.0 RC work adds package-based purchase, native product types/minimums and shared shopping demand. See [architecture, safety and recovery](docs/v0.3.0.md). Operation requires the accepted exclusive-writer contract and the new local metadata/list settings; use the [deployment](docs/timberhome-deployment.md) and [manual acceptance checklist](docs/timberhome-acceptance.md). The running TIMBERHOME installation has not been changed.
