# Sicherheitsrichtlinie

Thesarium verarbeitet echte, teils sensible Finanzdaten (Kontostände, Transaktionen, Verwendungszwecke). Sicherheitslücken bitte **nicht** als öffentliches GitHub Issue melden, sondern:

- über GitHubs privaten Meldeweg: [Schwachstelle melden](https://github.com/Thesarium/Thesarium/security/advisories/new)

Bitte gib nach Möglichkeit an: betroffene Version, Reproduktionsschritte, potenzielle Auswirkung (z. B. Datenverlust, Datenleck, Datenkorruption).

## Wie deine Daten geschützt sind

| Was | Wie |
|---|---|
| Datenbank und automatische Sicherungen | verschlüsselt mit SQLCipher (AES-256). Jede neue Sicherung liest Thesarium zur Prüfung noch einmal ganz |
| Schlüssel dazu | Schlüsselbund des Systems. Mit App-Passwort stattdessen nur noch damit verpackt (AES-256-GCM, PBKDF2 mit 600.000 Runden) |
| Zugangsdaten und Sitzungen der Banken | eigene verschlüsselte Datei (AES-256-GCM, Schlüssel aus demselben Geheimnis), nie in Datenbank, Sicherung, Export oder Protokoll. Die Oberfläche kann sie hinterlegen und löschen, aber nicht auslesen. Beim Löschen beendet Thesarium auch die Freigaben bei Enable Banking oder sagt, wenn das nicht ging |
| Banking-PIN und TAN | werden nicht gespeichert. Bei comdirect und FinTS gibst du sie in Thesarium ein, sie gehen nur an deine Bank |
| Export als eine Datei | auf Wunsch mit eigenem Passwort (AES-256-GCM) |

**Wogegen das hilft:** Kopierte, verlorene oder in einer Cloud gelandete Dateien sind ohne Schlüssel wertlos. Mit App-Passwort gilt das auch, wenn jemand an deinem angemeldeten Rechner sitzt. Kennt jemand deinen Wiederherstellungscode, erneuerst du ihn unter Einstellungen → Sicherheit.

**Wogegen nicht:** Schadsoftware, die mit deinen Rechten läuft. Ohne App-Passwort kann sie sich den Schlüssel aus dem Schlüsselbund holen wie Thesarium selbst, mit App-Passwort nur, während Thesarium offen ist. Der Export als CSV ist lesbar, dafür ist er da. Den Ordner dafür wählst du selbst. Lesbar bleiben auch Dateien, die nicht von Thesarium stammen: Kontoauszüge und die `.pem`-Datei von Enable Banking im Ordner „Downloads“. Die `.pem`-Datei legt Thesarium nach dem Einrichten auf Wunsch in den Papierkorb, Kontoauszüge löschst du selbst. Auf Linux-Systemen ohne Schlüsselbund liegt der Schlüssel in einer Datei neben der Datenbank, die App weist darauf hin und empfiehlt ein App-Passwort.

Alle Einzelheiten, eine Liste aller Verbindungen und die Tests zu jedem Angriff: [Sicherheit im Detail](docs/sicherheit.md). Verworfene Wege: [ADR-011](docs/adr/011-verschluesselung.md). Was beim Entfernen gelöscht wird, steht in der [Anleitung](ANLEITUNG.md#thesarium-wieder-entfernen).

## Umfang

Relevant sind insbesondere:
- Schwachstellen, die lokale Daten (die SQLite-Datenbank, Backups) für andere Prozesse/Nutzer auf demselben Gerät zugänglich machen könnten
- Wege, Thesarium ein Update unterzuschieben, das nicht vom Projekt unterschrieben ist, oder eine ältere Version
- Import- oder Backup-Dateien, die mehr tun, als Daten zu liefern (Abstürze, veränderte fremde Daten, ausgeführter Code)
- Schwachstellen, durch die beim Vorschlagen von Händlern mehr als Name, Schreibweisen und Kategorie nach außen gelangt
- Wege, ohne Passwort, Schlüsselbund oder Wiederherstellungscode an Daten, Schlüssel oder Zugangsdaten zu kommen
- Daten, die nach „Alles löschen“ auf dem Gerät bleiben, oder Dateien, die dabei zu Unrecht verschwinden
- Wege, hinterlegte Schlüssel über die Oberfläche der App wieder auszulesen
- Wege, mit einem erneuerten, also alten Wiederherstellungscode an den jetzigen Stand zu kommen
- Wege, den nativen Netzwerkzugang zu anderen Adressen als denen in `src-tauri/src/http_rules.json` und `src-tauri/src/fints/banks.json` zu bewegen oder dem Programm von Scalable andere als die fünf Lesebefehle zu übergeben
- Wege, über FinTS etwas anderes als Leseaufträge zu senden, oder eine PIN, die länger im Speicher bleibt als der Abruf dauert

Dass sich die Registriernummer für FinTS aus dem fertigen Programm gewinnen lässt, ist bekannt und keine Lücke: Sie öffnet kein Konto ([ADR-012](docs/adr/012-fints.md#die-registriernummer)). Bitte veröffentliche sie trotzdem nicht.

Bitte häng nie echte Schlüssel, Sitzungen oder Kontodaten an eine Meldung an.

Nicht im Fokus: Die App hat keinen Server und keine Cloud-Komponente – klassische Server-seitige Angriffsvektoren (SQL-Injection gegen einen Server, Auth-Bypass o. ä.) entfallen konzeptionell.

## Reaktionszeit

Dies ist ein Open-Source-Projekt eines Einzelentwicklers, keine kommerzielle Garantie auf Reaktionszeiten – ernsthafte Meldungen werden aber priorisiert behandelt.

## Updates

Thesarium sucht nur auf Klick oder, wenn du es einschaltest, beim Start nach einer neuen Version. Installiert wird nie ohne deinen Klick.

Jedes Paket ist mit dem Schlüssel des Projekts unterschrieben, samt Versionsnummer. Der öffentliche Teil steckt fest in der App. Passt die Unterschrift oder die Version nicht, installiert Thesarium nichts. Wer nur die Release-Seite oder die Verbindung kontrolliert, kann damit weder ein fremdes Programm noch eine ältere Version unterschieben. Wege daran vorbei bitte melden.

**Wogegen das nicht hilft:** Unterschrieben wird im Release-Ablauf auf GitHub. Wer diesen Ablauf ändern oder dort eigenen Code ausführen kann, könnte auch ein verändertes Paket unterschreiben.

Legt Thesarium sich auf dem Mac selbst in „Programme“, entfernt es an dieser Kopie die Markierung „aus dem Internet geladen“. Das Original hast du da in macOS schon freigegeben, sonst liefe es nicht. Details: [ADR-013](docs/adr/013-updates-in-der-app.md).

## Signatur der Installationsdateien

Die Installationsdateien sind bisher **nicht** mit einem Zertifikat von Apple oder Microsoft signiert. Deshalb warnen macOS und Windows beim ersten Start. Lade Thesarium nur von der [Release-Seite](https://github.com/Thesarium/Thesarium/releases). Dort steht bei jeder Datei eine SHA-256-Prüfsumme, die GitHub berechnet.

## Lieferkette

GitHub Actions sind auf feste Commits gesetzt, npm- und Rust-Pakete über Lockfiles. Dependabot meldet neue Versionen, jeder Push prüft beide auf bekannte Schwachstellen (`npm audit` und `npm run check-rust`) und unpassende Lizenzen (`npm run check-licenses`). CodeQL durchsucht den Quelltext nach typischen Lücken. Jedem Release liegt eine Stückliste aller Pakete (SBOM) bei, ab 0.2.4 auch ein Nachweis, dass GitHub die Dateien aus diesem Quelltext gebaut hat:

```bash
gh attestation verify DATEI --repo Thesarium/Thesarium
```

## Unabhängige Prüfung

Bisher gibt es keine. Der Quellcode ist öffentlich einsehbar. Das ermöglicht unabhängige Prüfungen, ersetzt jedoch keine externe Sicherheitszertifizierung und keinen unabhängigen Sicherheitsaudit.

## Behobene Lücken

Bestätigte Schwachstellen stehen nach der Korrektur im [Changelog](CHANGELOG.md) und unter [Security Advisories](https://github.com/Thesarium/Thesarium/security/advisories). Bisher gibt es keine gemeldete.
