<img src="src/assets/thesarium-icon.svg" width="72" alt="">

# Thesarium

Konten, Depots und Ausgaben an einem Ort, **auf deinem eigenen Rechner**: kein Thesarium-Konto, keine Cloud, keine Werbung.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/uebersicht-dunkel.png">
  <img src="docs/bilder/uebersicht-hell.png" alt="Die Übersicht: Vermögen im Verlauf, Aufteilung und was diesen Monat noch verfügbar ist">
</picture>

## Warum Thesarium?

- **Deine Daten bleiben bei dir** – sie liegen verschlüsselt (AES-256) auf deinem Rechner. Einen Thesarium-Server gibt es nicht. Rufst du Banken automatisch ab, laufen die Buchungen über den Dienst, den du dafür einschaltest, etwa Enable Banking.
- **Du entscheidest, was ins Netz geht** – ohne dein Zutun fragt Thesarium nichts ab. Bankverbindungen und Kursabruf schaltest du einzeln ein, alles andere geht auch ohne ([Übersicht der Netzwerkzugriffe](ARCHITECTURE.md#netzwerkzugriffe)).
- **Nur lesen** – Thesarium kann kein Geld bewegen und keine Orders aufgeben.
- **Open Source** – der komplette Code ist einsehbar, Mitwirken ist ausdrücklich erwünscht (siehe [CONTRIBUTING.md](CONTRIBUTING.md)).
- **Für den deutschen Finanzalltag gebaut** – Kirchensteuer, Steuerberater-Export, deutsche Bankformate (Sparkasse, DKB, ING, comdirect, C24, N26, Trade Republic, u. a.) sind direkt unterstützt.

## Was Thesarium kann

- **Konten automatisch aktualisieren**, kostenlos: DKB, C24 und viele weitere Banken, comdirect und Scalable Capital. Für Trade Republic und alle anderen genügt eine Export-Datei
- **Depots auswerten**: Rendite (zeit- und geldgewichtet), Dividenden, Verkäufe, freier Vergleich beliebiger Wertpapiere, Aufteilung nach Region, Land und Branche, dazu Zielaufteilung, Sparpläne und Merkliste. Umzug von Portfolio Performance und Parqet
- **Vermögen im Blick**: Konten, Tagesgeld, ETFs, Aktien, Krypto und Sachwerte in einer Summe, dazu was diesen Monat noch verfügbar ist
- **Anleitungen für 67 Banken, Broker und Apps**: Schritt für Schritt zur richtigen Datei, die Spalten erkennt Thesarium von selbst
- Automatische Kategorisierung über Regeln + eine kuratierte, community-pflegbare Händler-Datenbank
- **Vom Diagramm zur Buchung**: Jeder Balken und jeder Pfad im Geldfluss führt mit einem Klick zu den Buchungen dahinter und zurück
- **Neue Kontoauszüge von selbst einlesen**, sobald sie im gewählten Ordner liegen
- Umbuchungen zwischen eigenen Konten und Gespartes von selbst erkennen
- **Kurven, die sich erklären**: Klick auf einen Tag zeigt, ob Kurse, Käufe oder Einzahlungen den Wert verändert haben
- **Übersicht frei anordnen**: Karten ziehen, verschieben, ausblenden
- Verträge und wiederkehrende Zahlungen erkennen, getrennt nach Ausgaben und Einnahmen, Preisänderungen verfolgen, an Kündigungsfristen erinnern
- Sparen nach Zweck (Rente/FIRE, Hauskauf, Kind, Urlaub, Notgroschen …) auswerten
- Budgets mit Vorschlägen aus deinen bisherigen Ausgaben
- Steuer-Vorbereitung: Belege nach Themen sortiert und summiert für die Steuererklärung
- Rechner: Mieten oder Kaufen, Immobilie oder ETF, finanziell frei, Zinseszins, Entnahmeplan
- Schnellsuche mit ⌘K oder Strg+K
- App-Sperre mit Passwort, automatische verschlüsselte Sicherungen, auf Wunsch zusätzlich in einem zweiten Ordner
- Mit einem Klick wieder weg: Thesarium löscht sich auf Wunsch samt allen Daten restlos

![Das Depot: Wert und eingezahltes Geld im Verlauf](docs/bilder/depot-dunkel.png)

Alle Bilder zeigen Beispieldaten.

## Download

**[thesarium.github.io/download](https://thesarium.github.io/download/)** – Windows, macOS und Linux, direkter Download ohne GitHub-Konto, inkl. Installationsanleitung (u. a. Hinweis zu Windows-SmartScreen/macOS-Gatekeeper).

Alternativ direkt über [GitHub Releases](../../releases).

## Konten verbinden

| Bank oder Broker | So geht es | Aktualisierung |
|---|---|---|
| Sparkassen, Volksbanken, DKB, ING, Commerzbank, Deutsche Bank und weitere | direkt über FinTS, ohne Dienst dazwischen (neu) | auf Knopfdruck mit PIN, meist mit Freigabe |
| DKB, C24, viele weitere Banken | über [Enable Banking](https://enablebanking.com), einmalig eigenen kostenlosen Zugang anlegen | automatisch |
| comdirect | über die offizielle Schnittstelle, Konto und Depot | auf Knopfdruck mit TAN |
| Scalable Capital | über das offizielle Programm von Scalable | automatisch |
| Trade Republic und über 60 weitere | Export-Datei, die Anleitung steht in der App | beim Import |

In der App: Pfeil oben rechts (**Neue Daten holen**) → **Bank verbinden oder Datei einlesen** → Bank auswählen. Thesarium zeigt, welche Wege es bei deiner Bank gibt, empfiehlt einen und führt dich durch die Schritte. Die Export-Datei geht immer. Wie oft es danach von selbst abruft, stellst du dort ein. War die App zu der Zeit geschlossen, holt sie es beim nächsten Öffnen nach. Zugangsdaten liegen verschlüsselt auf deinem Gerät und lassen sich nicht mehr auslesen, deine Banking-PIN speichert Thesarium nie.

## Tech-Stack

Tauri 2 · React · TypeScript · Tailwind CSS · shadcn/ui · SQLite mit SQLCipher

## Für Mitwirkende

Fehler, Wünsche, Bankdateien und Händler meldest du in der App unter **Feedback**, ohne Programmierkenntnisse. Dafür brauchst du ein kostenloses GitHub-Konto. Alle Wege stehen in [CONTRIBUTING.md](CONTRIBUTING.md), der technische Aufbau in [ARCHITECTURE.md](ARCHITECTURE.md).

## Sicherheit

Thesarium verarbeitet echte Finanzdaten. Wie sie geschützt sind und wovor nicht, steht in [SECURITY.md](SECURITY.md). Sicherheitslücken bitte gemäß [SECURITY.md](SECURITY.md) melden.

## Lizenz

[MIT](LICENSE)
