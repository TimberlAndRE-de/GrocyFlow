# GrocyFlow v0.6.0

Infrastrukturrelease auf Basis v0.5.1. Die produktive Umstellung führt der Owner
anhand der Upgrade-Anleitung durch; kein automatisches Deployment.

- PostgreSQL wird als unabhängig gepflegtes offizielles `postgres:18-trixie`
  mit beweglichem Tag für Dockhand verwendet; getestete Digests werden dokumentiert.
  UID/GID 999:999, Netzwerkisolation und manuelles
  Startverhalten bleiben erhalten. Ein Startschutz trennt Upgrade und Neuinstallation.
- Security-Scans der offiziellen DB informieren und überwachen. Die bestehenden
  blockierenden Security-Gates für eigene App-/Operator-Images bleiben unverändert.
- App und Operator verwenden Debian-Trixie-Clients für PostgreSQL 18 anstelle
  einer vollständigen Serverbasis. Node 24 bleibt erhalten; beide Images starten
  als UID/GID 1000:1000 und enthalten keine Server-/Privilegienwechsel-Werkzeuge.
- Renovate schlägt geprüfte Updates per PR vor. Tägliche Inventar- und wöchentliche
  Tag-Security-Prüfungen laufen unabhängig vom GrocyFlow-Release. Kein Automerge,
  kein automatisches Produktivupdate.
- Schema 5, Manifest 1, bestehende Migrationen, Scanner, Frontend, Buchungen und
  sämtliche fachlichen Verträge bleiben unverändert. Genau zwei permanente Dienste,
  Operator bedarfsweise und weiterhin `restart: 'no'`.

Konkrete veröffentlichte App-/Operator-Referenzen, externer DB-Digest und tatsächliche
Paketstände werden ausschließlich nach bestandenen Release-Gates aus den
verifizierten Artefakten ergänzt. Es gibt keinen neuen GrocyFlow-PostgreSQL-Tag.

Siehe [ADR](adr-container-maintenance.md),
[Implementierungs- und Testbericht](v0.6.0-review.md),
[manuelles Upgrade/Rollback](deployment-v0.6.0.md) und
[unabhängige Wartung](container-maintenance.md).
