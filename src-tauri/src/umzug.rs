//! Umzug vom alten Namen. Bis 0.2.4 hieß die App Klarwert, und so hießen auch ihre Ordner, die Datenbank, der Eintrag
//! im Schlüsselbund und ein fester Bestandteil des Schlüssels.
//!
//! Der alte Name steht nur hier, in `src/lib/umzug.ts` und in den Installationspaketen. Sind alle umgezogen, kann das weg.
//!
//! Jeder Schritt lässt sich gefahrlos wiederholen. Bricht etwas ab, macht der nächste Start dort weiter.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::thread;
use std::time::Duration;

use crate::database_file::{encrypt_in_place, is_intact, kind, opens, replace_setting, Kind, DATABASE};
use crate::instance;
use crate::keychain;
use crate::protection::{change_backups, write_private, CHANGE_FILE, KEYCHAIN_NAME};
use crate::removal::{app_paths, delete, exists};
use crate::secret::Secret;
use crate::vault;

const OLD: &str = "klarwert";
const NEW: &str = "thesarium";
/// Der Name des Programms und des Ordners in „Dokumente“
const OLD_TITLE: &str = "Klarwert";
/// Bestandteil des Schlüssels, siehe `secret.rs`
pub const OLD_SALT: &[u8] = OLD.as_bytes();
pub const OLD_BUNDLE: &str = "Klarwert.app";

static OLD_SERVICE: OnceLock<String> = OnceLock::new();
static PROBLEM: OnceLock<String> = OnceLock::new();

fn renamed(name: &str) -> Option<String> {
    name.strip_prefix(OLD).map(|rest| format!("{NEW}{rest}"))
}

/// Holt die Ordner der App, bevor irgendetwas sie öffnet.
pub fn run(identifier: &str) {
    let old = identifier.replace(NEW, OLD);
    let _ = OLD_SERVICE.set(old.clone());
    let Some(config) = dirs::config_dir() else {
        return;
    };
    let moved = match move_app(&config.join(&old), &config.join(identifier)) {
        Ok(moved) => moved,
        Err(e) => {
            let _ = PROBLEM.set(e);
            return;
        }
    };
    // Der Rest ist Zwischenspeicher und die Ablage der Webansicht.
    for new in app_paths(identifier).into_iter().filter(|path| *path != config.join(identifier)) {
        let Some(old) = new.file_name().and_then(|n| n.to_str()).map(|name| new.with_file_name(name.replace(NEW, OLD))) else {
            continue;
        };
        if !exists(&old) || (exists(&new) && !moved) {
            continue;
        }
        // Was hier schon liegt, stammt von einem Start, der die Daten noch nicht holen konnte.
        if let Err(e) = delete(&new).and_then(|()| fs::rename(&old, &new)) {
            eprintln!("{} ist noch nicht umgezogen: {e}", old.display());
        }
    }
}

/// Solange die Daten noch am alten Ort liegen, darf die App keine neuen anlegen.
pub fn check() -> Result<(), String> {
    PROBLEM.get().map_or(Ok(()), |problem| Err(problem.clone()))
}

/// `true`: Es gab etwas zu holen.
fn move_app(old: &Path, new: &Path) -> Result<bool, String> {
    // Hier gibt es schon neue Daten. Die alten bleiben dann, wo sie sind.
    if new.join(DATABASE).exists() {
        return Ok(false);
    }
    let found = exists(old);
    if found {
        wait_for_end(old)?;
        move_into(old, new).map_err(|e| format!("Die Daten von {OLD_TITLE} ließen sich nicht übernehmen: {e}. Starte Thesarium noch einmal."))?;
    }
    rename_files(new).map_err(|e| e.to_string())?;
    Ok(found)
}

fn wait_for_end(config: &Path) -> Result<(), String> {
    for _ in 0..40 {
        if !instance::is_running(config) {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(250));
    }
    Err(format!("{OLD_TITLE} läuft noch. Beende es und starte Thesarium dann noch einmal."))
}

