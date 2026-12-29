# Sicherheit im Detail

Für alle, die nachprüfen wollen, wie Thesarium Finanzdaten schützt. Die Kurzfassung steht in [SECURITY.md](../SECURITY.md),
die Entscheidungen mit ihren verworfenen Wegen in [ADR-010](adr/010-konten-synchronisierung.md),
[ADR-011](adr/011-verschluesselung.md), [ADR-012](adr/012-fints.md) und [ADR-013](adr/013-updates-in-der-app.md).

**Was es nicht gibt:** Niemand Unabhängiges hat Thesarium bisher geprüft, und es hat kein Sicherheitszertifikat. Der Quellcode
ist öffentlich, das ermöglicht Prüfungen, ersetzt sie aber nicht.

## Verschlüsselung

| | Datenbank und Sicherungen | Zugangsdaten | Export mit Passwort, App-Passwort |
|---|---|---|---|
| Verfahren | SQLCipher 4.20.0 (SQLite 3.54.1): AES-256-CBC, je Seite eine neue zufällige IV und eine Prüfsumme (HMAC-SHA512) | AES-256-GCM | AES-256-GCM |
| Schlüssel | HKDF-SHA256 aus dem Geheimnis, Zweck `database`, als Rohschlüssel übergeben | HKDF-SHA256 aus demselben Geheimnis, Zweck `vault` | PBKDF2-SHA256 aus dem Passwort, 600.000 Runden, 16 Byte zufälliges Salz |
| Umgesetzt von | macOS: CommonCrypto. Windows und Linux: mitgeliefertes OpenSSL | `ring` | App-Passwort: `ring`. Export: Web Crypto der Webansicht |
| Quelltext | `database_file.rs`, `secret.rs` | `vault.rs`, `secret.rs` | `secret.rs`, `src/lib/backupCrypto.ts` |

Das Geheimnis sind 128 zufällige Bit vom Zufallsgenerator des Systems, erzeugt beim ersten Start. Weil es zufällig ist, braucht
die Ableitung des Datenbankschlüssels keine Verlangsamung. Die 256.000 Runden, mit denen SQLCipher Passwörter streckt, kommen
deshalb nicht zum Einsatz.

**Temporäre Dateien:** SQLite hält Zwischenergebnisse im Arbeitsspeicher (`SQLITE_TEMP_STORE=2`, so baut `libsqlite3-sys`).
Journal und Write-Ahead-Log enthalten die Seiten verschlüsselt. Sicherungen entstehen als verschlüsselte Kopie, nie über eine
lesbare Zwischendatei.

**Neuer Schlüssel:** Ein neues App-Passwort verpackt dasselbe Geheimnis neu. Wer den Wiederherstellungscode kennt, kommt also auch nach
einem Passwortwechsel an deine Daten. Dagegen hilft Einstellungen → Sicherheit → Wiederherstellungscode → „Erneuern“ (seit 0.2.4): Thesarium
erzeugt ein neues Geheimnis und verschlüsselt Datenbank, Zugangsdaten und alle erreichbaren Sicherungen damit neu. Das neue liegt
zuerst bereit, lesbar nur mit dem alten. Fällt dabei der Strom aus, bringt der nächste Start den Wechsel zu Ende. Der alte Code
öffnet danach nur noch Kopien, die Thesarium nicht erreicht hat: einen Stick, der gerade nicht steckte, ältere Fassungen in der Cloud
oder in Time Machine. Wie viele eigene Sicherungen sich nicht umstellen ließen, sagt Thesarium.

## Wo der Schlüssel liegt

| System | Ohne App-Passwort | Wer ihn lesen kann |
|---|---|---|
| macOS | Schlüsselbund „Anmeldung“, angelegt über `/usr/bin/security` | Programme desselben Benutzers. Ohne Zertifikat von Apple geht es nicht enger, siehe ADR-011 |
| Windows | Anmeldeinformationsverwaltung | Programme desselben Benutzers |
| Linux | Secret Service (GNOME-Schlüsselbund, KWallet) | Programme desselben Benutzers, solange der Schlüsselbund offen ist |
| Linux ohne Schlüsselbund | offen in `schutz.json`, Rechte `0600` | wer die Dateien dieses Benutzers lesen kann. Thesarium warnt sichtbar und empfiehlt ein App-Passwort |

