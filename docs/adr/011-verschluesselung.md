# ADR-011: Daten auf der Festplatte verschlüsseln

**Status:** Angenommen (25.12.2026)

## Kontext

Bis 0.1.x lag die Datenbank als lesbare SQLite-Datei auf der Festplatte, ebenso jede Sicherung. Wer
an die Datei kam (Cloud-Ordner, USB-Stick, verkaufter Rechner, anderes Programm), sah alle Buchungen.

## Entscheidung

- **Datenbank und Sicherungen** sind mit SQLCipher verschlüsselt (AES-256, Prüfsumme je Seite).
- **Das Geheimnis** sind 128 zufällige Bit, erzeugt beim ersten Start. Als Text ist es der
  **Wiederherstellungscode**: 28 Zeichen Crockford-Base32, davon zwei Prüfzeichen.
- **Der Schlüssel** der Datenbank ist HKDF-SHA256 mit dem Salz `thesarium`, dem Geheimnis und dem Zweck
  `database` (32 Byte, an SQLCipher als Rohschlüssel übergeben). Wer Code und Datei hat, kommt also
  auch ohne Thesarium an seine Daten. Sicherungen bis 0.2.4 entstanden mit einem anderen Salz (`src-tauri/src/umzug.rs`),
  Thesarium öffnet sie weiter mit demselben Code.
- **Wo das Geheimnis liegt**, entscheidet der Nutzer:

  | Fall | Ablage | Schützt vor |
  |---|---|---|
  | Voreinstellung | Schlüsselbund des Systems | Kopien der Dateien |
  | App-Passwort | nur in `schutz.json`, verpackt mit AES-256-GCM, Schlüssel per PBKDF2-SHA256 mit 600.000 Runden | zusätzlich vor jemandem am angemeldeten Rechner |
  | System ohne Schlüsselbund | offen in `schutz.json`, nur für den eigenen Benutzer lesbar | nur Kopien der Datenbank und Sicherungen |

- **Der native Teil** hält das Geheimnis. Die Oberfläche bekommt den Code nur, wenn der Nutzer ihn
  ansehen will.
- **Bestehende Daten** verschlüsselt der erste Start: erst eine verschlüsselte Kopie, dann prüfen, dann
  ersetzen. Ältere Sicherungen folgen erst, wenn der Nutzer seinen Code abgelegt hat.
- **Der Code ist Pflicht zum Ablegen.** Bevor eigene Daten entstehen, zeigt Thesarium ihn einmal und fragt die letzten
  vier Zeichen ab. Holt jemand auf einem neuen Gerät eine Sicherung zurück, gilt der alte Code dort weiter.
- **Der Code lässt sich erneuern** (seit 0.2.4). Ein neues Geheimnis ersetzt das alte in Datenbank, Zugangsdaten und Sicherungen. Es liegt
  dabei zuerst in `codewechsel.tresor`, verschlüsselt mit dem alten. Am üblichen Ort steht bis zum Schluss das alte. So findet jeder
  Start nach einem Abbruch den Weg weiter, egal wie weit der Wechsel war. `codewechsel.tresor` verschwindet erst, wenn alles
  umgestellt ist oder die Datenbank nachweislich noch zum alten Geheimnis gehört. Bis dahin lehnt Thesarium einen zweiten Wechsel
  und ein neues App-Passwort ab.
- **Zugangsdaten zu Banken** liegen in `zugaenge.tresor`, verschlüsselt mit AES-256-GCM. Der Schlüssel ist aus demselben
  Geheimnis abgeleitet, Zweck `vault`. In Sicherungen sind sie nicht. Lässt sich die Datei nicht lesen, benennt Thesarium sie um, bevor es
  eine neue anlegt.
- **Zugangsdaten sind Einbahnstraße** (seit 0.2.2): Die Oberfläche kann sie hinterlegen und löschen, aber nicht auslesen.
  Der native Teil (`auth.rs`) unterschreibt Anfragen an Enable Banking selbst, meldet sich bei comdirect an und behält auch
  die Zugangsmarke der Bank. Die Oberfläche nennt nur den Anbieter. Eigene Anmeldekopfzeilen nimmt `http.rs` nicht an.
- **Rechner-Eingaben** liegen seit 0.2.2 in der Datenbank. Vorher standen sie offen im Speicher der Oberfläche.
- **Unter macOS** legt Thesarium den Eintrag über Apples Programm `/usr/bin/security` an. Einträge, die eine App ohne
  Zertifikat selbst anlegt, gehören genau diesem Build: Nach jedem Update fragte macOS sonst nach dem Mac-Passwort, und wer
  es nicht zuordnen konnte, kam nicht an seine Daten. Der Preis: Andere Programme desselben Benutzers können den Eintrag auf
  demselben Weg lesen. Wer das ausschließen will, legt ein App-Passwort fest. Mit einem Zertifikat von Apple entfällt der Umweg.

- **Fassung der Bibliothek:** SQLCipher 4.20.0 mit SQLite 3.54.1. SQLite bis 3.51.2 konnte im WAL-Modus in seltenen Fällen
  die Datei beschädigen, wenn zwei Verbindungen gleichzeitig schreiben und aufräumen. Genau das tut die Sicherung, deshalb
  wartet sie zusätzlich laufende Schreibvorgänge ab (`withoutWrites` in `src/db/client.ts`). Ein Test verlangt mindestens
  3.51.3, ein zweiter öffnet eine Datenbank aus 0.2.3 (`src-tauri/testdata`).

## Verworfen

- **Nur einzelne Felder verschlüsseln:** Suche, Summen und Diagramme brauchen fast alle Felder.
- **Immer ein Passwort verlangen:** Für viele ist die Festplattenverschlüsselung des Systems genug. Wer
  sein Passwort vergisst, verliert sonst alles, deshalb ist es freiwillig.
- **Zugangsdaten in der Oberfläche halten:** Einfacher, aber fremder Code dort hätte den Bankschlüssel mitnehmen können.
- **Touch ID und Windows Hello:** Sie brauchen eine signierte App. Das Passwort deckt den Fall ab.
- **Argon2id statt PBKDF2, Sperre nach Fehlversuchen:** Begründung in [Sicherheit im Detail](../sicherheit.md#wo-der-schlüssel-liegt).
- **`cipher_memory_security` einschalten:** Es überschreibt jeden Speicherblock von SQLite, macht aber jede Abfrage langsamer.
  Dieselben Buchungen stehen zur selben Zeit in der Webansicht, dort lässt sich nichts überschreiben.

## Konsequenzen

- Ohne Schlüsselbund, Passwort und Code sind die Daten verloren. Deshalb geht es ohne abgelegten Code nicht weiter.
- Programme wie „DB Browser for SQLite“ öffnen die Datei nur noch in der Fassung mit SQLCipher und mit
  dem abgeleiteten Schlüssel. Für alle anderen gibt es den Export als CSV und JSON.
- Einen Schlüssel „niemals auslesbar“ gibt es auf einem normalen Rechner nicht. Mit App-Passwort und gesperrter App kommt
  niemand ohne das Passwort heran, auch kein anderes Programm. Thesarium empfiehlt es deshalb vor der ersten Bank und sperrt mit dem
  Bildschirm.
- Schadsoftware, die mit den Rechten des angemeldeten Benutzers läuft, während Thesarium offen ist, hält
  auch eine verschlüsselte Datei nicht auf.
