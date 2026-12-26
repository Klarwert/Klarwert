# Sicherheitsrichtlinie

Klarwert verarbeitet echte, teils sensible Finanzdaten (Kontostände, Transaktionen, Verwendungszwecke). Sicherheitslücken bitte **nicht** als öffentliches GitHub Issue melden, sondern:

- Über GitHubs privaten Meldeweg ("Report a vulnerability" im "Security"-Tab des Repos), falls aktiviert, oder
- Per E-Mail an die im Repo hinterlegte Kontaktadresse (siehe Profil des Maintainers).

Bitte gib nach Möglichkeit an: betroffene Version, Reproduktionsschritte, potenzielle Auswirkung (z. B. Datenverlust, Datenleck, Datenkorruption).

## Wie deine Daten geschützt sind

| Was | Wie |
|---|---|
| Datenbank und automatische Sicherungen | verschlüsselt mit SQLCipher (AES-256) |
| Schlüssel dazu | Schlüsselbund des Systems. Mit App-Passwort stattdessen nur noch damit verpackt (AES-256-GCM, PBKDF2 mit 600.000 Runden) |
| Zugangsdaten und Sitzungen der Banken | eigene verschlüsselte Datei (AES-256-GCM, Schlüssel aus demselben Geheimnis), nie in Datenbank, Sicherung, Export oder Protokoll. Die Oberfläche kann sie hinterlegen und löschen, aber nicht auslesen |
| Banking-PIN und TAN | werden nicht gespeichert |
| Export als eine Datei | auf Wunsch mit eigenem Passwort (AES-256-GCM) |

**Wogegen das hilft:** Kopierte, verlorene oder in einer Cloud gelandete Dateien sind ohne Schlüssel wertlos. Mit App-Passwort gilt das auch, wenn jemand an deinem angemeldeten Rechner sitzt.

**Wogegen nicht:** Schadsoftware, die mit deinen Rechten läuft. Ohne App-Passwort kann sie sich den Schlüssel aus dem Schlüsselbund holen wie Klarwert selbst, mit App-Passwort nur, während Klarwert offen ist. Der Export als CSV ist lesbar, dafür ist er da. Auf Linux-Systemen ohne Schlüsselbund liegt der Schlüssel in einer Datei neben der Datenbank, die App weist darauf hin und empfiehlt ein App-Passwort.

Details und verworfene Wege: [ADR-011](docs/adr/011-verschluesselung.md). Was beim Entfernen gelöscht wird, steht in der [Anleitung](ANLEITUNG.md#klarwert-wieder-entfernen).

## Umfang

Relevant sind insbesondere:
- Schwachstellen, die lokale Daten (die SQLite-Datenbank, Backups) für andere Prozesse/Nutzer auf demselben Gerät zugänglich machen könnten
- Wege, Klarwert ein Update unterzuschieben, das nicht vom Projekt unterschrieben ist, oder eine ältere Version
- Import- oder Backup-Dateien, die mehr tun, als Daten zu liefern (Abstürze, veränderte fremde Daten, ausgeführter Code)
- Schwachstellen, durch die beim Vorschlagen von Händlern mehr als Name, Schreibweisen und Kategorie nach außen gelangt
- Wege, ohne Passwort, Schlüsselbund oder Wiederherstellungscode an Daten, Schlüssel oder Zugangsdaten zu kommen
- Daten, die nach „Alles restlos löschen“ auf dem Gerät bleiben, oder Dateien, die dabei zu Unrecht verschwinden
- Wege, hinterlegte Schlüssel über die Oberfläche der App wieder auszulesen
- Wege, den nativen Netzwerkzugang zu anderen Adressen als denen in `src-tauri/src/http_rules.json` zu bewegen oder dem Programm von Scalable andere als die fünf Lesebefehle zu übergeben

Bitte häng nie echte Schlüssel, Sitzungen oder Kontodaten an eine Meldung an.

Nicht im Fokus: Die App hat keinen Server und keine Cloud-Komponente – klassische Server-seitige Angriffsvektoren (SQL-Injection gegen einen Server, Auth-Bypass o. ä.) entfallen konzeptionell.

## Reaktionszeit

Dies ist ein Open-Source-Projekt eines Einzelentwicklers, keine kommerzielle Garantie auf Reaktionszeiten – ernsthafte Meldungen werden aber priorisiert behandelt.

## Updates

Klarwert sucht nur auf Klick oder, wenn du es einschaltest, beim Start nach einer neuen Version. Installiert wird nie ohne deinen Klick.

Jedes Paket ist mit dem Schlüssel des Projekts unterschrieben, samt Versionsnummer. Der öffentliche Teil steckt fest in der App. Passt die Unterschrift oder die Version nicht, installiert Klarwert nichts. Auch wer die Release-Seite oder die Verbindung kontrolliert, kann damit weder ein fremdes Programm noch eine ältere Version unterschieben. Wege daran vorbei bitte melden.

Legt Klarwert sich auf dem Mac selbst in „Programme“, entfernt es an dieser Kopie die Markierung „aus dem Internet geladen“. Das Original hast du da in macOS schon freigegeben, sonst liefe es nicht. Details: [ADR-013](docs/adr/013-updates-in-der-app.md).

## Signatur der Installationsdateien

Die Installationsdateien sind bisher **nicht** mit einem Zertifikat von Apple oder Microsoft signiert. Deshalb warnen macOS und Windows beim ersten Start. Lade Klarwert nur von der [Release-Seite](https://github.com/Klarwert/Klarwert/releases). Dort steht bei jeder Datei eine SHA-256-Prüfsumme, die GitHub berechnet.

## Lieferkette

GitHub Actions sind auf feste Commits gesetzt, npm- und Rust-Pakete über Lockfiles. Dependabot meldet neue Versionen, jeder Push prüft beide auf bekannte Schwachstellen (`npm audit` und `npm run check-rust`), und jedem Release liegt eine Stückliste (SBOM) bei.
