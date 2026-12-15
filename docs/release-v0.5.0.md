# GrocyFlow v0.5.0

**Im Hintergrund intelligent. Im Vordergrund einfach.**

Vom Owner nach technischem Review freigegebener Funktionsrelease aus PR #59.
Die produktive Installation und der spätere private Haushaltsbootstrap bleiben
separate Owner-Aktionen. Alle Issues bleiben bis zur jeweiligen manuellen Abnahme offen.

## Änderungen

- #51: lesbarer OFF-Informationsdialog mit Produktbild/-status, Marke, Packung,
  Barcode, formatierter deutscher Nährwerttabelle und tatsächlicher Bezugsgröße,
  Nutri-Score, Zutaten/Allergenen, Quellen und Lizenzen. Fehlende Werte sind nicht
  null; zubereitete/verkaufte Werte und Schätzungen werden nicht vermischt.
- #52: nachvollziehbare optionale OFF-/Bildfehler mit begrenzten strukturierten
  Logs und Warnungen. Bestätigte Buchungen bleiben bestehen, alte gültige Daten
  und Bilder bleiben bei fehlgeschlagenem Refresh erhalten. Die ursprüngliche
  Ursache des gemeldeten Bildproblems wird nicht als bewiesen behauptet.
- #53: gemeinsame persistente Glocke, Verlauf, gelesen/ungelesen, Objektlinks,
  Typ-/Toast-Einstellungen und serverseitige Fälligkeits-/Mindestbestandsprüfung.
  Deduplizierte Zustandsübergänge und verifizierte Backup-Ergebnisse. Keine
  Scannerunterbrechung durch unkritische Hinweise, kein E-Mail-Dienst.
- #54: ein Produktmenü gleichzeitig, sichere Außentipp-/Escape-Schließung und
  Fokusverwaltung ohne dahinterliegende Bestandsbuchung.
- #55: 391 bearbeitbare Produktarten in 16 Kategorien, Mindestbestand 0, sinnvolle
  Basiseinheiten, Synonyme und 269 Arten mit belegten Original-OFF-Zuordnungen.
  189 unveränderte lokale Food Icon Pack Classic-SVGs, ergänzende lokale Lucide-
  Symbole und dokumentierte Attribution. Bestehende eigene Arten/IDs/Einheiten/
  Minima bleiben erhalten; Konflikte werden ausgewiesen statt automatisch verbunden.
- #56: konservative lokale Vorschläge für unbekannte Barcodes anhand Taxonomie,
  Hierarchie, mehrsprachiger Synonyme und Ausschlüsse. Keine geschätzte Umrechnung
  von Masse/Volumen oder Stück/Packung. Nur bereits bestätigte sichere Regeln
  erlauben automatische Anlage; manuelle Zuordnungen bleiben geschützt.
- #57: Kategorie-Kacheln und klassische Einkaufsliste mit Suche, Einkaufswagen,
  Fortschritt und persistenter Darstellung. Dieselben exakten Bedarfe, manuellen
  Wünsche und Packungen; Haken und Abschluss buchen keinen Bestand.
- #58: zentrale Stammdaten-/Anwendungseinstellungen und About mit tatsächlicher
  Version, Build-Commit, Schemavertrag und Repository-/Release-/DR-/Lizenzlinks.

Bekannte Barcode-Einlagerung und direkter Verbrauch behalten ihre Schritte und
führen keine neuen OFF-/Matching-Anfragen aus. Exakte Mengen, atomare Receipts,
Epoch, Versionsprüfungen, FEFO und gezielter Chargenverbrauch bleiben erhalten.

## Upgrade und Recovery

**Einmalige explizite additive Migration von Schema 4 auf 5. Kein Start-Migrationslauf.**
App **und temporärer Operator** werden auf 0.5.0 aktualisiert. PostgreSQL bleibt
unverändert bei:

