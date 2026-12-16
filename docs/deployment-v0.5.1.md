# v0.5.1 – App-/Operator-/PostgreSQL-Update und Abnahme

**Release freigegeben; produktive Installation ausschließlich separat durch den Owner.**
Der Owner bestätigt: v0.5.0 wurde auf TIMBERHOME mit erfolgreicher Schema-5-
Migration, Datenintegritätsprüfung und Healthchecks installiert. Erste Desktop-/
Android-Prüfungen waren positiv. Das ist keine Abnahme der neuen v0.5.1-Funktionen
und kein Nachweis für iOS, NAS-RTO oder externe Dockhand-Wiederherstellung.

## Kompatibilität

- Schema **5**, unveränderter Schemadigest und **Manifest 1**. Keine neue Migration
  und kein Migrationslauf beim App-Start oder Routine-Update.
- App und temporärer Operator werden nach separater Freigabe gemeinsam auf
  **0.5.1** aktualisiert. Operator unterstützt weiterhin Schema-4/5-Sätze.
- PostgreSQL bleibt **18**, erhält aber gemäß Owner-Entscheidung ein neues
  Security-Image **0.5.1-postgres**. Der bisherige 0.4.0-Digest wird nicht verändert
  oder überschrieben. PGDATA, Mount, Cluster, Rollen und Secrets bleiben erhalten.
- Keine neuen Pflichtvariablen oder Secrets, keine neuen permanenten Dienste,
  keine strukturellen Compose-/ENV-Änderungen. Vorhandene Secrets unverändert.
- Compose/.env: `/volume1/docker/dockhand/stacks/TIMBERHOME/grocyflow`.
  Daten: `/volume1/docker/grocyflow`. Bestehende URL, Loopback-Port 8102,
  private Datenbank und `restart: "no"` bleiben erhalten.

## Owner-Schritte nach Freigabe

