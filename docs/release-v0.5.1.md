# GrocyFlow v0.5.1

Vom Owner nach Review von PR #65 und dessen CI freigegebener Bugfix- und
Security-Release. Produktive Installation und private Imports bleiben separate
Owner-Aktionen. Issues bleiben bis praktischer Abnahme offen.

- #61: zentrierte, unverzerrte Kameravorschau über die gesamte Breite; zum
  sichtbaren Ausschnitt passender Decoderbereich. Zwei Sekunden globale Kamera-
  Sperre nach Erkennung und Dialogabschluss, zusätzlich zum bisherigen
  Abwesenheitsnachweis. Manuelle Eingabe bleibt möglich. Chargenaktionen sind
  gleich groß und horizontal ausgerichtet.
- #62: Produkte mit physischem Nullbestand verschwinden aus der Bestandsansicht,
  behalten aber Stammdaten, Barcodes, Bilder und Historie. Gemeinsame exakte
  Backend-Berechnung von physischem, verfügbarem und abgelaufenem Bestand.
  Einkaufsbedarf und Mindestbestandshinweise berücksichtigen verfügbare Mengen.
  Tageswechsel und Wiederaufnahme aktualisieren die Ansichten ohne Bestandsbuchung.
- #63: abgelehnter Backup-Start erhält `insufficient_backup_window`, CLI-Exit 3
  und verständliche Diagnose. Der fünfminütige Schutzpuffer und der letzte
  erfolgreiche Sicherungspunkt bleiben erhalten. Keine automatische Wiederholung.
- #64: Schema-Migrationshistorie separat statt als unverändert prüfen; bisherige
  Historie vollständig erhalten, genau erwarteten neuen Eintrag prüfen und
  fachliche Daten sowie Katalog weiterhin unabhängig validieren.

App, Operator und PostgreSQL-Image werden gemeinsam als 0.5.1 veröffentlicht. **Schema 5, Manifest 1,
ursprüngliche Secrets und PostgreSQL 18 bleiben erhalten. Keine Migration und keine neue
Pflichtkonfiguration.** Operator unterstützt weiter Schema-4/5-Recovery-Sätze.
Die verifizierten Registry-Digests, Build-Quelle und tatsächlichen Paketstände
werden am Ende dieser Release Notes automatisch aus der Veröffentlichung ergänzt.

Der historische PostgreSQL-0.4.0-Digest hat zwei HIGH-Paketfunde zu
`CVE-2026-150246`. Die Owner-Entscheidung ergänzt ein neues **0.5.1-postgres**-
Image mit offiziellen Debian-Fixes für `passwd`/`login.defs`, mindestens
`1:4.17.5-0+deb13u1`, ohne Ausnahme oder Policy-Absenkung. Alle drei Kandidaten
werden gebaut, am fertigen Image geprüft und gescannt; alle drei veröffentlichten
Digests werden anonym gezogen und erneut getestet.
Der alte Digest bleibt unverändert. Kontrollierter Imagewechsel auf demselben
PGDATA, Rollen-/Secret-/Datenprüfung, Restart, Backup und Rollback sind im
[PostgreSQL-Runbook](security-v0.5.1-postgres.md) beschrieben. Keine produktive Änderung.

Runbook-Korrektur für Synology Compose v2.20.1: Sicherheitsentscheidungen verwenden
Docker-Labels und `docker inspect`, nicht `compose ps --status`. Alle strikten
Abläufe laufen in einer privaten Skriptdatei als Kindprozess. Fehler stoppen
weiterhin den Ablauf, beenden aber nicht die interaktive Root-/SSH-Sitzung.
Unbekannte Zustände, Inspect-/Listenfehler oder fehlende/mehrere Dienstcontainer
führen zum Abbruch. Das gemeldete Compose-Fehlerverhalten ist automatisiert geprüft;
eine tatsächliche NAS-Ausführung wird nicht behauptet.

Siehe [Umsetzungsbericht](v0.5.1-review.md), [Update und Abnahme](deployment-v0.5.1.md)
und [Disaster Recovery](disaster-recovery.md). Eine MHD-Überschreitung ist eine
konservative Planungsregel und kein Nachweis verdorbener Lebensmittel.
