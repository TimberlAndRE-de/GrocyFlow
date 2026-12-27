# GrocyFlow v1.0.0 – Installation, Dockhand und Rückkehr zu v0.6.0

**Entwurf zur späteren Freigabe F. Für TIMBERHOME gilt vorrangig das [Wartungsfenster](timberhome-v1.0.0.md).** Alle nachfolgenden Betriebsschritte sind für das später genehmigte Wartungsfenster bestimmt. Die Beispiele enthalten keine freigegebenen Image-Referenzen. [Prüfplan](v1.0.0-m6-plan.md) und [lokaler Bericht](v1.0.0-m6-review.md).

## Installation und Trennung

1. Pro Haushalt ein eigenes Projekt mit `compose.production.yaml`, `ops/db-entrypoint.sh` relativ dazu und einer privaten Kopie von `.env.production.example` außerhalb des Git-Verzeichnisses verwenden. In Dockhand Projektname und GF_PROJECT identisch setzen. Für jeden Haushalt eigene absolute Daten- und Secretpfade, eine eigene HTTPS-Origin ohne Pfad und einen eigenen Loopback-Port wählen. Beispiel A und B verwenden verschiedene Hostnamen und Ports 8102 und 8103. Nur unterschiedliche Ports am selben Host trennen Cookies nicht. Keine gemeinsame Proxy-Cachezone für private Inhalte. HTTPS bis zum vertrauenswürdigen Proxy, Host und Origin exakt prüfen.
2. GF_HOUSEHOLD_NAME ist eine optionale, kurze Beschriftung der angemeldeten Kopfzeile. Svelte gibt sie als Text aus. Leer lassen für die Standardansicht. Nach Änderung App-Container neu erstellen. Die Installation bleibt an ihr Projekt und ihre Daten gebunden. Name, Manifest und Farbe sind keine Zugriffskontrolle.
3. Geprüfte App- und Operator-Digests aus dem späteren Releaseprotokoll übernehmen. Für das offizielle postgres:18-trixie die lokale linux/amd64-Auflösung dokumentieren, PG18 ab 18.7 und mindestens den bereits installierten Minor wählen. Dockhand darf Updates anzeigen. Auto-Update, automatisches Redeploy und Start nach Neustart bleiben aus. Ausschließlich app-m5 und db-m5 mit restart no betreiben. Der Operator läuft kurzzeitig im privaten Projektnetz. Keine Datenbankports freigeben.
4. Leere Zielverzeichnisse vorbereiten. postgres gehört UID/GID 999, images und backups UID/GID 1000. Private Verzeichnisse 0700, Dateien nur für erforderliche Identitäten lesbar. Den Datenbank-Passwortmount für UID 999 und runtime.json sowie backup.json für UID 1000 im Container prüfen. Keine global lesbaren Secrets. Secret-Erzeugung nur bei Neuinstallation über `secrets /private/secrets` im temporären Operator mit privatem beschreibbarem Elternmount außerhalb von /app und noch nicht vorhandenem Ziel. Keine bestehenden Secrets ersetzen.
5. Compose-Konfiguration in Dockhand vor dem Start mit der lokalen Auflösung vergleichen. GF_DATABASE_MODE=initialize ausschließlich einmal für ein geprüft leeres Ziel. Nur db-m5 starten, Gesundheit prüfen, auf existing umstellen, nur db-m5 neu erstellen und Zustand erneut prüfen. Bei bestehendem Cluster immer existing. Nach erfolgreicher Initialisierung einmal bootstrap ausführen. Für eine leere Neuinstallation folgt migrate 9. Für eine Wiederherstellung stattdessen den separaten Restore-Ablauf wählen.

## Operator unter Linux

Die folgenden Funktionen setzen die geprüften Pfade und Referenzen in der privaten Operatorshell voraus. Die privaten Dateien selbst bleiben außerhalb der Shellvariablen. Die Datei GF_ENV ist dieselbe private Compose-Konfiguration wie in Dockhand. Permanente Container während Wartungsarbeiten nicht parallel durch Dockhand ändern. Jeweils nur einen Schritt nach erfolgreich geprüftem Vorgänger ausführen.

```sh
gf_compose() (
  set -eu
  docker compose -p "${GF_PROJECT:?}" --env-file "${GF_ENV:?}" -f compose.production.yaml "$@"
)
gf_operator() (
  set -eu
  case "$1" in
    bootstrap) role=operator ;;
    migrate|admin-bootstrap|admin-recover) role=migration ;;
    backup|verify|list|reconcile) role=backup ;;
    validate|restore|ack) role=restore ;;
    *) exit 2 ;;
  esac
  case "$1" in
    admin-bootstrap|admin-recover)
      set -- --mount "type=bind,source=${GF_ADMIN_FILE:?},target=/run/secrets/admin.json,readonly" "${GF_OPERATOR_IMAGE:?}" "$1" /run/secrets/admin.json ;;
    *) set -- "${GF_OPERATOR_IMAGE:?}" "$@" ;;
  esac
  docker run --rm --pull never --network "${GF_PROJECT:?}_database" \
    --user 1000:1000 --read-only --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /tmp:size=64m,mode=1777 \
    --mount "type=bind,source=${GF_SECRETS_DIR:?}/$role.json,target=/run/secrets/operator.json,readonly" \
    --mount "type=bind,source=${GF_DATA_DIR:?}/images,target=/images" \
    --mount "type=bind,source=$GF_DATA_DIR/backups,target=/backups" "$@"
)
```

