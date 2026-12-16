# GrocyFlow v0.5.1 – Release-Vorbereitung

**Draft, nicht veröffentlicht.** Release, Tags, Registry-Publishing und produktive
Installation benötigen eine separate Owner-Freigabe. Issues bleiben offen.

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

App und Operator sind für 0.5.1 vorbereitet. **Schema 5, Manifest 1, ursprüngliche
Secrets und PostgreSQL 0.4.0 bleiben unverändert. Keine Migration und keine neue
Pflichtkonfiguration.** Operator unterstützt weiter Schema-4/5-Recovery-Sätze.
Es gibt noch keine veröffentlichten 0.5.1-Image-Digests.

Offenes Release-Gate: Der unveränderte PostgreSQL-0.4.0-Digest hat im aktuellen
Trivy-Scan zwei HIGH-Paketfunde zu `CVE-2026-150246`. Siehe Prüfbericht; die
Release-Pipeline würde blockieren. Keine Scan-Ausnahme, kein neues PostgreSQL-
Image und keine produktive Änderung sind erfolgt.

Siehe [Umsetzungsbericht](v0.5.1-review.md), [Update und Abnahme](deployment-v0.5.1.md)
und [Disaster Recovery](disaster-recovery.md). Eine MHD-Überschreitung ist eine
konservative Planungsregel und kein Nachweis verdorbener Lebensmittel.
