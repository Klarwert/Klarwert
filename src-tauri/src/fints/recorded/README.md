# Antworten echter Banken

Damit prüft `../recorded.rs`, dass Thesarium mit dem zurechtkommt, was Banken wirklich schicken, und nicht nur mit der
Spezifikation. Nummern, Namen und Beträge sind erfunden oder überschrieben. Übrig ist nur, was Thesarium liest.

| Datei | Woher | Stand |
|---|---|---|
| `dkb.txt`, `comdirect.txt`, `consorsbank.txt` | [fints-client](https://github.com/cgrossde/fints-client), `testbank/fixtures/replay` | November 2026 |
| `ing.txt` | [phpFinTS](https://github.com/nemiah/phpFinTS), `Tests/Unit/Integration/IngDiba`. Den Kontostand haben wir ergänzt | 2020 |

Hinter `>` steht, welche Aufträge in welcher Fassung die Bank bekommen hat. Darunter folgt ihre Antwort, ein Segment je Zeile.

## Eine Bank ergänzen

Am meisten hilft ein Mitschnitt mit eigenem Konto. **Nie ungeprüft einchecken:** Ersetze Anmeldename, Kontonummern, IBAN,
Namen, Beträge und Kennungen, und kürze alles, was `dialog.rs` nicht liest. PIN und TAN stehen nur in den Fragen an die Bank.
Die gehören nie hierher.

## Lizenz

Beide Projekte stehen unter der MIT-Lizenz:

- fints-client: Copyright (c) 2026 Christoph Gross
- phpFinTS: Copyright (c) 2016 Markus Schindler

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
> files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
> modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
> Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice
> shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY
> OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
> PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
> THE USE OR OTHER DEALINGS IN THE SOFTWARE.
