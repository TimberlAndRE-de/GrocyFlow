# TIMBERHOME – Wartungsfenster v0.6.0 → v1.0.0

**Vorbereitung, keine Ausführungsfreigabe.** Die separate NAS-Testinstallation entfällt auf Entscheidung des Owners. Diese Anleitung erst nach Veröffentlichung und ausdrücklicher Freigabe F auf dem vorhandenen Stack verwenden. Die tatsächlichen Pfade und Digests wurden unter C nicht am NAS abgefragt.

## 1. Zugang sperren und Ausgangspunkt aufnehmen

1. Beginn, späteste Rückfallentscheidung, reservierte Restore-Zeit und verantwortlichen Owner festlegen. Fehlen Platz für Vollkopie und Rückfall oder ausreichend Zeit, nicht beginnen. Nur den Owner zum Wartungszugang zulassen. Am Proxy und für direkte Zugänge alle übrigen Clients sperren. PWA-Tabs schließen, offene Buchungen und verlorene Antworten abgleichen. Zeitpunkt der letzten bestätigten Änderung festhalten. Keine regulären Bestands- oder Einkaufsbuchungen bis Schritt 6.
2. Dockhand-Automatik und geplante Neustarts ausschalten. Projektname, Compose-Dateien und Overlays, Umgebungsvariablen, Proxy, Ports, Mounts, Dateirechte, Netzwerke, DB-Minor und laufende Image-IDs samt RepoDigests privat exportieren. Die IDs mit den laufenden Containern abgleichen. Alte App, Operator und offiziellen PostgreSQL-18-Stand für Rückfall lokal verfügbar halten. Keine Secrets in Shell-Historie, Screenshots oder Git. Kein gleichzeitiges PostgreSQL-Update.
3. [Operatorfunktionen](deployment-v1.0.0.md#operator-unter-linux) in der privaten Shell laden. GF_PROJECT, GF_ENV, GF_DATA_DIR und GF_SECRETS_DIR mit Dockhand abgleichen. GF_OPERATOR_IMAGE zunächst auf den gesicherten v0.6.0-Digest setzen. In den folgenden Schritten nach jedem Fehler anhalten. Ausschließlich ein Steuerweg zur Zeit, Dockhand oder CLI.
4. Laufendes Backup abwarten. Unter v0.6.0 Schema 5, Produkt-IDs, Barcodes, Mengen je Charge, Datum und Ort, Bewegungen und Receipts, Einkauf mit Erledigtstatus und offenen Mengen, Regeln, Mindestbestände, Einheiten und Bildreferenzen privat exportieren. Exakte Dezimalwerte und SHA-256 der Bilddateien sichern. Danach mit `gf_compose stop -t 60 app-m5` geordnet anhalten. Über `gf_compose ps -a` prüfen, dass App und Scheduler gestoppt sind und nur db-m5 läuft. Keine weiteren Schreiber zulassen.

## 2. Rückfallpunkt verbindlich prüfen

1. Mit altem Operator `gf_operator backup` ausführen. Die zurückgegebene Satz-ID als SET festhalten. `gf_operator verify "/backups/$SET"` muss dieselbe ID bestätigen. Manifest, Dump und Medien vollständig auf getrennten geschützten Speicher kopieren und Kopie per Prüfsumme abgleichen.
2. `gf_compose stop -t 120 db-m5` ausführen und sauberen Shutdown kontrollieren. Vollständigen kalten Snapshot oder konsistente Vollkopie aller Stack-Pfade einschließlich des gesamten PostgreSQL-Mounts, Bilder, Backups, Startskripte, Konfiguration, Dockhand-Export und externer Secrets anlegen. UID/GID, ACLs und Rechte erhalten. Schlüssel gesondert geschützt sichern. Keine Dateikopie aus einer laufenden DB verwenden.
3. Rückfallpunkt an einem separaten, leeren Wiederherstellungsverzeichnis prüfen. Gesicherte Dateien dort auslesen, Prüfsummen, Besitzer, PG_VERSION 18 und Verfügbarkeit der alten Digests kontrollieren. Für den konkreten Satz eine temporäre Restore-Probe mit alter DB-Version und altem Operator in frischem Ziel ohne App, veröffentlichte Ports oder produktive Mounts durchführen. Dabei private Original-Secrets verwenden, frisches Ziel einmal initialisieren, bootstrap, verify, restore mit --fresh und validate ausführen und Schema 5, Daten und Medien abgleichen. Nur temporäre Recovery-Werkzeuge verwenden, keine weitere permanente Installation. Probe vor dem Fortfahren beenden. Ist dieser Nachweis nicht möglich, Migration abbrechen. Die lokale synthetische Probe allein belegt den produktiven Satz nicht.

## 3. Bestehenden Stack migrieren

1. Weiterhin exakt zwei reguläre Dienste mit restart no, manuellem Start und privatem DB-Netz. In Dockhand keine Volumes löschen, kein automatisches Redeploy. Bestehende PG18-Daten, ursprüngliche Secrets und GF_DATABASE_MODE=existing beibehalten. Nur db-m5 über `gf_compose start db-m5` starten. Gesundheit, Schema 5 und richtige Mounts prüfen. Bei leerem oder falschem Ziel sofort stoppen.
2. GF_OPERATOR_IMAGE auf den veröffentlichten und verifizierten v1.0.0-Operator setzen. Die folgenden Einzelbefehle **jeweils erst nach erfolgreicher Prüfung des Vorgängers** ausführen. Der Appstart führt keine Migration aus.

| Aktion                  | Erwartetes Ergebnis                                                   |
| ----------------------- | --------------------------------------------------------------------- |
| `gf_operator migrate 6` | Schema 6, historische Buchungen ohne nachträglich erfundenen Benutzer |
| `gf_operator migrate 7` | Schema 7, Benutzerprofile verfügbar                                   |
| `gf_operator migrate 8` | Schema 8, Historie eingerichtet                                       |
| `gf_operator migrate 9` | Schema 9, regulärer Mailversand aus                                   |

3. Private Initialdatei gemäß [Admin-Bootstrap](v1.0.0-m1-operations.md) vorbereiten. GF_ADMIN_FILE auf ihren absoluten Pfad setzen. Einmal `gf_operator admin-bootstrap`, danach `gf_operator validate`. Ersten Admin und Pflichtwechsel prüfen, Initialdatei anschließend sicher entfernen. Kein gemeinsames Altpasswort verwenden.
4. Vor einer Testbuchung denselben Export wie unter Schritt 1 erstellen und nach IDs vergleichen. Nur dokumentierte additive Schemafelder zulassen. Mengen, historische Belege, Bilder und Einkaufsstatus müssen übereinstimmen. Bei Differenz sofort zu Schritt 7.
5. In Dockhand ausschließlich die geprüfte App-Referenz und notwendige v1-Konfiguration ändern. Mail zunächst auslassen. Nur app-m5 mit `gf_compose up -d --no-deps app-m5` aus der entsprechend aktualisierten privaten Compose-Konfiguration starten. Keine parallele Dockhand-Aktion. Kontrollieren, dass die DB unverändert geblieben ist.

## 4. Owner-Abnahme bei weiter gesperrtem Haushalt

- Mit dem Owner-Gerät über die echte HTTPS-Origin anmelden, Passwort wechseln und neu anmelden. Version 1.0.0, Commit, Schema 9, Haushaltsname, Bilder, Bestand und Einkauf prüfen. Gesundheitsstatus, Restart-Regeln und DB-Port in Dockhand kontrollieren.
- Installierte PWA öffnen, alte Sitzung und ausstehende Aktionen prüfen. Kein automatisches Replay. Kamera, Fokus, Cooldown, Feedback und Dialogzahl bei bekanntem und unbekanntem Barcode testen. Konto wechseln, offline öffnen und sicherstellen, dass keine fremden privaten Ansichten erscheinen.
- Ausschließlich der Owner darf für die Abnahme markierte Prüfbewegungen vornehmen. Eigenes Produkt und Einkaufsposition mit Präfix GF-ABNAHME- plus Datum verwenden, vorher freie Testkennung prüfen. Eine Einheit einlagern und wieder verbrauchen, Einkaufseintrag abschließen. Reale Produkte nicht verändern. Testbestand null, sonstige Bestände und Einkauf unverändert. Historie der Prüfbewegungen erhalten. Bei absoluter Schreibsperre erst nach ausdrücklicher Freigabe dieser Prüfbewegungen fortfahren.

## 5. Gmail nur separat

Nur mit eigener Freigabe Konto, Empfänger und [Mail-Schlüssel](v1.0.0-m4-operations.md) einrichten. TLS und Testversand prüfen, Eingang beim vorgesehenen Empfänger bestätigen. Testzustimmung widerrufen und regulären Versand ausgeschaltet lassen. Ohne Freigabe keinen Provider kontaktieren. Offene Prüfung ausdrücklich protokollieren und Owner-Entscheidung vor dem nächsten Schritt einholen.

## 6. Endgültige Schreibfreigabe

Mit v1.0.0-Operator einen neuen Satz durch `gf_operator backup` erstellen. Neue ID separat als NEW_SET festhalten. `gf_operator verify "/backups/$NEW_SET"` prüfen. Backup-Status, nächsten Zeitplan, Schlüsselzuordnung und extern gesicherte Kopie kontrollieren. Altes SET behalten. Erst nach dokumentierter praktischer Owner-Abnahme und ausdrücklicher Schreibfreigabe Zugänge wieder öffnen. Persönliche Anmeldungen verwenden. Mail-Aktivierung getrennt entscheiden.

## 7. Abbruch und Rückkehr zu v0.6.0

Bei unklarem Freeze, fehlerhafter Sicherung, fehlendem Rückfallnachweis, falschem Digest, Datenabweichung, fehlgeschlagener Migration, defekter Anmeldung, Doppelbuchung, kritischem Geräteproblem oder Überschreitung der Rückfallfrist sofort stoppen. Vor der ersten Migration genügt bei nachweislich unverändertem Zustand der geprüfte Wiederanlauf der alten Dienste. Sonst gilt folgender Ablauf.

1. Zugriff gesperrt halten, App und danach DB geordnet stoppen. Fehlerprotokoll und migrierten Zustand getrennt sichern. Nach dem Freeze entstandene Änderungen mit dem Owner klären. Keine automatischen Nachbuchungen.
2. Ursprüngliche Dockhand-Konfiguration, Images, Secrets und Rechte wiederherstellen. Vollständige kalte Schema-5-Kopie in **neuen leeren Pfaden** bereitstellen. Sämtliche Mounts konsistent auf diese Kopie setzen. Nie die migrierte DB mit der alten App verbinden. Kein Downgrade per SQL.
3. Mit ursprünglichem PG18-Digest und existing nur die wiederhergestellte DB starten. Alternativ bei fehlender nutzbarer Kaltkopie den in Schritt 2 erprobten logischen Restore in ein anderes leeres Ziel mit altem Operator durchführen. Nach validate und erfolgreichem Vergleich nur beim logischen Restore `gf_operator ack "$SET" --accept-restored-state` ausführen. Niemals bootstrap auf einer Kaltkopie ausführen.
4. Schema 5, ursprüngliche IDs, Salden, Medien und Einkaufsdaten gegen den Freeze-Export prüfen. Ausschließlich die alte App starten. Version v0.6.0, Anmeldung, Lesezugriff und Sicherungsstatus prüfen. Abweichungen sperren die Wiederöffnung. Erst nach Owner-Bestätigung wieder freigeben. Dauer, Rückfallpunkt und gegebenenfalls verworfene Testbewegungen festhalten.
