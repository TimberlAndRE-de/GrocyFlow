# Katalog: Optimierungsdurchlauf vom 14.–15.12.2026

Der Owner hat den ursprünglichen Katalog mit 327 Arten und 16 Kategorien
grundsätzlich freigegeben und diesen Optimierungsdurchlauf beauftragt. Die
ursprüngliche Obergrenze von 350 ist ausdrücklich kein hartes Limit mehr.
Die vollständige aktualisierte Tabelle steht in
[catalog-v0.5.0-review.md](catalog-v0.5.0-review.md).

## Ergebnis

- 391 reale Produktarten, weiterhin 16 Kategorien und Mindestbestand 0.
- Alle ausdrücklich angeforderten Ergänzungen enthalten. Zusätzlich ersetzen
  Flüssigwaschmittel, Waschpulver und Waschmittel-Pods die unspezifische
  redaktionelle Vorgabe „Waschmittel“. Eine bereits vorhandene eigene Produktart
  namens „Waschmittel“ wird weder gelöscht noch umbenannt oder umgerechnet.
- Alle 101 ursprünglichen Fallback-Zuordnungen nochmals geprüft; kein generischer
  Fallback mehr im ausgelieferten Katalog. 189 unterschiedliche Original-Classic-
  SVGs und zusätzlich vorhandene, explizit importierte lokale Lucide-Symbole.
- Vorhandene konkrete Classic-Motive für Gouda, Emmentaler, Camembert und
  Mascarpone; Pasta-Motive für Nudeln. Für Brot/Toast/Brötchen dient das vorhandene
  `dishes-cornbread` als ähnliches visuelles Motiv, für Kuchen `dishes-apple_pie`,
  für Muffins `utensils-muffin_tin`. Diese Bildwahl erklärt keine Produktgleichheit.
  Das Free Classic Pack enthält kein universelles Brot- oder Croissantmotiv;
  ergänzende Croissant-/Süßwarensymbole stammen lokal aus Lucide.
- Non-Food erhält semantische Symbole: beispielsweise Toilette, Sprühflasche,
  Waschmaschine, Hemd, Zahnbürste, Sonnenschutz, Baby, Katze, Hund und Vogel.
  Alle IDs werden gegen tatsächliche Paketdateien bzw. Original-SVGs geprüft.

## Einheitenentscheidung

| Produktart               | Neue Katalogbasis | Begründung / Grenze                                                                                                                                      |
| ------------------------ | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Senf, Mayonnaise         | g                 | Häufig gewichtsbasiert ausgezeichnet; ml-Verpackungen benötigen eine tatsächlich bestätigte produktspezifische Umrechnung oder eine separate eigene Art. |
| Katzenstreu              | ml                | Häufig als Liter verkauft; Liter → Milliliter ist exakt innerhalb derselben Dimension. kg → Liter wird niemals geschätzt.                                |
| Wattepads, Wattestäbchen | Stück             | Packungsgrößen unterscheiden sich; bestätigte Stückzahl ist die vergleichbare Basis.                                                                     |
| Flüssigwaschmittel       | ml                | Physisches Volumen; keine Schätzung von Waschladungen.                                                                                                   |
| Waschpulver              | g                 | Physische Masse; keine Umrechnung in Flüssigwaschmittel.                                                                                                 |
| Waschmittel-Pods         | Stück             | Bestätigte Anzahl; keine automatische Gleichsetzung mit Flüssigmenge oder Waschladungen.                                                                 |
| Feste Seife              | g                 | Gewicht eines bestätigten Seifenstücks, keine Volumenannahme.                                                                                            |

Entkalker und Reinigungsmittel in diesem Katalog sind flüssigkeitsbezogene
Vorgaben. Ein Pulverprodukt darf damit nicht automatisch aggregiert werden;
eine eigene gewichtsbasiert geführte Art ist möglich. Bestehende produktive
Einheiten bleiben unverändert. Kein SQL-Update historischer Mengen oder Chargen.

## Originaltaxonomie und Unsicherheit

269 Arten besitzen eine im Originalsnapshot belegte Zuordnung. Exakte Namen und
Synonyme in Deutsch, Englisch, Französisch, Niederländisch, Italienisch, Spanisch
und Portugiesisch werden berücksichtigt. Bei nicht eindeutiger automatischer
redaktioneller Entsprechung wird kein ID-String erfunden. Häufige Lebensmittel
wurden zusätzlich einzeln gegen bestehende Originalknoten abgeglichen; explizite
Entscheidungen stehen in `scripts/catalog-v05-overrides.json`. Originalnamen und
Vorfahrbeziehungen der verwendeten Knoten stehen zur Prüfung im Katalogartefakt.
Verbleibende Lücken sind ausdrücklich in der Volltabelle erkennbar.

