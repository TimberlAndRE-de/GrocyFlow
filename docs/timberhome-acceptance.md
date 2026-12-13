# Manuelle Abnahme auf TIMBERHOME

The current standalone M5 owner checklist and go/no-go gates are in the
[M5 deployment and recovery runbook](standalone-m5.md). No parallel TIMBERHOME
test stack is required. Actual cutover and physical smartphone acceptance are
owner actions; final inventory bootstrap requires separate authorization.

For the standalone M4 review, use the [continuous checkout and catalog checklist](standalone-m4.md). Physical-device acceptance, deployment, backup/restore and bootstrap require later separate approval. The historical RC3 checklist below does not authorize cutover.

Die Anwendungsabnahme ist noch nicht ausgeführt. Netzwerkvoraussetzungen wurden inzwischen vom Betreiber praktisch bestätigt: Container `Grocy` 4.7.1, Netzwerk `grocy_default`, Erreichbarkeit `http://grocy:80`, erwartete 401 ohne API-Key und freier Port 8102. Siehe [Testinstallation](timberhome-deployment.md). Verantwortliche Person, Datum, Geräte-/Browserstände und tatsächliche Ergebnisse der weiteren Abnahme ergänzen. Die ursprünglichen API-Versuche stehen in [api-validation.md](api-validation.md); ihre Testdatenbereinigung wurde dort nicht bestätigt.

## Vorbereitung und Zugang

- [ ] Grocy 4.7.1-Daten sichern; isolierte Testprodukte, eigene Testbarcodes, zwei Lagerorte und nachvollziehbare Ausgangsbestände vorbereiten.
- [ ] Vorhandene API-Testdaten aus früheren Versuchen identifizieren; nichts ungeprüft löschen.
- [ ] `.env` aus `.env.example` setzen; eigenes Testpasswort und starkes Session-Secret, korrekter Grocy-Schlüssel, externe HTTPS-`ORIGIN` und vorhandenes Grocy-Docker-Netzwerk.
- [ ] Veröffentlichtes AMD64-RC-Image ziehen, Digest prüfen, Dockhand-Compose-Konfiguration prüfen und Anwendung ausdrücklich manuell starten. Interne Grocy-Adresse `http://grocy:80` verwenden; keine neuen Ports für Grocy öffnen.
- [ ] HTTPS-Zertifikat gültig. Port 8102 von einem anderen LAN-Gerät nicht direkt erreichbar. Auch über internen Container-Port ohne Sitzung kein Zugriff auf `/`, `/api/stock`, `/api/lookup`, `/api/entries` oder `/api/pictures/…`.
- [ ] Login mit falschem und richtigem Passwort; nach fünf Fehlversuchen Sperre prüfen. Shared-Proxy-IP-Verhalten berücksichtigen.
- [ ] Cookie mit `Secure`, `HttpOnly`, `SameSite=Lax`, Pfad `/`, ohne Domain und 30 Tagen Laufzeit prüfen. Manipulierte / abgelaufene Sitzung abgewiesen.
- [ ] Logout; danach APIs und Bilder gesperrt. Fremde und fehlende Origin bei Formularen und JSON abgewiesen. Session-Secret-Rotation invalidiert alle alten Cookies.
- [ ] Browser-Netzwerk und Client-JavaScript enthalten keine Grocy-Schlüssel oder Session-Secrets; Browser kommuniziert nur mit GrocyFlow, nicht mit Grocy oder Open Food Facts.

## Bestand

- [ ] Deutsche Oberfläche in Light- und Dark-Mode, Alphabet, Suche und Leermeldung. Desktop, 320px Breite, Android und iPhone, Hoch-/Querformat und vergrößerte Schrift.
- [ ] Menge und Einheit gegen Grocy abgleichen, einschließlich Dezimalmengen und Bestand an mehreren Lagerorten.
- [ ] Chargen aufklappen, Lagerorte und MHD abgleichen; Sentinel `2999-12-31` und fehlende MHDs als „Ohne MHD“ darstellen. Frühestes echtes MHD prüfen.
- [ ] Produktbild sichtbar und identisch zu Grocy; fehlendes / fehlerhaftes Bild zeigt Platzhalter. Abgemeldet ist die Bildroute unzugänglich.
- [ ] Nach Buchungen aktualisiert sich der Bestand; auf null verbrauchte Produkte verschwinden.

