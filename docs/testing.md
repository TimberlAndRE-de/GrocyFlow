# Automatisierte Tests und lokale Ergebnisse

## v0.5.1

The final runbook correction adds an eighteenth M5 case: POSIX parent-shell
survival, fail-closed Docker-inspect state decisions and simulated Compose v2.20.1
failure. Strict procedures run in a separate process, never in the interactive
SSH shell. The NAS itself remains owner acceptance, not an automated test claim.

Security amendment: the complete engine regression also runs on the patched
database target. M5 additionally covers fresh schema 5 and a populated original
0.4.0 cluster switched to the new image on exactly the same named volume, restarted,
rolled back and switched forward. Full table fingerprints (including epoch and
migration history), cluster identity/PGDATA/server version, role/password hashes,
membership, ACLs and secret-file hashes must match; runtime/backup role attacks
remain denied. Original 0.4.0 is a labelled disposable compatibility fixture,
never a new release candidate. All three finished release candidates are scanned
and package/platform/source evidence is uploaded in `v051-image-evidence.json`.

See [current implementation and verification evidence](v0.5.1-review.md).
New tests cover visible cover-crop coordinates, global camera cooldown and dialog
rearming, retained absence protection, exact available/expired quantities, both
date kinds, local midnight/DST, manual demand/cart preservation, CAS clients,
whole-batch replay, deadline boundary classification and migration-history prefix.
The full existing unit, PostgreSQL, standalone browser, historical Grocy/browser
and M5 backup/restore suites remain required, along with type/lint/build/audit,
container smoke, Trivy and CodeQL. Browser midnight projection mocks are UI
contract tests; real PostgreSQL calendar tests separately validate the backend.
Physical phones, NAS and external Dockhand restore remain manual owner acceptance.

## v0.5.0 draft

New catalog/OFF/build-metadata tests verify real icon files and provenance,
required additions and units, multilingual/hierarchical conservative matching,
missing versus zero nutrition, actual bases and package-derived version links.
Image fault tests distinguish decoder, upstream and local durable-storage errors.
Schema-5 integration extends the existing real PG18 regression: old data/IDs/
units/minima/receipts survive migration, repeat initialization is idempotent,
owner homonyms remain explicit conflicts, concurrent preferences use CAS,
notices deduplicate/resolve/recur, read state persists and Berlin due checks run
without a browser. Runtime schema mismatch refuses readiness rather than migrating.

The M5 rehearsal now additionally creates a populated schema-4 backup with a
referenced image, restores it using the updated operator, migrates to schema 5,
compares stock/history/receipts/image references, validates before ACK and creates
and verifies a fresh recovery set. The normal complete schema-5 recovery and
corruption/epoch/shutdown matrix remains required. Results and any outstanding
checks belong in the v0.5.0 implementation report; earlier milestone evidence
below must not be mistaken for a fresh test of v0.5.0.

Standalone browser regression covers desktop/mobile, both shopping views and
shared state, settings, actual About metadata, notification history, menu closing,
scanner continuity, stale/lost requests and previous booking semantics. Synthetic
screenshots use the `v050-*` prefix and are uploaded as CI artifacts. Real iOS/
Android camera behavior, Synology HDD/Btrfs performance, password-manager transfer
and actual external Dockhand-archive recovery remain owner acceptance items.

M5 adds `npm run check:ops`, `npm run test:m5` and 13 Berlin scheduling tests.
The disposable rehearsal covers a live consistent DB/image snapshot, all-table
fingerprints, rotated epochs, blocked restored writes, explicit acknowledgement,
corruption/overlap/retention failures and graceful in-flight shutdown. See
[the M5 runbook and acceptance boundaries](standalone-m5.md). Generated evidence
is `test-results/standalone-m5-restore.json`; CI runs the same fixture and scans
both application and short-lived operator images. Historical results below remain dated.

Standalone M4 adds synthetic PostgreSQL/HTTP/camera-browser coverage and separate RC3 reference regressions. Commands, acceptance criteria, platform limitations and generated performance reports are described in [M4](standalone-m4.md). Actual phone acceptance and TIMBERHOME latency remain separate gates. Earlier version counts below are historical.

Current RC2 results: **255 unit/fault tests, 32 browser cases, 7 actual-API recovery/maintenance checks, 19 retained application checks and 16 RC2 application checks**, successful CI/Trivy/CodeQL and anonymous image/runtime verification. See [final evidence](v0.3.0-rc.2.md). Earlier dated results below remain historical.