**Mit App-Passwort** liegt das Geheimnis nur noch damit verpackt in `schutz.json`, der Eintrag im Schlüsselbund verschwindet.

- **Warum PBKDF2 und nicht Argon2id?** Die 600.000 Runden entsprechen der Empfehlung von OWASP für PBKDF2-HMAC-SHA256. Argon2id
  bremst Angriffe mit Grafikkarten besser, bräuchte aber eine weitere Bibliothek. Dasselbe Verfahren bringt die Webansicht für
  den Export schon mit. Ein langes Passwort hilft mehr als der Wechsel des Verfahrens.
- **Warum keine Sperre nach Fehlversuchen?** Wer angreift, kopiert die Datei und probiert außerhalb von Thesarium. Eine Sperre in der
  App hielte nur den Besitzer auf. Jeder Versuch kostet durch die Runden ohnehin spürbar Zeit.
- **Wann wird gesperrt?** Bei jedem Start, nach einer Pause deiner Wahl, mit Cmd+L oder Strg+L und seit 0.2.4 zusammen mit dem Bildschirm.
  Das meldet macOS und Windows zuverlässig. Unter Linux hängt es von der Oberfläche ab: Thesarium hört auf das übliche Signal
  `ActiveChanged` von GNOME, KDE und anderen.
- Vor der ersten Bank fragt Thesarium einmal, ob du ein App-Passwort festlegen willst.
- Thesarium verlangt mindestens acht Zeichen und lehnt ab, was sofort zu erraten ist, etwa `Passwort1` oder `12345678`.

## Arbeitsspeicher

Solange Thesarium offen ist, liegen Schlüssel und angezeigte Buchungen im Arbeitsspeicher. Anders geht es nicht.

- Beim Sperren schließt der native Teil die Datenbank, vergisst offene Anmeldungen bei Banken und überschreibt das Geheimnis. Die
  Oberfläche lädt neu und beginnt leer.
- Geheimnis, abgeleitete Schlüssel, Zugangsmarken und die Banking-PIN überschreibt der native Teil nach Gebrauch (`zeroize`). Kopien, die
  Bibliotheken für die verschlüsselte Anfrage anlegen, erreicht er nicht.
- Die Oberfläche läuft in einer Webansicht. Was dort stand, etwa die Eingabe der PIN, lässt sich nicht gezielt überschreiben.
  Es verschwindet, wenn das System den Speicher neu vergibt.
- Unter macOS und Linux verbietet Thesarium Speicherabbilder nach einem Absturz (`RLIMIT_CORE`). Die kurzen Absturzberichte von macOS und
  Windows entstehen weiterhin.
- Thesarium schreibt keine Protokolldatei. Den letzten Fehler einer Bankverbindung merkt es sich in der verschlüsselten Datenbank.
- **Fehlermeldungen:** Aus der Fehlerantwort einer Bank übernimmt Thesarium nur Statuscode und Fehlerkennung, nie den Text. Er kann Name,
  IBAN oder Kontonummer enthalten. „Fehler melden“ öffnet ein öffentliches Formular auf GitHub. Sieht der Text eines Absturzes nach
  Kontodaten aus, steht dort nur die Art des Fehlers. Abschicken musst du selbst.

## Sicherungen

- Täglich und vor jedem Update, verschlüsselt wie die Datenbank, ohne Zugangsdaten zu Banken. Scheitert die Sicherung vor einem Update,
  läuft es trotzdem, denn oft ist es gerade die Hilfe. Baut die neue Version die Datenbank um, legt sie vorher noch eine an, und
  ohne die geht es nicht weiter.
- **Jede neue Sicherung liest Thesarium danach vollständig** und prüft dabei die Prüfsumme jeder Seite und den Aufbau der Datenbank.
  Das gilt auch für die zweite Kopie im eigenen Ordner.
- Erst nach bestandener Prüfung räumt Thesarium ältere Sicherungen auf. Eine beschädigte Datenbank verdrängt also keine guten Kopien.
- Einstellungen → Sicherheit prüft die Datenbank und die neuesten Kopien bei jedem Öffnen der Seite noch einmal.
- Vor dem Zurückholen legt Thesarium eine Sicherung des jetzigen Stands an.
- Liegt der eigene Ordner in einer Cloud, lädt sie die verschlüsselte Datei hoch. Der Anbieter sieht Größe und Zeitpunkt, nicht den
  Inhalt.

