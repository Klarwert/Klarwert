# Eine Version veröffentlichen

Ein Release entsteht nur über einen Git-Tag, nie über einen normalen Push nach `main`.

## Einmalig: Schlüssel für Updates

Klarwert installiert nur Updates, die mit dem Schlüssel des Projekts unterschrieben sind. Vor dem ersten Release damit:

```bash
npm run update-key
```

Das legt `~/.tauri/klarwert.key` an, hinterlegt ihn als Geheimnis `TAURI_SIGNING_PRIVATE_KEY` bei GitHub und trägt den
öffentlichen Teil in `src-tauri/tauri.conf.json` ein. **Heb eine Kopie der Datei sicher auf.** Ist sie weg, bekommen
installierte Versionen keine Updates mehr. Ohne Schlüssel bricht der Release-Ablauf gleich am Anfang ab.

## Ablauf

1. Version setzen. Das Skript hält alle betroffenen Dateien gleich:
   ```bash
   npm run bump-version -- 0.2.0
   ```
2. Abschnitt in [CHANGELOG.md](../CHANGELOG.md) ergänzen, alles prüfen (`npm run verify`), committen und nach `main` bringen.
3. Tag setzen und pushen. Das startet den Build:
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```

4. Hat sich die Händlerliste geändert (`MERCHANT_LIST_VERSION` in `src/db/seedMerchants.ts`), nach dem Release auch die
   gemeinsame Liste erneuern. Danach im Community-Repo prüfen (`npm test`), committen, pushen und „Freigeben“ starten:
   ```bash
   node scripts/export-merchants.mjs ../Klarwert-Community-Rules
   ```

5. Etwa zweimal im Jahr die Zusammensetzung der Indizes erneuern, am besten vor Schritt 2. Die Börsenaufsicht SEC verlangt
   dafür eine Kontaktadresse, sie steht nur im Abruf und nicht im Projekt. Danach `npx vitest run src/lib/portfolio`:
   ```bash
   SEC_CONTACT="Name mail@example.org" node scripts/build-index-data.mjs /tmp/klarwert-index
   ```

Fehlt ein Paket oder eine Unterschrift, oder passt sie nicht zum Schlüssel in der App, bleibt das Release ein Entwurf.

Nach dem Veröffentlichen installiert der Ablauf „Installation prüfen“ die Dateien aus dem Release unter Windows, Ubuntu,
Debian, Fedora und openSUSE: installieren, starten, von 0.1.2 aktualisieren, Daten löschen, entfernen. Erst wenn das
überall klappt, kommt `latest.json` (`scripts/update-manifest.mjs`) ins Release. Daran erkennen installierte Versionen das
Update. Lag ein Fehler nur an GitHub, genügt „Re-run failed jobs“.
Die Bildschirmfotos hängen am Lauf unter „Artifacts“. Er lässt sich auch von Hand starten:

```bash
gh workflow run installation.yml
```

Von Hand bleibt, was kein Test abdeckt: App-Passwort setzen, Sicherung zurückholen und unter Windows beim Entfernen den
Haken „Anwendungsdaten löschen“ einmal mit und einmal ohne.

Wer lokal baut, testet nie mit der echten Kennung, sonst arbeitet der Bau auf den eigenen Daten:

```bash
npx tauri build --config '{"identifier":"com.aj.klarwert.test"}'
```

Der Ordner `Dokumente/Klarwert` ist trotzdem derselbe. Sicherungen darin verschlüsselt der Testbau mit seinem Schlüssel,
deshalb vorher wegkopieren oder in einem eigenen Benutzerkonto testen.

Kleine Updates der Pakete schlägt Dependabot einmal pro Woche gesammelt vor. Neue Hauptversionen zeigt `npm outdated`.
Meldet `npm run check-rust` eine Schwachstelle, hilft meist `cargo update -p <Paket>` in `src-tauri`. Trifft sie Klarwert
nicht, kommt sie mit Begründung und Ablaufdatum in `src-tauri/osv-scanner.toml`.

Ändert sich `src/assets/klarwert-icon.svg`, entstehen die App-Symbole mit `npx tauri icon` neu. Gebraucht werden nur die
fünf Dateien aus `tauri.conf.json` und `icon.png`. Für `icon.icns` braucht die Kachel rundum freien Rand (824 von 1024
Pixeln), sonst wirkt sie im Dock größer als andere.

Der Tag muss genau `v` plus die Version aus `package.json` sein, sonst findet der Build den Release-Entwurf nicht.
Der Workflow baut für macOS, Windows und Linux und veröffentlicht erst, wenn alle drei fertig sind. Die Website
erkennt die neue Version von selbst.