/// Verschiebt einen Ordner. Gibt es das Ziel schon, dann seinen Inhalt. Vorhandenes wird nie überschrieben.
fn move_into(old: &Path, new: &Path) -> std::io::Result<()> {
    if !exists(new) {
        if let Some(parent) = new.parent() {
            fs::create_dir_all(parent)?;
        }
        return fs::rename(old, new);
    }
    if !(old.is_dir() && new.is_dir()) {
        // Die leere Sperrdatei legt jeder Start neu an.
        return if fs::symlink_metadata(old)?.len() == 0 { fs::remove_file(old) } else { Ok(()) };
    }
    for entry in fs::read_dir(old)?.collect::<Result<Vec<_>, _>>()? {
        move_into(&entry.path(), &new.join(entry.file_name()))?;
    }
    // Liegt noch etwas darin, bleibt der Ordner stehen.
    let _ = fs::remove_dir(old);
    Ok(())
}

/// Gibt Datenbank und Sicherungen in einem Ordner ihren neuen Namen. Die Datenbank kommt zuletzt: Stünde sie schon da und
/// ihre Hilfsdatei noch nicht, fehlten die letzten Änderungen.
fn rename_files(folder: &Path) -> std::io::Result<()> {
    let entries = match fs::read_dir(folder) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    let mut names: Vec<String> = entries.flatten().filter_map(|e| e.file_name().into_string().ok()).filter(|name| is_own_file(name)).collect();
    names.sort_by_key(|name| std::cmp::Reverse(name.len()));
    for name in names {
        let new = folder.join(renamed(&name).unwrap_or_default());
        if !exists(&new) {
            fs::rename(folder.join(&name), new)?;
        }
    }
    Ok(())
}

/// Im Ordner nach Wahl liegen auch fremde Dateien.
fn is_own_file(name: &str) -> bool {
    let Some(rest) = name.strip_prefix(OLD) else {
        return false;
    };
    rest.starts_with(".db") || rest.starts_with("-unlesbar-") || (rest.starts_with("-20") && rest.ends_with(".db"))
}

/// Der Ordner in „Dokumente“ und die Sicherungen. Erst wenn das Fenster steht, weil macOS nach dem Zugriff fragen kann.
pub fn move_documents(documents: Option<&Path>, backups: &[PathBuf]) {
    if let Some((new, old)) = documents.map(|new| (new, new.with_file_name(OLD_TITLE))) {
        if exists(&old) {
            if let Err(e) = move_into(&old, new) {
                eprintln!("{} ist noch nicht umgezogen: {e}", old.display());
            }
        }
    }
    for folder in backups {
        if let Err(e) = rename_files(folder) {
            eprintln!("{} ist noch nicht umgezogen: {e}", folder.display());
        }
    }
}

/// Der Schlüssel aus dem alten Eintrag im Schlüsselbund. Der verschwindet erst, wenn der neue nachweislich stimmt.
pub fn take_key(name: &str) -> Result<Option<String>, String> {
    let Some(service) = OLD_SERVICE.get() else {
        return Ok(None);
    };
    let Some(value) = keychain::read_from(service, name)? else {
        return Ok(None);
    };
    if keychain::write(name, &value).is_ok() && keychain::read(name).is_ok_and(|read| read.as_deref() == Some(value.as_str())) {
        let _ = keychain::remove_from(service, name);
    }
    Ok(Some(value))
}

/// Für das restlose Löschen: alles unter der alten Kennung im Schlüsselbund. Der Umzug lässt Einträge noch früherer Versionen
/// stehen, an ihnen kann eine weggelegte Datenbank hängen.
pub fn remove_keys() -> Result<(), String> {
    let Some(service) = OLD_SERVICE.get() else {
        return Ok(());
    };
    vault::OLD_ENTRIES.iter().chain([&KEYCHAIN_NAME]).try_for_each(|name| keychain::remove_from(service, name))
}

