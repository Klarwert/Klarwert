# ADR-010: Konten automatisch aktualisieren, ohne eigenen Server

**Status:** Akzeptiert
**Datum:** 2026-12-24

## Kontext

Bisher kamen Buchungen nur über Dateien in die App. Das ist datensparsam, aber mühsam: Wer nicht regelmäßig
importiert, sieht veraltete Zahlen. Eine Anbindung muss drei Bedingungen erfüllen: Sie kostet nichts, sie
braucht keinen Thesarium-Server, und sie nutzt nur Wege, die der Anbieter selbst vorsieht.

## Entscheidung

| Anbieter | Weg | Ablauf |
|---|---|---|
| DKB, C24 und andere Banken | [Enable Banking](https://enablebanking.com) (PSD2-Kontoinformationsdienst) mit eigenem Zugang des Nutzers | automatisch, etwa alle 90 bis 180 Tage neu anmelden |
| Sparkassen, Volksbanken, DKB, ING und andere Banken | [FinTS](012-fints.md), direkt zur Bank (seit 0.2.7) | auf Knopfdruck, PIN und meist eine Freigabe bei jedem Abruf |
| comdirect (Konto und Depot) | offizielle REST-Schnittstelle | auf Knopfdruck, PIN und TAN bei jedem Abruf |
| Scalable Capital | offizielles Kommandozeilenprogramm, vom Nutzer selbst installiert | automatisch |
| Trade Republic | offizieller CSV-Export | Datei auswählen |

- **Alles ist freiwillig.** Ohne eingerichtete Verbindung gibt es keinen Abruf, der Dateiimport bleibt vollwertig.
- **Mehrere Wege je Bank** (seit 0.2.7). Thesarium empfiehlt einen, die anderen bleiben zur Auswahl, die Datei steht immer daneben. In den
  Einstellungen legt der Nutzer fest, was ihm wichtig ist: möglichst von selbst, direkt oder mit Dateien. Beim Wechsel führt Thesarium die
  Konten weiter. Die Regeln stehen in `src/lib/providers/ways.ts`.
- **Nur lesen.** Der native Teil lässt nur die Adressen aus `src-tauri/src/http_rules.json` zu, für Scalable nur fünf
  feste Lesebefehle. Überweisungen und Orders sind dadurch technisch ausgeschlossen, nicht nur nicht vorgesehen.
- **Geheimnisse getrennt und verschlüsselt.** Schlüssel, Client-Secret und Sitzungen liegen in `zugaenge.tresor`
  ([ADR-011](011-verschluesselung.md)), nie in der Datenbank, in Backups oder Logs. Die comdirect-PIN wird gar nicht gespeichert.
- **Anmelden im eigenen Browser** (seit 0.2.4). Er zeigt die Adresse, und der Passwortmanager erkennt falsche Seiten. Den Code am Ende kopiert der
  Nutzer aus der Adresszeile. Das Fenster in Thesarium bleibt als Ersatz, falls das nicht klappt.
- **Ein Abgleich für alle Wege.** `src/lib/sync/reconcile.ts` erkennt bekannte Buchungen wieder, auch wenn sie vorher aus
  einer Datei kamen. Gelöschte Buchungen kommen nicht zurück.
- **Zeitplan nach Wahl:** mehrmals am Tag, täglich, wöchentlich oder nur auf Knopfdruck. Ein verpasster Termin bleibt
  fällig und läuft beim nächsten Öffnen. Von selbst höchstens alle sechs Stunden, denn Banken erlauben etwa vier Abrufe
  am Tag ohne Beisein des Kunden. An comdirect erinnert Thesarium nur, weil jeder Abruf eine TAN braucht.

## Verworfen

- **Inoffizielle Schnittstellen für Trade Republic** (pytr und ähnliche): Verstoß gegen die Nutzungsbedingungen, brechen
  ohne Vorwarnung, verlangen Telefonnummer und PIN.
- **Rücksprung aus dem Browser ohne Kopieren:** Enable Banking verlangt eine Adresse mit `https`. Auf dem eigenen Gerät bräuchte die ein
  Zertifikat, dem der Browser vertraut, im Netz einen Server, der jeden Anmeldecode sieht. Beides ist schlechter als einmal kopieren.
- **Ein gemeinsamer Zugang für alle Nutzer:** bräuchte einen Server, der fremde Kontodaten sieht, und kostet Geld.

## Konsequenzen

- Die Einrichtung über Enable Banking dauert einmalig etwa zehn Minuten, weil jeder Nutzer seinen eigenen Zugang anlegt.
- **Zwei Anmeldungen je Bank beim Einrichten.** Ein kostenloser Zugang gibt nur Konten heraus, die ihr Inhaber im Portal
  verknüpft hat, und das Verknüpfen ersetzt die Freigabe für den Abruf nicht. Thesarium verlangt deshalb erst das Verknüpfen:
  Andersherum ist die Anmeldung umsonst. Danach genügt eine pro Freigabe, bei C24 und DKB alle 180 Tage.
- **Enable Banking sieht die Kontodaten**, die es weiterleitet. Bei Banken ohne eigene Anmeldeseite (`DECOUPLED`, etwa C24
  und DKB) gehen auch die Zugangsdaten über seine Seite. Beides steht im Dialog. Wer das nicht möchte, bleibt beim Dateiimport.
- **Warten hat ein Ende.** Kommt die Bestätigung aus der Banking-App nicht an, fragt die Seite von Enable Banking endlos nach,
  ohne Meldung und ohne Knopf zum Abbrechen. Das Fenster in Thesarium schließt deshalb nach zehn Minuten, im Browser hilft der Hinweis
  daneben und „Seite noch einmal öffnen“.
- comdirect sperrt den Zugang nach mehreren unbestätigten TAN-Anfragen. Thesarium zählt mit und stoppt vorher.
- **Freigaben enden mit den Zugangsdaten.** Ohne den Schlüssel lässt sich eine Freigabe von Thesarium aus nicht mehr beenden.
  Deshalb kommt das Beenden immer vor dem Löschen. Klappt es nicht, löscht Thesarium trotzdem und verweist auf die Übersicht
  bei Enable Banking.
- „Es verlassen nie Daten das Gerät“ gilt nur noch ohne eingerichtete Verbindung. README und SECURITY sagen das so.