## Einlagern und Produktanlage

- [ ] Grünes Plus öffnet rückseitige Kamera; erfolgreicher Scan stoppt Kamera vor Dialog. Manueller Barcode funktioniert bei verweigerter Kamerafreigabe. Schließen / Escape beendet Kameraspuren.
- [ ] Bekannter Barcode mit Menge 1 Packung = 500g: zwei Packungen buchen **1000g**, nicht 2g. Menge, Einheit und Lagerort ändern; fehlende / widersprüchliche Umrechnung verhindert Buchung.
- [ ] MHD `311226` als 31.12.2026; leere Eingabe wirklich `2999-12-31`, nicht heutiges Datum. `310226`, Null-/Negativmengen und ungültige Lagerorte abgewiesen.
- [ ] Unbekannten Barcode über Grocy / Open Food Facts vorschlagen; Felder kontrollieren. Fehlende Treffer und Offline-Suche erlauben manuelle Anlage.
- [ ] Neues Produkt zuerst ohne Bestand, Barcode mit richtiger Einheit/Menge. Verschiedene Einkaufs-/Bestandseinheiten: Umrechnung und reziproken Grocy-Faktor gegenprüfen. Danach separate Einlagerung bestätigen.
- [ ] Produktbild wird als JPEG in Grocy gespeichert und anschließend dargestellt. Grocy bleibt alleiniger Bildspeicher.
- [ ] Produkt-, Umrechnungs- und Barcode-Schritt jeweils gezielt ablehnen / Verbindung unterbrechen. Bekannte Produkt-ID und betroffener Schritt gemeldet; keine automatische Wiederholung und keine Einlagerung. Erneute Anlage des gleichen Barcodes blockiert.
- [ ] In Grocy vervollständigen, anschließend normal scannen. Wenn bewusst verworfen: Grocy-Teilzustände zuerst bereinigen, erst danach GrocyFlow neu starten. Keine doppelte Produktanlage.
- [ ] Bilddownload / Upload / Dateiverknüpfung gezielt stören: Produkt und Barcode bleiben erhalten, Warnung sichtbar, manuelle Bildkorrektur möglich; Einlagerung als getrennter Vorgang.

## Verbrauch und Ausfälle

- [ ] Rotes Minus oberhalb des Plus. Scan verbraucht exakt eine Barcode-Menge in Bestandseinheiten. Anderer Barcode desselben Produkts verwendet seine eigene Menge/Einheit.
- [ ] FEFO über zwei MHDs und zwei Lagerorte gegen Grocy-Transaktionsprotokoll prüfen. Ein Vorgang darf mehrere Chargen betreffen, aber keine zweite unbeabsichtigte Buchung erzeugen.
- [ ] 999g minus 500g ergibt 499g; weiterer 500g-Verbrauch abgewiesen und Bestand unverändert. Nullbestand und Konkurrenzverbrauch in Grocy prüfen.
- [ ] Barcode vor Kamera halten, mehrfach auslösen, Doppeltippen, zweimal dieselbe Vorgangskennung senden: genau eine Buchung pro Vorgang.
- [ ] Netzwerk nach Grocy-Commit abbrechen: unklarer Erfolg, keine automatischen Retries. Bestand / Transaktionslog manuell prüfen, erst dann neuen Scan auslösen.
- [ ] Grocy nicht erreichbar, ungültiger API-Schlüssel, beliebiger 400-Fehler: verständliche Meldung, keine fälschliche automatische Neuanlage.

## PWA und Abschluss

