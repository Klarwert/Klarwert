# ADR-013: Updates in der App

**Status:** Akzeptiert
**Datum:** 2026-12-26

## Kontext

Bisher zeigte Thesarium nur, dass es eine neue Version gibt, und öffnete die Download-Seite. Von dort hieß es: laden,
Abbild öffnen, ziehen, ersetzen und auf dem Mac jedes Mal neu unter „Datenschutz & Sicherheit“ freigeben. Dabei bleibt
macOS 27 manchmal hängen, wenn jemand in der Touch-ID-Abfrage „Passwort verwenden“ wählt: Eine zweite Touch-ID-Prüfung des
Systems bricht die Abfrage ab, und Thesarium wartet endlos, bevor seine erste Zeile läuft.

Manche starten Thesarium außerdem direkt vom Installationsabbild. Dort ist es schreibgeschützt, Spotlight findet es nicht,
und nach dem Auswerfen ist es weg.

## Entscheidung

1. **Updater von Tauri, nur im nativen Teil.** Die Oberfläche kann „suchen“, „laden“ und „installieren“ auslösen, aber
   weder Adresse noch Schlüssel wählen. Die Befehle des Plugins selbst sind nicht freigegeben.
2. **Eigene Unterschrift statt Zertifikat.** Jedes Paket ist mit dem Schlüssel des Projekts unterschrieben. Die Version
   gehört zur Unterschrift (`requireSignedVersion`), sonst ließe sich eine alte, echte Version als neue ausgeben.
3. **Nur auf Klick.** Thesarium sucht beim Start nur, wenn man es einschaltet, und installiert nie von selbst. Ein Neustart
   mitten in der Arbeit wäre schlimmer als ein Tag Verzug.
4. **`latest.json` schreibt ein eigenes Skript**, wenn alle Pakete da sind. Fehlt eines, bleibt das Release ein Entwurf. Ins
   Release kommt sie erst, wenn sich die Pakete unter Windows und Linux installieren und starten ließen.
5. **Umzug nach „Programme“.** Läuft Thesarium auf dem Mac von einem schreibgeschützten Ort, bietet es den Umzug an.

## Folgen

- Dateien, die Thesarium selbst lädt, markiert macOS nicht als „aus dem Internet“. Die Freigabe ist deshalb nur noch bei der
  ersten Installation nötig. Ganz weg fiele sie mit einem Entwicklerkonto bei Apple.
- Beim Umzug lässt Thesarium die Markierung an der Kopie weg. macOS hat genau dieses Programm gerade freigegeben.
- macOS kann nach einem Update neu fragen, ob Thesarium auf „Dokumente“ und „Downloads“ zugreifen darf. Auch das hängt am
  fehlenden Zertifikat.
- Der geheime Schlüssel ist unersetzlich. Geht er verloren, müssen alle einmal von Hand neu installieren.
- Unter Linux gilt das Update für AppImage, `.deb` und `.rpm`. Bei den Paketen fragt das System nach dem Passwort.
