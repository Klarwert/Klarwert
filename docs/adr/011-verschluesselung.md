# ADR-011: Daten auf der Festplatte verschlüsseln

**Status:** Angenommen (25.12.2026)

## Kontext

Bis 0.1.x lag die Datenbank als lesbare SQLite-Datei auf der Festplatte, ebenso jede Sicherung. Wer
an die Datei kam (Cloud-Ordner, USB-Stick, verkaufter Rechner, anderes Programm), sah alle Buchungen.

## Entscheidung

- **Datenbank und Sicherungen** sind mit SQLCipher verschlüsselt (AES-256, Prüfsumme je Seite).
- **Das Geheimnis** sind 128 zufällige Bit, erzeugt beim ersten Start. Als Text ist es der
  **Wiederherstellungscode**: 28 Zeichen Crockford-Base32, davon zwei Prüfzeichen.
- **Der Schlüssel** der Datenbank ist HKDF-SHA256 mit dem Salz `klarwert`, dem Geheimnis und dem Zweck
  `database` (32 Byte, an SQLCipher als Rohschlüssel übergeben). Wer Code und Datei hat, kommt also
  auch ohne Klarwert an seine Daten.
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
- **Der Code ist Pflicht zum Ablegen.** Bevor eigene Daten entstehen, zeigt Klarwert ihn einmal und fragt die letzten
  vier Zeichen ab. Holt jemand auf einem neuen Gerät eine Sicherung zurück, gilt der alte Code dort weiter.
- **Zugangsdaten zu Banken** liegen in `zugaenge.tresor`, verschlüsselt mit AES-256-GCM. Der Schlüssel ist aus demselben
  Geheimnis abgeleitet, Zweck `vault`. In Sicherungen sind sie nicht.
- **Zugangsdaten sind Einbahnstraße** (seit 0.2.2): Die Oberfläche kann sie hinterlegen und löschen, aber nicht auslesen.
  Der native Teil (`auth.rs`) unterschreibt Anfragen an Enable Banking selbst, meldet sich bei comdirect an und behält auch
  die Zugangsmarke der Bank. Die Oberfläche nennt nur den Anbieter. Eigene Anmeldekopfzeilen nimmt `http.rs` nicht an.
- **Rechner-Eingaben** liegen seit 0.2.2 in der Datenbank. Vorher standen sie offen im Speicher der Oberfläche.
- **Unter macOS** legt Klarwert den Eintrag über Apples Programm `/usr/bin/security` an. Einträge, die eine App ohne
  Zertifikat selbst anlegt, gehören genau diesem Build: Nach jedem Update fragte macOS sonst nach dem Mac-Passwort, und wer
  es nicht zuordnen konnte, kam nicht an seine Daten. Der Preis: Andere Programme desselben Benutzers können den Eintrag auf
  demselben Weg lesen. Wer das ausschließen will, legt ein App-Passwort fest. Mit einem Zertifikat von Apple entfällt der Umweg.

## Verworfen

- **Nur einzelne Felder verschlüsseln:** Suche, Summen und Diagramme brauchen fast alle Felder.
- **Immer ein Passwort verlangen:** Für viele ist die Festplattenverschlüsselung des Systems genug. Wer
  sein Passwort vergisst, verliert sonst alles, deshalb ist es freiwillig.
- **Zugangsdaten in der Oberfläche halten:** Einfacher, aber fremder Code dort hätte den Bankschlüssel mitnehmen können.
- **Touch ID und Windows Hello:** Sie brauchen eine signierte App. Das Passwort deckt den Fall ab.

## Konsequenzen

- Ohne Schlüsselbund, Passwort und Code sind die Daten verloren. Deshalb geht es ohne abgelegten Code nicht weiter.
- Programme wie „DB Browser for SQLite“ öffnen die Datei nur noch in der Fassung mit SQLCipher und mit
  dem abgeleiteten Schlüssel. Für alle anderen gibt es den Export als CSV und JSON.
- Einen Schlüssel „niemals auslesbar“ gibt es auf einem normalen Rechner nicht. Mit App-Passwort und gesperrter App kommt
  niemand ohne das Passwort heran, auch kein anderes Programm. Klarwert empfiehlt es deshalb neben den Zugangsdaten.
- Schadsoftware, die mit den Rechten des angemeldeten Benutzers läuft, während Klarwert offen ist, hält
  auch eine verschlüsselte Datei nicht auf.
