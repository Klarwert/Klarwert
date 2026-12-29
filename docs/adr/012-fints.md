# ADR-012: FinTS als direkter Weg zur Bank

**Status:** Akzeptiert
**Datum:** 2026-12-29, vorbereitet am 2026-12-26

## Kontext

Enable Banking ist ein guter Weg, aber es steht ein Dienst dazwischen, und jeder Nutzer muss dort einen eigenen Zugang
anlegen. FinTS (früher HBCI) führt direkt zur Bank. Banken lassen dort nur Programme zu, die bei der Deutschen
Kreditwirtschaft registriert sind. Thesarium ist es seit Dezember 2026.

[ADR-010](010-konten-synchronisierung.md) hatte FinTS verworfen, weil die Registrierung fehlte. Das ändert sich damit.

## Entscheidung

- **Eigene, kleine Umsetzung in Rust** (`src-tauri/src/fints`) statt einer fremden Bibliothek: Thesarium braucht nur Lesen.
- **Nur Leseaufträge.** `message.rs` führt eine feste Liste der Segmente, die es bauen kann. Überweisungen, Lastschriften
  und Orders stehen nicht darin. Ein Test hält das fest.
- **Adressen nur aus `banks.json`.** Die Oberfläche nennt eine Bankleitzahl, nie eine Adresse. Vor der Anmeldung zeigt sie,
  an welchen Server die PIN geht.
- **Die PIN wird nie gespeichert.** Sie bleibt im Speicher, bis das Gespräch endet oder Thesarium sperrt. Deshalb läuft der
  Abruf wie bei comdirect auf Knopfdruck. Gespeichert werden Anmeldename, Gerätekennung und TAN-Verfahren, verschlüsselt.
- **Nichts wird von selbst wiederholt.** Mehrere falsche PINs oder offene TANs sperren das Online-Banking. Nach zwei
  abgelehnten Anmeldungen hört Thesarium auf, bis der Nutzer bestätigt, dass er sich bei der Bank anmelden konnte.
- **Ein Weg unter mehreren.** Welche Wege es je Bank gibt und welcher empfohlen wird, steht in `src/lib/providers/ways.ts`.
  Empfohlen wird FinTS nur bei Banken mit `fintsProven` in `guides.ts`: Jemand hat es dort mit einem echten Konto
  ausprobiert. Vorher steht es als „Neu“ zur Auswahl.
- **Umsätze** kommen als camt.052, sonst als MT940, der Depotbestand als MT535 (`fintsFormats.ts`).

| TAN-Verfahren | Stand |
|---|---|
| Freigabe in der App der Bank (Decoupled) | ja |
| photoTAN, QR-TAN (Bild) | ja |
| SMS-TAN, chipTAN mit Eintippen | ja |
| chipTAN mit blinkender Grafik | nicht vorgesehen |

## Die Registriernummer

Die Deutsche Kreditwirtschaft gibt vor: Die Nummer steht nur im Feld „Produktbezeichnung“ des Segments `HKVVB`, nicht im
öffentlichen Quelltext, und im fertigen Programm nicht offen lesbar.

- Sie liegt als Geheimnis `FINTS_PRODUCT_ID` auf GitHub. Im Release-Ablauf sehen es nur zwei Schritte: der Bau des Programms und die
  Prüfung danach. Installation und Bau der Oberfläche laufen vorher, ohne sie. Fremder Code, der sie sehen kann, sind damit nur noch das
  Bauprogramm von Tauri und die Rust-Pakete.
- `build.rs` verrechnet sie mit einem Zufallswert, der bei jedem Bau neu ist. Der Ablauf bricht ab, wenn sie trotzdem lesbar im
  Programm steht (`release.yml`) oder etwas im Projekt so aussieht (`productId.test.ts`).
- **Das ist kein Schloss.** Wer das Programm zerlegt oder den eigenen Netzverkehr mitliest, findet sie. Ein Desktop-Programm kann das
  nicht verhindern. Mit der Nummer kommt aber niemand an ein Konto: Sie nennt nur das Programm, Zugang geben Anmeldename, PIN und TAN.
- **Ohne Nummer** gibt es FinTS in diesem Bau nicht, alles andere geht wie gewohnt. Wer Thesarium selbst baut und FinTS nutzen will,
  [registriert sein Produkt selbst](https://www.fints.org/de/hersteller/produktregistrierung). Das ist kostenlos.

## Die Liste der Banken

`scripts/build-fints-banks.mjs` baut `banks.json` aus zwei Quellen: der Liste von [hbci4java](https://github.com/hbci4j/hbci4java)
(LGPL 2.1) und der Bankenliste der Deutschen Kreditwirtschaft, die registrierte Hersteller bekommen. Aufgenommen wird eine Bank nur,
wenn beide dieselbe Adresse nennen und der Server im Skript steht. An diese Adresse geht die PIN, deshalb zählt keine Quelle allein.
Die Liste der Kreditwirtschaft selbst gehört nicht ins Projekt.

## Was Banken anders machen als die Spezifikation

Jede Zeile hat einen Test mit Antworten der echten Bank (`recorded.rs`).

| Bank | Eigenheit |
|---|---|
| ING, Consorsbank, comdirect | lassen die Kontoart leer. Was ein Depot ist, zeigen die erlaubten Aufträge |
| comdirect | Konto und Depot haben dieselbe Nummer und IBAN, nur das Unterkonto trennt sie. Kontonummer neben der IBAN ergibt keine Umsätze |
| DKB | will die BIC sehen, nennt sie aber nicht. Sie kommt aus `banks.json` |
| Consorsbank | verlangt eine TAN-Ankündigung, obwohl ihre eigene Liste nein sagt |
| ING | hebt Umsätze nur 390 Tage auf. Weiter zurück fragt Thesarium dort nicht |

## Verworfen

- **finAPI, Tink und ähnliche Dienste:** kosten Geld und sähen die Kontodaten aller Nutzer.
- **Eine fertige Bibliothek** wie hbci4java oder AqBanking: brächte viel fremden Code an die Stelle, an der die PIN liegt, und könnte auch
  überweisen.
- **Die Nummer von einem eigenen Server holen:** Thesarium hat keinen, und sie käme auch dann auf dem Gerät des Nutzers an.
- **PIN speichern, damit der Abruf von selbst läuft:** Banken verlangen meist ohnehin eine Freigabe. Der Gewinn wäre klein, der Schaden im
  Ernstfall groß.

## Konsequenzen

- FinTS läuft nie von selbst. Wer das möchte, nimmt Enable Banking.
- Käufe, Verkäufe und Dividenden liefert FinTS nicht, nur den Bestand im Depot.
- Geprüft ist der Ablauf mit Mitschnitten von DKB, comdirect, Consorsbank und ING und mit einer nachgebauten Bank, seit dem 29.12.2026
  auch mit einem echten Konto bei comdirect. Ein Mitschnitt ersetzt kein echtes Konto, deshalb `fintsProven`.
- Banken übernehmen neue Nummern nach und nach. Kennt eine Thesarium noch nicht, sagt die Meldung das und nennt den anderen Weg.