Stand: 11.12.2026. Ausgeführt auf Windows/AMD64, Node.js 24.14.0, Docker Desktop mit Linux/AMD64-Daemon. Alle API-Vertragstests verwenden die dokumentierten Grocy-4.7.1-Erkenntnisse; es erfolgten keine Schreibzugriffe auf TIMBERHOME.

## Prüfbefehle

| Befehl                                                          | Ergebnis                                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `npm ci` / Paketinstallation mit Lockfile                       | Erfolgreich; Laufzeit-Secrets nicht für den Build erforderlich             |
| `npm run check`                                                 | 0 Fehler, 0 Warnungen                                                      |
| `npm run lint`                                                  | ESLint und Prettier erfolgreich                                            |
| `npm test`                                                      | 82 Tests in fünf Dateien erfolgreich                                       |
| `npm run build`                                                 | SSR-, Client-, Service-Worker- und Node-Adapter-Build erfolgreich          |
| `npm run test:e2e`                                              | 12 Chromium-Browserprüfungen: Desktop und iPhone-13-Viewport; erfolgreich  |
| `npm audit`                                                     | Keine bekannten Schwachstellen bei der lokalen Prüfung nach Aktualisierung |
| `docker build --platform linux/amd64 -t grocyflow:validation .` | Lokaler AMD64-Build erfolgreich, kein Image veröffentlicht                 |

Container-Laufzeitprüfung erfolgreich: `linux/amd64`, Benutzer `node`, schreibgeschützt / ohne Capabilities; Login, Cookie-Flags, unautorisierte APIs/Bilder und CSRF geprüft. `docker compose --env-file .env.example config --no-env-resolution --quiet` validiert die Compose-Konfiguration. Kein TIMBERHOME-Deployment.

Trivy 0.77.0 scannt das finale lokale Image mit `--scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1`: erfolgreich, **0 behebbare HIGH-/CRITICAL-Befunde**. Der erste Image-Scan hatte 22 HIGH-Befunde ausschließlich in `usr/local/lib/node_modules/npm/node_modules/tar` (7.5.22) gefunden. npm/npx und Yarn werden deshalb aus dem Laufzeitimage entfernt; sie sind zum Starten mit Node nicht erforderlich. Erneuter Image-Build und Laufzeitprüfung ohne Paketmanager erfolgreich. Keine Befunde wurden unterdrückt. Trivy meldet zusätzlich, dass Alpine 3.25 noch nicht in seiner EOL-Liste steht; der erfolgreiche Scan ist kein allgemeiner Sicherheitsnachweis.

## Abdeckung

`domain.test.ts`: Barcode- und Einkaufsmengen, direkte globale / produktspezifische Faktoren, Vorrangregeln, fehlende / widersprüchliche Umrechnungen, keine beliebigen Graphen, keine fremden Produktfaktoren, Null-/Negativ-/NaN-/Overflow-Werte, MHD-Sentinel, sechsstellige Eingaben, Schaltjahre und unmögliche Daten.

`workflows.test.ts`: exakte Bestandseinheiten in Add/Consume, FEFO ohne Chargenvorgabe, ausreichender Bestand, Grocy-Key nur im Server-Header, keine Schreibwiederholungen, genaue Unknown-Barcode-Klassifizierung, Lookup-Ausfall, Anlage-Reihenfolge, bekannte IDs bei Teilfehlern, Faktor-Rücklesung, parallele Anlage, Bildfehler ohne Produktverlust, feste Bildquellen, Redirect-Verbot, JPEG-Prüfung und binärer Upload mit anschließender Dateiverknüpfung.

`security.test.ts`, `access.test.ts`, `config.test.ts`: signierte / manipulierte / abgelaufene / widerrufene Cookies, 30-Tage-Laufzeit, Passwortvergleich, Rate-Limit, einmalige sitzungsgebundene Vorgänge, unautorisierte Seiten / APIs / Bilder, gleiche / fremde / fehlende Origins, Sicherheitsheader und Fail-closed-Konfiguration.

