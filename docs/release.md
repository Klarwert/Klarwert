# Eine Version veröffentlichen

Ein Release entsteht nur über einen Git-Tag, nie über einen normalen Push nach `main`.

## Einmalig: Schlüssel für Updates

Thesarium installiert nur Updates, die mit dem Schlüssel des Projekts unterschrieben sind. Wer ihn hat, kann ein gültiges
Update bauen. Deshalb bekommt ihn im Release-Ablauf nur der Job `sign`, und erst nach deiner Freigabe. Diese Schritte gehen
nur mit deinem Konto:

1. **Umgebung anlegen.** GitHub → Settings → Environments → New environment, Name `release`.
   - „Required reviewers“ einschalten und dich selbst eintragen. „Prevent self-review“ bleibt aus, sonst kannst du nicht freigeben.
   - „Allow administrators to bypass“ ausschalten.
   - „Deployment branches and tags“ → „Selected branches and tags“: das Tag-Muster `v*` und für Probeläufe den Branch `main`.
2. **Schlüssel mit Passwort hinterlegen.** Das Skript fragt nach einem neuen Passwort, legt beides in die Umgebung und
   löscht den Schlüssel dort, wo ihn bisher jeder Job lesen konnte:
   ```bash
   npm run update-key
   ```
   Der öffentliche Teil bleibt gleich, installierte Versionen merken nichts. **Leg die Datei `thesarium-mit-passwort.key` und
   das Passwort in deinen Passwortmanager.** Ist eins von beiden weg, bekommen installierte Versionen keine Updates mehr.
   Die alte `thesarium.key` ohne Passwort kannst du danach löschen.
3. **Tags schützen.** Settings → Rules → Rulesets → New tag ruleset, Muster `v*`: „Restrict creations“, „Restrict updates“ und
   „Restrict deletions“, mit dir (Repository admin) unter „Bypass list“.
4. **Probelauf.** Er baut und unterschreibt alles, veröffentlicht aber nichts:
   ```bash
   gh workflow run release.yml
   ```

Fehlt einer der ersten beiden Schritte, bricht der Ablauf gleich am Anfang ab und sagt, welcher.

## Einmalig: Registriernummer für FinTS

Ohne sie gäbe es im Release keinen direkten Weg zur Bank, deshalb bricht der Ablauf gleich am Anfang ab, wenn sie fehlt. Sie
gehört nur in dieses Geheimnis, nie in eine Datei, ein Issue oder einen Chat:

```bash
gh secret set FINTS_PRODUCT_ID --repo Thesarium/Thesarium
```