/// Verschlüsselt Zugangsdaten, Sicherungen und Datenbank neu, ohne den alten Namen im Schlüssel. Der
/// Wiederherstellungscode bleibt derselbe. Die Datenbank kommt zuletzt, an ihr zeigt sich, ob noch etwas zu tun ist.
pub async fn take_over(folder: &Path, secret: &Secret, backups: &[PathBuf]) -> Result<(), String> {
    let mut secrets = vec![secret.clone()];
    // Brach in 0.2.4 ein Wechsel des Codes ab, liegt hier das neue Geheimnis und ein Teil der Daten gehört schon ihm.
    let change = folder.join(CHANGE_FILE);
    if let Ok(text) = fs::read_to_string(&change) {
        if let Some(code) = secret.with_old_salt().decrypt(&text) {
            write_private(&change, &secret.encrypt(&code)?)?;
            secrets.extend(Secret::from_code(&code));
        } else if let Some(code) = secret.decrypt(&text) {
            secrets.extend(Secret::from_code(&code));
        }
    }
    let database = folder.join(DATABASE);
    for secret in &secrets {
        let old = secret.with_old_salt();
        vault::change_key(folder, &old, secret)?;
        if kind(&database)? != Kind::Encrypted || opens(&database, secret).await || !opens(&database, &old).await {
            continue;
        }
        change_backups(backups, &old, secret).await;
        if let Err(e) = encrypt_in_place(&database, Some(&old), secret).await {
            // Ist sie heil, fehlt etwa Platz, und der nächste Start versucht es wieder. Eine beschädigte ersetzt der Nutzer
            // durch eine Sicherung.
            if is_intact(&database, &old).await {
                return Err(e);
            }
            eprintln!("Die Datenbank ist nicht umgezogen: {e}");
            continue;
        }
        // Sonst fragte Thesarium noch einmal, ob der Code notiert ist.
        if let Err(e) = replace_setting(&database, secret, "recovery_code_noted", (&old.id(), &secret.id())).await {
            eprintln!("Der Vermerk zum Code ist nicht umgezogen: {e}");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database_file::tests::{encrypted_database, value_of};
    use crate::test_folder::TestFolder;

    fn write(path: PathBuf, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn names(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(folder).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    #[test]
    fn der_ordner_der_app_zieht_um() {
        let folder = TestFolder::new();
        let (old, new) = (folder.path().join("com.aj.klarwert"), folder.path().join("com.aj.thesarium"));
        for file in ["klarwert.db", "klarwert.db-wal", "klarwert-unlesbar-17.db", "zugaenge.tresor", "Backups/klarwert-2026-12-01T08-00-00-000Z.db"] {
            write(old.join(file), file);
        }
        assert!(move_app(&old, &new).unwrap());
        assert!(!exists(&old));
        assert_eq!(names(&new), ["Backups", "thesarium-unlesbar-17.db", "thesarium.db", "thesarium.db-wal", "zugaenge.tresor"]);
        assert_eq!(fs::read_to_string(new.join("thesarium.db")).unwrap(), "klarwert.db");
        // Ein zweiter Lauf findet nichts mehr.
        assert!(!move_app(&old, &new).unwrap());
    }

    #[test]
    fn ein_abgebrochener_umzug_geht_weiter() {
        let folder = TestFolder::new();
        let (old, new) = (folder.path().join("alt"), folder.path().join("neu"));
        write(old.join("klarwert.db"), "daten");
        write(old.join("laeuft.lock"), "");
        write(new.join("laeuft.lock"), "");
        write(new.join("klarwert.db-wal"), "letzte änderungen");
        move_app(&old, &new).unwrap();
        assert!(!exists(&old));
        assert_eq!(names(&new), ["laeuft.lock", "thesarium.db", "thesarium.db-wal"]);
    }

    #[test]
    fn neue_daten_werden_nie_ueberschrieben() {
        let folder = TestFolder::new();
        let (old, new) = (folder.path().join("alt"), folder.path().join("neu"));
        write(old.join("klarwert.db"), "alt");
        write(new.join("thesarium.db"), "neu");
        move_app(&old, &new).unwrap();
        assert_eq!(fs::read_to_string(old.join("klarwert.db")).unwrap(), "alt");
        assert_eq!(fs::read_to_string(new.join("thesarium.db")).unwrap(), "neu");
    }

    #[test]
    fn solange_die_alte_app_laeuft_bleibt_alles_liegen() {
        let folder = TestFolder::new();
        let (old, new) = (folder.path().join("alt"), folder.path().join("neu"));
        write(old.join("klarwert.db"), "daten");
        let running = instance::claim(&old);
        assert!(running.is_some() && move_app(&old, &new).is_err());
        assert!(old.join("klarwert.db").exists() && !exists(&new));
    }

    #[test]
    fn der_ordner_in_dokumente_zieht_um() {
        let folder = TestFolder::new();
        let (new, chosen) = (folder.path().join("Thesarium"), folder.path().join("Stick"));
        write(folder.path().join("Klarwert/Import/umsaetze.csv"), "a");
        write(folder.path().join("Klarwert/Backups/klarwert-2026-12-01T08-00-00-000Z.db"), "b");
        write(new.join("Import/neu.csv"), "c");
        write(chosen.join("klarwert-2026-12-01T08-00-00-000Z.db"), "d");
        write(chosen.join("klarwert-notizen.txt"), "e");
        move_documents(Some(&new), &[new.join("Backups"), chosen.clone(), folder.path().join("fehlt")]);
        assert!(!exists(&folder.path().join("Klarwert")));
        assert_eq!(names(&new.join("Import")), ["neu.csv", "umsaetze.csv"]);
        assert_eq!(names(&new.join("Backups")), ["thesarium-2026-12-01T08-00-00-000Z.db"]);
        assert_eq!(names(&chosen), ["klarwert-notizen.txt", "thesarium-2026-12-01T08-00-00-000Z.db"]);
    }

    #[tokio::test]
    async fn alles_bekommt_den_neuen_schluessel_und_der_code_bleibt() {
        let folder = TestFolder::new();
        let secret = Secret::random().unwrap();
        let old = secret.with_old_salt();
        assert!(old.code() == secret.code() && old.database_key() != secret.database_key());
        let (database, backup) = (folder.path().join(DATABASE), folder.path().join("thesarium-2026-12-01T08-00-00-000Z.db"));
        encrypted_database(&database, &old, "jetzt").await;
        encrypted_database(&backup, &old, "damals").await;
        write(folder.path().join("zugaenge.tresor"), &old.encrypt(r#"{"sync":"{}"}"#).unwrap());

        for _ in 0..2 {
            take_over(folder.path(), &secret, std::slice::from_ref(&backup)).await.unwrap();
            assert_eq!(value_of(&database, &secret).await, "jetzt");
            assert_eq!(value_of(&backup, &secret).await, "damals");
            assert!(secret.decrypt(&fs::read_to_string(folder.path().join("zugaenge.tresor")).unwrap()).is_some());
        }
    }

    #[tokio::test]
    async fn ein_abgebrochener_wechsel_des_codes_uebersteht_den_umzug() {
        let folder = TestFolder::new();
        let (before, after) = (Secret::random().unwrap(), Secret::random().unwrap());
        let database = folder.path().join(DATABASE);
        encrypted_database(&database, &after.with_old_salt(), "schon umgestellt").await;
        write(folder.path().join(CHANGE_FILE), &before.with_old_salt().encrypt(&after.code()).unwrap());
        take_over(folder.path(), &before, &[]).await.unwrap();
        assert_eq!(value_of(&database, &after).await, "schon umgestellt");
        let text = fs::read_to_string(folder.path().join(CHANGE_FILE)).unwrap();
        assert_eq!(before.decrypt(&text).as_deref(), Some(after.code().as_str()));
    }

    #[tokio::test]
    async fn fremde_daten_bleiben_unberuehrt() {
        let folder = TestFolder::new();
        let database = folder.path().join(DATABASE);
        let other = Secret::random().unwrap().with_old_salt();
        encrypted_database(&database, &other, "fremd").await;
        take_over(folder.path(), &Secret::random().unwrap(), &[]).await.unwrap();
        assert_eq!(value_of(&database, &other).await, "fremd");
    }
}