`tests/e2e`: echte gebaute Anwendung und eigener Grocy-API-Testserver, keine umgangene Anmeldung. Login, Secure-/HttpOnly-/SameSite-Cookie, Logout inklusive Replay des widerrufenen Cookies, Origin-Schutz, gleiche Vorgangskennung zweimal, keine freie Proxy-Route, Such-/Leermeldung, Chargen, Farbschema, kein horizontaler Overflow, Einlagerung und direkter Verbrauch über manuelle Barcode-Eingabe, unbekannte Produkte, aktive Service-Worker-Caches und echte Offline-Navigation. Der mobile Browser ist Chromium mit mobiler Emulation, kein echtes Safari/iOS.

Die Browserprüfung fand einen echten Fehler: `Referrer-Policy: no-referrer` führte zu Formular-Origin `null` und blockiertem Login. `same-origin` behebt das, ohne fremde Origins zuzulassen. Sicherheitslücken älterer Framework-/Test-Abhängigkeiten wurden durch aktuelle Versionen und das kompatible `runed`-Override beseitigt.

## Nicht lokal bestätigte Integration

- Reale Grocy-4.7.1-Integration der fertigen Anwendung auf TIMBERHOME; tatsächliche Datensatzformen, Berechtigungen, automatische Umrechnungserzeugung und echte FEFO-Transaktionen.
- Physischer Android-/iPhone-Scanner, Kamerafreigaben, Lichtverhältnisse, wiederholte Barcode-Erkennung und Kamera-Lifecycle im Standalone-Modus.
- Native PWA-Installation auf Android, iOS und Desktop; Chromium-Emulation bestätigt keine native Installation oder Safari-Unterstützung.
- Tatsächlicher Reverse-Proxy, TLS, LAN-Portschutz und gemeinsames TIMBERHOME-Docker-Netzwerk.
- Visuelle Bilder in der echten Grocy-Installation und echter Open-Food-Facts-Lookup. Automatisierte Tests verwenden deterministische Testdaten.
- Kontrollierter Netzwerkabbruch nach echtem Grocy-Commit sowie manuelle Wiederherstellung aller Teilzustände und Bereinigung vorhandener API-Testdaten.
- GitHub-gehostete CodeQL-/Trivy-Jobs sind separat an den Actions-Ergebnissen des PR zu bewerten; eine Workflow-Datei alleine ist kein erfolgreicher Scan.

Die Gründe sind fehlender Zugriff auf TIMBERHOME-Konfiguration / Testumgebung und physische Geräte; es wurden keine Produktions-Secrets gesucht oder produktiven Buchungen ausprobiert. Vollständige [Abnahme-Checkliste](timberhome-acceptance.md).

## Vorbereitung des ersten RC-Testimages

Erneut geprüft am 11.12.2026: 103 Tests in sechs Dateien, darunter 21 zusätzliche Prüfungen für Publishing und anonymen Registry-Zugriff. Die neuen Tests verhindern Veröffentlichung aus main/develop/fremden Quellen, abweichenden PR-Heads oder ohne erfolgreiche Tests/Container/CodeQL; sie schützen vor Überschreiben des RC-Tags, berücksichtigen paginierte GHCR-Versionen und stoppen bei unklaren Berechtigungen. Die anonyme Prüfung erkennt private Pakete, falsche Digests, ARM-Images und Mehrplattform-Manifeste.

Beide Compose-Dateien wurden ohne produktive `.env` mit Docker Compose validiert. `compose.timberhome.yaml` enthält keinen Build, ausschließlich linux/amd64, die feste TIMBERHOME-Origin, das externe Netzwerk `grocy_default`, Loopback-Port 8102 und `restart: 'no'`. Die Netzwerkvoraussetzungen wurden vom Betreiber auf TIMBERHOME bestätigt, nicht durch diese lokalen Tests. Siehe [Testinstallation](timberhome-deployment.md).

Der Publishing-Workflow verlangt die erfolgreiche neueste PR-CI für genau seinen Quell-Commit. Anschließend werden das konkrete RC-Image erneut auf Plattform und Laufzeit geprüft und mit Trivy gescannt; nur das geprüfte Archiv wird ohne Neubau veröffentlicht. Das automatische GitHub-Token hat Schreibzugriff auf Packages ausschließlich im Publishing-Job. Kein offizieller Release und kein latest-Tag.