Der Befehl fragt nach dem Wert, er steht also nicht im Verlauf der Kommandozeile. Warum so: [ADR-012](adr/012-fints.md#die-registriernummer).

**Vor dem ersten Release mit FinTS** einmal mit eigenem Konto prüfen. Der Entwicklungsbau hat eigene Daten, dein Thesarium bleibt unberührt:

```bash
read -rs FINTS_PRODUCT_ID && export FINTS_PRODUCT_ID   # einfügen, Enter
npm run tauri dev
```

1. Bank verbinden, „Direkt bei der Bank (FinTS)“ wählen. Stimmen Konten und Kontostand?
2. Umsätze mit dem Online-Banking vergleichen: Anzahl, Beträge, Namen.
3. Ein zweites Mal abrufen: Es darf nichts doppelt sein, und es genügt eine Freigabe.
4. Klappt alles, bei dieser Bank in `src/lib/providers/guides.ts` `fintsProven: true` setzen. Ab dann empfiehlt Thesarium den Weg.

Meldet die Bank, dass sie Thesarium nicht kennt, hat sie die Nummer noch nicht übernommen. Das kann einige Wochen dauern und hält
das Release nicht auf: Nutzer sehen dieselbe Meldung und den anderen Weg.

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
4. Nach dem Bauen wartet der Lauf auf dich. Sieh nach, ob er zu deinem Tag gehört, und gib ihn frei: „Review deployments“ →
   `release` → „Approve and deploy“. Erst dann wird unterschrieben, geprüft und veröffentlicht. Eine Freigabe, die du nicht
   erwartest, lehnst du ab.
5. Hat sich die Händlerliste geändert (`MERCHANT_LIST_VERSION` in `src/db/seedMerchants.ts`), nach dem Release auch die
   gemeinsame Liste erneuern. Danach im Community-Repo prüfen (`npm test`), committen, pushen und „Freigeben“ starten:
   ```bash
   node scripts/export-merchants.mjs ../Thesarium-Community-Rules
   ```

6. Etwa zweimal im Jahr die Zusammensetzung der Indizes erneuern, am besten vor Schritt 2. Die Börsenaufsicht SEC verlangt
   dafür eine Kontaktadresse, sie steht nur im Abruf und nicht im Projekt. Danach `npx vitest run src/lib/portfolio`:
   ```bash
   SEC_CONTACT="Name mail@example.org" node scripts/build-index-data.mjs /tmp/thesarium-index
   ```

Fehlt ein Paket oder passt eine Unterschrift nicht zum Schlüssel in der App, bricht der Ablauf vor dem Veröffentlichen ab.

Vor dem Veröffentlichen installiert der Ablauf „Installation prüfen“ genau diese Dateien unter Windows, Ubuntu, Debian, Fedora
und openSUSE: installieren, starten, von 0.1.2 aktualisieren, Daten löschen, entfernen. Erst wenn das überall klappt, wird das
Release öffentlich, gleich mit `latest.json` (`scripts/update-manifest.mjs`). Daran erkennen installierte Versionen das Update.
Danach kommt keine Datei mehr dazu, deshalb verträgt sich der Ablauf mit „Immutable releases“ (Settings → General → Releases).
Lag ein Fehler nur an GitHub, genügt „Re-run failed jobs“.
Die Bildschirmfotos hängen am Lauf unter „Artifacts“. Von Hand gestartet prüft er das neueste veröffentlichte Release:

```bash
gh workflow run installation.yml
```

Von Hand bleibt, was kein Test abdeckt: App-Passwort setzen, Sicherung zurückholen und unter Windows beim Entfernen den
Haken „Anwendungsdaten löschen“ einmal mit und einmal ohne.

Wer lokal baut, testet nie mit der echten Kennung, sonst arbeitet der Bau auf den eigenen Daten:

```bash
npx tauri build --config '{"identifier":"com.aj.thesarium.test"}'
```

Der Ordner `Dokumente/Thesarium` ist trotzdem derselbe. Sicherungen darin verschlüsselt der Testbau mit seinem Schlüssel,
deshalb vorher wegkopieren oder in einem eigenen Benutzerkonto testen.

Kleine Updates der Pakete schlägt Dependabot einmal pro Woche gesammelt vor. Neue Hauptversionen zeigt `npm outdated`.
Meldet `npm run check-rust` eine Schwachstelle, hilft meist `cargo update -p <Paket>` in `src-tauri`. Trifft sie Thesarium
nicht, kommt sie mit Begründung und Ablaufdatum in `src-tauri/osv-scanner.toml`.

Ändert sich `src/assets/thesarium-icon.svg`, entstehen die App-Symbole mit `npx tauri icon` neu. Gebraucht werden nur die
fünf Dateien aus `tauri.conf.json` und `icon.png`. Für `icon.icns` braucht die Kachel rundum freien Rand (824 von 1024
Pixeln), sonst wirkt sie im Dock größer als andere.

Der Tag muss genau `v` plus die Version aus `package.json` sein, sonst bricht der Ablauf ab.
Der Workflow baut für macOS, Windows und Linux und veröffentlicht erst, wenn alle drei fertig sind. Die Website
erkennt die neue Version von selbst.

## Notfall: Der Schlüssel ist in fremden Händen

Mit dem Schlüssel allein kommt niemand auf die Rechner: Thesarium holt Updates nur aus den Releases auf GitHub. Gefährlich wird
es zusammen mit einem Zugang zum Repository. Deshalb zuerst den Zugang, dann den Schlüssel.

1. **Auslieferung anhalten.** Ein älteres Release wieder zum neuesten machen. Dann findet kein Thesarium mehr das falsche Update,
   denn eine ältere Version als die eigene bietet es nie an:
   ```bash
   gh release edit v0.2.3 --latest
   ```
2. **Zugang sichern.** Passwort bei GitHub ändern, unter Settings → Sessions, Applications und Developer settings alles beenden, was
   du nicht kennst. Unter „Security log“ nachsehen, was passiert ist.
3. **Releases prüfen.** Jede Datei muss aus dem eigenen Ablauf stammen: `gh attestation verify DATEI --repo Thesarium/Thesarium`. Was durchfällt,
   löschen, und in den Release-Notizen und auf der Website davor warnen.
4. **Neuen Schlüssel anlegen.** Das trägt den neuen öffentlichen Teil in `tauri.conf.json` ein. Vorher den alten `pubkey` von dort kopieren:
   ```bash
   npm run update-key -- ~/.tauri/thesarium-neu.key
   ```
5. **Ein letztes Release mit dem alten Schlüssel.** Installierte Versionen vertrauen nur ihm, das neue Thesarium darin nur noch dem
   neuen. Dafür in der Umgebung `release` die Variable `UPDATE_PUBLIC_KEY` auf den alten `pubkey` setzen und normal veröffentlichen.
6. **Umstellen.** Variable löschen und den neuen Schlüssel hinterlegen, dazu Schritt 4 noch einmal ausführen. Ab dem nächsten Release
   gilt nur noch er.
7. **Sagen, was war.** Wer das Release aus Schritt 5 auslässt, bekommt kein Update mehr und muss Thesarium einmal von Hand neu
   installieren. Das gehört auf die Website und in die Release-Notizen.

Ist der Schlüssel nicht gestohlen, sondern verloren, geht Schritt 5 nicht mehr. Dann hilft allen nur die Installation von Hand.
