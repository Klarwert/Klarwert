# Thesarium – Architektur

## Schichtenmodell

```
┌─────────────────────────────────────────────┐
│  UI (React, feature-basierte Ordner)         │
│  features/{transaktionen,rechner,import,...}  │
├─────────────────────────────────────────────┤
│  Domänen-Logik  (src/lib/)                   │
│  money.ts · dates.ts · pipeline.ts           │
│  rechner/ · import/ · sync/ · portfolio/     │
├─────────────────────────────────────────────┤
│  Repositories  (src/db/repositories/)        │
│  transactions · assets · rules · merchants   │
│  categories · contracts · settings · …      │
├─────────────────────────────────────────────┤
│  Datenbankschicht  (src/db/)                 │
│  migrate.ts · client.ts                     │
│  migrations/, fortlaufend numeriert         │
├─────────────────────────────────────────────┤
│  SQLite mit SQLCipher (plugin-sql, lokal)    │
└─────────────────────────────────────────────┘
```

**Wo liegt Geschäftslogik?**
- Berechnungen (Steuer, FIRE, Zinseszins, Budgets): `src/lib/`
- Kategorisierungs-Pipeline: `src/lib/pipeline.ts`
- Importverarbeitung: `src/lib/import/`
- Repositories sind **nur Datenzugang** – kein Business-Logic darin

**Wo liegt sie nicht?**
- Nicht in React-Komponenten
- Nicht in Migrations-SQL (nur Schema, kein Logic)

---

## Datenfluss beim Import

```
Datei abgelegt (features/import/ImportDialog.tsx) oder im beobachteten Ordner gefunden (import/importFolder.ts)
  → autoImport.ts: Bank, Konto und Art der Datei erkennen, bekannte Dateien überspringen
  → Lesen und Kopfzeile finden (import/parseFile.ts)
  → Spalten erkennen: gespeichertes Profil, sonst Name und Inhalt (import/heuristics.ts)
  → Vorschau, nur bei Unsicherheit vorher Zuordnung durch den Nutzer
  → runImport() – eine Transaktion
      ├── Zeilen schreiben (transactions)
      ├── Pipeline: pipeline.ts (sichere Umbuchung → Vertrag → eigene Regel → eigener Name → Händler → ähnliche Buchung → Wörter im Verwendungszweck)
      └── Import-Log-Eintrag (importLogs)
```

**Transaktionsdisziplin (verbindlich):**
Jeder mehrschrittige Schreibvorgang nutzt `runInTransaction(fn)` aus `src/db/client.ts`.
Niemals manuelles `BEGIN`/`COMMIT` außerhalb dieser Funktion.

---

## Synchronisierung und Depot

```
Anbieter (lib/sync/providers/*)  →  einheitliche Form (lib/sync/types.ts)
  → applyCashSync / applyDepotSync
      ├── reconcile.ts: bekannte Buchungen wiedererkennen, auch aus Dateiimporten
      └── runImport(): derselbe Weg wie beim Dateiimport
```

- Dateien von Brokern liest `lib/import/readBrokerFiles.ts` und übergibt sie an dieselben Funktionen.
- `lib/providers/guides.ts` enthält je Anbieter den Weg zur Export-Datei und welche Verbindungen es gibt. `lib/providers/ways.ts`
  macht daraus die Wege zur Auswahl und die Empfehlung, `features/sync/WayCards.tsx` zeigt sie. Wechselt jemand den Weg, erkennt
  `lib/sync/connect.ts` die Konten wieder und beendet danach den alten Zugang.
- `lib/sync/engine.ts` steuert den Abruf, `lib/sync/schedule.ts` rechnet aus, wann er fällig ist, auch nach verpassten
  Zeiten. `features/sync/` enthält Einrichtung und Anzeige.
- `lib/portfolio/` rechnet aus Depotbuchungen und Kursen Bestand, Rendite und Dividenden aus, ohne Datenbankzugriff.
  `db/repositories/portfolio.ts` lädt die Daten dafür.
- `lib/portfolio/exposure.ts` verteilt das Depot auf Länder und Branchen. Es gilt, in dieser Reihenfolge: von Hand
  Eingetragenes, der Index hinter einem ETF, bei Aktien ISIN und Branche vom Kursanbieter. Die Zusammensetzung der Indizes
  liegt als `indexData.json` bei, `scripts/build-index-data.mjs` baut sie neu ([ADR-014](docs/adr/014-laender-und-branchen.md)).
- `lib/quotes/queue.ts` ist die Warteschlange für alle Kursabfragen, je Anbieter eine. Sie hält die Grenzen ein und pausiert
  bei HTTP 429. Dauert eine Pause länger als eine Minute, bricht der Abruf ab, und `lib/sync/engine.ts` setzt ihn später fort.