Spezifische belegte Kindkategorien wie Erdbeerkonfitüre erhalten Vorrang gegenüber
dem allgemeinen Konfitürenknoten. Gleiche IDs mehrerer Arten oder Treffer auf
unabhängigen Zweigen bleiben mehrdeutig. Die Auswahl wird dann nicht still
vorgegeben. Synonyme und Typen werden ausschließlich bei unbekannten Barcodes
als lokale Vorschläge genutzt. **Keine Katalogzuordnung erzeugt allein eine
automatische Produktanlage**; die bestehende ausdrücklich bestätigte Regel ist
weiterhin die einzige entsprechende Automatik. Manuelle Zuordnungen und alte
Stammdaten werden nicht überschrieben. Roh-Tomaten, Mark, Passata und Ketchup
haben zusätzliche Ausschlüsse gegen überlappende Namen.

## Private Übernahmevorbereitung

Die wieder bereitgestellten bestätigten JSON-/Excel-Dateien stimmen mit der
vorhandenen privaten Owner-Fassung überein. Alle 93 Barcode-Entscheidungen wurden
gegen den ursprünglichen Zwischenexport abgeglichen: 91 Einschlüsse, zwei
Ausschlüsse, keine Fehler bei Einheiten, Packungszahlen oder exakter Multiplikation.
Die Mengen bleiben bestätigte Eröffnungsbestandsschätzungen, keine rekonstruierten
historischen Scans. Der Einzelabgleich einschließlich Skript, Quelldateikopien,
OFF-Evidenz und Klärungsliste liegt ausschließlich neben der bestehenden privaten
Inventuranalyse außerhalb von Git.

Der konservative Katalogabgleich liefert 57 eindeutige algorithmische Vorschläge,
vier mehrdeutige Vorschlagsmengen und sechs nur manuell geeignete Namenskandidaten.
Bei 24 Datensätzen ergibt sich aus den verfügbaren Angaben kein belastbarer
automatischer Kandidat. Darunter sind bestätigte Stück-/Packungseinheiten und
Gewichts-/Volumenabweichungen, die ausdrücklich **nicht** umgerechnet wurden,
sowie mehrdeutige Namen. Dies sind offene technische Typzuordnungen für eine
spätere Übernahme; die bestätigten Eröffnungsbestandsentscheidungen werden dadurch
nicht wieder geöffnet. Vorschläge sind keine endgültig genehmigten Zuordnungen.

Allgemein sinnvolle Ergänzungen umfassen beispielsweise zusätzliche Nudelformen,
Expressreis, Fertignudelgerichte, Apfelmark, Backzutaten/-dekor, Dessertsoßen,
Salsa, Ajvar, Tee- und Filterbedarf. Eine ausdrücklich benannte Volumenvariante
von Mayonnaise erlaubt eine passende Einheit ohne Dichteannahme; die allgemeine
Gewichtsvorgabe bleibt getrennt. Auch Tee und Gefrierbeutel haben explizite
Stück-/Packungsvarianten. Vorhandene kompatible gleichnamige oder durch ein
geprüftes Synonym erkannte eigene Arten werden als Konflikt erhalten statt
automatisch mit Katalogmetadaten verbunden oder dupliziert.

Keine privaten Einzelproduktnamen, Barcodes, Bestände oder Originaldateien wurden
ins Repository übernommen. Kein Importcode und kein produktiver Bestand wurden
angelegt. Die spätere Initialisierung benötigt gesonderte Freigabe, frische
Metadaten und den Abgleich zwischenzeitlicher Bestandsänderungen. Bestätigte
Packungsinformationen haben Vorrang vor OFF. Fehlende optionale Kategorien oder
Bilder sind kein Hindernis für die Initialisierung.

## Prüfungen

Automatisiert geprüft werden reale lokale Icon-Dateien und Herkunftshashes,
eindeutige stabile Schlüssel, Kategorienreferenzen, keine Default-Mindestbedarfe,
alle expliziten Ergänzungen, Einheitenentscheidungen, belegte Taxonomieknoten,
mehrsprachige Synonyme, spezifische gegenüber allgemeinen Treffern, mehrdeutige
Zweige, gleiche IDs sowie der Ausschluss einer Masse-/Volumen-Schätzung.
Die Gesamtergebnisse einschließlich Migration/Browser/Restore werden im
v0.5.0-Implementierungsbericht protokolliert.
