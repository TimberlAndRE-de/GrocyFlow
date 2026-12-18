# ADR: unabhängige PostgreSQL-Wartung und Client-Basis

Status: Architektur vom Owner am 18.12.2026 angenommen. Technische Abnahme offen.
Bezug: #70, Ausgangscommit `9fc131d6b3b248280f669cf080fe99c96aafaf34` (v0.5.1).

## Entscheidung

Die beiden dauerhaften Dienste bleiben App und PostgreSQL. Der Operator läuft
bedarfsweise. Alle Dienste behalten `restart: 'no'`. Schema 5, Manifest 1,
bestehende Migrationen, Frontend, Scanner und fachliche Verträge bleiben unverändert.

Die Datenbank verwendet das unveränderte offizielle `postgres:18-trixie`, fixiert
auf einen geprüften Linux/amd64-Digest. Der mitgelieferte `gosu` ist ausdrücklich
akzeptiert, ausschließlich bei UID/GID 999:999, ohne Root-Start, mit
no-new-privileges, internem Netz und ohne veröffentlichte Datenbankports.
Ein read-only eingebundenes Startskript verweigert fehlendes/falsches PGDATA
im Standardmodus `existing`. `initialize` ist eine ausdrückliche Neuinstallation
und muss anschließend wieder auf `existing` umgestellt werden.

App und Operator verwenden Debian 13 Trixie slim, separat gepinnte
PostgreSQL-18-Clients und weiterhin das Node-24-Binary aus dem bestehenden
digestgepinnten Node-Bookworm-Image. Build-Abhängigkeiten bleiben auf der bisherigen
Node-Basis. Native Module und Bibliotheken werden am fertigen Image ausgeführt.
`libpq5` bleibt ebenfalls ausdrücklich auf Major 18. Kein Serverpaket, kein
Server-Binary und kein Privilegienwechsel-Werkzeug gehört in diese Images.
Beide laufen standardmäßig als UID/GID 1000:1000. Root-eigene bestehende
Operator-Credentials können vom Host über stdin in eine private Container-tmpfs-Datei
übergeben werden; Originaldateien und ihre Inhalte/Rechte bleiben erhalten.

App und Operator bleiben versionierte, unveränderliche Release-Artefakte.
Die Datenbank wird unabhängig freigegeben. Beweglicher Tag und tatsächlich
getesteter Digest werden getrennt geführt; kein automatisches Deployment.
Renovate schlägt ausschließlich PRs vor und darf keine PG-/Node-Major- oder
Distributionswechsel durchführen. Alle bisherigen Tests, CodeQL, Audit und
Trivy-Gates bleiben bestehen. HIGH/CRITICAL mit verfügbarem Fix blockieren
weiterhin (Exit 1, ignore-unfixed); ungefixte Funde bleiben zusätzlich sichtbar.

## Folgen und Grenzen

- Weniger unbenötigte Pakete in App/Operator; Imagegrößen und Ressourcenwirkung
  werden gemessen, nicht aus der Paketliste als Einsparung behauptet.
- PostgreSQL-Minor-/OS-Updates benötigen keine neue GrocyFlow-Version, solange
  die geprüfte Client-/Schema-/Recovery-Kompatibilität erhalten ist. Erfordert
  ein zukünftiger Fix neue Clients, müssen App/Operator neu veröffentlicht werden.
- Ein Basisdigest und exakte PG-Paketpins fixieren nicht sämtliche transitiven
  Debian-Pakete. Vollständig bitidentische historische Rebuilds werden ohne
  vollständigen Paket-Snapshot nicht garantiert. Releases behalten die tatsächlich
  gebauten Images, Digests, Paketlisten, SBOMs und Herkunftsnachweise.
- Keine eigene Archiv-Infrastruktur wird eingeführt. Entfällt ein gepinntes Paket
  upstream, schlägt der Build fehl. Ein Wechsel zu einem signierten Archiv/Snapshot
  erfordert eine geprüfte Quellen-/Paketänderung; kein stilles Entpinnen.
- Falls das offizielle Image die Security-Gates nicht erfüllt, bleibt die
  technische Abnahme gesperrt. Kein automatischer eigener Security-Ableger und
  keine neue CVE-Ausnahme; Befund und Optionen gehen an den Owner.

## Verworfene Alternativen

Alpine und PostgreSQL 19 sind ausgeschlossen. Die vollständige Serverbasis in
App/Operator behält unnötige Angriffsfläche und Release-Kopplung. Ein selbst
gepflegtes DB-Image ist nur nach neuer Owner-Entscheidung eine Ausweichoption.

Nachweise und Abnahmegrenzen: [Implementierungsbericht](v0.6.0-review.md).