- [ ] Android/Chrome installieren, Kamera benutzen, App schließen / wieder öffnen; Sitzung erhalten.
- [ ] iOS/Safari „Zum Home-Bildschirm“, Kamera im Standalone-Modus, Safe-Area / Tastatur / Dialog-Scrollen prüfen. Keine echte iOS-Prüfung durch Chromium-Emulation ersetzen.
- [ ] Desktop-PWA installieren und starten. Offline-Hinweisseite prüfen; Cache Storage enthält keine Bestände, privaten Seiten oder Produktbilder. Keine Offline-Buchungen.
- [ ] Tastaturfokus im Dialog, Escape, Screenreader-Beschriftungen, ausreichende Kontraste und mindestens 44px Bedienziele prüfen.
- [ ] CI-Ergebnisse einschließlich CodeQL und Trivy prüfen. Zusätzliche menschliche PR-Prüfung durchführen.
- [ ] Alle eigenen Testbestände, Transaktionen / Testprodukte kontrolliert bereinigen; Ergebnisse und Abweichungen dokumentieren.
- [ ] Separate Produktionsfreigabe einholen. Das ausdrücklich beauftragte RC-Testimage ist kein offizieller Release. Dieser Draft-PR schließt keine Issues und wird nicht automatisch gemergt.

## v0.2.0-rc.1 extension

See [RC implementation, verification, deployment and acceptance](v0.2.0-rc.1.md) for issues #8, #9 and #10. Existing v0.1.0 booking and security requirements continue to apply. This is a draft test candidate; household acceptance remains pending.

## v0.3.0 safety gate (2026-12-12)

Implementation is blocked before feature changes because the supported Grocy 4.7.1 writes do not protect the required shared-list operations from silent concurrent native edits. See the [source evidence, fault models, unblocking criteria and future acceptance checklist](v0.3.0-blocker.md). Existing v0.2 behavior, timeout logging fix and deployments are preserved; no 0.3 image is published.

## v0.3.0 manual acceptance — not executed on TIMBERHOME

- [ ] Back up Grocy and local configuration including stable metadata secret; verify restore on a disposable clone.
- [ ] Stop the old server. Confirm exactly one new GrocyFlow server will write; native UI/API, integrations and automatic shopping-list changes are administratively disabled. Read-only administration remains possible. Record that this is not API fencing.
- [ ] Verify configured existing list ID and preserve its original checked/unchecked entries and unrelated userfields. No credentials in Compose, Git, screenshots or logs.
- [ ] Install the published AMD64 digest manually with `restart: 'no'`, external network, loopback port and approved HTTPS origin. Confirm anonymous pull and proxy cookie behavior. Do not start a second writer.
- [ ] Scan a known 500g package once: readonly package size, optional date/location/type, exactly 500 stock units once. Repeat intentional second package; verify scanner stops before each booking. Duplicate delayed request does not book again.
- [ ] Unknown OFF simple package pre-fills reliably; unknown/multipack/ambiguous size requires explicit amount. Manual creation rejects missing amount before master-data writes. Inspect a disposable partial-creation failure without repeating stock booking.
- [ ] Create virtual product types; confirm exact-name suggestion is not automatic assignment. Keep products unassigned where appropriate. Assign an existing piece product to grams only with verified explicit factor; original units, stock, batches and history remain unchanged.
- [ ] Missing, inverse-conflicting, unknown and mass/volume-incompatible conversions fail closed. Existing invalid child links suppress misleading shortage status, including zero-stock children. Repair through explicit assignment before booking.
- [ ] Test type minimum at zero, equality, below/above threshold and after consumption. Compare native missing amount, without relying on `is_partly_in_stock`.
- [ ] On two household clients add numeric and quantityless manual needs concurrently; both requests survive. Automatic shortage remains separate. Four 500g packages against 1000g automatic +500g manual +one package yield the documented allocation order.
- [ ] Check/uncheck and finish on two clients: stock/history untouched, unresolved product need reopens, checked free text removed, unchecked and original native entries preserved. Stale revision rejects rather than overwrites.
- [ ] Confirm stock, due batches and shopping demand refresh after every confirmed mutation. Sorting, missing-date exclusion, FEFO, dark mode and PWA retain v0.2 behavior.
- [ ] Android/iOS/desktop camera, keyboard tabs, horizontal swipes, vertical scrolling, dialogs, reduced motion and 320px controls remain usable. Check shopping checkbox touch target.
- [ ] Only on disposable clone: lose stock response, lose metadata response, terminate/restart at each write boundary. Further writes block; confirmed stock is not retried. Inspect context/receipts and perform the documented quiesced manual repair. Confirm audit is clean before resuming.
- [ ] Only on disposable clone: unexpected managed-row edit fails closed; unrelated fields and original native entries remain intact. Do not claim arbitrary external races are detectable.
- [ ] Measure upstream API timings and durable-journal overhead; test stopped archival/restore before the 16,000-event cap. No speculative cache or background cleaner.
- [ ] Record all deviations and productive operator acceptance before closing any issue. PR #7 remains draft; no merge, official release or latest tag in this assignment.