- Diagramme sind eigene SVG-Komponenten in `components/charts/`, ohne Bibliothek. Alle Farben stehen als Variablen in
  `index.css`, je Farbwelt (`data-palette`) einmal für hell und dunkel. Die Diagrammfarben unterscheiden sich vor allem in
  der Helligkeit, das hilft bei Farbsehschwäche. `lib/palettes.test.ts` prüft die Lesbarkeit. Farbwelt und Akzentfarbe
  (`data-accent`) wählt der Nutzer.
- Ein Klick ins Diagramm ruft `openTransactions({ label, scope, period })` in `stores/navigationStore.ts` auf. `scope` ist
  der Ausschnitt (`TransactionScope`), die Ausgangsseite bleibt verdeckt stehen und „Zurück“ zeigt sie unverändert. Was
  Einnahme, Ausgabe und Gespartes ist, steht einmal in `db/repositories/flows.ts` und gilt für Diagramm und Liste.
- `lib/ownTransfers.ts` entscheidet, ob zwei Buchungen eine Umbuchung sind und ob Geld gespart wird, ohne Datenbankzugriff.
- `lib/merchant-match.ts` vergleicht Namen mit der Händlerliste, für den Import und für die Vorschau im Editor gleich.
- Hinter „PayPal“ steckt ein Laden. Er kommt aus dem Verwendungszweck oder aus dem Aktivitätsbericht von PayPal
  (`lib/import/paypalReport.ts`). `lib/paymentDetails.ts` ordnet die Zahlungen über Betrag und Datum den Buchungen der Bank zu
  und schreibt den Namen in `transactions.real_payee`. Der Text der Bank bleibt unverändert, eigene Buchungen entstehen nicht.
- `lib/merchantDuplicates.ts` führt Händler zusammen. Der mitgelieferte gewinnt. Dazugenommene Schreibweisen haben den Rang
  `OWN_ALIAS_PRIORITY` und überstehen deshalb jede neue Liste.
- `npm run dev:web` startet die App im Browser. `scripts/dev-web.mjs` ersetzt dabei den nativen Teil,
  `scripts/dev-web-fints.mjs` spielt eine Bank mit FinTS.

---

## i18n-Architektur

- **Framework:** `react-i18next` + `i18next`
- **Sprachen:** `de` (Default), `en`
- **Ressourcen:** `src/locales/{de,en}/{namespace}.json`
- **Namespaces:** je Feature (`rechner`, `transaktionen`, …); global: `app`
- **Typsicherheit:** `src/i18next.d.ts` mit `CustomTypeOptions`

**Trennlinie kuratiert/nutzereigen:**
- Einträge mit `is_builtin=1` (Kategorien, Händler) haben einen stabilen `template_key`
- Anzeigename wird zur Laufzeit über `t(template_key)` aufgelöst → übersetzbar
- Nutzereigene Einträge speichern den wörtlich eingegebenen Text, **werden nie übersetzt**
- Eigennamen (Rewe, Netflix, Amazon) bleiben unübersetzt – auch wenn kuratiert

---

## Wichtige Architekturentscheidungen

→ Vollständige Begründungen: `docs/adr/`

| # | Entscheidung | Kurzfassung |
|---|---|---|
| 001 | Mehrwährungs-Schema, Einwährungs-UI | Schema jetzt, UI-Aggregation später |
| 002 | Keine FX-Umrechnung | Offline-Versprechen, keine Netzwerk-APIs |
| 003 | Kuratiert/Nutzereigen-Trennung bei Übersetzungen | Nutzerdaten sind unveränderlich |
| 004 | Generischer Kontoidentifikator | IBAN ist DE/EU-spezifisch |
| 005 | Deterministische Alias-Prioritätsordnung | Reproduzierbare Kategorisierung |
| 006 | Keine eigene Domain-Schicht | YAGNI; Repositories + lib/ reichen |
| 007 | Kein Laufzeit-Plugin-System | Offline-App, kein Extension-Punkt nötig |
| 008 | ECharts-Advisory nicht anwendbar | Überholt, ECharts ist entfernt |
| 009 | Community-Daten aus getaggtem Release | Fehlerhafter Merge erreicht niemanden |
| 010 | Konten automatisch aktualisieren | Offizielle Wege, nur lesen, kein Server |
| 011 | Daten auf der Festplatte verschlüsseln | SQLCipher, Schlüssel im Schlüsselbund oder mit Passwort |
| 012 | FinTS als direkter Weg zur Bank | Eigene Umsetzung, nur lesen, Registriernummer nie im Quelltext |

