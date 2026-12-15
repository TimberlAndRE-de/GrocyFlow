# v0.5.0 Design-Review

Am 15.12.2026 mit der gebauten Anwendung und synthetischer PostgreSQL-Fixture
erzeugt. Desktop und mobile Chromium-Emulation, keine physischen Geräte.
Keine Haushaltsdaten. Die vollständigen aktuellen Screenshots einschließlich
About mit dem jeweiligen Build-SHA sind zusätzlich im CI-Artefakt enthalten.

| Ansicht                          | Mobile                                                                                                          | Desktop                                                                                                           |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| +                                | Kacheln und Einkaufswagen                                                                                       | [Light](v050-shopping-mobile-light.png) · [Dark](v050-shopping-mobile-dark.png)                                   | [Light](v050-shopping-desktop-light.png) · [Dark](v050-shopping-desktop-dark.png) |
| Klassische Listenansicht         | [Light](v050-shopping-list-mobile-light.png) · [Dark](v050-shopping-list-mobile-dark.png)                       | [Light](v050-shopping-list-desktop-light.png) · [Dark](v050-shopping-list-desktop-dark.png)                       |
| OFF-Informationen                | [Light](v050-off-details-mobile-light.png) · [Dark](v050-off-details-mobile-dark.png)                           | [Light](v050-off-details-desktop-light.png) · [Dark](v050-off-details-desktop-dark.png)                           |
| Glocke und Verlauf               | [Light](v050-notification-history-mobile-light.png) · [Dark](v050-notification-history-mobile-dark.png)         | [Light](v050-notification-history-desktop-light.png) · [Dark](v050-notification-history-desktop-dark.png)         |
| Benachrichtigungseinstellungen   | [Light](v050-notification-settings-mobile-light.png) · [Dark](v050-notification-settings-mobile-dark.png)       | [Light](v050-notification-settings-desktop-light.png) · [Dark](v050-notification-settings-desktop-dark.png)       |
| Zentrales Menü und Produktarten  | [Light](v050-type-settings-mobile-light.png) · [Dark](v050-type-settings-mobile-dark.png)                       | [Light](v050-type-settings-desktop-light.png) · [Dark](v050-type-settings-desktop-dark.png)                       |
| Neue Produktart in Einstellungen | [Light](v050-new-type-mobile-light.png) · [Dark](v050-new-type-mobile-dark.png)                                 | [Light](v050-new-type-desktop-light.png) · [Dark](v050-new-type-desktop-dark.png)                                 |
| Klärung mit Vorschlag            | [Light](v050-clarification-suggestion-mobile-light.png) · [Dark](v050-clarification-suggestion-mobile-dark.png) | [Light](v050-clarification-suggestion-desktop-light.png) · [Dark](v050-clarification-suggestion-desktop-dark.png) |
| Manuelle Auswahl                 | [Light](v050-clarification-manual-mobile-light.png) · [Dark](v050-clarification-manual-mobile-dark.png)         | [Light](v050-clarification-manual-desktop-light.png) · [Dark](v050-clarification-manual-desktop-dark.png)         |
| Neue Produktart beim Klären      | [Light](v050-clarification-new-mobile-light.png) · [Dark](v050-clarification-new-mobile-dark.png)               | [Light](v050-clarification-new-desktop-light.png) · [Dark](v050-clarification-new-desktop-dark.png)               |

Die langen Kachelaufnahmen zeigen auch den Einkaufswagen; Dialoge sind innerhalb
des Viewports scrollbar. Die Klärungsscreenshots verwenden einen synthetischen
injizierten Vorschlag, zeigen lokale echte Katalogarten und lösen keine Buchung
aus. Matching und atomare Anlage werden separat durch Backendtests geprüft.
Einige bestehende synthetische Arten haben wie alte eigene Arten noch kein
Katalogsymbol und zeigen deshalb den vorgesehenen generischen Fallback.

Zurück zum [Implementierungsbericht](../../v0.5.0-review.md).