## Verbindungen

Alles ist ab Werk aus. Diese Liste ist vollständig, ein Test vergleicht sie mit `src-tauri/src/http_rules.json`. Die Server der Banken
für FinTS stehen einzeln in `src-tauri/src/fints/banks.json`.

| Adresse | Wofür | Was hingeht | Was zurückkommt |
|---|---|---|---|
| `api.enablebanking.com` | Bankkonten | Anwendungskennung, signierte Anfrage, Bank, Zeitraum | IBAN, Kontoname, Kontostand, Buchungen mit Datum, Betrag, Gegenseite und Verwendungszweck |
| `api.comdirect.de` | Konten und Depot bei comdirect | Zugangsnummer, PIN, API-Daten, TAN | Konten, Buchungen, Kontostand, Bestand, Orders |
| Server deiner Bank | Konten und Depot über FinTS | Anmeldename, PIN, TAN, Kontonummer, Zeitraum, Registriernummer von Thesarium | Konten, Buchungen, Kontostand, Bestand |
| `query2.finance.yahoo.com` | Kurse, Dividenden, Splits, Branche | Kürzel oder ISIN des Wertpapiers, Zeitraum | Kurse |
| `data.alpaca.markets` | Kurse, wenn du Alpaca wählst | Kürzel, dein Alpaca-Schlüssel | Kurse |
| `api.openfigi.com` | Kürzel finden, die Yahoo nicht kennt | ISIN oder WKN | Kürzel |
| `github.com` | neue Versionen von Thesarium | nichts über dich | Versionsnummer, Programm |
| `raw.githubusercontent.com` | Händlerliste und Bankformate | nichts über dich | Listen |

Jeder dieser Dienste sieht außerdem deine IP-Adresse und den Zeitpunkt.

- **Nur bekannte Adressen:** Für Banken und Kurse lässt der native Teil nur gelistete Kombinationen aus Methode, Adresse und Pfad zu.
  Überweisungen und Orders stehen nicht darin. Umleitungen folgt er nicht, Antworten über 20 MB verwirft er.
- **Nur verschlüsselt:** `https` auf dem üblichen Port, Zertifikate prüft das System (`rustls` mit den Stammzertifikaten des Systems).
- **Geprüfte Antworten:** Jede Antwort muss zum erwarteten Aufbau passen, sonst bricht der Abruf ab und nichts wird gespeichert.
- **Im Browser öffnen** darf die Oberfläche seit 0.2.4 nur einzeln aufgeführte Seiten, etwa die von Thesarium auf GitHub. Bisher war jede
  Adresse mit `https` erlaubt. Die Liste steht in `src-tauri/capabilities/default.json`.
- **Händlerliste und Bankformate** haben keine eigene Unterschrift. Der Schlüssel dafür läge im selben Repository wie die Listen und hielte
  niemanden auf, der dort hineinkommt. Stattdessen sind sie nur Daten: Jede Zeile muss zum erwarteten Aufbau passen, nichts davon wird
  ausgeführt, eigene Einträge bleiben, und freigegeben wird ein Stand nur von Hand. Schlimmstenfalls steht eine Buchung in der falschen
  Kategorie.

### Enable Banking

Thesarium nutzt deinen eigenen Zugang bei Enable Banking. Den privaten Schlüssel dazu erzeugst du dort im Browser, er liegt
verschlüsselt auf deinem Gerät. Jede Anfrage unterschreibt der native Teil mit einem Token, das 15 Minuten gilt. Enable Banking
erlaubt bis zu 24 Stunden. Die Freigabe umfasst Kontostände und Buchungen und läuft nach der Frist der Bank ab, meist nach 180 Tagen.
Seit 0.2.4 kannst du auch 30 oder 90 Tage wählen.