---

## Schema-Freeze (ab Phase A)

Das Datenbankschema gilt durch die Migrationen unter `src/db/migrations/`, fortlaufend numeriert, als **stabil**.

Erlaubt:
- `ALTER TABLE … ADD COLUMN … DEFAULT …` (neue Spalten mit Default)
- neue Tabellen
- neue Indizes

Nicht ohne ausdrücklichen Anlass:
- Spalten umbenennen oder entfernen (Breaking Change für bestehende DBs)
- bestehende CHECK-Constraints ändern (erfordert Table-Rebuild)
- Tabellen-Rebuilds zentraler Tabellen (`transactions`, `assets`, `categories`)

---

## Speicherorte & Datenhoheit

Thesarium ist strikt lokal und verfolgt den Grundsatz der absoluten Datenhoheit für den Nutzer.

| Was | Wo |
|---|---|
| Datenbank `thesarium.db`, `schutz.json` (nur mit App-Passwort oder ohne Schlüsselbund) | Konfigurationsordner `com.aj.thesarium`: `~/Library/Application Support` (macOS), `%APPDATA%` (Windows), `~/.config` (Linux) |
| Zugangsdaten der Banken, verschlüsselt in `zugaenge.tresor` | derselbe Konfigurationsordner |
| Geheimnis, aus dem beide Schlüssel entstehen | Schlüsselbund des Systems |
| Automatische Sicherungen | `Dokumente/Thesarium/Backups`, ersatzweise `Backups` neben der Datenbank, auf Wunsch zusätzlich ein eigener Ordner |
| Sprache, Farben und Fensterinhalt | Speicher der Webansicht |

Bis 0.2.4 trug die App einen anderen Namen. Ordner, Datenbank, Sicherungen, Schlüssel und der Speicher der Webansicht ziehen beim
ersten Start um: `src-tauri/src/umzug.rs` und `src/lib/umzug.ts`. Nur dort, in `src-tauri/windows/hooks.nsh` und in den Angaben
für die Linux-Pakete steht der alte Name noch.

Der native Teil (`src-tauri/src/`) ist dafür so aufgeteilt:

| Datei | Aufgabe |
|---|---|
| `protection.rs` | entscheidet, woher der Schlüssel kommt, sperrt und entsperrt, erneuert den Wiederherstellungscode |
| `screen_lock.rs` | meldet, dass der Bildschirm gesperrt wurde |
| `key_file.rs` | liest die gewählte Schlüsseldatei der Bank und legt sie auf Wunsch in den Papierkorb |
| `secret.rs` | Geheimnis, Wiederherstellungscode, Ableitung und Verpackung mit Passwort |
| `database_file.rs` | erkennt lesbare Datenbanken, verschlüsselt sie, prüft und ersetzt Dateien |
| `backups.rs` | Sicherungen anlegen, aufräumen, zurückholen |
| `fints/` | Gespräch mit der Bank über FinTS, Aufteilung am Anfang von `fints/mod.rs` |
| `umzug.rs` | holt die Daten aus der Zeit vor dem neuen Namen |
| `removal.rs`, `instance.rs` | restloses Löschen, auch als `thesarium --delete-all-data` |

Die Oberfläche gibt nie einen Pfad vor, der gelöscht oder überschrieben wird. Ordner wählt nur der native Dialog aus.

**Niemand ist eingesperrt.** Alles lässt sich jederzeit exportieren: als eine JSON-Datei (auf Wunsch mit Passwort, siehe
`lib/backupCrypto.ts`) oder als CSV je Tabelle. Mit dem Wiederherstellungscode lässt sich auch die Datenbank selbst ohne
Thesarium öffnen, die Ableitung steht in [ADR-011](docs/adr/011-verschluesselung.md).

---

## Netzwerkzugriffe

Ohne Zutun des Nutzers fragt Thesarium nichts ab. Jeder Zugriff ist einzeln einzuschalten:

| Zugriff | Wohin | Was wird übertragen | Voreinstellung |
|---|---|---|---|
| Bankkonten | Enable Banking (und darüber die Bank) | Kontonummern und Zeitraum hin, Buchungen und Kontostand zurück. Beim Anmelden die Zugangsdaten, eingegeben auf der Seite von Enable Banking oder der Bank, nie in Thesarium | aus |
| comdirect | comdirect | Anmeldung, dann Buchungen, Kontostand und Bestand zurück | aus |
| Scalable Capital | über das installierte Programm von Scalable | Bestand, Buchungen und Guthaben zurück | aus |
| Kurse, Dividenden, Aktiensplits und Branche | Yahoo Finance oder Alpaca (nur Kurse) | Kennungen und Namen der Wertpapiere, keine Stückzahlen oder Beträge | aus |
| Kurssymbol suchen, wenn Yahoo keins kennt | OpenFIGI | nur die ISIN oder WKN | aus, gehört zu „Kurse“ |
| Bank direkt über FinTS | die Bank selbst | Anmeldung mit PIN und Registriernummer von Thesarium, dann Buchungen, Kontostand und Bestand zurück | aus |
| App-Updates | GitHub Releases | nichts über den Nutzer | aus, Thesarium fragt einmal danach |
| Community-Daten | GitHub | nichts über den Nutzer | aus, sonst auf Klick |

