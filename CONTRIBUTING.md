# Mitmachen bei Thesarium

Schön, dass du helfen willst! Such dir aus, was zu dir passt.

| Ich möchte … | So geht es | Dauer |
|---|---|---|
| einen **Fehler** melden | In der App: **Feedback** unten links, oder [im Browser](https://github.com/Thesarium/Thesarium/issues/new?template=bug_report.yml) | 2 Minuten |
| eine **Idee** vorschlagen | In der App: **Feedback**, oder [im Browser](https://github.com/Thesarium/Thesarium/issues/new?template=feature_request.yml) | 2 Minuten |
| **Händler** vorschlagen, die Thesarium nicht kennt | In der App: **Feedback → Händler**. Teilt nur Namen und Kategorie | 1 Minute |
| eine neue **Bank** ergänzen | In der App: **Feedback → Bank**. Thesarium liest eine Datei von dir, teilt aber nur ihren Aufbau | 2 Minuten |
| eine **Import-Anleitung** verbessern | In der App in der Anleitung: **Stimmt etwas nicht?** Oder direkt in [guides.ts](src/lib/providers/guides.ts), ein Eintrag pro Anbieter | 3 Minuten |
| am **Code** arbeiten | [Weiter unten](#code-beitragen) | |

Die App füllt alles aus und öffnet die passende Seite auf GitHub. Abgeschickt wird erst, wenn du dort bestätigst.
Für alles außer Code brauchst du nur ein kostenloses GitHub-Konto und keine Programmierkenntnisse.

**Die eine wichtige Regel: niemals echte Kontodaten.** Keine Beträge, IBANs, Namen von Privatpersonen oder Zeilen
aus deinem Kontoauszug, auch nicht in Screenshots. Für Screenshots gibt es Beispieldaten beim ersten Start und das
Auge oben rechts, das alle Beträge ausblendet.

Wie wir miteinander umgehen, steht in [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Sicherheitslücken meldest du bitte
[vertraulich](SECURITY.md).

## Code beitragen

Du brauchst nur [Node.js](https://nodejs.org) ab Version 24:

```bash
git clone https://github.com/Thesarium/Thesarium.git
cd Thesarium
npm install
npm run dev:web
```

Öffne <http://localhost:1420>. Thesarium läuft jetzt im Browser, mit einer eigenen Datenbank im Ordner `.dev`. Leg beim
Start Beispieldaten an, dann siehst du gleich alle Seiten. Zum Zurücksetzen löschst du den Ordner `.dev`.

Nur für Änderungen am nativen Teil (`src-tauri`) oder den Schlüsselbund brauchst du zusätzlich
[Rust](https://rustup.rs) und startest mit `npm run tauri dev`. Auch dieser Entwicklungsbau hat eigene Daten. Ein
installiertes Thesarium bleibt unberührt.

### So kommt deine Änderung ins Projekt

1. Bei größeren Vorhaben: Schreib vorher ein kurzes Issue. So arbeitest du nicht umsonst.
2. Leg einen Fork und einen Branch an und bau deine Änderung.
3. Führ `npm run verify` aus. Das prüft Typen, Stil, Tests und Build in einem Durchgang.
4. Öffne einen Pull Request und beschreib in ein, zwei Sätzen, was sich ändert.

Einen Einstieg bieten die Issues mit dem Label
[`good first issue`](https://github.com/Thesarium/Thesarium/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).

### Was du wissen solltest

- **Aufbau:** [ARCHITECTURE.md](ARCHITECTURE.md) erklärt, wo was liegt. Warum etwas so gebaut ist, steht in [docs/adr](docs/adr).
- **Beträge** sind immer ganze Cent, Datumsangaben immer `JJJJ-MM-TT`. Dafür gibt es `src/lib/money.ts` und `src/lib/dates.ts`.
- **Texte** stehen in `src/locales`, immer auf Deutsch und Englisch. Nur die Import-Anleitungen liegen zusammen in
  `src/lib/providers/guides.ts`.
- **Zusammengehörige Schreibvorgänge** laufen durch `runInTransaction`, damit nie halbe Daten übrig bleiben.
- **Datenbank:** Neue Spalten und Tabellen ja, bestehende umbauen nein. Sonst verlieren Nutzer beim Update Daten.
- **Neue Netzwerkzugriffe** nur nach Absprache, abgeschaltet als Voreinstellung und eingetragen in `src-tauri/src/http_rules.json`.

Wie eine neue Version entsteht, steht in [docs/release.md](docs/release.md).