**Anmeldung (seit 0.2.4):** Die Seite öffnet sich in deinem Browser. Dort siehst du die Adresse, und dein Passwortmanager füllt nur auf der
echten Seite aus. Der native Teil öffnet dafür nur Adressen von `enablebanking.com`. Zurück kommt der Code über die letzte Adresse, die du
in Thesarium einfügst. Er gilt einmal und nur zu dieser Anmeldung. Von selbst zurückspringen kann der Browser nicht: Dafür bräuchte es
einen Server oder ein Zertifikat für dein eigenes Gerät. Das Fenster in Thesarium gibt es weiter, falls der Browser nicht klappt.

**Schlüsseldatei:** Nach dem Einrichten liegt der Schlüssel noch lesbar im Ordner „Downloads“. Thesarium bietet an, ihn in den Papierkorb zu
legen. Der native Teil merkt sich dafür die Datei aus dem Dialog des Systems, eine andere kann die Oberfläche nicht nennen.

„Trennen“ löscht die Sitzung bei Enable Banking, das die Freigabe bei der Bank beendet, sofern die Bank das unterstützt. Klappt das
nicht, etwa ohne Internet, sagt Thesarium es. Dann gilt die Freigabe bis zum Enddatum, und du beendest sie auf
<https://enablebanking.com/data-sharing-consents/>.

### comdirect

comdirect kennt keinen reinen Lesezugang. Dass Thesarium nichts überweisen oder handeln kann, stellt allein die Adressliste sicher. Der Test
`verbietet_orders_und_ueberweisungen` prüft das. Gespeichert werden Zugangsnummer und API-Daten, verschlüsselt. PIN und TAN bleiben
nur bis zum Ende der Anmeldung im Speicher. Nach jedem Abruf meldet Thesarium sich ab. Nach drei unbestätigten TANs fordert es keine
weitere an, damit comdirect den Zugang nicht sperrt.

### Scalable Capital

Thesarium ruft das Programm `sc` von Scalable auf und kennt nur fünf Lesebefehle (`scalable.rs`). Die Oberfläche nennt nur den Namen des
Befehls. Freie Eingaben gibt es nicht, und eine Seitenmarke mit unerlaubten Zeichen lehnt der native Teil ab. Nach 60 Sekunden oder 20 MB
Ausgabe bricht er ab. Zahlen und Texte in der Antwort werden geprüft wie bei jeder Bank.

Thesarium sucht `sc` an den üblichen Orten und zeigt dir den Pfad. Aufgerufen wird das Programm erst, wenn du es einmal bestätigt hast. Taucht
es später an einem anderen Ort auf, fragt Thesarium neu. Die Unterschrift des Programms prüft es nicht: Wer die Datei am selben Ort
austauschen kann, hat bereits deine Rechte. Angemeldet ist `sc` selbst, mit allen Rechten, die du dort erteilst. Laut seinem
Quelltext (Version 1.5.1) spricht es mit `de.scalable.capital` und `secure.scalable.capital` und fragt nach dem Anmelden bei
`api.github.com` nach neuen Versionen.

### FinTS

Thesarium spricht hier selbst mit dem Server deiner Bank, ohne Dienst dazwischen. Dafür gibst du die PIN in Thesarium ein.

- **Nur lesen:** Die PIN selbst erlaubt bei der Bank mehr als Lesen. Thesarium kann aber nur Aufträge bauen, die in einer festen Liste
  stehen (`message.rs`): anmelden, Konten, Umsätze, Kontostand, Bestand. Überweisungen, Lastschriften und Orders fehlen darin.
- **Nur an deine Bank:** Die Oberfläche nennt eine Bankleitzahl, die Adresse dazu kennt nur der native Teil. In die Liste kommt eine Bank
  erst, wenn zwei Quellen dieselbe Adresse nennen. Vor der Anmeldung steht im Dialog, an welchen Server die PIN geht.
- **PIN und TAN:** Thesarium speichert beide nie. Die PIN bleibt im Speicher, bis der Abruf endet oder Thesarium sperrt, und wird dann
  überschrieben. Verschlüsselt gespeichert werden Anmeldename, TAN-Verfahren und die Kennung, die deine Bank dem Gerät gibt.
- **Kein gesperrtes Online-Banking:** Eine abgelehnte PIN schickt Thesarium nie noch einmal. Nach zwei Ablehnungen hört es auf, bis du
  bestätigst, dass du dich bei der Bank anmelden konntest. Die meisten Banken sperren nach der dritten.