Bankschnittstellen und Kurse ruft der native Teil auf (`src-tauri/src/http.rs`). Er lässt nur die Adressen aus
`src-tauri/src/http_rules.json` zu, für FinTS nur die aus `src-tauri/src/fints/banks.json`. Die Oberfläche kann daran nichts ändern. Auch Schlüssel und Kennwörter setzt nur er ein
(`auth.rs`), die Oberfläche kann sie hinterlegen, aber nicht auslesen. Begründung und verworfene Wege:
[ADR-010](docs/adr/010-konten-synchronisierung.md). Jede Adresse einzeln, mit allen übertragenen Angaben:
[Sicherheit im Detail](docs/sicherheit.md#verbindungen).

„Für KI kopieren“ im Depot (`src/features/depot/aiExport.ts`) ist kein Zugriff: Der Text landet nur in der Zwischenablage,
eingefügt wird er vom Nutzer selbst.

### App-Updates
Der native Teil (`src-tauri/src/update.rs`) liest `latest.json` aus dem neuesten Release. Auf Klick lädt er das Paket,
prüft die Unterschrift, ersetzt Thesarium und startet neu. Adresse und öffentlicher Schlüssel stehen in `tauri.conf.json`,
die Oberfläche kann daran nichts ändern. Begründung und Grenzen: [ADR-013](docs/adr/013-updates-in-der-app.md).

Auf dem Mac bietet Thesarium außerdem an, in den Ordner „Programme“ umzuziehen, wenn es noch vom Installationsabbild läuft.
Dort ist alles schreibgeschützt, ein Update wäre nicht möglich.

### Community-Daten (pull-only, keine Kontodaten)
- Quelle: `raw.githubusercontent.com/Thesarium/Thesarium-Community-Rules`
- Wird auf Klick geladen. Wer „Updates von selbst suchen“ einschaltet, bekommt sie einmal pro Woche von selbst
- Geladen wird nur der freigegebene Stand (Branch `stable`), siehe [ADR-009](docs/adr/009-community-daten-aus-tag.md)
- Übertragen werden ausschließlich kuratierte Händler- und Bankprofil-Daten aus dem öffentlichen Repo.
- Es werden keine Nutzerdaten hochgeladen (pull-only).
- Die Händlerliste der App (`src/db/seedMerchants.ts`) ist die Quelle, `scripts/export-merchants.mjs` überträgt sie ins
  Community-Repo. `app_list` nennt ihre Fassung. Ist die in der App neuer, gewinnt die App.

---

## Community-Rules-Architektur

Die App arbeitet mit einem separaten Repository (`Thesarium-Community-Rules`) zusammen, das gemeinsam gepflegte Händler-Zuordnungen und Bankprofile bereitstellt.

**Trust Model:**
Thesarium unterscheidet bei Händlern drei Vertrauensstufen (`source`):
1. **`system`**: Fest eingebaut, unveränderlich (höchstes Vertrauen).
2. **`community`**: Aus dem Community-Rules-Repo importiert. Diese können vom App-Code als veraltet markiert ("deprecated") werden.
3. **`user`**: Vom Nutzer selbst lokal angelegt. Eigene Änderungen (z. B. Umbenennungen, eigene Kategorie) haben immer Vorrang und setzen das Flag `is_modified=1`. Ein Community-Update überschreibt niemals lokale Nutzeranpassungen.

**Der `schema_version`-Vertrag:**
Beide Repos (App und Community-Rules) teilen sich einen festen Schema-Versions-Vertrag.
Die App erzwingt zur Laufzeit einen exakten Match der `schema_version` in den geladenen JSON-Dateien. Bricht die Struktur der Community-Daten, führt dies zu einer sauberen Ablehnung in der App, ohne dass diese abstürzt.

### Kein Tracking, keine Telemetrie
Thesarium enthält **keinerlei Telemetrie, Analytics, Crash-Reporter oder sonstige Datenerfassung**.
Es gibt keinen Server, keine Cloud-Komponente, kein User-Account.
