# Dockhand – Upgrade und Rollback zwischen 1.0.0 und 1.0.1

Erst nach Veröffentlichung und gesonderter Betriebsfreigabe anwenden. Gilt für eine bestehende, gesunde Installation mit Schema 9. Für ältere Versionen zuerst den [bisherigen Upgrade-Pfad](deployment-v1.0.0.md) beachten.

## Was geändert wird

| Einstellung                            | Upgrade                                            | Rollback                         |
| -------------------------------------- | -------------------------------------------------- | -------------------------------- |
| GF_APP_IMAGE                           | 1.0.1 mit verifiziertem Release-Digest             | bisheriger 1.0.0-Digest          |
| GF_OPERATOR_IMAGE                      | 1.0.1-operator mit verifiziertem Release-Digest    | bisheriger 1.0.0-operator-Digest |
| GF_DATABASE_IMAGE und GF_DATABASE_MODE | unverändert, vorhandener Cluster im Modus existing | unverändert                      |

Die vollständigen App- und Operator-Referenzen einschließlich `@sha256:` aus den **veröffentlichten** Releases [1.0.1](https://github.com/TimberlAndRE-de/GrocyFlow/releases/tag/v1.0.1) und [1.0.0](https://github.com/TimberlAndRE-de/GrocyFlow/releases/tag/v1.0.0) übernehmen. Vor Veröffentlichung gibt es keine freigegebenen 1.0.1-Digests. Die IDs aus PR-Builds sind hierfür ungeeignet.

Dockhand liest GF_APP_IMAGE für app-m5. GF_OPERATOR_IMAGE zusätzlich in der privaten Operatorshell und ihren Skripten aktualisieren. Der Operator ist kein dauerhafter Compose-Dienst. Projektname, Datenpfade, Netz, Ports, Origin, Rollen, Originalschlüssel, Mail-Overlay, Zeitplan und restart no bleiben gleich. Keine neue Compose-Datei oder Pflichtvariable. Die private Umgebung nicht durch Beispieldateien ersetzen. Automatische Updates, Redeploy und automatischen Start ausgeschaltet lassen.

## Upgrade von 1.0.0 auf 1.0.1

1. Gesunden Ausgangszustand dokumentieren. Beide bisherigen Digests, laufenden DB-Digest, Projekt und private Konfiguration sicher aufbewahren. App und Operator 1.0.1 vorab per Digest für linux/amd64 laden, OCI-Version, Revision und Herkunft mit dem Release vergleichen. Bei Abweichung abbrechen.
2. Wartungsfenster öffnen, Benutzerzugriffe sperren, offene Befehle und Buchungen klären. Keine laufende Sicherung unterbrechen. In Dockhand nur app-m5 geordnet stoppen. db-m5 und seine Volumes unverändert lassen. Keine zweite App starten.
3. Mit der [Operatorfunktion](deployment-v1.0.0.md) und dem bisherigen Operator `gf_operator backup` ausführen. Die zurückgegebene Satz-ID als SET verwenden. `gf_operator verify "/backups/$SET"` muss erfolgreich sein. Sicherung samt Medien und die getrennt gesicherten Originalschlüssel extern verfügbar halten. Bei Fehlern nicht umstellen.
4. Beide Referenzen wie oben ändern. Mit dem neuen Operator dieselbe Sicherung verifizieren und `gf_operator validate` ausführen. Kein bootstrap, migrate, admin-bootstrap oder Restore auf dem laufenden Cluster.
5. In Dockhand die aufgelöste Konfiguration prüfen und nur app-m5 neu erstellen. Falls die Oberfläche zugleich db-m5 neu erstellen oder aktualisieren würde, abbrechen und die Änderung auf app-m5 begrenzen. Keine Neuinitialisierung und kein Löschen von Volumes.
6. Vor Freigabe den unten beschriebenen Abnahmetest durchführen. Bei Fehlern Schreibzugriffe gesperrt lassen und den Rollback durchführen.

## Rollback von 1.0.1 auf 1.0.0

1. Erneut Schreibzugriffe sperren, ausstehende Aktionen klären und nur app-m5 geordnet stoppen. Bei intaktem Datenbestand mit dem aktuellen Operator einen neuen Sicherungssatz erstellen, verifizieren und getrennt aufbewahren. Bei Verdacht auf Datenbeschädigung zuerst den Zustand sichern und die Ursache klären.
2. Die dokumentierten 1.0.0-Referenzen in Dockhand und Operatorshell wiederherstellen. Beide Digests und OCI-Metadaten gegen das alte Release prüfen. Das alte Image enthält die bekannten Paketbefunde. Die Rückkehr ist eine zeitlich begrenzte Betriebsentscheidung.
3. Mit dem 1.0.0-Operator den neuen Satz prüfen und `gf_operator validate` ausführen. Bei Erfolg app-m5 mit dem bisherigen 1.0.0-Digest am selben unveränderten Datenbestand neu erstellen. Keine Rückmigration. Ein routinemäßiger Restore würde spätere Buchungen verlieren.
4. Wenn tatsächlich Daten wiederhergestellt werden müssen, auf einem separaten, leeren Ziel nach [Recovery-Anleitung](deployment-v1.0.0.md) vorgehen. Die Rückwärtsprobe betrifft Schema 9 und Manifest 1. Keine Rücksicherung auf ein belegtes Ziel. Vor Umschaltung Daten und Medien abgleichen, fehlende Buchungen manuell klären, neue Epoche beachten und nur die geprüfte Backup-ID bestätigen. Mail bleibt bis zur gesonderten Reaktivierung in Quarantäne.

## Abnahme vor Wiederöffnung

Gesundheit beider Dienste und `/healthz` prüfen. In der App mit einem bestehenden Konto anmelden und unter „Über GrocyFlow“ Zielversion, Quell-Commit und Schema 9 abgleichen. Bestände, Medien, Einkauf und Verlauf stichprobenartig prüfen. Backupstatus und Mailzustand kontrollieren. Mit dem Zieloperator eine Sicherung erstellen und verifizieren. Bei ungeklärtem Ergebnis keine Buchung wiederholen. Erst nach fachlicher Freigabe Benutzerzugriffe öffnen.
