# M3 – lokale synthetische Belege

Die PNG-Dateien stammen aus den Desktop- und iPhone-13-Chromiumprojekten der
vollständigen Standalone-Regression, jeweils in Hell/Dunkel. `journal-*` zeigt
eine aufklappbare Aktivität, `filtered-*` kombinierte Filter und
`administrative-*` den getrennten Adminbereich. Es sind sichtbare
Dialogausschnitte; die jeweilige Scrollposition bleibt erhalten.

`engine-performance.json` enthält die gepaarten Schema-5/7/8-Messungen des
abschließenden isolierten M3-Laufs. `engine-performance-contended.json` bewahrt
den fehlgeschlagenen Lauf mit paralleler Buildlast transparent auf.
`history-scale.json` enthält sieben Messreihen mit 100.000 synthetischen
Ereignissen und den tatsächlich ausgeführten EXPLAIN-ANALYZE-/BUFFERS-Plänen.

`linux-recovery.txt` bestätigt den zusätzlichen Schema-5/6/7/8-Linux-Restoretest.
`restore-performance.json` und `runtime-metrics.json` gehören zur vollständigen
Betriebsregression. `checks.txt` hält die konkreten Abschlussresultate fest.

Keine realen Haushaltsdaten oder produktiven Zugangsdaten. Docker-Testvolumes
sind kein physischer Smartphone-/NAS-/TIMBERHOME-Performancenachweis. Keine
Remote-CI-, CodeQL-, Trivy- oder optische Owner-Abnahme aus diesen Belegen ableiten.