```text
ghcr.io/timberlandre-de/grocyflow:0.4.0-postgres@sha256:5da6bd3805d2ab9be6a08519df19b1dd862c0a8c2a1d6823a8db35e3055553b6
```

Operator 0.5.0 unterstützt Schema-4- und Schema-5-Backups/Restores mit dem jeweiligen
Schemadigest und Manifestformat 1. Operator 0.4.0 unterstützt Schema 5 nicht.
Vor Migration mit Operator 0.4.0 einen geschützten Schema-4-Satz erstellen und
verifizieren; App stoppen, PostgreSQL weiterlaufen lassen, Operator wechseln,
explizit migrieren und alte Daten vergleichen. Erst danach die neue App starten
und einen Schema-5-Satz erzeugen/verifizieren. Alle ursprünglichen Secrets bleiben
erhalten. Keine neue ENV-Pflichtvariable, kein struktureller Compose-Umbau und
weiterhin genau zwei permanente Dienste mit `restart: "no"`.

Compose/.env: `/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow`.
Persistente Daten: `/volume1/docker/grocyflow`.
Nach Migration ist ein bloßer App-Image-Rollback nicht unterstützt. Rückkehr zu
Schema 4 benötigt das passende Backup, frische Ziele, Datenprüfung, Epoch/ACK und
physischen Abgleich aller späteren Änderungen.

- [Ausführbare Upgrade-/Rollback-Anleitung und Abnahme](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.5.0/docs/deployment-v0.5.0.md)
- [Eigenständige deutsche Disaster-Recovery-Anleitung](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.5.0/docs/disaster-recovery.md)
- [Vollständiger Katalog und Matching-Grenzen](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.5.0/docs/catalog-v0.5.0-review.md)
- [Optimierungen und Lizenzen](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.5.0/docs/catalog-v0.5.0-optimization.md)
- [Review, Testmatrix und Screenshots](https://github.com/TimberlAndRE-de/GrocyFlow/blob/v0.5.0/docs/v0.5.0-review.md)

## Verifikation und Grenzen

Vollständige Unit-/Fault-, PostgreSQL-, HTTP-, Desktop-/Mobile-Browser-, historische
Grocy- und Backup-/Restore-Regression; Typechecks, Lint, Builds, Audit, gehärteter
Container-Smoke, Trivy und CodeQL. Zusätzliche Release-Gates verlangen exakt den
main-Commit mit grüner finaler CI. App und Operator werden als AMD64-Kandidaten
gegen das unveränderte veröffentlichte PostgreSQL getestet, gescannt und ohne
Neubau veröffentlicht. Anonyme Pulls, OCI-Version/Source-Commit, tatsächliche
Container-About-Metadaten und erneutes Schema-4/5-Rehearsal prüfen die Images.
Versionierte Tags werden nicht überschrieben; keine neuen rollierenden Aliase.

Die finale Matrix umfasst 476 Unit-/Fault-Tests, 117 PostgreSQL-Prüfungen,
6 HTTP-Fälle, 46 Standalone- und 48 historische Browserfälle, 62 historische
Grocy-4.7.1-Prüfungen und 12 M5-Prüfungen. Das erweiterte Rehearsal erzeugt den
Schema-4-Satz mit dem tatsächlich veröffentlichten Operator 0.4.0 ohne Source-
Overlays und prüft Version/Commit/Schema über die About-API des gebauten Containers.
Exakte Ergebnisse sind in den zum Release-Commit gehörenden Actions-Läufen verlinkt.

Physische Android-/iOS-/PWA-Prüfung, reale NAS-HDD/Btrfs-Zeiten, Synology-SSH-/
Passwortmanager-Transfer und Restore aus dem tatsächlichen externen Dockhand-Archiv
sind **noch nicht als bestanden bestätigt**. Lokale/CI-Fixtures belegen keine
TIMBERHOME-Latenz oder NAS-RTO. Keine Produktionsmigration/-installation und kein
Haushaltsimport werden durch diesen Release durchgeführt.
