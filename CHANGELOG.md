# Changelog

Alle relevanten Änderungen an Klarwert werden in dieser Datei dokumentiert.
Format nach [Keep a Changelog](https://keepachangelog.com/de/1.0.0/), Versionsschema nach [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.2] – 2026-12-26

### Hinzugefügt
- **Übersicht nach deinem Geschmack:** Karten ziehen, verschieben und ausblenden, oben rechts über „Anpassen“.
- **Kurven erklären sich:** Klick auf einen Tag oder zieh über einen Zeitraum, beim Vermögen und beim Depot. Klarwert zeigt, was den Wert verändert hat: Kurse, Käufe, Einzahlungen oder ein Übertrag.
- **Kurse für mehr Wertpapiere:** Findet Yahoo zu einer ISIN nichts Passendes, schlägt Klarwert das Kurssymbol im offenen Verzeichnis OpenFIGI nach. Dorthin geht nur die ISIN.
- **Eigene Konten erkennen:** Unter Einstellungen → Haushalt trägst du Namen und IBANs ein und siehst sofort, in wie vielen Buchungen sie vorkommen. Alle Buchungen lassen sich auf Knopfdruck neu prüfen. Beim Verbinden einer Bank kommt die IBAN von selbst dazu.
- **Händler aus einer Buchung anlegen**, auf Wunsch nur mit Name und Kategorie, oder mit allen Einzelheiten. Klarwert zeigt gleich, wie viele deiner Buchungen dazu passen.
- **Abgelaufene Freigaben erneuern:** Klarwert führt dich direkt zur Anmeldung, statt nur einen Fehler zu zeigen.
- **Gebühren, Steuern und Dividenden im Depot** lassen sich anklicken. Dahinter stehen die einzelnen Buchungen.

### Geändert
- **Bank verbinden:** Die Anleitungen für Enable Banking, comdirect und Scalable Capital nennen jetzt genau die Felder und Schalter, die du dort siehst, samt den Texten zum Kopieren.
- **Verträge** sind nach Ausgaben und Einnahmen getrennt und haben lesbare Namen. Einkäufe, Depotbuchungen und Daueraufträge auf eigene Konten gelten nicht mehr als Vertrag.
- **Depotbuchungen** sind in der Buchungsliste ausgeblendet und lassen sich mit einem Haken einblenden. Sie bekommen von selbst die passende Kategorie.
- **Kapitalerträge** zählen als Einnahmen. Dividenden, die dein Broker gleich wieder anlegt, zählen zusätzlich als gespart.
- **Kontonamen** schlägt Klarwert vor, zum Beispiel „DKB Giro“ oder „TR Verrechnung“. Auch beim Import von Trade Republic kannst du den Namen ändern.
- **Kategorien und Tags** sind als Karten mit Beträgen dargestellt.
- **Uhrzeiten** folgen der Sprache: 24 Stunden auf Deutsch, 12 Stunden auf Englisch.
- Symbole für Vollbild und Speichern am Geldfluss sind kleiner. „Transaktionen aufräumen“ schließt du nur noch mit dem Kreuz.

### Sicherheit
- **Zugangsdaten lassen sich nur noch hinterlegen und löschen, nicht mehr auslesen**, auch nicht von der Oberfläche der App. Anmeldungen baut allein der native Teil.
- Eingaben und gespeicherte Szenarien der Rechner liegen jetzt ebenfalls in der verschlüsselten Datenbank.
- Beim Sperren vergisst Klarwert offene Bankanmeldungen.

### Behoben
- C24 über Enable Banking: Kam nach der Anmeldung kein Konto an, zeigt Klarwert jetzt, dass die Bank dort erst freigeschaltet werden muss, und wie das geht.
- Ein Depotübertrag zu einem anderen Broker erzeugt keinen Einbruch in der Wertkurve mehr.
- Hinweise auf unbekannte Konten führen nur noch dann zum Anlegen, wenn es wirklich ein eigenes Konto sein kann.
- Monate auf der Zeitachse haben gleichmäßige Abstände.
- Nach einem Update ordnet Klarwert auch ältere Buchungen mit der neuen Händlerliste ein.

## [0.2.1] – 2026-12-25

### Hinzugefügt
- **Rund 1.280 statt 420 Händler** sind von Anfang an dabei: mehr Energieversorger, Vermieter, Versicherungen, Reiseanbieter, Mode, Technik, Software-Abos und regionale Läden. Dazu erkennt Klarwert mehr Arten von Läden am Namen, etwa Praxis, Fahrschule, Hausverwaltung oder Reisebüro.

### Geändert
- Die Suche nach dem passenden Händler ist trotz der längeren Liste schneller.

### Behoben
- Eigene Überweisungen an „Bar“, „Oma“ oder „Depot“ landen nicht mehr bei BARMER, HBO Max oder einem Laden.
- Linux ohne Schlüsselbund: „Alle Daten löschen“ entfernte zwar die Dateien, meldete danach aber einen Fehler.

## [0.2.0] – 2026-12-25

### Hinzugefügt
- **Verschlüsselung:** Datenbank und Sicherungen sind mit AES-256 verschlüsselt. Den Schlüssel verwahrt der Schlüsselbund deines Systems. Vorhandene Daten verschlüsselt der erste Start.
- **Wiederherstellungscode:** Mit ihm kommst du nach einem Umzug oder Defekt wieder an deine Daten. Klarwert zeigt ihn einmal zum Drucken, Speichern oder Kopieren und prüft, ob er angekommen ist. Zum Wiederherstellen genügt die gespeicherte Datei.
- **App-Passwort**, freiwillig, mit automatischer Sperre nach einer Pause und ⌘L oder Strg+L zum sofortigen Sperren.
- **Restlos entfernen:** In den Einstellungen, bei der Deinstallation unter Windows oder mit `klarwert --delete-all-data` im Terminal. Du entscheidest, ob deine Daten bleiben oder alles verschwindet, auch Zugangsdaten und Zwischenspeicher.
- **Sicherungen** täglich, wöchentlich oder nur vor Updates, auf Wunsch zusätzlich in einem zweiten Ordner. Zurückholen geht mit einem Klick.
- **Konten automatisch aktualisieren**, kostenlos und ohne Klarwert-Server: DKB, C24 und viele weitere Banken über Enable Banking, comdirect über die offizielle Schnittstelle, Scalable Capital über das offizielle Programm. Doppelte Buchungen erkennt Klarwert, auch wenn sie vorher aus einer Datei kamen.
- **Zeitplan:** Buchungen und Kurse kommen mehrmals am Tag, täglich oder wöchentlich zu deiner Uhrzeit. War Klarwert geschlossen oder offline, holt es das beim nächsten Öffnen nach. Ein Knopf oben rechts aktualisiert alles sofort.
- **Trade Republic:** Der Transaktionsexport füllt Verrechnungskonto und Depot in einem Schritt.
- **Anleitungen für 67 Banken, Broker und Apps:** Anbieter suchen, Schritte lesen, Datei hineinziehen. Wo es keinen brauchbaren Export gibt, steht das dabei.
- **Depot-Seite** mit fünf Reitern:
  - *Überblick:* Wert und eingezahltes Geld im Verlauf, zeit- und geldgewichtete Rendite, Vergleich mit einem Index, Aufteilung.
  - *Analyse:* Monatsrenditen, größter Rückgang, Schwankung, Dividenden, abgeschlossene Verkäufe.
  - *Vergleich:* beliebige Aktien, ETFs und Fonds gegenüberstellen, auch solche, die du nicht besitzt. Zeitraum, Kennzahlen und Auswahl bestimmst du selbst.
  - *Buchungen:* Käufe, Verkäufe, Dividenden, Splits und Überträge eintragen, ändern und exportieren.
  - *Planung:* Zielaufteilung mit Vorschlag zum Ausgleichen, Sparpläne, Merkliste.
- **Depotdateien importieren**, auch mehrere auf einmal, und Umzug von Portfolio Performance und Parqet. Was Klarwert nicht übernehmen kann, zeigt es vorher mit Grund an.
- **Übersicht:** Gesamtvermögen mit Aufteilung nach Konten, Sparen, ETFs, Aktien, Krypto und Sonstigem. „Noch verfügbar in diesem Monat“ zeigt die Rechnung gleich mit.
- **Vom Diagramm zu den Buchungen:** Ein Klick auf einen Pfad im Geldfluss, eine Kategorie oder eine Kennzahl öffnet genau diese Buchungen. Dort kannst du suchen, filtern und sortieren, „Zurück“ führt an dieselbe Stelle.
- **Geldfluss im Vollbild** und als Bild speichern, als PNG oder SVG.
- **Dateien von selbst einlesen:** Klarwert schaut auf Wunsch im Ordner „Downloads“ oder in einem eigenen Ordner nach neuen Kontoauszügen, erkennt Bank und Konto und fragt nur, wenn etwas unklar ist.
- **Umbuchungen und Gespartes** werden viel besser erkannt: an Kontonummer, Name und Gegenbuchung, dazu Sparpläne und Einzahlungen bei Brokern. Was du ablehnst, merkt sich Klarwert.
- **Mieten oder Kaufen** und **Immobilie oder ETF:** zwei ausführliche Rechner mit Nebenkosten, Steuern, Instandhaltung und Verlauf über die Jahre.
- **Schnellsuche** mit ⌘K oder Strg+K: Seiten, Aktionen, Konten, Kategorien und Buchungen in einem Feld.
- **Budgets vorschlagen:** aus deinen Ausgaben der letzten drei Monate.
- **Sparziele** zeigen, wann du sie beim jetzigen Tempo erreichst.
- **Kündigungsfristen:** Datum beim Vertrag eintragen, die Übersicht erinnert rechtzeitig.
- **Über 400 Händler** sind von Anfang an dabei. Bei PayPal und Klarna erkennt Klarwert den eigentlichen Händler. Gehalt wird ebenfalls erkannt.
- **Aus Korrekturen lernen:** Änderst du eine Kategorie, fragt Klarwert, ob das immer so sein soll.
- **Backup mit Passwort**, zum Beispiel für die Ablage in einer Cloud.
- **Feedback** in der App: Fehler, Wünsche, Bankdateien und Händler vorschlagen, ohne Programmierkenntnisse. Vorher siehst du alles, was geteilt wird.
- **Neue Händler und Bankformate** holt Klarwert auf Wunsch einmal pro Woche von selbst.
- **Erklärungen** hinter kleinen „i“-Symbolen, zum Beispiel zu den Sucharten der Händler.
- **Beträge ausblenden** mit dem Auge oben rechts, zum Beispiel für Screenshots.
- **Kursabruf** lädt den ganzen Verlauf seit dem ersten Kauf und findet das passende Listing in deiner Währung. Zu jedem Kurs steht jetzt die Uhrzeit.
- Für Entwickler: `npm run dev:web` startet Klarwert ohne Rust im Browser.

### Geändert
- **Neues Aussehen:** ruhige Flächen in Schwarz oder Weiß, große Zahlen und neu gezeichnete Diagramme. Farbe steht nur noch dort, wo sie etwas bedeutet, und bleibt auch bei Farbsehschwäche unterscheidbar.
- **Sieben Farbwelten** (Amethyst, Nacht, Graphit, Champagner, Kupfer, Mitternacht, Koralle), jeweils hell und dunkel. Amethyst ist voreingestellt. Dazu eine Akzentfarbe nach Wahl, auch eine ganz eigene.
- **Neues Logo und App-Symbol** in Violett.
- **Vermögensverlauf** mit Zeitraum direkt am Diagramm, von einem Monat bis zum ersten Eintrag.
- **Navigation** in drei Gruppen. Die Seitenleiste lässt sich auf die Symbole einklappen (⌘B oder Strg+B), ein Klick auf das Logo führt zur Übersicht. „Neue Daten holen“ ist auf jeder Seite oben rechts.
- **Filter** nach Konto und Person liegen hinter einem Symbol. Oben links steht nur noch, was gerade eingeschränkt ist.
- **Vermögen** beginnt mit Besitz, Schulden und dem, was übrig bleibt. Die Konten sind nach Art gruppiert.
- **Übersicht** beantwortet zuerst: Was habe ich, was bleibt diesen Monat, wie läuft das Depot, was ist neu und zu erledigen?
- **Auswertungen rechnen genauer:** Erstattungen mindern die Ausgaben ihrer Kategorie, und vom Gesparten geht ab, was du wieder abhebst. Zahlen aus früheren Monaten können sich dadurch ändern.
- **Finanziell-frei-Rechner** berücksichtigt die Inflation.
- **Einstellungen** sind auf fünf Reiter verteilt und kürzer. Selten Gebrauchtes ist zugeklappt.
- **Installationsdateien:** ein Paket für alle Macs, jetzt vollständig signiert, damit macOS es nicht als beschädigt ablehnt. Ein Zertifikat von Apple hat Klarwert weiterhin nicht, der Hinweis beim ersten Start bleibt. Unter Windows gibt es nur noch die `.exe`, nicht mehr zusätzlich die `.msi`: Nur die `.exe` kann beim Entfernen alles mitlöschen.
- **Bedienung per Tastatur** in der Buchungsliste (Pfeiltasten und Enter).
- **Import in zwei Schritten:** Datei wählen, Vorschau prüfen. Nach Spalten fragt Klarwert nur noch, wenn es unsicher ist.
- **Schneller und kleiner:** Seiten laden erst beim Öffnen, die große Diagramm-Bibliothek ist weg. Beim Start lädt nur noch etwa halb so viel Code.
- **Einstieg in einem Schritt** statt mehrerer, auf Wunsch gleich mit Beispieldaten.
- **Händler vorschlagen** geht mit einem Knopf. Vorher ist jedes Wort zu sehen, das geteilt wird; selbst angelegte Händler sind nicht vorausgewählt.
- **Mitmachen** ist einfacher: kurze Anleitung, ausfüllbare Formulare, Verhaltensregeln.
- Ausgeblendete Elemente der Übersicht bleiben ausgeblendet.
- Das Kirchensteuer-Feld pro Person ist entfallen, es hatte keine Wirkung. Die Einstellung unter „Allgemein“ gilt weiter.

### Sicherheit
- PapaParse und Zod aktualisiert. Präparierte CSV- oder Backup-Dateien hätten die App damit einfrieren können.
- Zugangsdaten liegen in einer eigenen verschlüsselten Datei, nie in Datenbank, Sicherung oder Protokoll. Den Alpaca-Zugang trägst du am Mac einmal neu ein.
- Klarwert lädt und startet keine Programme mehr. Der Hinweis auf neue Versionen öffnet nur die Download-Seite.
- Dateirechte auf das Nötige beschränkt, Datenbankabfragen durchgehend mit Parametern.
- GitHub Actions auf feste Commits gesetzt, Dependabot prüft auch die Rust-Pakete.

### Behoben
- „ALDI“ oder „Lidl“ allein landete beim gleichnamigen Mobilfunkanbieter.
- Eingetippte Beträge wie „1.000“ zählten als 1 €. Sie gelten jetzt überall als tausend.
- Verträge ließen sich auf „wöchentlich“ stellen, was beim Speichern scheiterte.
- In JSON-Backups fehlten einige Tabellen.
- Beim Einordnen neuer Buchungen lief derselbe Namensvergleich immer wieder. 3.000 neue Buchungen brauchen jetzt unter einer statt mehrerer Sekunden.
- Buchungen ohne Empfänger gingen beim Import verloren.
- Daueraufträge mit immer gleicher Referenz überschrieben ältere Buchungen.
- Die mitgelieferten Bankvorlagen passten nie zu echten Dateien. Klarwert erkennt die Spalten jetzt am Namen.
- Vorgemerkte Umsätze wurden importiert und tauchten nach der Buchung ein zweites Mal auf.
- Bei Kreditkarten wie American Express waren Ausgaben positiv.
- Ein Fehler auf einer Seite legt nicht mehr die ganze App lahm.
- Monatsgrenzen und „heute“ konnten sich durch die Zeitzone um einen Tag verschieben.
- Nach dem Zurücksetzen der Datenbank fehlten die Bankvorlagen bis zum nächsten Start.
- Automatische Backups enthalten jetzt auch die zuletzt geschriebenen Änderungen.

## [0.1.2] – 2026-09-03

### Behoben
- **Release-Korrektur:** Release 0.1.1 enthielt aufgrund eines Build-Fehlers keine Installer. Dieser Fehler (doppelter Import in RechnerPage) wurde behoben.
- **CI/CD:** Der Release-Build wird nun durch ein `verify`-Skript (tsc, lint, test, vite build) strikter vorab geprüft.
- **CI/CD:** OpenSSF Scorecard und Node-Action-Versionen aktualisiert.

## [0.1.1] – 2026-09-03

### Hinzugefügt
- **Depot-Log:** Kurskorrekturen werden als `auto` (Provider-Abruf) oder `manual` (Nutzer-Eingabe) gekennzeichnet und im Audit-Trail geführt.
- **Kirchensteuer verdrahtet:** Der Kirchensteuer-Schalter in den Einstellungen beeinflusst jetzt den voreingestellten Steuersatz in FIRE-, Zinseszins- und Entnahme-Rechner. Kirchensteuer-Einstellungen werden nur in der deutschen Oberfläche angezeigt.
- **Alpaca-API-Keys in der Keychain:** API Key und Secret für Alpaca Markets werden jetzt im macOS-Schlüsselbund statt unverschlüsselt in der App-Datenbank gespeichert. Bestehende Schlüssel werden beim ersten Start automatisch migriert.

### Geändert
- `rule_templates`-Tabelle wurde endgültig entfernt (war seit Migration 022 nicht mehr in Verwendung).
- Dokumentation (ARCHITECTURE.md, CONTRIBUTING.md) enthält keine veralteten Versions- oder Migrationszahlen mehr.
- Abhängigkeiten: browserslist und fast-uri aktualisiert (Security-Fixes).

### Behoben
- Release-Workflow: Race Condition bei gleichzeitiger Release-Erstellung aus mehreren Plattform-Jobs behoben.
- Rechner: Betragseingabe nutzt jetzt `money.ts`-Parser statt einer eigenen Implementierung.
- Sprache und Datumsformat sind jetzt unabhängig einstellbar; Währungseinstellung wirkt app-weit reaktiv.
- Mehrere Übersetzungslücken in Rechner, Kursdaten, Übersicht und Benachrichtigungen geschlossen.

## [0.1.0] – 2026-08-05

Erste öffentliche Vorschau-Version.

### Hinzugefügt
- Import von Banktransaktionen (DKB, C24 und weitere) via CSV
- Automatische Kategorisierung (Regeln, Händler-DB, Fuzzy-Matching)
- Vermögensübersicht mit Verlauf und Vergleichszeitraum
- Depot-Verwaltung mit automatischem Kursabruf (Yahoo Finance, Alpaca Markets)
- FIRE-, Zinseszins- und Entnahme-Rechner
- Verträge und Abonnements
- Steuer-Themen und Budgets
- Datenschutz by Design: alle Daten verbleiben lokal in SQLite
- macOS (Apple Silicon & Intel), Windows und Linux (AppImage/deb)

[0.2.0]: https://github.com/Klarwert/Klarwert/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/Klarwert/Klarwert/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/Klarwert/Klarwert/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Klarwert/Klarwert/releases/tag/v0.1.0
