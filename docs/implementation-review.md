# Implementierungsreview v0.1.0

Stand: 11.12.2026. Abgleich der Implementierung mit AGENTS.md, allen ursprünglichen Dokumenten und Issues #1–#6. Grundlage für Grocy-Verhalten ist unverändert [api-validation.md](api-validation.md): praktisch getestetes Grocy 4.7.1 auf TIMBERHOME. Die hier automatisierten Tests verwenden Testantworten und ersetzen keine erneute reale Abnahme.

## Architektur und bewusste Grenzen

SvelteKit Node-Adapter, Svelte 5 und TypeScript; Tailwind 4, manuell eingebundene und angepasste shadcn-svelte-Button-Komponente, Bits-UI-Dialoge mit Fokusmanagement, Lucide und dynamisch geladenes ZXing. Nur die drei vereinbarten Abläufe. Keine Datenbank, Benutzerverwaltung, Einkaufsliste, Produktbearbeitung, Öffnen-Funktion, OCR oder Bildverzeichnisse für Produktbilder.

SvelteKit 3 und aktuelle Testwerkzeuge wurden gewählt, nachdem der Audit älterer Versionen bekannte Sicherheitsmeldungen zeigte. Die privaten Umgebungsvariablen werden explizit in `src/env.ts` als dynamisch deklariert; das Image braucht keine Build-Secrets. Transitives `runed` wird auf die SvelteKit-3-kompatible Version überschrieben. Laufzeit-, Build-, Dialog- und Browserprüfungen decken diese Kombination ab. Konfiguration folgt der [aktuellen SvelteKit-Dokumentation](https://svelte.dev/docs/kit/environment-variables).

Grocy allein speichert Produkte, Barcodes, Umrechnungen, Bestände und Bilder. Flüchtiger Prozesszustand dient ausschließlich Missbrauchs- und Duplikatschutz. Eine Replik / ein Prozess ist Voraussetzung. Ein Neustart verwirft Vorgangskennungen: alte Kennungen werden dann abgewiesen, nie erneut ausgeführt. Vor einem Neustart nach unklarem Ergebnis Grocy prüfen.

## API- und Fehlerprüfung

| Prüfpunkt          | Implementiertes Verhalten                                                                                                                                                                                                                                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mengenumrechnung   | Exakten Barcode-Datensatz und Barcode-Menge lesen. Direkte produktspezifische Umrechnung vor globaler Umrechnung; Einkaufsfaktor nur für die tatsächliche Einkaufseinheit als Fallback. Bestandseinheit unverändert. Keine beliebigen Umrechnungsgraphen; fehlende oder widersprüchliche Faktoren verhindern eine Buchung.                         |
| Verbrauch / FEFO   | Eine Barcode-Menge in Bestandseinheiten, Vorprüfung ausreichenden Bestands; endgültige Prüfung in Grocy. Keine Chargen- oder Lagerortauswahl an Grocy senden. Dadurch bleibt FEFO dort.                                                                                                                                                            |
| MHD                | Leere Eingabe sendet ausdrücklich `2999-12-31`; `TTMMJJ` wird als 20JJ interpretiert; unmögliche Kalenderdaten werden abgewiesen. Sentinel / fehlende Werte werden als „Ohne MHD“ dargestellt.                                                                                                                                                     |
| Doppelte Buchung   | Scanner stoppt einschließlich Kameraspuren vor Callback/Buchung; UI sperrt parallele Bedienung. Serverseitige einmalige, sitzungsgebundene Kennung wird vor jeder Mutation verbraucht. Gleiche Kennung bleibt auch nach Fehler verbraucht.                                                                                                         |
| Grocy-Fehler       | Nur 400 mit passender `No product with barcode … found`-Meldung bedeutet unbekannt. Andere 400, Authentifizierungsfehler und Ausfälle werden nicht zur Produktanlage umgedeutet.                                                                                                                                                                   |
| Unklares Schreiben | Keine automatischen Retries. Timeout, Netzwerkfehler, 5xx oder unlesbare Erfolgsantwort erzeugen Hinweis zur Grocy-Prüfung. Auch verlorene Browserantworten fordern diese Prüfung.                                                                                                                                                                 |
| Produktanlage      | Erst Produkt, gegebenenfalls automatisch angelegte Umrechnung aktualisieren und zurücklesen, dann Barcode. Keine Einlagerung in diesem Schritt. Parallel laufende Anlage desselben Barcodes wird blockiert.                                                                                                                                        |
| Teilfehler         | Schritt und bekannte Produkt-ID werden zurückgegeben. Keine automatische Löschung, kein automatisches Wiederholen. Nach Teilfehler ist weitere Anlage dieses Barcodes im laufenden Prozess gesperrt. In Grocy vervollständigen; danach normal scannen. Falls kein Barcode angelegt werden soll: erst in Grocy aufräumen, dann Prozess neu starten. |
| Bilder             | Nur feste HTTPS-Bildquelle `images.openfoodfacts.org`, keine Redirects, 10s Timeout, 5 MiB Größenlimit, JPEG-Typ und Signatur. Binär an Grocy hochladen, danach Dateinamen verknüpfen. Bildfehler melden Warnung, erhalten Produkt und Barcode und erlauben die getrennte Einlagerung.                                                             |
| Bild-Teilzustand   | Schlägt die Dateiverknüpfung nach Upload fehl, kann in Grocy eine unverknüpfte Datei verbleiben. Keine unsichere automatische Löschung; Bild bei Bedarf in Grocy ergänzen / Datei prüfen.                                                                                                                                                          |

## Sicherheitsprüfung

- Fail closed bei fehlender Konfiguration oder Session-Secret unter 32 Zeichen. Konstante Hashlänge für zeitkonstanten Passwortvergleich. Fünf Fehlversuche je direkter Gegenstelle pro 15 Minuten, nach erfolgreichem Login zurückgesetzt.
- HMAC-signierte Sitzungen mit zufälliger Kennung und 30 Tagen Laufzeit. `__Host-`-Cookie ohne Domain, `Secure`, `HttpOnly`, `SameSite=Lax`, Pfad `/`. Logout löscht Cookie und widerruft das aktuelle Token im Prozess.
- Logout-Widerrufe und Rate-Limits sind flüchtig. Signierte Cookies anderer Geräte bleiben gültig. Ein bereits kopiertes, abgemeldetes Cookie könnte nach Prozessneustart bis zur ursprünglichen Ablaufzeit wieder gelten; bei Sicherheitsvorfällen Session-Secret rotieren und Container neu starten. Es gibt bewusst keinen persistenten Session-Speicher.
- Gemeinsames Passwort ändern **und Session-Secret rotieren**, wenn alle bestehenden Sitzungen ungültig werden sollen. Keine eigene Benutzerverwaltung.
- Hook schützt private Seiten, schmale API-Endpunkte und Produktbilder. Kein frei wählbarer Proxy-Pfad und keine clientseitigen Grocy-Schlüssel. Gleicher Origin ist bei allen Mutationen erforderlich, auch für JSON, Login und Logout.
- CSP, Clickjacking-Schutz, `nosniff`, Kamerabeschränkung, HSTS und `Cache-Control: no-store`. `Referrer-Policy: same-origin` erhält den Origin bei eigenen Formularen; `no-referrer` hatte im echten Browser den Origin auf `null` gesetzt und wurde nach Browserbefund korrigiert.
- Service Worker speichert nur fünf öffentliche Ressourcen. Private HTML-Seiten, APIs, Produktbilder und Schreibanfragen werden nicht gecacht. Keine Offline-Warteschlange.
- Compose bindet 8102 an Loopback, setzt feste externe HTTPS-Origin und startet ohne Root-Rechte, schreibgeschützt und ohne Capabilities. Der Login-Schutz bleibt unabhängig vom Reverse-Proxy aktiv.
- Image-Scan: 22 HIGH-Befunde im vom Basisimage mitgelieferten npm-/tar-Werkzeug behoben, indem unnötige Paketmanager aus dem Laufzeitimage entfernt werden. Trivy 0.77.0 meldet danach keine behebbaren HIGH-/CRITICAL-Befunde. Keine CVE-Ausnahmeliste; Start ohne npm/Yarn erneut geprüft. Der Build übernimmt nur Quellcode, statische Assets und benötigte Konfiguration.

## Verbleibende Abnahme

Siehe [TIMBERHOME-Checkliste](timberhome-acceptance.md) und [Testbericht](testing.md). Insbesondere echte Kamera-/PWA-Tests auf iOS und Android, reale Grocy-Verträge der Anwendung, Netzwerk-/Proxy-Konfiguration, visuelle Produktbilder und künstliche Verbindungsabbrüche nach Commit müssen dort bestätigt werden. Diese Selbstprüfung durch Codex ersetzt keine weitere menschliche PR-Prüfung. Keine Freigabe zur Produktion wird behauptet.

## Independent v0.3.0 source review (2026-12-12)

A separate read-only review agent, explicitly approved by the operator, examined issues #11–#15, the accepted ADR, domain services, durable journal, routes, UI and fault/integration tests. It identified and rechecked these fixes:

| Severity | Finding                                                        | Resolution                                                                                                      |
| -------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| P1       | Missing owned userfield could downgrade a reserved managed row | `GFR3_` rows with missing/empty state fail closed; actual-API clearing/emptying regression                      |
| P1       | Multilevel child trees lacked verified aggregate conversions   | Reject physical children with descendants and suppress such existing aggregates; pure and actual-API regression |
| P2       | New type editor retained previous type minimum                 | Reset editor to the newly created minimum; browser create/save regression                                       |
| Minor    | Corrupted German error text                                    | Correct Unicode text                                                                                            |

No additional critical defect was identified under the accepted one-server/exclusive-writer contract. The reviewer found immutable intent logging, serialization, one-use tokens and restart blocking internally consistent, with no automatic replay of ambiguous stock writes. This is a source review, not productive acceptance or proof of arbitrary external-writer fencing.

Manual quiesced recovery, journal archival maintenance, limited detection of unsupported external deletions/restores and real-device/TIMBERHOME acceptance remain documented limitations. Fresh-module fault tests simulate process-state loss; they are not described as an actual OS kill. Do not silently add an incomplete historical-state fold that rejects legitimately repaired baselines. Final CI and regression results are recorded in the RC delivery documentation.

## Independent RC2 review (2026-12-12)

A separate read-only reviewer examined issues16/17 amendments, conversion planner/resolver, scoped stock/demand actions, journal transport changes, UI and tests. Identified fixes: stale inline creation could write before prior-parent rejection; derived OFF multiplicities/factors lacked bounds; missing barcode count mapping could bypass known multipack ambiguity; reciprocal package/parent plans could conflict or duplicate; inline purchase submit retained a disabled-new-type condition; target location could invoke native any-location semantics; modal errors/assigned shopping targets/diagnostic fields needed clarification. All were corrected and rechecked, including the later stock_id/location tuple transfer relaxation. No remaining critical defect identified under the exclusive-writer contract. Journal timing is transport-only; RC1 persisted format/signatures remain unchanged. Source review plus read-only pure-function checks does not replace CI, actual Grocy tests or physical operator acceptance. [RC2 report](v0.3.0-rc.2.md).

## v0.3.0-rc.3 reliability update

See [RC3 architecture, precision incident, compact durable protocol, signed row migration, verification, limitations and operator acceptance](v0.3.0-rc.3.md). Earlier release reports and exclusive-writer blocker evidence remain historical records. RC3 keeps the existing secrets/configuration and sole-writer contract; migration of owned shopping metadata is forward-only, so image-only RC2 rollback is unsupported.

### RC3 independent review

A separately authorized, read-only reviewer examined the architecture and implementation in several passes. Resolved findings include bare atomic carrier downgrade, unsafe legacy unit migration, stale finish selection, stale recovery-carrier references, missing migration acknowledgements, unbounded terminal effects, ambiguous no-op terminal replay, incorrect material-factor partial completion, skipped invalid post-stock demand, failed refresh lockout and meaningful tiny-demand preservation. Unit/fault tests, real Grocy restart tests and desktop/mobile browser tests cover these boundaries. The final narrow review found no remaining critical safety regression under the existing exclusive-writer contract. CI/security and immutable publication remain separate mandatory gates.

Final follow-up review also cleared optional HTTP200/null lookup handling, reuse of already validated unit/location data after creation, selective shopping refresh with write-disable on failure, retained-product/no-stock error reporting, and bounded conversion readback during creation. Material conversion conflicts remain rejected before barcode binding.