Der Owner hat den Release einschließlich des gepatchten PostgreSQL-Images
freigegeben. Siehe den ausführbaren
[kontrollierten PostgreSQL-Imagewechsel mit Backup, Fingerprints und Rollback](security-v0.5.1-postgres.md).
Dieser Schritt ist vor dem App-Start separat abzuarbeiten und abzunehmen.
Verifizierte veröffentlichte Digests aus dem [offiziellen Release](https://github.com/TimberlAndRE-de/GrocyFlow/releases/tag/v0.5.1)
verwenden und den vollständigen Pipeline-Erfolg prüfen. Alte 0.4.0-Digests sind kein gepatchter Ersatz.
Keine `sh`-Blöcke direkt in eine interaktive Root-Shell einfügen: gemeinsamen
Funktionsblock und gewählten Ablauf als private Datei in separatem `sh` ausführen,
wie im DR-Runbook beschrieben. Compose v2.20.1-Statusfehler oder fehlgeschlagene
Prüfungen beenden dann den Ablauf, nicht die SSH-Sitzung. `docker inspect` muss
den gestoppten Zustand bestätigen; kein Ersatz durch `|| true`.

Der Owner hat das heutige Schema-5-Backup bereits als erfolgreich erstellt und
verifiziert bestätigt. Die konkrete private Backup-ID beim späteren Upgrade erneut
verifizieren; nach zwischenzeitlichen Buchungen einen aktuellen Sicherungspunkt
bilden. Der Agent hat weder das Backup noch TIMBERHOME geöffnet.

1. Verifizierte **unveränderliche** neue App-/Operator-/PostgreSQL-Referenzen und Source-SHA
   aus den späteren Release Notes übernehmen. Bis dahin keine neuen Tags raten.
   Bisherige drei Digests und Compose/.env privat archivieren.
2. Household-Buchungen pausieren, App geordnet stoppen, PostgreSQL weiterlaufen
   lassen. Mit dem bisherigen Operator einen geschützten Schema-5-Satz erzeugen
   und verifizieren; vollständige ID privat festhalten. Die SSH-Funktionen im
   [DR-Runbook](disaster-recovery.md) auf das **vorhandene** Projekt anwenden.
3. Das Backup-Fenster beachten: vor Dockhand 00:30 gilt der feste Puffer ab 00:25.
   Kein Start-Override und kein Retry. Nach 00:30 zuerst den tatsächlichen externen
   Dockhand-Abschluss prüfen. Bei Operator 0.5.0 kann die Meldung noch generisch
   sein; neuen Operator 0.5.1 nur anhand des verifizierten Digests auswählen.
4. Mit dem neuen Operator `restore_operator validate` auf dem vorhandenen Schema 5
   ausführen; **kein `migrate`**, kein `bootstrap`, kein Restore für das Routine-
   Update. Schema, Images, Chargen-/Bewegungsbilanz und Original-Secrets prüfen.
5. Zuerst den verlinkten kontrollierten PostgreSQL-Imagewechsel samt Prüfung
   durchführen: nur `GF_DATABASE_IMAGE` ändern, bestehendes PGDATA weiterverwenden.
   Anschließend die vorhandenen öffentlichen Image-Verweise `GF_APP_IMAGE` und
   `GF_OPERATOR_IMAGE` in der lokalen `.env` auf verifizierte 0.5.1-Digests ändern.
   `stack config --quiet` ausführen, anschließend `stack up -d --no-deps app-m5`.
   Lokalen und HTTPS-Healthcheck sowie About mit tatsächlicher Version/Commit/5
   prüfen. Alle Browser/PWAs neu laden, alte unklare Vorgänge ausdrücklich abgleichen.
6. Einen neuen geschützten Schema-5-Satz mit Operator 0.5.1 erzeugen/verifizieren.
   Erst nach technischer und fachlicher Abnahme Household-Buchungen freigeben.

Bei einem Fehler App gestoppt lassen bzw. wieder stoppen. Keine Bestandsbuchung
erneut senden, keine Sperren oder Teilsets pauschal löschen. Das DR-Runbook bleibt
für echte Wiederherstellung maßgeblich; die Live-Kopie eines PG-Verzeichnisses ist
kein verifiziertes Recovery-Verfahren.

## Routine-Rollback ohne Schema-Downgrade

Die vorherigen unveränderten App-/Operator-0.5.0-Referenzen aus dem privaten Archiv
verwenden. App stoppen, nur diese beiden `.env`-Imagewerte zurücksetzen,
`stack config --quiet` und `stack up -d --no-deps app-m5`, danach Health/About/
Bestände prüfen. **Keine Datenbank zurückspielen**, sofern kein tatsächlicher
Daten-Recovery-Fall vorliegt: bestätigte Buchungen sollen erhalten bleiben.
Schema 5 und alle Receipts/Secrets/Images sind kompatibel.
Das gepatchte PostgreSQL-Image dabei bevorzugt behalten. Ein Datenbank-Image-
Rückwechsel ist ein **eigener** kontrollierter Notfallschritt im verlinkten
Runbook: nur nach sauberem Stop und nachgewiesen gleichem PostgreSQL-Binärstand;
der alte Digest bringt den bekannten CVE zurück. Kein pauschales PG-Downgrade.

Fachlich gilt beim alten 0.5.0-Code wieder der physische statt verfügbare Bestand
für die Einkaufsplanung; neue Statuscodes können dort nur als Code erscheinen.
Das ist kein Verlust physischer Mengen. Die Rückkehr zu Schema 4/v0.4.2 wäre ein
anderer Vorgang mit passendem Backup, frischem Ziel, Epoch/ACK und privatem
Bestandsabgleich; siehe korrigierte [Schema-4/5-Anleitung](deployment-v0.5.0.md).

## Manuelle Abnahme für TIMBERHOME

- [ ] Vorher-/Nachher-Sätze verifiziert, ursprüngliche Secrets separat verfügbar.
- [ ] About zeigt tatsächliches 0.5.1, freigegebenen SHA und Schema 5. Kein
      Migrationslauf, genau zwei permanente Dienste, neuer PostgreSQL-Digest geprüft.
- [ ] Kontrollierter PostgreSQL-Imagewechsel: Original-PGDATA/Cluster, fachliche
      Fingerprints, Rollen, Schema und Secrets unverändert; Mindestpaketstände,
      Restart/Health und neues verifiziertes Backup bestätigt.
- [ ] Android/iOS/Desktop: Hochformatkamera füllt Breite ohne Verzerrung, sichtbarer
      Erkennungsrahmen stimmt mit Vorschau überein; Light/Dark/kleine Displays.
- [ ] Einlagern und Verbrauchen: zwei Sekunden Sperre für gleiche/andere Codes,
      Dialog bestätigt/abgebrochen, manuelle Eingabe bleibt möglich. Gehaltener
      bereits akzeptierter Barcode bleibt zusätzlich bis beobachteter Absenz
      gesperrt. Kein doppeltes positives Feedback, Kamera nach Schließen aus.
- [ ] Chargenaktionen MHD/Minus gleich groß und auf gleicher Höhe, Touch/Tastatur
      erreichbar; ganze Charge weiterhin exakt einmal verbrauchen.
- [ ] Letzte Charge verbrauchen: Karte verschwindet. Barcode/Metadaten/Historie
      bleiben erhalten, erneute Einlagerung zeigt dieselbe Produktkarte wieder.
- [ ] Nur abgelaufene Chargen bleiben physisch sichtbar. Beispiel Toastbrot:
      250 g gültig + 250 g abgelaufen, Minimum 500 g → physisch 500 g, verfügbar
      250 g, abgelaufen 250 g, automatischer Bedarf 250 g.
- [ ] Heute/gestern/morgen, MHD/Verbrauchsdatum, ohne Datum, mehrere Produkte,
      exakte Umrechnungen, Datum nachträglich ändern; keine erfundene g/ml-Konversion.
- [ ] Manuelle Wünsche, Packungen, Freitext, Warenkorb und Einkauf abschließen
      erhalten ihre Semantik und lösen keine Bestandsbewegung aus.
- [ ] Lokaler Tageswechsel und Wiederaufnahme nach mobilem Ruhezustand: Bedarf,
      Verfügbarkeit und Meldungen konsistent, keine mehrfachen identischen Warnungen.
- [ ] Backup-Startablehnung verständlich in CLI/Status/Diagnostik/UI, letzter Erfolg
      erhalten. Reale Deadline-/NAS-Dauer und tatsächlicher Dockhand-Abschluss geprüft.
- [ ] Externe Dockhand-Wiederherstellung/Passwortmanager-/SSH-Transfer separat
      praktisch abnehmen; lokale/CI-Rehearsals belegen keine NAS-RTO.

Ein überschrittenes MHD ist kein automatischer Verderbnachweis. Die Regel ist
ausschließlich konservative Einkaufsplanung: kein Ausbuchen/Löschen, keine
künstliche Bewegung. Bestehende FEFO-/Chargen-Verbrauchsmöglichkeiten bleiben.
Private Inventurübernahme bleibt ein späterer separat freizugebender externer
Vorgang einschließlich Abgleich zwischenzeitlicher physischer Bestandsänderungen.
