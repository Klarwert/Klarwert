# ADR-014: Länder und Branchen aus mitgelieferten Index-Daten

**Status:** Akzeptiert
**Datum:** 2026-12-26

## Kontext

Das Depot soll zeigen, wie es sich auf Regionen, Länder und Branchen verteilt. Bei einer Aktie genügen zwei Angaben. Ein ETF
enthält Hunderte Firmen, und eine freie Schnittstelle dafür gibt es nicht:

| Quelle | Ergebnis der Prüfung |
|---|---|
| Yahoo Finance | Branche einer Aktie: ja, in der Suche. Zusammensetzung von ETFs und Kennzahlen: nur mit Anmeldung |
| iShares, Amundi, SPDR | Listen abrufbar, Nutzung aber nur persönlich, keine Weitergabe und keine abgeleiteten Daten |
| Xtrackers, Vanguard | automatischer Abruf untersagt (`robots.txt` oder Nutzungsbedingungen) |
| US-Börsenaufsicht SEC | Bestände aller US-Fonds mit Land und Anteil, vierteljährlich, frei weiterverwendbar |

## Entscheidung

Thesarium liefert die Zusammensetzung der 18 wichtigsten Aktienindizes mit (`src/lib/portfolio/indexData.json`, 12 KB). Die App
ruft dafür nichts ab.

- **Herkunft:** `scripts/build-index-data.mjs` wertet die Meldungen (Form N-PORT) von US-Fonds auf dieselben Indizes aus. Das
  Skript läuft nur beim Entwickeln.
- **Land:** aus der Meldung. Firmen mit Briefkastenadresse zählen dort, wo sie zu Hause sind: Tencent zu China, Linde zu den USA.
- **Branche:** aus der Zugehörigkeit zu US-Branchenfonds. Große Firmen aus Schwellenländern stehen in einer Liste im Skript, bei
  kleinen zählt ein eindeutiges Wort im Namen („Bank“, „Pharma“).
- **Zuordnung:** Der Index steht im Namen des ETF. Das funktioniert für alle Anbieter und auch für Swap-ETFs, deren Bestände etwas
  ganz anderes zeigen als ihr Index.
- **Aktien:** Land aus der ISIN mit einer Liste bekannter Ausnahmen, Branche vom Kursanbieter.
- **Vorrang** hat immer, was der Nutzer selbst einträgt.

## Konsequenzen

- Die Zahlen sind einige Monate alt. Das Datum steht daneben. Für eine Aufteilung genügt das, Indizes ändern sich langsam.
- ETFs, die bewusst von ihrem Index abweichen (ESG, Value, Dividenden, Small Caps), und Themenfonds bleiben „Ohne Angabe“. Thesarium
  schätzt nicht. Von Hand lässt sich ein ähnlicher Index oder eine eigene Aufteilung wählen.
- Bei Schwellenländern fehlt die Branche für 12 bis 24 % des Werts, bei Industrieländern meist unter 2 %, in Europa 9 %.
- US-Fonds und Index weichen minimal ab, und einige Indizes stehen für einen sehr ähnlichen: „MSCI USA“ rechnet mit dem S&P 500,
  „STOXX Europe 600“ mit dem MSCI Europe IMI, der DAX mit dem MSCI Germany.
- Die Daten müssen etwa zweimal im Jahr neu gebaut werden, siehe [release.md](../release.md).
