# v0.5.0: vorbereiteter Upgrade- und Abnahmeplan

**Draft, noch keine Deployment- oder Release-Freigabe.** Es wurden keine Images
veröffentlicht und keine Änderungen auf TIMBERHOME vorgenommen. Die endgültigen
App-/Operator-Digests werden erst nach Release-Freigabe ergänzt. Kein `latest`.

## Erforderliche Änderungen

- App auf das geprüfte v0.5.0-Image aktualisieren.
- Für Migration, Backup-/Restore-Werkzeuge und Datenprüfung den aktualisierten
  v0.5.0-Operator einsetzen. Der alte Operator 0.4.0 unterstützt Schema 5 nicht.
- PostgreSQL bleibt beim vorhandenen AMD64-Image
  `ghcr.io/timberlandre-de/grocyflow:0.4.0-postgres@sha256:5da6bd3805d2ab9be6a08519df19b1dd862c0a8c2a1d6823a8db35e3055553b6`.
- Einmalige explizite additive Migration von Schema 4 auf 5. Kein automatischer
  Migrationslauf beim Start. Unveränderte Secrets und bestehende Umrechnungen.
- Keine neue ENV-Pflichtvariable, kein zusätzlicher permanenter Dienst und kein
  struktureller Compose-Umbau. Die vorhandene `GF_APP_IMAGE`-Variable erhält nach
  Freigabe den verifizierten App-Digest. Der Operator bleibt temporär.

Die Dockhand-Dateien liegen unter
`/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow`; persistente Daten unter
`/volume1/docker/grocyflow`. Bestehende URL, Reverse Proxy, `127.0.0.1:8102`,
`restart: "no"`, private Datenbank und gemeinsame Anmeldung bleiben bestehen.
Die aktuelle Compose-Datei und lokale `.env` sind vor Änderungen zu archivieren.

## Owner-Ablauf nach separater Freigabe

Die eigenständig ausführbaren SSH-Funktionen und Secret-Verfahren stehen in
[disaster-recovery.md](disaster-recovery.md). Vor dem Upgrade:

1. Geprüfte Image-Digests und ausreichenden Speicherplatz kontrollieren. Alle
   Original-Secrets, Stack-Dateien und den bisherigen App-/Operator-Verweis im
   Passwortmanager/privaten Archiv sichern. Keine Secrets neu generieren.
2. Geschützten manuellen Backup-Satz mit dem bisherigen Operator erzeugen und
   verifizieren, vollständige ID privat festhalten. App stoppen; ab jetzt dürfen
   keine Haushaltsbuchungen stattfinden. PostgreSQL für die Migration weiterlaufen
   lassen. Den neuen Operator mit demselben `migration.json` verwenden.
3. Mit der im DR-Runbook definierten Funktion ausdrücklich ausführen:

   ```sh
   operator_with migration migrate
   restore_operator validate
   ```

4. Bisherige Produkt-IDs, Mengen, Einheiten, Chargen, Mindestbestände, Regeln,
   Bilder und Einkaufsbedarf gegen den Vorher-Stand abgleichen. Neue Katalogtypen
   haben Mindestbestand 0; gleichnamige bestehende Arten werden nicht verbunden.
5. Lokale `GF_APP_IMAGE` auf den freigegebenen v0.5.0-Digest setzen, Compose mit
   `stack config --quiet` prüfen, App mit `stack up -d app-m5` starten. Tatsächliche
   Version, Commit und Schema 5 unter Einstellungen → Über GrocyFlow prüfen.
6. Gesundheitsprüfung lokal und über HTTPS; Anmeldung und vorhandene Bilder
   kontrollieren. Mit dem neuen Operator einen neuen manuellen Schema-5-Satz
   erzeugen und verifizieren. Haushaltsbuchungen erst nach Owner-Abnahme freigeben.

Ein fehlgeschlagener Schritt berechtigt weder zu einem automatischen Retry einer
Bestandsbuchung noch zum Entfernen von Schutzsperren. Datenbank-/Bild-Restore und
ACK sind im DR-Runbook beschrieben. Ein Rollback auf v0.4.2 benötigt einen passenden
Schema-4-Sicherungspunkt und Abgleich sämtlicher zwischenzeitlicher physischer
Änderungen; ein reiner Imagewechsel ist nach Migration nicht sicher.

## Manuelle produktive Abnahme

- [ ] Backup vor Migration verifiziert, alle Original-Secrets separat verfügbar.
- [ ] Genau zwei Dienste, privates PG, keine strukturelle ENV-/Compose-Änderung.
- [ ] Bestehende Bestände, Chargen, MHDs, Bilder und manuelle Regeln unverändert.
- [ ] About zeigt tatsächliche Version 0.5.0, freigegebenen SHA und Schema 5;
      Repository-, Release- und DR-Links passen zur installierten Version.
- [ ] Bekannte Barcodes: je Scan eine Packung, kein zusätzlicher Dialog/Klick,
      kein OFF-/Matching-Aufruf; direkter Verbrauch und genaue Charge wie bisher.
- [ ] Unbekannt: passender Vorschlag oder ausdrückliche Auswahl, Suche nach Name
      und Synonym, Kategorie aus Art, neue Art inline; g/ml nie ohne Nachweis.
- [ ] Katalogarten mit Mindestbestand 0 erzeugen keinen automatischen Bedarf;
      alte eigene Arten/Einheiten/Minima bleiben unverändert.
- [ ] Einkauf: Kachel/Liste, Kategorienreihenfolge, Such-/Hinzufügefunktion,
      ausgegrauter Wagen, schnelles Rückgängigmachen und ausdrücklicher Abschluss.
      Keine Bestandsänderung durch Haken/Abschluss; Mengen- und Packungswünsche
      bleiben korrekt getrennt. Zweites Haushaltsgerät sieht gemeinsame Änderungen.
- [ ] OFF-Dialog: echte Bezugsgrößen, fehlende Werte, Zutaten/Allergene, Bildstatus,
      Quellen/Lizenzen; optionaler Fehler lässt die bestätigte Buchung bestehen.
- [ ] Glocke: gemeinsamer Verlauf/gelesen, Vorlauf und Typen einstellbar;
      Mindestbestand/Fälligkeit/Backup wie konfiguriert. Scanner bleibt ungestört.
- [ ] Nur ein Produktmenü, Escape und Außentipp schließen sicher, keine Buchung
      durch einen Tipp hinter dem Menü; Tastaturfokus bleibt nachvollziehbar.
- [ ] Android/iOS real: Kamera, fortlaufende Scans, kleine Ansicht, Light/Dark,
      Tastatur und Scrollen. Desktop und reduzierte Bewegung kontrolliert.
- [ ] 23:30 Europe/Berlin: fertig verifizierter interner Satz vor Dockhand 00:30;
      Status, Fehler und Retention sichtbar. Reale NAS-Dauer separat messen.
- [ ] Wiederherstellung aus dem tatsächlichen Dockhand-Archiv separat geprobt;
      lokale/CI-Nachweise nicht als Synology-/Smartphone-Abnahme ausgeben.

Nach ausschließlich synthetischer Erstabnahme kann ein sauberer Schema-5-Stand
mit Katalog, aber ohne Testprodukte/Bestand/Einkaufsbedarf, auf frischen Volumes
explizit initialisiert werden; vorher Testzustand archivieren und danach einen
neuen verifizierten Ausgangssatz erstellen. Das ist bei bestehendem produktivem
Bestand **kein** zulässiger Reset. Der private Bootstrap der 91 freigegebenen
Produkte bleibt ein eigener externer Vorgang nach Abnahme und separater Freigabe.