Der Operator benötigt einen passenden Backup-Schlüssel. Für den temporären Administrator eine private JSON-Datei mit username, displayName und password erstellen, als GF_ADMIN_FILE nur deren absoluten Pfad angeben. Passwort mindestens 12 Zeichen und einmalig. Die Datei danach sicher entfernen. Kein Passwort in Argumenten oder Logs.

## Upgrade von Schema 5

- Alte App-Version, DB-Minor, Digests, Konfiguration, extern gesicherte Schlüssel, Medien und Speicherreserve dokumentieren. Alle offenen Buchungen am Server abgleichen. Wartungszugang beschränken, reguläre Benutzer sperren, laufende Sicherung abschließen lassen, App und damit Scheduler geordnet anhalten. DB bleibt aktiv. Vorher-Zählungen und exakte Werte nach ID exportieren. Bei unklarem Buchungsstatus abbrechen.
- Mit bisherigem Operator `gf_operator backup`, dann `gf_operator verify "/backups/$SET"` für die tatsächlich zurückgegebene Satz-ID. Sicherung und Schlüssel getrennt extern sichern. In leerem Zweitprojekt mit altem Operator restaurieren und prüfen. Erst danach neuen Operator auswählen. Keine automatische Migration beim Start.
- Nacheinander `gf_operator migrate 6`, `gf_operator migrate 7`, `gf_operator migrate 8`, `gf_operator migrate 9` ausführen. Nach jedem Schritt Exitcode, Schemavertrag und fachlichen Vergleich prüfen. Keine Reparatur durch Änderungen an Migrationsdateien. Bei Abweichung Betrieb gesperrt lassen.
- `gf_operator admin-bootstrap` einmalig, anschließend `gf_operator validate`. Erster Admin meldet sich persönlich an, wechselt das temporäre Passwort und meldet sich neu an. Weitere Konten individuell einrichten. Für ein bestehendes aktives Administratorkonto nur den dokumentierten [Recovery-Weg](v1.0.0-m1-operations.md) verwenden. Gemeinsames Altpasswort, alte Sessions und ausstehende Aktionen niemals übernehmen.
- Vor Freigabe Barcode-, Produkt-, Typ-, Regel-, Override-, Chargen-, Bewegungs-, Bild- und Einkaufsdaten samt erledigten Einträgen, Bruchteilen und Receipts vergleichen. Bilddateien per SHA-256 prüfen. Frühere Vorgänge bleiben ohne erfundenen Benutzer. Neue Sicherung erstellen und verifizieren. App manuell starten, Gesundheit, Version, Schema, Benutzerwechsel, Scan und Leseansichten prüfen. Erst nach Owner-Abgleich für Schreibzugriffe öffnen.

## Betrieb und Wiederherstellung

Tägliche Sicherung um 23:30 Europe/Berlin mit dem bestehenden 45-Minuten-Limit überwachen. Fehlende, abgebrochene oder zurückgewiesene Läufe separat prüfen. Letzten erfolgreichen Satz und freien Platz kontrollieren. Für technische Fehler und unvollständige Sätze gilt [Disaster Recovery](disaster-recovery.md). Ein Verify allein ersetzt keine Wiederherstellungsprobe.

1. Im frischen isolierten Ziel Original-Secrets und das vollständige Backup bereitstellen. Keine neuen Ersatzschlüssel. Nur leere DB initialisieren und bootstrap ausführen. App bleibt gestoppt. Erst verify, dann `gf_operator restore "/backups/$SET" --fresh`. Auf nicht leerem Ziel oder nach Abbruch neues Ziel wählen und Fehlerzustand erhalten.
2. Bei älteren Sicherungen nur fehlende Migrationen explizit bis zur Zielversion ausführen. `gf_operator validate`, Medienvergleich, fachlicher Vergleich und Rechteprüfung. Nach bestätigter Satz-ID einmal `gf_operator ack "$SET" --accept-restored-state`. Weder automatische Bestätigung noch Weiterverwendung alter Browserreferenzen. Für Schema 5 ohne Benutzer vor dem normalen Betrieb den ersten Admin einrichten.
3. Optional für Mail den separat gesicherten individuellen Schlüssel als mail-key.json unter GF_SECRETS_DIR bereitstellen, Eigentümer 1000, Rechte 0400 oder 0600. In Dockhand zusätzlich `compose.mail.yaml` einbeziehen und bei allen späteren Compose-Aufrufen ebenfalls als zweites -f angeben. Kein neuer Dienst. Bei fehlendem Schlüssel Basis-Compose ohne Overlay starten und Versand auslassen. Falsche Schlüssel niemals durch Neuerzeugung ersetzen. [Mailbetrieb und Rotation](v1.0.0-m4-operations.md) einschließlich mail-key-check, TLS, expliziter Reaktivierung, persönlicher Bestätigung und separatem Einschalten beachten. Alte Jobs bleiben in Quarantäne. Providerkontakt erfordert eigene Freigabe.
4. Bei Rückfall Schreibzugriffe sperren und den Fehlerstand unverändert sichern. In getrenntem Leerziel mit ursprünglichem v0.6.0-Operator, zugehörigen Secrets, gesicherten Digests und dem letzten geprüften Schema-5-Satz wiederherstellen, validieren und bestätigen. Kein Datenbank-Downgrade. Ausfallzeit ab Wartungsbeginn und Differenz seit dem Sicherungszeitpunkt protokollieren. Spätere Änderungen einschließlich neuer Konten oder Buchungen mit dem Owner klären, bevor der Proxy umgestellt wird. Nur einen aktiven Schreiber zulassen.