RC-Veröffentlichung: [Quell-CI #8](https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/48748369185) und [manueller Publishing-Lauf #1](https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/48748782034) vollständig erfolgreich. Quell-Commit `3c29b852d615cd151e695dab6d8bf29fa92e3b08`. Kandidaten-Scan, Plattform- und Laufzeitprüfung vor Push bestanden; anonymer GHCR-Manifestabruf mit SHA256-/AMD64-Prüfung in Actions und lokal erfolgreich. Der bestätigte Registry-Digest lautet `sha256:da546c547dbad8ea6d1305b341420ed7445bd019830d91ea68a1f9092b685c09`. Deployment-Datei nach Veröffentlichung auf diesen Digest gepinnt. Keine TIMBERHOME-Anwendungsbuchungen ausgeführt.

Zusätzlich vollständiger Download des RC-Images mit separater Docker-Konfiguration ohne GHCR-Zugangsdaten und anschließender erfolgreicher Container-Smoke-Test des heruntergeladenen Images. Registry-Digest und linux/amd64 stimmen mit dem Veröffentlichungsprotokoll überein. Die bestehende persönliche Docker-Anmeldung blieb unverändert.

## v0.2.0-rc.1 extension

See [RC implementation, verification, deployment and acceptance](v0.2.0-rc.1.md) for issues #8, #9 and #10. Existing v0.1.0 booking and security requirements continue to apply. This is a draft test candidate; household acceptance remains pending.

## v0.3.0 safety gate (2026-12-12)

Implementation is blocked before feature changes because the supported Grocy 4.7.1 writes do not protect the required shared-list operations from silent concurrent native edits. See the [source evidence, fault models, unblocking criteria and future acceptance checklist](v0.3.0-blocker.md). Existing v0.2 behavior, timeout logging fix and deployments are preserved; no 0.3 image is published.

## v0.3.0 regression and fault tests

Run `npm run check`, `npm run lint`, `npm test`, `npm audit --audit-level=moderate`, `npm run build`, then `npm run test:e2e`. Unit tests include the retained native-writer fault models and a new durable-journal failure matrix. Browser tests cover the original stock/due/security/scanner workflows plus shared shopping, finish-without-stock-writes, native minimum editing, keyboard navigation, 320px layout and light/dark screenshots.

For actual API validation, start the **labelled disposable** Grocy image specified in CI, run `node scripts/bootstrap-disposable.mjs`, then set `GROCY_TEST_DISPOSABLE=1` and run `node tests/integration/grocy-recovery.mts` and `node tests/integration/app-live.mts`. These refuse non-loopback targets. Do not substitute production credentials or host mounts. Both scripts use real HTTP APIs; direct DB access is limited to initial synthetic fixture-key seeding. Clean up the exact disposable container afterwards. CI also runs container smoke, Trivy and CodeQL; publishing requires all exact-head checks. No real household acceptance, device-camera check or TIMBERHOME fault injection is claimed.

## RC2 tests

[Current RC2 report](v0.3.0-rc.2.md): 255 unit/fault tests and 32 desktop/mobile browser cases retain the complete previous suite. `tests/integration/rc2-live.mts` adds real Grocy count/unit/batch/concurrency/stale-client tests and lost targeted-consume reply across actual server restart. It runs after the retained 7 recovery/maintenance and 19 application checks in CI. The labelled, disposable pinned Grocy 4.7.1 fixture remains loopback-only; no household credentials or mounts. Fault proxy additions are labelled synthetic read/response faults. CI still requires container smoke, Trivy and CodeQL before gated immutable RC2 publishing. Physical-device/TIMBERHOME acceptance remains outstanding.

## v0.3.0-rc.3 reliability update

See [RC3 architecture, precision incident, compact durable protocol, signed row migration, verification, limitations and operator acceptance](v0.3.0-rc.3.md). Earlier release reports and exclusive-writer blocker evidence remain historical records. RC3 keeps the existing secrets/configuration and sole-writer contract; migration of owned shopping metadata is forward-only, so image-only RC2 rollback is unsupported.

Final RC3 local results:308 unit/fault tests,48 desktop/mobile browser tests and62 actual-Grocy checks (7+19+16+20), plus type/lint/build/audit/Compose/container checks. Performance evidence and separate API/browser methods are in [the RC3 comparison](performance/rc3-comparison.md); scanner/PWA/device and NAS latency checks remain manual.

Exact-source [PR CI45](https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/49001985558), [push CI44](https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/49001980129) and [gated publishing6](https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/49002334394) passed. Anonymous full pull and hardened runtime smoke of the exact published digest passed; source/digest are in the RC3 report. One local Windows browser run required cleanup of its completed fixture process tree during teardown; all48 tests passed and the independent Linux CI run completed normally (43.4s).
