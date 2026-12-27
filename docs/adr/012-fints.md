# ADR-012: FinTS als direkter Weg zur Bank

**Status:** Vorbereitet, abgeschaltet bis zur Registriernummer
**Datum:** 2026-12-26

## Kontext

Enable Banking ist ein guter Weg, aber es steht ein Dienst dazwischen, und jeder Nutzer muss dort einen eigenen Zugang
anlegen. FinTS (früher HBCI) führt direkt zur Bank. Banken lassen dort nur Programme zu, die bei der Deutschen
Kreditwirtschaft registriert sind. Der Antrag für Thesarium ist gestellt, die Nummer steht noch aus.

[ADR-010](010-konten-synchronisierung.md) hatte FinTS verworfen, weil die Registrierung fehlte. Das ändert sich damit.

## Entscheidung

- **Eigene, kleine Umsetzung in Rust** (`src-tauri/src/fints`) statt einer fremden Bibliothek: Thesarium braucht nur Lesen.
- **Nur Leseaufträge.** `message.rs` führt eine feste Liste der Segmente, die es bauen kann. Überweisungen, Lastschriften
  und Orders stehen nicht darin. Ein Test hält das fest.
- **Adressen nur aus `banks.json`.** Die Oberfläche nennt eine Bankleitzahl, nie eine Adresse.
- **Die PIN wird nie gespeichert.** Sie bleibt im Speicher, bis das Gespräch endet oder Thesarium sperrt. Deshalb läuft der
  Abruf wie bei comdirect auf Knopfdruck. Gespeichert werden Anmeldename, Gerätekennung und TAN-Verfahren, verschlüsselt.
- **Nichts wird von selbst wiederholt.** Mehrere falsche PINs oder offene TANs sperren das Online-Banking.
- **Umsätze** kommen als camt.052, sonst als MT940, der Depotbestand als MT535 (`fintsFormats.ts`).

| TAN-Verfahren | Stand |
|---|---|
| Freigabe in der App der Bank (Decoupled) | vorbereitet |
| photoTAN, QR-TAN (Bild) | vorbereitet |
| SMS-TAN, chipTAN mit Eintippen | vorbereitet |
| chipTAN mit blinkender Grafik | nicht vorgesehen |

## Einschalten, sobald die Nummer da ist

1. Nummer in `src-tauri/src/fints/product.rs` eintragen: `Some("…")`.
2. Mit eigenem Konto testen, zuerst bei der DKB: Anmeldung, Umsätze, Kontostand. Geprüft ist der Ablauf bisher nur gegen
   eine nachgebaute Bank.
3. Weitere Banken aus der Liste ergänzen, die es mit der Registrierung gibt. Der Name muss dem in `guides.ts` entsprechen. Wo
   dort `connect` fehlt (z. B. ING), kommt `{ provider: "fints", bankName: "…" }` dazu.
4. Anleitung, Datenschutzhinweis und Website ergänzen, dann veröffentlichen.

## Konsequenzen

- Ohne Nummer zeigt die Oberfläche nichts davon, und die Befehle lehnen ab.
- Depotumsätze liefert FinTS so nicht, nur den Bestand.
