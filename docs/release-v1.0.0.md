# GrocyFlow v1.0.0 – Entwurf der Release Notes

**Unveröffentlicht.** Die technische [Lokalabnahme](v1.0.0-m6-review.md) ist abgeschlossen. **Die praktische NAS-, Dockhand-, Smartphone- und PWA-Abnahme steht bei Veröffentlichung noch aus.** Sie erfolgt erst im gesondert freigegebenen [Wartungsfenster](timberhome-v1.0.0.md) vor Öffnung des regulären Schreibbetriebs. Echte Gmail-Zustellung ist separat zu prüfen. Keine Image-Referenz in diesem Entwurf ist zur Installation freigegeben.

## Änderungen gegenüber v0.6.0

- Persönliche Anmeldung, Rollen, Benutzerverwaltung, Sitzungswiderruf und persönliche Einstellungen ersetzen den gemeinsamen Zugang.
- Die Aktivitätshistorie zeigt Bestands- und Einkaufsänderungen. Administrative Ereignisse sind separat geschützt.
- In-App-Benachrichtigungen und optionaler SMTP-Versand mit persönlicher Bestätigung, Tageszusammenfassung, persistenter Outbox und begrenzten Wiederholungen.
- Produkte ohne Barcode lassen sich anlegen, nachfüllen und später mit einem Barcode verknüpfen. Die aktualisierte Produktsuche erhält bestehende Daten bei optionalen Fehlern.
- Optionaler Haushaltsname in der angemeldeten Kopfzeile. Haushalte benötigen weiterhin eigene Installationen.

## Upgrade und Rückfall

Vor dem [Upgrade](deployment-v1.0.0.md) alle Buchungen abgleichen und eine geprüfte Schema-5-Sicherung einschließlich Medien anlegen. Original-Secrets getrennt sichern. Schema 6 bis 9 explizit mit dem Operator anwenden und den ersten Administrator einmalig einrichten. Alte Sitzungen und das gemeinsame Passwort sind nicht weiter verwendbar. Für SMTP den extern gesicherten [Mail-Schlüssel](v1.0.0-m4-operations.md) separat verwalten.

Bei Rückfall die alte Sicherung mit dem zugehörigen Operator in einem leeren Schema-5-Ziel wiederherstellen. Neue Buchungen vor dem Umschalten separat abgleichen. Eine direkte Rückmigration ist nicht vorgesehen.

## Freigabe und Nachweise

Freigabe E wurde am 27.12.2026 nach erfolgreicher Abschluss-CI von PR #80
(Run 52096542163, Commit 78dd3cef) erteilt. Tag und Veröffentlichung nur nach
vollständig erfolgreicher CI des finalen main-Commits. Die veröffentlichte
Release-Beschreibung wird durch den Workflow um den tatsächlichen Commit, die
geprüften Digests und Wiederherstellungs-/Security-Nachweise ergänzt. Keine
Produktivfreigabe; #68 und #78 bleiben bis zur praktischen Abnahme offen.

## Vor Veröffentlichung zu ergänzen

Endgültigen Commit, Tag, App- und Operator-Digests, getesteten PostgreSQL-Digest, Paketbestand, CI- und Sicherheitsberichte, Recovery-Zeiten, ausstehenden Gerätestatus und dokumentierte Owner-Entscheidungen für den tatsächlichen Releasekandidaten eintragen.
