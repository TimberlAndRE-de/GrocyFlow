# M3-UX – lokale synthetische Belege

16 echte Browseraufnahmen: vier Zustände, jeweils Desktop/Smartphone und
Hell/Dunkel. `compact-*` beginnt am Listenanfang mit vollständigem Kopfbereich,
geschlossenen Filtern und mindestens vier sichtbaren unterschiedlichen
Aktivitäten. `expanded-*` zeigt auf Desktop eine Einlagerung und mobil einen
Verbrauch. `filters-*` zeigt den geöffneten Filterbereich, `administrative-*`
die getrennte administrative Historie.

Die Konten Nora Test, Milo Test und Lea Test sowie alle Buchungen sind
synthetisch. Sie werden über bestehende Fachbefehle in der isolierten Testdatenbank
erzeugt, nicht als vorgetäuschte UI-Antworten eingeblendet. Ein zusätzliches
synthetisches Langnamenkonto und 55 zusammengehörige Einkaufspositionen prüfen
Layout und Detailpagination. Keine privaten Haushaltsdaten.

`backend-basis.txt` belegt die unveränderten Schema-/Schreib-/Auth-/Betriebsdateien.
`checks.txt` hält die konkreten Abschlussergebnisse fest.
`engine-performance.json` dokumentiert den gepaarten Schema-5/7/8-Vergleich,
`history-scale.json` die 100.000-Ereignisse-Abfragen mit tatsächlichen
EXPLAIN-ANALYZE-/BUFFERS-Plänen. HTTP- und synthetische Scannachweise liegen
separat bei. Es gelten weiterhin die ursprünglichen Performancegrenzen.

Die Aufnahmen verwenden Chromium, de-DE und `--lang=de-DE`. Mobile Aufnahmen
stammen aus Browseremulation und ersetzen keine physische Smartphone-/NAS-Abnahme.
Remote-CI, CodeQL, Trivy sowie die optische Owner-Abnahme bleiben offen.