- **Registriernummer:** Sie nennt der Bank das Programm und öffnet kein Konto. Trotzdem steht sie weder im Quelltext noch lesbar im
  Programm, siehe [ADR-012](adr/012-fints.md#die-registriernummer).

## Dateien von außen

- **Import:** höchstens 20 MB, Excel-Dateien entpackt höchstens 150 MB und fünf Millionen Zellen. Makros, Formeln und Verknüpfungen führt
  Thesarium nicht aus, es liest nur Werte. Alles landet über gebundene Parameter in der Datenbank und als Text in der Oberfläche.
- **Importordner:** Von selbst liest Thesarium eine Datei nur ein, wenn sie die IBAN eines deiner Konten nennt oder Buchungen, die dort schon
  stehen. Sonst fragt es nach. Gleiche Spalten genügen nicht: Im Ordner „Downloads“ kann auch liegen, was jemand anderes gemacht hat.
- **Export als Tabelle:** Die Dateien sind lesbar, deshalb wählst du den Ordner selbst. Beginnt ein Text wie eine Formel, steht ein Hochkomma davor. Excel rechnet dann nicht damit.
- **Sicherung aus einer Datei:** Nur bekannte Tabellen und Spalten, geprüfter Aufbau, keine Fassung aus einer neueren App.

## Angriffe und die Tests dazu

| Angriff | Was passiert | Test |
|---|---|---|
| Datenbank oder Sicherung kopiert | ohne Schlüssel unlesbar | `verschluesselt_ohne_datenverlust`, CI unter Windows mit dem fertigen Programm |
| Sicherung beschädigt oder verändert | fällt auf, ältere bleiben erhalten | `erkennt_beschaedigte_dateien_ohne_sie_zu_veraendern`, `eine_beschaedigte_sicherung_verdraengt_keine_gute` |
| Export mit Passwort verändert | lässt sich nicht öffnen | `backupCrypto.test.ts` |
| Schlüsselbund gesperrt oder leer | nichts wird überschrieben, der Code hilft | `ein_gesperrter_schluesselbund_ueberschreibt_nichts` |
| Alter Wiederherstellungscode in fremden Händen | nach „Erneuern“ öffnet er nichts mehr | `der_alte_code_oeffnet_nach_dem_wechsel_nichts_mehr` |
| Stromausfall beim Erneuern des Codes | der nächste Start bringt es zu Ende | `ein_unterbrochener_wechsel_verliert_nichts` |
| Datei beim Erneuern des Codes gesperrt oder nicht lesbar | beide Schlüssel bleiben liegen, bis alles umgestellt ist | `der_naechste_start_holt_nach_was_beim_wechsel_nicht_ging`, `eine_kurz_nicht_lesbare_datenbank_kostet_nicht_das_neue_geheimnis` |
| Datei mit Zugangsdaten unlesbar | wird aufgehoben, nie überschrieben | `eine_unlesbare_datei_wird_nie_ueberschrieben` |
| Oberfläche will Zugangsdaten auslesen | bekommt nur, was hinterlegt ist | `die_uebersicht_verraet_keine_geheimnisse` |
| Aufruf einer fremden Adresse, Order oder Überweisung | abgelehnt | `verbietet_fremde_ziele_und_umgehungen`, `verbietet_orders_und_ueberweisungen` |
| Überweisung oder Order über FinTS | lässt sich nicht bauen | `auftraege_die_geld_bewegen_lassen_sich_nicht_bauen` |
| PIN an einen fremden Server schicken | Adressen kommen nur aus der geprüften Liste | `die_liste_nennt_nur_bekannte_server` |
| Falsche PIN sperrt das Online-Banking | geht genau einmal hinaus, nach zwei ist Schluss | `eine_falsche_pin_wird_genau_einmal_gesendet`, `nach_zwei_falschen_pins_ist_schluss` |
| Fremdes Programm namens `sc` | läuft erst nach deiner Bestätigung | `ein_anderes_programm_braucht_eine_neue_bestaetigung` |
| Falsche Anmeldeseite untergeschoben | der Browser öffnet nur Seiten von Enable Banking | `im_browser_oeffnet_sich_nur_enable_banking` |
| Oberfläche will eine beliebige Datei wegwerfen | nur die gewählte Schlüsseldatei, nur einmal | `nur_die_gewaehlte_schluesseldatei_landet_im_papierkorb` |
| Befehle an `sc` untergeschoben | abgelehnt | `kennt_nur_lesebefehle`, `seitenmarken_koennen_keine_parameter_einschleusen` |
| Endlose Antwort oder Ausgabe | Abbruch | `eine_endlose_ausgabe_fuellt_den_speicher_nicht` |
| Zip-Bombe oder riesige Tabelle | abgelehnt | `workbookLimits.test.ts` |
| Fremde Datei mit bekannten Spalten im Importordner | Thesarium fragt nach | `autoImport.integration.test.ts` |
| Name oder IBAN in der Fehlerantwort einer Bank | steht weder in der Meldung noch im Bericht | `providers.test.ts`, `ErrorBoundary.test.tsx` |
| Formeln in Buchungstexten | stehen im Export als Text | `backup.csv.test.ts` |
| Befehle in Spaltennamen einer Sicherung | werden nicht ausgeführt | `backup.safety.test.ts` |
| Bank nicht erreichbar beim Trennen | getrennt, Thesarium nennt die offene Freigabe | `security.integration.test.ts` |
| Gefälschtes oder älteres Update | nicht installiert | Unterschrift und Version prüft das Update-Modul von Tauri, `scripts/update-manifest.mjs` prüft jedes Release vor dem Veröffentlichen |
| Registriernummer für FinTS gerät in den Quelltext | die Tests schlagen fehl | `productId.test.ts` |
| Übernommenes npm-Paket will ein Update unterschreiben | kommt nicht an den Schlüssel | `minisign.test.ts` prüft den Release-Ablauf |

## Bauen und Veröffentlichen

- Jedes Release baut GitHub Actions aus dem öffentlichen Quelltext. Ab 0.2.4 liegt ein **Herkunftsnachweis** dazu. Er belegt, aus welchem Stand
  und mit welchem Ablauf eine Datei entstanden ist:

  ```bash
  gh attestation verify Thesarium_0.2.4_universal.dmg --repo Thesarium/Thesarium
  ```

- **Der Schlüssel für Updates** ist vom Bauen getrennt. Der Job, in dem npm-Pakete laufen, darf nur lesen und kennt ihn nicht. Er bekommt nur die
  Registriernummer für FinTS, und die erst, wenn die Oberfläche fertig gebaut ist. Der Job zum
  Unterschreiben wartet auf eine Freigabe von Hand und benutzt nur Node und zwei eigene Skripte. Wer ein Paket übernimmt, könnte weiterhin
  verändern, was gebaut wird. Aber nur für dieses eine Release, nicht für beliebige Updates.
- **Erst prüfen, dann veröffentlichen:** Genau die unterschriebenen Dateien installiert und startet der Ablauf unter Windows und sechs
  Linux-Systemen. Öffentlich werden sie erst danach, alle in einem Schritt.
- Bitgenau nachbauen lässt sich Thesarium nicht: Installationspakete enthalten Zeitstempel, und die Werkzeuge auf GitHub ändern sich.
- Jedem Release liegt eine Stückliste (`bom.json`) mit allen npm- und Rust-Paketen samt Lizenzen bei.
- Jeder Push läuft durch `npm audit`, `npm run check-rust`, `npm run check-licenses`, CodeQL und die Tests auf allen drei Systemen.
- Apple und Microsoft haben die Installationsdateien nicht beglaubigt. Das kostet Geld, Thesarium nimmt keins ein.

## Löschen

„Alles löschen“ entfernt Datenbank, Sicherungen, Exporte, Zugangsdaten, Einstellungen, Zwischenspeicher und den Schlüssel. Nicht erreichbar
sind Kopien, die andere angelegt haben: Cloud-Dienste, Time Machine, Schnappschüsse des Dateisystems. Auf einer SSD kann außerdem kein Programm
garantieren, dass gelöschte Blöcke sofort überschrieben sind. Was übrig bleibt, ist verschlüsselt. Ohne Wiederherstellungscode ist es
nicht mehr zu lesen. Wirf den Code weg, wenn auch solche Reste unlesbar sein sollen.

Ausgenommen sind lesbare Exporte, die du selbst an einen anderen Ort gelegt hast.
