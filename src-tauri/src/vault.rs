//! Zugangsdaten zu Banken und Kursanbietern.
//!
//! Sie liegen in einer eigenen Datei, verschlüsselt mit einem Schlüssel aus demselben Geheimnis wie die
//! Datenbank. Ein App-Passwort schützt sie dadurch mit, und in Sicherungen stehen sie nicht.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::Manager;

use crate::database_file::remove_if_present;
use crate::ensure_main_window;
use crate::keychain;
use crate::protection::{self, config_folder, write_private};
use crate::secret::Secret;

const FILE: &str = "zugaenge.tresor";
const SYNC: &str = "sync";
/// Zugang zum Kursanbieter Alpaca
const ALPACA: [&str; 2] = ["alpaca_api_key", "alpaca_api_secret"];
/// Einträge im Schlüsselbund aus früheren Versionen
const OLD_ENTRIES: [&str; 4] = [ALPACA[0], ALPACA[1], "sync-vault", "database-key"];

type Entries = BTreeMap<String, String>;

/// Liest, ändert und schreibt immer nur einer.
static TURN: Mutex<()> = Mutex::new(());

fn load(path: &Path, secret: &Secret) -> Result<Entries, String> {
    match fs::read_to_string(path) {
        // Mit einem anderen Schlüssel sind die Zugänge verloren. Dann hilft nur neu anmelden.
        Ok(text) => Ok(secret.decrypt(&text).and_then(|json| serde_json::from_str(&json).ok()).unwrap_or_default()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Entries::new()),
        Err(e) => Err(e.to_string()),
    }
}

fn store(path: &Path, secret: &Secret, entries: &Entries) -> Result<(), String> {
    if entries.is_empty() {
        return remove_if_present(path);
    }
    write_private(path, &secret.encrypt(&serde_json::to_string(entries).map_err(|e| e.to_string())?)?)
}

fn change(path: &Path, secret: &Secret, change: impl FnOnce(&mut Entries)) -> Result<(), String> {
    let _turn = TURN.lock().map_err(|e| e.to_string())?;
    let mut entries = load(path, secret)?;
    change(&mut entries);
    store(path, secret, &entries)
}

fn folder(webview: &tauri::Webview) -> Result<PathBuf, String> {
    ensure_main_window(webview)?;
    config_folder(webview.app_handle())
}

fn path(webview: &tauri::Webview) -> Result<PathBuf, String> {
    Ok(folder(webview)?.join(FILE))
}

/// Mit App-Sperre bleiben auch die Zugangsdaten zu.
fn secret(webview: &tauri::Webview) -> Result<Secret, String> {
    protection::required(webview.app_handle())
}

#[tauri::command(async)]
pub fn vault_get(webview: tauri::Webview) -> Result<Option<String>, String> {
    Ok(load(&path(&webview)?, &secret(&webview)?)?.remove(SYNC))
}

#[tauri::command(async)]
pub fn vault_set(webview: tauri::Webview, value: String) -> Result<(), String> {
    change(&path(&webview)?, &secret(&webview)?, |entries| {
        entries.insert(SYNC.to_string(), value);
    })
}

/// Der Zugang zum Kursanbieter bleibt. Ist Klarwert gesperrt, geht nur alles zusammen.
#[tauri::command(async)]
pub fn vault_delete(webview: tauri::Webview) -> Result<(), String> {
    match secret(&webview) {
        Ok(secret) => change(&path(&webview)?, &secret, |entries| {
            entries.remove(SYNC);
        }),
        Err(_) => delete_file(&folder(&webview)?),
    }
}

pub fn delete_file(folder: &Path) -> Result<(), String> {
    let _turn = TURN.lock().map_err(|e| e.to_string())?;
    remove_if_present(&folder.join(FILE))
}

/// Reste früherer Versionen im Schlüsselbund. Die Datei selbst verschwindet mit dem Ordner der App.
pub fn delete_old_entries() -> Result<(), String> {
    OLD_ENTRIES.iter().try_for_each(|name| keychain::remove(name))
}

/// Leere Werte entfernen den Zugang.
#[tauri::command(async)]
pub fn set_api_credential(webview: tauri::Webview, key: String, secret: String) -> Result<(), String> {
    let (path, own) = (path(&webview)?, self::secret(&webview)?);
    change(&path, &own, |entries| {
        for (name, value) in ALPACA.iter().zip([key, secret]) {
            if value.is_empty() {
                entries.remove(*name);
            } else {
                entries.insert((*name).to_string(), value);
            }
        }
    })
}

#[tauri::command(async)]
pub fn get_api_credential(webview: tauri::Webview) -> Result<(String, String), String> {
    let (path, secret) = (path(&webview)?, secret(&webview)?);
    let mut entries = load(&path, &secret)?;
    // Bis 0.1 lag der Zugang im Schlüsselbund. macOS würde beim Umziehen nach dem Mac-Passwort fragen,
    // dort gibt man ihn neu ein.
    if !cfg!(target_os = "macos") && !entries.contains_key(ALPACA[0]) {
        let old = ALPACA.map(|name| keychain::read(name).ok().flatten());
        if let [Some(key), Some(value)] = old {
            change(&path, &secret, |e| e.extend([(ALPACA[0].to_string(), key), (ALPACA[1].to_string(), value)]))?;
            delete_old_entries()?;
            entries = load(&path, &secret)?;
        }
    }
    let mut take = |name: &str| entries.remove(name).unwrap_or_default();
    Ok((take(ALPACA[0]), take(ALPACA[1])))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_folder::TestFolder;

    #[test]
    fn zugaenge_stehen_nie_offen_auf_der_platte() {
        let folder = TestFolder::new();
        let path = folder.path().join(FILE);
        let secret = Secret::random().unwrap();
        change(&path, &secret, |e| drop(e.insert(SYNC.to_string(), "sehr geheim".to_string()))).unwrap();
        change(&path, &secret, |e| drop(e.insert(ALPACA[0].to_string(), "schlüssel".to_string()))).unwrap();

        assert!(!fs::read_to_string(&path).unwrap().contains("geheim"));
        assert_eq!(load(&path, &secret).unwrap().get(SYNC).map(String::as_str), Some("sehr geheim"));
        assert!(load(&path, &Secret::random().unwrap()).unwrap().is_empty());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }

        change(&path, &secret, Entries::clear).unwrap();
        assert!(!path.exists());
    }
}