## RC2 operator acceptance — not executed on TIMBERHOME

- [ ] Back up Grocy and .env; preserve the existing metadata/session secrets and shopping-list ID. Resolve pending work, stop RC1, start exactly one RC2 server manually. Native writers stay disabled.
- [ ] Expanded stock card exposes only compact ellipsis actions Zur Einkaufsliste / Produkttyp, with keyboard/touch access. Create and assign a new type there in one save, without a purchase or stock change.
- [ ] Assigned shopping target is read-only and manual quantity shows its parent unit; unassigned product supports selection/inline creation and optional quantityless need. Confirm stock/history untouched.
- [ ] EAN4311501166369 at stock zero stays known: one Stück barcode, Dessertsauce parent Packung, no conversion. One-package booking establishes product-specific reciprocal1 and assigns parent without checkbox, unit/package selector or237ml question; original units/history stay intact.
- [ ] With a volume parent and no reliable OFF content, enter237ml once; verify native aggregate without stock-unit migration. Valid existing conversions take precedence; ambiguous multipacks and mass/volume conflicts do not silently default.
- [ ] Inline purchase type can be created by submitting Einlagerung buchen. Invalid date/missing content/stale proof keeps dialog values and displays a German error inside the dialog. No partial type creation on stale existing-parent request.
- [ ] Minus on a physical batch identifies location/date/available amount. Default one package appears only when unambiguous. No whole-batch/spoiled toggles. Partial consume changes only selected batch; depletion removes it and refreshes stock, due and shopping.
- [ ] On disposable clone only: two dates/locations and a transferred shared stock token target the selected location; same-location ambiguous tuple, null/default token/location, stale unit/revision and overconsumption fail before booking. No FEFO fallback.
- [ ] On disposable clone only: concurrent clients cannot overwrite type assignment or double-consume a stale batch. Lost consume reply after commit and actual restart retain durable pending block; no blind retry or duplicate demand reduction.
- [ ] Ordinary debug logs contain no barcode/product details. Optional PRODUCT_DIAGNOSTICS=true reveals only documented bounded product fields, never credentials/cookies/headers/raw OFF. Capture step/API timings securely, then disable diagnostics; compare equivalent operations rather than new-assignment vs already-assigned purchases.
- [ ] Android/iOS cameras, desktop keyboard, dialogs, vertical scrolling, swipe guards, light/dark mode and PWA retain prior behavior. Review synthetic screenshots separately from real-device acceptance.
- [ ] Record productive acceptance and deviations before closing issues. No merge, official release or latest publishing in this assignment.

## v0.3.0-rc.3 reliability update

See [RC3 architecture, precision incident, compact durable protocol, signed row migration, verification, limitations and operator acceptance](v0.3.0-rc.3.md). Earlier release reports and exclusive-writer blocker evidence remain historical records. RC3 keeps the existing secrets/configuration and sole-writer contract; migration of owned shopping metadata is forward-only, so image-only RC2 rollback is unsupported.
