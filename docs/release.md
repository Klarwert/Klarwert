# Eine Version veröffentlichen

Ein Release entsteht nur über einen Git-Tag, nie über einen normalen Push nach `main`.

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

Nach dem Veröffentlichen installiert der Ablauf „Installation prüfen“ die Dateien aus dem Release unter Windows, Ubuntu,
Debian, Fedora und openSUSE: installieren, starten, von 0.1.2 aktualisieren, Daten löschen, entfernen.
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
