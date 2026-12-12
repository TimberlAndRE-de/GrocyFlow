# Manuelle Abnahme auf TIMBERHOME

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
