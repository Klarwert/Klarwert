# Changelog

Alle relevanten Änderungen an Thesarium werden in dieser Datei dokumentiert.
Format nach [Keep a Changelog](https://keepachangelog.com/de/1.0.0/), Versionsschema nach [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unveröffentlicht]

## [0.2.7] – 2026-12-30

### Hinzugefügt
- **Direkt zur Bank mit FinTS:** Thesarium holt Umsätze, Kontostände und den Bestand im Depot jetzt auch ohne Dienst dazwischen, etwa bei Sparkassen, Volksbanken, DKB, ING, comdirect, Consorsbank, Commerzbank und Deutscher Bank. Du brauchst nur Anmeldename und PIN deines Online-Bankings. Die PIN speichert Thesarium nie, deshalb fragt es sie bei jedem Abruf. Mit einem echten Konto erprobt ist der Weg bisher bei comdirect, bei den anderen Banken steht er als „Neu“ zur Auswahl. Manche Banken, zum Beispiel die DKB, lassen Thesarium erst in einigen Wochen zu. Dann geht es ohne Update.
- **Alle Wege auf einen Blick:** Bei jeder Bank siehst du, wie deine Daten in die App kommen, was es dich kostet und was Thesarium empfiehlt. Die anderen Wege stehen direkt darunter, die Datei liest du an derselben Stelle ein.
- **Bevorzugter Weg:** Du legst einmal fest, ob es möglichst von selbst laufen, direkt beim Anbieter bleiben oder mit Dateien gehen soll. Je Bank kannst du trotzdem etwas anderes nehmen.
- **Weg wechseln ohne doppelte Konten:** Verbindest du eine Bank auf einem anderen Weg, führt Thesarium deine Konten weiter und beendet danach den alten Zugang.

### Behoben
- Zahlungen ohne Namen, etwa mit der Kreditkarte, zeigen den Verwendungszweck statt eines allgemeinen Worts.

## [0.2.6] – 2026-12-28

### Geändert
- **Neuer Name:** Die App heißt jetzt Thesarium. Nach dem Update ziehen Programm, Daten, Sicherungen und Schlüssel beim ersten Start von selbst um, auch der Ordner in „Dokumente“. Bankverbindungen und dein Wiederherstellungscode bleiben.

### Behoben
- `npm run update-key` legt nie mehr aus Versehen einen neuen Schlüssel an. Damit hätten installierte Versionen keine Updates mehr angenommen.

## [0.2.4] – 2026-12-27

### Hinzugefügt
- **Verträge mit einem Klick bestätigen:** Neu erkannte Verträge bestätigst du direkt in der Zeile oder alle zusammen mit „Alle bestätigen“. Vertan? „Rückgängig“ nimmt es zurück. Verträge mit geändertem Preis bestätigst du weiter einzeln, der alte Preis steht jetzt vorn in der Zeile.
- **Sicherheit auf einen Blick:** Einstellungen → Sicherheit prüft bei jedem Öffnen, ob die Datenbank verschlüsselt und unbeschädigt ist und ob sich die letzte Sicherung lesen lässt. Das Ergebnis steht dort in ganzen Sätzen.
- **Alle Verbindungen nach außen an einer Stelle:** Du siehst, welche Bank über wen abgefragt wird, dass Thesarium nur liest, wann zuletzt und bis wann die Freigabe gilt. Dazu Kurse und Updates. Jede Verbindung lässt sich einzeln abschalten oder mit „Alle trennen“ alle auf einmal, deine Buchungen bleiben.
- **Jede Sicherung wird geprüft:** Thesarium liest jede neue Sicherung und die zweite Kopie im eigenen Ordner noch einmal ganz. Stimmt etwas nicht, sagt es Bescheid und löscht keine älteren Sicherungen.
- **Wiederherstellungscode erneuern:** Hat jemand deinen Code gesehen, bekommst du unter Einstellungen → Sicherheit einen neuen. Thesarium verschlüsselt Datenbank, Zugangsdaten und Sicherungen damit neu, der alte öffnet sie nicht mehr.
- **Sperren mit dem Bildschirm:** Mit App-Passwort sperrt sich Thesarium, sobald du deinen Bildschirm sperrst. Unter Linux hängt es von der Oberfläche ab. Abschalten lässt es sich unter Einstellungen → Sicherheit.
- **Dauer der Freigabe wählen:** Beim Verbinden einer Bank gibst du den Zugriff für 30 Tage, 90 Tage oder so lange, wie die Bank erlaubt.
- **Häufige Empfänger in einem Schritt einordnen:** Unter „Kategorien → Händler“ wählst du die Kategorie direkt in der Zeile. Thesarium ordnet alle Buchungen des Empfängers ein, auch die kommenden.
- **Spalten „Ausgang“ und „Eingang“:** Bei den Transaktionen lassen sich die Beträge getrennt zeigen, wie auf dem Kontoauszug. Du schaltest sie über „Spalten“ ein, auch der Export enthält sie dann.
- **Updates überspringen und nachlesen:** Der Hinweis auf eine neue Version führt zu „Was ist neu?“. Mit „Überspringen“ meldet sich Thesarium erst bei der nächsten wieder.
- **Herkunftsnachweis für jedes Release:** Damit lässt sich prüfen, dass eine Datei auf GitHub aus dem öffentlichen Quelltext gebaut wurde. Die Stückliste nennt jetzt auch alle Rust-Pakete.

### Geändert
- **Neue Fassung der Datenbank:** SQLCipher 4.20.0 mit SQLite 3.54.1. Vorhandene Daten und Sicherungen öffnet Thesarium wie bisher.
- **Tabellen für Excel:** Den Ordner wählst du jetzt selbst. Bisher landeten die lesbaren Dateien in „Dokumente“, und den gleichen viele mit einer Cloud ab.
- **Neue Dateien im Importordner:** Thesarium fragt nach, wenn eine Datei weder die IBAN deines Kontos noch Buchungen nennt, die es schon kennt. Das Konto ist dabei schon ausgewählt. Bisher genügten gleiche Spalten, auch bei einer fremden Datei.
- Leicht zu erratende Passwörter wie „Passwort1“ oder „12345678“ nimmt Thesarium nicht mehr an, weder für die App noch für den Export. Vorhandene gelten weiter.
- Beim Löschen steht jetzt dabei, welche Kopien Thesarium nicht erreicht: die deiner Cloud, von Time Machine und von anderen Programmen.
- **Transaktionen, ein Filter statt zwei:** Konto, Person und alles andere stehen in einem Fenster. Was gerade gilt, steht als Feld über der Liste und lässt sich dort wieder ausschalten. Den Zeitraum wählst du nur noch oben auf der Seite, für einen eigenen klickst du auf den Monat.
- Unkategorisierte Buchungen zählt nur noch der Knopf zum Aufräumen. Vorher stand die Zahl auch in der Zeile unter der Überschrift.
- **Anmeldung bei der Bank im eigenen Browser:** Dort siehst du die Adresse, und dein Passwortmanager hilft beim Ausfüllen. Danach fügst du die letzte Adresse in Thesarium ein, weiter geht es von selbst. Das Fenster in Thesarium gibt es noch, falls das nicht klappt.
- **Sicherung vor jedem Update:** Bisher legte Thesarium sie nur an, wenn die neue Version die Datenbank umbaut.
- **Ein Knopf für neue Daten:** Der Pfeil oben rechts öffnet eine Auswahl: Buchungen und Kurse holen, oder eine Bank verbinden und eine Datei einlesen. Der zweite Knopf daneben entfällt. Braucht eine Bank deine Anmeldung, siehst du dort einen roten Punkt.
- **Kategorien sind übersichtlicher:** Mitgelieferte Unterkategorien ohne Buchungen in diesem Jahr sind eingeklappt. Deine eigenen bleiben immer sichtbar, und die Suche findet weiterhin alle.
- Farbwelt und Akzentfarbe stehen in den Einstellungen zusammen unter „Farben“.
- Leere Themen auf der Steuerseite zeigen keine Knöpfe mehr. Zum Bearbeiten klappst du das Thema auf.
- „Neu und zu erledigen“ auf der Übersicht zeigt auf Klick alle Aufgaben. Was du dort öffnest, gilt auch in der Glocke als gelesen.

### Behoben
- Bankformate aus dem Community-Repo ließen sich nicht aus einer Datei einlesen, obwohl der Knopf dafür da war.
- Beim Aufräumen fehlten Buchungen, sobald mehr als 500 keine Kategorie hatten. Neue Regeln galten danach nur im gewählten Zeitraum, jetzt für alle Buchungen.
- Die Glocke blieb offen, wenn ein Hinweis zu einer anderen Seite führte.
- War die Händlerliste schon aktuell, blieb das Fenster zum Nachsehen leer.
- Die Übersicht verwies auf weitere Hinweise „in der Glocke oben“, die dort gar nicht standen.
- Nach dem Bestätigen von Verträgen zählte die Glocke sie bis zum nächsten Start weiter mit. Dasselbe galt für bestätigte Umbuchungen.
- Gelesene und weggeklickte Hinweise auf neue Verträge und Umbuchungen kamen als neu zurück, sobald ein Teil davon erledigt war.
- Der Betragsfilter der Transaktionen verstand weder Komma noch Tausenderpunkt: „12,50“ fand nichts, „1.000“ wurde zu 1 €.
- Der Kalender zeigt Monate und Wochentage in der Sprache der App.
- Ein geöffnetes Fenster am Rand, etwa ein Vertrag, blieb über der nächsten Seite stehen. Jetzt verschwindet es und ist wieder da, wenn du zurückkommst.
- Der Knopf, der Bankformate aus einer Datei holt, heißt jetzt „Aus Datei einlesen“ statt „Importieren“.
- Eine Sicherung konnte mit dem Speichern neuer Buchungen zusammentreffen. In seltenen Fällen hätte das die Datenbank beschädigen können. Die Sicherung wartet jetzt, bis alles gespeichert ist.
- Der Hinweis zum Nachschlagen von Kurssymbolen nannte nur die ISIN. Bei Wertpapieren ohne ISIN geht die WKN an OpenFIGI.

### Sicherheit
- **Export als Tabelle:** „Alles als CSV“ schrieb Buchungstexte ungefiltert. Ein Verwendungszweck, der wie eine Formel beginnt, wäre in Excel ausgeführt worden. Jetzt steht er dort als Text.
- **Import:** Präparierte Excel-Dateien, die sich beim Entpacken auf viele Gigabyte aufblähen, lehnt Thesarium ab, statt hängen zu bleiben.
- „Zugangsdaten entfernen“ beendet jetzt auch die Freigaben bei deinen Banken. Vorher galten sie bis zum Enddatum weiter. Klappt das beim Trennen nicht, etwa ohne Internet, nennt Thesarium die Bank.
- **Fehlermeldungen ohne Kontodaten:** Thesarium zeigt und speichert von der Fehlerantwort einer Bank nur noch Statuscode und Fehlerkennung. Vorher konnten Name oder IBAN darin stehen. Auch „Fehler melden“ nach einem Absturz lässt den Text weg, wenn er nach Kontodaten aussieht.
- **Schlüsseldatei aufräumen:** Nach dem Einrichten liegt der Schlüssel von Enable Banking noch lesbar in „Downloads“. Thesarium legt ihn auf Wunsch in den Papierkorb.
- **App-Passwort vor der ersten Bank:** Thesarium fragt einmal, ob du eins festlegen willst. Bisher stand der Rat nur in den Einstellungen.
- **Scalable:** Thesarium zeigt, welches Programm es gefunden hat, und startet es erst nach deiner Bestätigung. Liegt es später woanders, fragt es neu.
- Lässt sich die Datei mit den Zugangsdaten nicht lesen, hebt Thesarium sie auf, statt sie zu überschreiben, und sagt es dir.
- Im Browser öffnet Thesarium nur noch einzeln freigegebene Seiten. Vorher war jede verschlüsselte Adresse möglich.
- **Neue Versionen erscheinen erst nach der Prüfung:** Die fertigen Dateien werden unter Windows und Linux installiert und gestartet, bevor sie jemand laden kann.
- **Updates sind besser geschützt:** Den Schlüssel, mit dem Updates unterschrieben werden, bekommt nur noch ein eigener Schritt nach einer Freigabe von Hand. Fremde Pakete laufen dort nicht.
- Anfragen an Enable Banking gelten nur noch 15 Minuten statt einer Stunde. Vom Programm von Scalable nimmt Thesarium höchstens 20 MB an.
- Stürzt Thesarium ab, legen macOS und Linux kein Abbild des Arbeitsspeichers mehr auf die Platte.

## [0.2.3] – 2026-12-27

### Hinzugefügt
- **Aktualisieren auf Knopfdruck:** Thesarium lädt die neue Version, prüft ihre Unterschrift, ersetzt sich und startet neu. Kein Browser, kein Installieren, keine neue Freigabe in macOS.
- **Umzug nach „Programme“ (Mac):** Startest du Thesarium direkt aus dem Installationsfenster, bietet es an, sich an den richtigen Platz zu legen. Danach wirft es das Installationsfenster aus.
- **Depot mit einer KI besprechen:** „Für KI kopieren“ auf der Depot-Seite schreibt Aufteilung, Rendite im Vergleich zum Index, Risiko, Kosten, Ziele und Sparpläne als Text auf, dazu deine Fragen. Du siehst vorher genau, was kopiert wird, und fügst es selbst in ChatGPT, Claude oder eine andere KI ein. Thesarium verschickt nichts. Beträge stehen nur drin, wenn du sie einschaltest.
- **Frage nach Updates:** Thesarium fragt einmal, ob es beim Start nach neuen Versionen suchen soll. Bisher stand der Schalter nur in den Einstellungen, und ohne ihn blieben Updates unbemerkt.
- **Hilfe beim Warten auf die Bank:** Thesarium sagt, was jetzt in der Banking-App zu tun ist, und nach einer Minute, woran es liegen kann. Du kannst jederzeit abbrechen.
- **Vertrag aus einer Buchung anlegen:** Öffne eine Buchung und wähle „Als Vertrag anlegen“, oder suche unter „Vertrag anlegen“ nach dem Absender. Thesarium übernimmt Name, Rhythmus, Kategorie und den üblichen Betrag und verknüpft die übrigen Buchungen desselben Absenders.
- **Verträge mit schwankendem Betrag:** Gehalt, Strom oder Provisionen erkennt Thesarium am Absender und am Rhythmus, auch wenn der Betrag jeden Monat anders ist. Im Vertrag steht der übliche Betrag. Den Schalter „Betrag schwankt“ gibt es auch für vorhandene Verträge.
- **Kategorien unter anderen Namen finden:** „Dividende“ führt zu Kapitaleinkommen, „Aktien“ und „ETF“ zur Wertpapieranlage, „Essen“ zu Lebensmitteln und Restaurants. Das gilt auf der Seite „Kategorien“, in der Schnellsuche und in der Auswahl. Dort steht daneben, welches Wort gepasst hat.
- **PayPal-Buchungen kennen ihren Laden:** Nennt die Bank ihn im Verwendungszweck, steht er in der Liste, etwa „Zalando über PayPal“, und die Buchung bekommt die passende Kategorie. Steht nur „PayPal“ da, lies den Aktivitätsbericht von PayPal ein. Thesarium trägt den Laden bei den Buchungen deiner Bank nach, ohne etwas doppelt zu zählen.
- **Doppelte Händler zusammenführen:** Unter „Kategorien → Händler“ zeigt Thesarium eigene Händler, die es mitgeliefert schon gibt. Name und Kategorie des mitgelieferten bleiben, deine Schreibweisen, Ausnahmen und Buchungen kommen dazu. Andere Paare führst du beim Bearbeiten eines Händlers zusammen.
- **Händler aus einer Buchung füllen:** Beim Anlegen und Bearbeiten suchst du nach einer Buchung und übernimmst Name, Schreibweise und Kategorie.
- **Depot nach Region, Land und Branche:** Die Karte „Aufteilung“ lässt sich umschalten. Ein Klick zeigt, welche Wertpapiere hinter einem Land oder einer Branche stecken. Bei ETFs auf große Indizes wie MSCI World, FTSE All-World, S&P 500 oder DAX liegt die Zusammensetzung der App bei, Thesarium fragt dafür niemanden. Bei Aktien kommt das Land aus der ISIN und die Branche vom Kursanbieter. Was Thesarium nicht sicher weiß, steht als „Ohne Angabe“ da. Im Fenster eines Wertpapiers trägst du es selbst ein oder wählst „Wie MSCI World“.
- **Fehlende Aktiensplits:** Hat deine Bank einen Split nicht gebucht, stimmen Stückzahl und Rendite nicht. Thesarium merkt das am Kurs und trägt ihn auf Klick nach.
- **Tief und Hoch der letzten 12 Monate** stehen im Fenster eines Wertpapiers.
- **Mehr Spalten bei den Transaktionen:** Konto, Verwendungszweck, Händler, Vertrag, Wertstellung, Tags und alles, was deine Bank sonst mitliefert. Das Konto ist von Anfang an zu sehen, den Rest wählst du über „Spalten“.
- **Unkategorisiertes auf einen Blick:** Die Seite „Kategorien“ zeigt oben, wie viele Buchungen noch keine Kategorie haben, und führt dich hin.

### Geändert
- **Mehr Buchungen bekommen von selbst eine Kategorie:** Thesarium liest jetzt auch den Verwendungszweck, etwa Miete, Kindergeld, Kfz-Steuer oder Hausratversicherung. Wertpapierkäufe, Dividenden, Steuern auf Erträge und Depotgebühren erkennt es auch auf dem Girokonto. Ältere Buchungen ohne Kategorie prüft es nach dem Update einmal neu. Was du selbst eingeordnet hast, bleibt.
- **Bank verbinden, eine Anmeldung weniger:** Thesarium lässt dich eine neue Bank wie C24 oder DKB erst bei Enable Banking freischalten und dann anmelden. Bisher war die erste Anmeldung umsonst. Zwei bleiben beim Einrichten nötig, Thesarium erklärt dir beide.
- „Unkategorisiert“ steht nicht mehr als Kategorie zur Auswahl und ist in der Buchungsliste blass gesetzt. Es bedeutet nur, dass noch keine gewählt ist.
- **Gemeinsame Händlerliste:** Sie enthält jetzt alle 1.266 Händler der App statt 16. In den Einstellungen steht, wie viele Thesarium insgesamt kennt.
- **Kurse kommen der Reihe nach:** Thesarium stellt alle Abfragen an und bleibt so unter den Grenzen der Anbieter, auch bei großen Depots. Auf der Depot-Seite steht, wie weit es ist. Bremst ein Anbieter trotzdem, macht Thesarium eine Pause und holt den Rest danach von selbst.
- Das Anmeldefenster öffnet sich neben der Anleitung und bleibt vorn.
- Der Hinweis auf ein Update beim Start hat jetzt einen Knopf zum Installieren und bleibt stehen, bis du ihn schließt.

### Behoben
- Gehalt fehlte bei den Verträgen, wenn der Betrag schwankte oder du es selbst eingeordnet hattest.
- Neue Zahlungen kamen nicht zu Verträgen, die du noch nicht bestätigt oder die du umbenannt hattest. Gelöschte Verträge schlägt Thesarium nicht noch einmal vor.
- Bei vielen Wertpapieren auf einmal fehlten Kurse, weil das Verzeichnis OpenFIGI zu viele Anfragen ablehnte. Thesarium fragt jetzt gebündelt und findet Wertpapiere auch über die WKN. Für Hebelprodukte gibt es weiterhin keine freie Kursquelle, dort trägst du den Kurs selbst ein.
- Kam die Bestätigung aus der Banking-App nicht an, wartete Thesarium ohne Ende. Jetzt hört es nach zehn Minuten auf und nennt dir den nächsten Schritt.
- Thesarium behauptete, du gibst deine Zugangsdaten nur auf der Seite deiner Bank ein. Bei vielen Banken, etwa C24 und DKB, tippst du sie bei Enable Banking ein, das sie an die Bank weiterreicht. Thesarium bekommt sie weiterhin nie zu sehen.
- „Transaktionen aufräumen“ legte für PayPal eine Regel an, die jeden Einkauf über PayPal in dieselbe Kategorie steckte. Jetzt merkt es sich den Laden.
- Nach einem Aktiensplit passten die gespeicherten Kurse davor nicht mehr zu den neuen. Thesarium lädt den Verlauf dann neu.
- Manche Wertpapiere hatten nur einen einzigen Kurs und keinen Verlauf, wenn beim ersten Abruf ein Dienst ausgefallen war. Thesarium sucht für sie jetzt noch einmal.
- Einen Vertrag zu speichern konnte Kategorien ändern, die du selbst gewählt hattest.
- Buchungen auf einem Konto ließen Verträge auf einem anderen als beendet erscheinen.
- Ein Vertrag über PayPal gab seine Kategorie an ähnlich teure Käufe in anderen Läden weiter.
- Im CSV-Export blieb die Spalte mit der Buchungs-ID leer.
- Die gemeinsame Händlerliste konnte einen eigenen Händler mit demselben Namen überschreiben.

### Sicherheit
- Nach Updates sucht nur noch der native Teil. Die Oberfläche darf GitHubs Schnittstelle nicht mehr aufrufen.

## [0.2.2] – 2026-12-26

### Hinzugefügt
- **Übersicht nach deinem Geschmack:** Karten ziehen, verschieben und ausblenden, oben rechts über „Anpassen“.
- **Kurven erklären sich:** Klick auf einen Tag oder zieh über einen Zeitraum, beim Vermögen und beim Depot. Thesarium zeigt, was den Wert verändert hat: Kurse, Käufe, Einzahlungen oder ein Übertrag.
- **Kurse für mehr Wertpapiere:** Findet Yahoo zu einer ISIN nichts Passendes, schlägt Thesarium das Kurssymbol im offenen Verzeichnis OpenFIGI nach. Dorthin geht nur die ISIN.
- **Eigene Konten erkennen:** Unter Einstellungen → Haushalt trägst du Namen und IBANs ein und siehst sofort, in wie vielen Buchungen sie vorkommen. Alle Buchungen lassen sich auf Knopfdruck neu prüfen. Beim Verbinden einer Bank kommt die IBAN von selbst dazu.
- **Händler aus einer Buchung anlegen**, auf Wunsch nur mit Name und Kategorie, oder mit allen Einzelheiten. Thesarium zeigt gleich, wie viele deiner Buchungen dazu passen.
- **Abgelaufene Freigaben erneuern:** Thesarium führt dich direkt zur Anmeldung, statt nur einen Fehler zu zeigen.
- **Gebühren, Steuern und Dividenden im Depot** lassen sich anklicken. Dahinter stehen die einzelnen Buchungen.

### Geändert
- **Bank verbinden:** Die Anleitungen für Enable Banking, comdirect und Scalable Capital nennen jetzt genau die Felder und Schalter, die du dort siehst, samt den Texten zum Kopieren.
- **Verträge** sind nach Ausgaben und Einnahmen getrennt und haben lesbare Namen. Einkäufe, Depotbuchungen und Daueraufträge auf eigene Konten gelten nicht mehr als Vertrag.
- **Depotbuchungen** sind in der Buchungsliste ausgeblendet und lassen sich mit einem Haken einblenden. Sie bekommen von selbst die passende Kategorie.
- **Kapitalerträge** zählen als Einnahmen. Dividenden, die dein Broker gleich wieder anlegt, zählen zusätzlich als gespart.
- **Kontonamen** schlägt Thesarium vor, zum Beispiel „DKB Giro“ oder „TR Verrechnung“. Auch beim Import von Trade Republic kannst du den Namen ändern.
- **Kategorien und Tags** sind als Karten mit Beträgen dargestellt.
- **Uhrzeiten** folgen der Sprache: 24 Stunden auf Deutsch, 12 Stunden auf Englisch.
- Symbole für Vollbild und Speichern am Geldfluss sind kleiner. „Transaktionen aufräumen“ schließt du nur noch mit dem Kreuz.

### Sicherheit
- **Zugangsdaten lassen sich nur noch hinterlegen und löschen, nicht mehr auslesen**, auch nicht von der Oberfläche der App. Anmeldungen baut allein der native Teil.
- Eingaben und gespeicherte Szenarien der Rechner liegen jetzt ebenfalls in der verschlüsselten Datenbank.
- Beim Sperren vergisst Thesarium offene Bankanmeldungen.

### Behoben
- C24 über Enable Banking: Kam nach der Anmeldung kein Konto an, zeigt Thesarium jetzt, dass die Bank dort erst freigeschaltet werden muss, und wie das geht.
- Ein Depotübertrag zu einem anderen Broker erzeugt keinen Einbruch in der Wertkurve mehr.
- Hinweise auf unbekannte Konten führen nur noch dann zum Anlegen, wenn es wirklich ein eigenes Konto sein kann.
- Monate auf der Zeitachse haben gleichmäßige Abstände.
- Nach einem Update ordnet Thesarium auch ältere Buchungen mit der neuen Händlerliste ein.

## [0.2.1] – 2026-12-25

### Hinzugefügt
- **Rund 1.280 statt 420 Händler** sind von Anfang an dabei: mehr Energieversorger, Vermieter, Versicherungen, Reiseanbieter, Mode, Technik, Software-Abos und regionale Läden. Dazu erkennt Thesarium mehr Arten von Läden am Namen, etwa Praxis, Fahrschule, Hausverwaltung oder Reisebüro.

### Geändert
- Die Suche nach dem passenden Händler ist trotz der längeren Liste schneller.

### Behoben
- Eigene Überweisungen an „Bar“, „Oma“ oder „Depot“ landen nicht mehr bei BARMER, HBO Max oder einem Laden.
- Linux ohne Schlüsselbund: „Alle Daten löschen“ entfernte zwar die Dateien, meldete danach aber einen Fehler.

## [0.2.0] – 2026-12-25

### Hinzugefügt
- **Verschlüsselung:** Datenbank und Sicherungen sind mit AES-256 verschlüsselt. Den Schlüssel verwahrt der Schlüsselbund deines Systems. Vorhandene Daten verschlüsselt der erste Start.
- **Wiederherstellungscode:** Mit ihm kommst du nach einem Umzug oder Defekt wieder an deine Daten. Thesarium zeigt ihn einmal zum Drucken, Speichern oder Kopieren und prüft, ob er angekommen ist. Zum Wiederherstellen genügt die gespeicherte Datei.
- **App-Passwort**, freiwillig, mit automatischer Sperre nach einer Pause und ⌘L oder Strg+L zum sofortigen Sperren.
- **Restlos entfernen:** In den Einstellungen, bei der Deinstallation unter Windows oder mit `thesarium --delete-all-data` im Terminal. Du entscheidest, ob deine Daten bleiben oder alles verschwindet, auch Zugangsdaten und Zwischenspeicher.
- **Sicherungen** täglich, wöchentlich oder nur vor Updates, auf Wunsch zusätzlich in einem zweiten Ordner. Zurückholen geht mit einem Klick.
- **Konten automatisch aktualisieren**, kostenlos und ohne Thesarium-Server: DKB, C24 und viele weitere Banken über Enable Banking, comdirect über die offizielle Schnittstelle, Scalable Capital über das offizielle Programm. Doppelte Buchungen erkennt Thesarium, auch wenn sie vorher aus einer Datei kamen.
- **Zeitplan:** Buchungen und Kurse kommen mehrmals am Tag, täglich oder wöchentlich zu deiner Uhrzeit. War Thesarium geschlossen oder offline, holt es das beim nächsten Öffnen nach. Ein Knopf oben rechts aktualisiert alles sofort.
- **Trade Republic:** Der Transaktionsexport füllt Verrechnungskonto und Depot in einem Schritt.
- **Anleitungen für 67 Banken, Broker und Apps:** Anbieter suchen, Schritte lesen, Datei hineinziehen. Wo es keinen brauchbaren Export gibt, steht das dabei.
- **Depot-Seite** mit fünf Reitern:
  - *Überblick:* Wert und eingezahltes Geld im Verlauf, zeit- und geldgewichtete Rendite, Vergleich mit einem Index, Aufteilung.
  - *Analyse:* Monatsrenditen, größter Rückgang, Schwankung, Dividenden, abgeschlossene Verkäufe.
  - *Vergleich:* beliebige Aktien, ETFs und Fonds gegenüberstellen, auch solche, die du nicht besitzt. Zeitraum, Kennzahlen und Auswahl bestimmst du selbst.
  - *Buchungen:* Käufe, Verkäufe, Dividenden, Splits und Überträge eintragen, ändern und exportieren.
  - *Planung:* Zielaufteilung mit Vorschlag zum Ausgleichen, Sparpläne, Merkliste.
- **Depotdateien importieren**, auch mehrere auf einmal, und Umzug von Portfolio Performance und Parqet. Was Thesarium nicht übernehmen kann, zeigt es vorher mit Grund an.
- **Übersicht:** Gesamtvermögen mit Aufteilung nach Konten, Sparen, ETFs, Aktien, Krypto und Sonstigem. „Noch verfügbar in diesem Monat“ zeigt die Rechnung gleich mit.
- **Vom Diagramm zu den Buchungen:** Ein Klick auf einen Pfad im Geldfluss, eine Kategorie oder eine Kennzahl öffnet genau diese Buchungen. Dort kannst du suchen, filtern und sortieren, „Zurück“ führt an dieselbe Stelle.
- **Geldfluss im Vollbild** und als Bild speichern, als PNG oder SVG.
- **Dateien von selbst einlesen:** Thesarium schaut auf Wunsch im Ordner „Downloads“ oder in einem eigenen Ordner nach neuen Kontoauszügen, erkennt Bank und Konto und fragt nur, wenn etwas unklar ist.
- **Umbuchungen und Gespartes** werden viel besser erkannt: an Kontonummer, Name und Gegenbuchung, dazu Sparpläne und Einzahlungen bei Brokern. Was du ablehnst, merkt sich Thesarium.
- **Mieten oder Kaufen** und **Immobilie oder ETF:** zwei ausführliche Rechner mit Nebenkosten, Steuern, Instandhaltung und Verlauf über die Jahre.
- **Schnellsuche** mit ⌘K oder Strg+K: Seiten, Aktionen, Konten, Kategorien und Buchungen in einem Feld.
- **Budgets vorschlagen:** aus deinen Ausgaben der letzten drei Monate.
- **Sparziele** zeigen, wann du sie beim jetzigen Tempo erreichst.
- **Kündigungsfristen:** Datum beim Vertrag eintragen, die Übersicht erinnert rechtzeitig.
- **Über 400 Händler** sind von Anfang an dabei. Bei PayPal und Klarna erkennt Thesarium den eigentlichen Händler. Gehalt wird ebenfalls erkannt.
- **Aus Korrekturen lernen:** Änderst du eine Kategorie, fragt Thesarium, ob das immer so sein soll.
- **Backup mit Passwort**, zum Beispiel für die Ablage in einer Cloud.
- **Feedback** in der App: Fehler, Wünsche, Bankdateien und Händler vorschlagen, ohne Programmierkenntnisse. Vorher siehst du alles, was geteilt wird.
- **Neue Händler und Bankformate** holt Thesarium auf Wunsch einmal pro Woche von selbst.
- **Erklärungen** hinter kleinen „i“-Symbolen, zum Beispiel zu den Sucharten der Händler.
- **Beträge ausblenden** mit dem Auge oben rechts, zum Beispiel für Screenshots.
- **Kursabruf** lädt den ganzen Verlauf seit dem ersten Kauf und findet das passende Listing in deiner Währung. Zu jedem Kurs steht jetzt die Uhrzeit.
- Für Entwickler: `npm run dev:web` startet Thesarium ohne Rust im Browser.

### Geändert
- **Neues Aussehen:** ruhige Flächen in Schwarz oder Weiß, große Zahlen und neu gezeichnete Diagramme. Farbe steht nur noch dort, wo sie etwas bedeutet, und bleibt auch bei Farbsehschwäche unterscheidbar.
- **Sieben Farbwelten** (Amethyst, Nacht, Graphit, Champagner, Kupfer, Mitternacht, Koralle), jeweils hell und dunkel. Amethyst ist voreingestellt. Dazu eine Akzentfarbe nach Wahl, auch eine ganz eigene.
- **Neues Logo und App-Symbol** in Violett.
- **Vermögensverlauf** mit Zeitraum direkt am Diagramm, von einem Monat bis zum ersten Eintrag.
- **Navigation** in drei Gruppen. Die Seitenleiste lässt sich auf die Symbole einklappen (⌘B oder Strg+B), ein Klick auf das Logo führt zur Übersicht. „Neue Daten holen“ ist auf jeder Seite oben rechts.
- **Filter** nach Konto und Person liegen hinter einem Symbol. Oben links steht nur noch, was gerade eingeschränkt ist.
- **Vermögen** beginnt mit Besitz, Schulden und dem, was übrig bleibt. Die Konten sind nach Art gruppiert.
- **Übersicht** beantwortet zuerst: Was habe ich, was bleibt diesen Monat, wie läuft das Depot, was ist neu und zu erledigen?
- **Auswertungen rechnen genauer:** Erstattungen mindern die Ausgaben ihrer Kategorie, und vom Gesparten geht ab, was du wieder abhebst. Zahlen aus früheren Monaten können sich dadurch ändern.
- **Finanziell-frei-Rechner** berücksichtigt die Inflation.
- **Einstellungen** sind auf fünf Reiter verteilt und kürzer. Selten Gebrauchtes ist zugeklappt.
- **Installationsdateien:** ein Paket für alle Macs, jetzt vollständig signiert, damit macOS es nicht als beschädigt ablehnt. Ein Zertifikat von Apple hat Thesarium weiterhin nicht, der Hinweis beim ersten Start bleibt. Unter Windows gibt es nur noch die `.exe`, nicht mehr zusätzlich die `.msi`: Nur die `.exe` kann beim Entfernen alles mitlöschen.
- **Bedienung per Tastatur** in der Buchungsliste (Pfeiltasten und Enter).
- **Import in zwei Schritten:** Datei wählen, Vorschau prüfen. Nach Spalten fragt Thesarium nur noch, wenn es unsicher ist.
- **Schneller und kleiner:** Seiten laden erst beim Öffnen, die große Diagramm-Bibliothek ist weg. Beim Start lädt nur noch etwa halb so viel Code.
- **Einstieg in einem Schritt** statt mehrerer, auf Wunsch gleich mit Beispieldaten.
- **Händler vorschlagen** geht mit einem Knopf. Vorher ist jedes Wort zu sehen, das geteilt wird; selbst angelegte Händler sind nicht vorausgewählt.
- **Mitmachen** ist einfacher: kurze Anleitung, ausfüllbare Formulare, Verhaltensregeln.
- Ausgeblendete Elemente der Übersicht bleiben ausgeblendet.
- Das Kirchensteuer-Feld pro Person ist entfallen, es hatte keine Wirkung. Die Einstellung unter „Allgemein“ gilt weiter.

### Sicherheit
- PapaParse und Zod aktualisiert. Präparierte CSV- oder Backup-Dateien hätten die App damit einfrieren können.
- Zugangsdaten liegen in einer eigenen verschlüsselten Datei, nie in Datenbank, Sicherung oder Protokoll. Den Alpaca-Zugang trägst du am Mac einmal neu ein.
- Thesarium lädt und startet keine Programme mehr. Der Hinweis auf neue Versionen öffnet nur die Download-Seite.
- Dateirechte auf das Nötige beschränkt, Datenbankabfragen durchgehend mit Parametern.
- GitHub Actions auf feste Commits gesetzt, Dependabot prüft auch die Rust-Pakete.

### Behoben
- „ALDI“ oder „Lidl“ allein landete beim gleichnamigen Mobilfunkanbieter.
- Eingetippte Beträge wie „1.000“ zählten als 1 €. Sie gelten jetzt überall als tausend.
- Verträge ließen sich auf „wöchentlich“ stellen, was beim Speichern scheiterte.
- In JSON-Backups fehlten einige Tabellen.
- Beim Einordnen neuer Buchungen lief derselbe Namensvergleich immer wieder. 3.000 neue Buchungen brauchen jetzt unter einer statt mehrerer Sekunden.
- Buchungen ohne Empfänger gingen beim Import verloren.
- Daueraufträge mit immer gleicher Referenz überschrieben ältere Buchungen.
- Die mitgelieferten Bankvorlagen passten nie zu echten Dateien. Thesarium erkennt die Spalten jetzt am Namen.
- Vorgemerkte Umsätze wurden importiert und tauchten nach der Buchung ein zweites Mal auf.
- Bei Kreditkarten wie American Express waren Ausgaben positiv.
- Ein Fehler auf einer Seite legt nicht mehr die ganze App lahm.
- Monatsgrenzen und „heute“ konnten sich durch die Zeitzone um einen Tag verschieben.
- Nach dem Zurücksetzen der Datenbank fehlten die Bankvorlagen bis zum nächsten Start.
- Automatische Backups enthalten jetzt auch die zuletzt geschriebenen Änderungen.

## [0.1.2] – 2026-09-03

### Behoben
- **Release-Korrektur:** Release 0.1.1 enthielt aufgrund eines Build-Fehlers keine Installer. Dieser Fehler (doppelter Import in RechnerPage) wurde behoben.
- **CI/CD:** Der Release-Build wird nun durch ein `verify`-Skript (tsc, lint, test, vite build) strikter vorab geprüft.
- **CI/CD:** OpenSSF Scorecard und Node-Action-Versionen aktualisiert.

## [0.1.1] – 2026-09-03

### Hinzugefügt
- **Depot-Log:** Kurskorrekturen werden als `auto` (Provider-Abruf) oder `manual` (Nutzer-Eingabe) gekennzeichnet und im Audit-Trail geführt.
- **Kirchensteuer verdrahtet:** Der Kirchensteuer-Schalter in den Einstellungen beeinflusst jetzt den voreingestellten Steuersatz in FIRE-, Zinseszins- und Entnahme-Rechner. Kirchensteuer-Einstellungen werden nur in der deutschen Oberfläche angezeigt.
- **Alpaca-API-Keys in der Keychain:** API Key und Secret für Alpaca Markets werden jetzt im macOS-Schlüsselbund statt unverschlüsselt in der App-Datenbank gespeichert. Bestehende Schlüssel werden beim ersten Start automatisch migriert.

### Geändert
- `rule_templates`-Tabelle wurde endgültig entfernt (war seit Migration 022 nicht mehr in Verwendung).
- Dokumentation (ARCHITECTURE.md, CONTRIBUTING.md) enthält keine veralteten Versions- oder Migrationszahlen mehr.
- Abhängigkeiten: browserslist und fast-uri aktualisiert (Security-Fixes).

### Behoben
- Release-Workflow: Race Condition bei gleichzeitiger Release-Erstellung aus mehreren Plattform-Jobs behoben.
- Rechner: Betragseingabe nutzt jetzt `money.ts`-Parser statt einer eigenen Implementierung.
- Sprache und Datumsformat sind jetzt unabhängig einstellbar; Währungseinstellung wirkt app-weit reaktiv.
- Mehrere Übersetzungslücken in Rechner, Kursdaten, Übersicht und Benachrichtigungen geschlossen.

## [0.1.0] – 2026-08-05

Erste öffentliche Vorschau-Version.

### Hinzugefügt
- Import von Banktransaktionen (DKB, C24 und weitere) via CSV
- Automatische Kategorisierung (Regeln, Händler-DB, Fuzzy-Matching)
- Vermögensübersicht mit Verlauf und Vergleichszeitraum
- Depot-Verwaltung mit automatischem Kursabruf (Yahoo Finance, Alpaca Markets)
- FIRE-, Zinseszins- und Entnahme-Rechner
- Verträge und Abonnements
- Steuer-Themen und Budgets
- Datenschutz by Design: alle Daten verbleiben lokal in SQLite
- macOS (Apple Silicon & Intel), Windows und Linux (AppImage/deb)

[0.2.0]: https://github.com/Thesarium/Thesarium/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/Thesarium/Thesarium/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/Thesarium/Thesarium/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Thesarium/Thesarium/releases/tag/v0.1.0
