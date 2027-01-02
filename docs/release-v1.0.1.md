# GrocyFlow v1.0.1 – Sicherheitswartung

Dieses Wartungsupdate betrifft die Image-Prüfungen und den Backup-Operator. Es gibt keine neuen Produktfunktionen. Schema 9, Backup-Manifest 1 und alle bisherigen Migrationen bleiben unverändert.

- [#83](https://github.com/TimberlAndRE-de/GrocyFlow/issues/83) trennt Trivy-Vollberichte, CycloneDX und blockierende Prüfungen. Behebbare HIGH- und CRITICAL-Schwachstellen, Secret-Treffer und technische Fehler eigener Images blockieren. Der Bericht weist die Ursache je Image aus.
- [#84](https://github.com/TimberlAndRE-de/GrocyFlow/issues/84) beseitigt sechs Paketmeldungen zu fünf CVEs aus dem Operator. Der temporäre Override für glob 15.0.14 gilt ausschließlich unter node-pg-migrate. [Entfernungskriterien und Sicherheitsregeln](container-maintenance.md) gelten weiter.
- Beide Richtungen der Wiederherstellung zwischen 1.0.0 und 1.0.1 wurden mit synthetischen PostgreSQL-18-Daten geprüft. Die Schutzmechanismen nach Restore bleiben aktiv.

## Betrieb

[Upgrade und Rollback mit Dockhand](deployment-v1.0.1.md) betreffen App und einmaligen Operator für linux/amd64. Ausschließlich die verifizierten Digests des jeweiligen Releases übernehmen. Das offizielle PostgreSQL-Image bleibt separat gepflegt. Kein Datenbankupdate, keine Migration und keine neuen Secrets für dieses Update.

Ungefixte Befunde bleiben im Vollbericht sichtbar. PostgreSQL wird informativ überwacht. Die [synthetischen Tests](v1.0.1-review.md) ersetzen keine Abnahme auf dem eigenen NAS. Für eine tatsächliche Wiederherstellung gelten die [Recovery-Regeln](disaster-recovery.md).
