//! Zugangsdaten zu Banken und Kursanbietern.
//!
//! Sie liegen in einer eigenen Datei, verschlüsselt mit einem Schlüssel aus demselben Geheimnis wie die
//! Datenbank. Ein App-Passwort schützt sie dadurch mit, und in Sicherungen stehen sie nicht.
//!
//! Die Oberfläche kann Zugangsdaten hineingeben, ändern und löschen, aber nicht wieder herausholen. Sie
//! erfährt nur, was hinterlegt ist. Benutzt werden sie allein in `auth.rs`.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::auth::{self, Access};
use crate::database_file::remove_if_present;
use crate::ensure_main_window;
use crate::fints;
use crate::keychain;
use crate::protection::{self, config_folder, write_private};
use crate::secret::Secret;

const FILE: &str = "zugaenge.tresor";
/// So beginnt der Name einer Datei, die sich nicht mehr lesen ließ.
const ASIDE: &str = "zugaenge-unlesbar-";
const SYNC: &str = "sync";
/// Zugang zum Kursanbieter Alpaca
const ALPACA: [&str; 2] = ["alpaca_api_key", "alpaca_api_secret"];
/// Einträge im Schlüsselbund aus früheren Versionen
pub(crate) const OLD_ENTRIES: [&str; 4] = [ALPACA[0], ALPACA[1], "sync-vault", "database-key"];

type Entries = BTreeMap<String, String>;

// Bewusst ohne `Debug`: So kann keine Ausgabe die Geheimnisse verraten.

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnableBanking {
    pub app_id: String,
    pub private_key_pem: String,
    pub redirect_url: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Comdirect {
    pub client_id: String,
    pub client_secret: String,
    pub username: String,
}

pub struct Alpaca {
    pub key: String,
    pub secret: String,
}

/// Zugänge zu Banken, so wie sie seit 0.2 als JSON unter `SYNC` liegen.
#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Banks {
    #[serde(skip_serializing_if = "Option::is_none")]
    enable_banking: Option<EnableBanking>,
    #[serde(skip_serializing_if = "Option::is_none")]
    comdirect: Option<Comdirect>,
    /// Enable Banking: Kennung der Freigabe je Verbindung. Ohne den Schlüssel ist sie nutzlos.
    sessions: BTreeMap<String, String>,
    /// FinTS: Zugang je Verbindung, ohne PIN
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    fints: BTreeMap<String, fints::Access>,
}

/// Liest, ändert und schreibt immer nur einer.
static TURN: Mutex<()> = Mutex::new(());

/// `None`: Die Datei ist da, aber beschädigt oder mit einem anderen Schlüssel geschrieben. Dann hilft nur neu anmelden.
fn load(path: &Path, secret: &Secret) -> Result<Option<Entries>, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(String::from_utf8(bytes).ok().and_then(|text| secret.decrypt(&text)).and_then(|json| serde_json::from_str(&json).ok())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Some(Entries::new())),
        Err(e) => Err(e.to_string()),
    }
}

/// Eine unlesbare Datei weicht neuen Zugängen, verschwindet aber nicht. Vielleicht taucht ihr Schlüssel wieder auf.
fn set_aside(path: &Path) -> Result<Entries, String> {
    let seconds = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    fs::rename(path, path.with_file_name(format!("{ASIDE}{seconds}.tresor"))).map_err(|e| e.to_string())?;
    Ok(Entries::new())
}

fn remove_set_aside(folder: &Path) -> Result<(), String> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Ok(());
    };
    entries.flatten().filter(|e| e.file_name().to_string_lossy().starts_with(ASIDE)).try_for_each(|e| remove_if_present(&e.path()))
}

fn store(path: &Path, secret: &Secret, entries: &Entries) -> Result<(), String> {
    if entries.is_empty() {
        return remove_if_present(path);
    }
    write_private(path, &secret.encrypt(&serde_json::to_string(entries).map_err(|e| e.to_string())?)?)
}

fn change(path: &Path, secret: &Secret, change: impl FnOnce(&mut Entries)) -> Result<(), String> {
    let _turn = TURN.lock().map_err(|e| e.to_string())?;
    let mut entries = match load(path, secret)? {
        Some(entries) => entries,
        None => {
            // Mitten im Wechsel des Codes gehört die Datei noch zum alten. Der nächste Start stellt sie um.
            path.parent().map_or(Ok(()), protection::no_open_change)?;
            set_aside(path)?
        }
    };
    change(&mut entries);
    store(path, secret, &entries)
}

/// Gehört zum Erneuern des Wiederherstellungscodes und lässt sich gefahrlos wiederholen.
pub fn change_key(folder: &Path, old: &Secret, new: &Secret) -> Result<(), String> {
    let _turn = TURN.lock().map_err(|e| e.to_string())?;
    let path = folder.join(FILE);
    if load(&path, new)?.is_some() {
        return Ok(());
    }
    load(&path, old)?.map_or(Ok(()), |entries| store(&path, new, &entries))
}

fn banks(entries: &Entries) -> Banks {
    entries.get(SYNC).and_then(|json| serde_json::from_str(json).ok()).unwrap_or_default()
}

fn change_banks(path: &Path, secret: &Secret, change_one: impl FnOnce(&mut Banks)) -> Result<(), String> {
    change(path, secret, |entries| {
        let mut banks = banks(entries);
        change_one(&mut banks);
        if let Ok(json) = serde_json::to_string(&banks) {
            entries.insert(SYNC.to_string(), json);
        }
    })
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

fn entries(webview: &tauri::Webview) -> Result<Entries, String> {
    load(&path(webview)?, &secret(webview)?)?.ok_or_else(|| "vault_unreadable".to_string())
}

/// Gespeicherte Zugangsdaten für `auth.rs`
pub struct Stored<'a>(pub &'a tauri::Webview);

impl Access for Stored<'_> {
    fn enable_banking(&self) -> Result<Option<EnableBanking>, String> {
        Ok(banks(&entries(self.0)?).enable_banking)
    }
    fn comdirect(&self) -> Result<Option<Comdirect>, String> {
        Ok(banks(&entries(self.0)?).comdirect)
    }
    fn alpaca(&self) -> Result<Option<Alpaca>, String> {
        Ok(alpaca(&mut entries(self.0)?))
    }
}

fn alpaca(entries: &mut Entries) -> Option<Alpaca> {
    Some(Alpaca { key: entries.remove(ALPACA[0])?, secret: entries.remove(ALPACA[1])? })
}

/// Was hinterlegt ist, ohne die Geheimnisse selbst
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    enable_banking: Option<EnableBankingInfo>,
    comdirect: Option<ComdirectInfo>,
    sessions: BTreeMap<String, String>,
    alpaca: bool,
    /// Es gibt Zugänge, aber sie lassen sich nicht mehr lesen.
    unreadable: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct EnableBankingInfo {
    app_id: String,
    redirect_url: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ComdirectInfo {
    /// Die letzten drei Stellen der Zugangsnummer, damit man seinen Zugang wiedererkennt
    username_end: String,
}

fn overview(entries: Option<&Entries>) -> Overview {
    let unreadable = entries.is_none();
    let none = Entries::new();
    let entries = entries.unwrap_or(&none);
    let banks = banks(entries);
    Overview {
        enable_banking: banks.enable_banking.map(|e| EnableBankingInfo { app_id: e.app_id, redirect_url: e.redirect_url }),
        comdirect: banks.comdirect.map(|c| {
            let skip = c.username.chars().count().saturating_sub(3);
            ComdirectInfo { username_end: c.username.chars().skip(skip).collect() }
        }),
        sessions: banks.sessions,
        alpaca: ALPACA.iter().all(|name| entries.contains_key(*name)),
        unreadable,
    }
}

#[tauri::command(async)]
pub fn vault_overview(webview: tauri::Webview) -> Result<Overview, String> {
    let (path, secret) = (path(&webview)?, secret(&webview)?);
    let mut entries = load(&path, &secret)?;
    // Bis 0.1 lag der Zugang zu Alpaca im Schlüsselbund. macOS würde beim Umziehen nach dem Mac-Passwort
    // fragen, dort gibt man ihn neu ein.
    if !cfg!(target_os = "macos") && entries.as_ref().is_some_and(|e| !e.contains_key(ALPACA[0])) {
        let old = ALPACA.map(|name| keychain::read(name).ok().flatten());
        if let [Some(key), Some(value)] = old {
            change(&path, &secret, |e| e.extend([(ALPACA[0].to_string(), key), (ALPACA[1].to_string(), value)]))?;
            delete_old_entries()?;
            entries = load(&path, &secret)?;
        }
    }
    Ok(overview(entries.as_ref()))
}

/// Ohne Wert verschwindet der Zugang.
#[tauri::command(async)]
pub fn vault_set_enable_banking(webview: tauri::Webview, access: Option<EnableBanking>) -> Result<(), String> {
    change_banks(&path(&webview)?, &secret(&webview)?, |banks| banks.enable_banking = access)
}

#[tauri::command(async)]
pub fn vault_set_comdirect(webview: tauri::Webview, access: Option<Comdirect>) -> Result<(), String> {
    change_banks(&path(&webview)?, &secret(&webview)?, |banks| banks.comdirect = access)
}

#[tauri::command(async)]
pub fn vault_set_session(webview: tauri::Webview, connection: String, session: Option<String>) -> Result<(), String> {
    change_banks(&path(&webview)?, &secret(&webview)?, |banks| match session {
        Some(session) => drop(banks.sessions.insert(connection, session)),
        None => drop(banks.sessions.remove(&connection)),
    })
}

pub fn fints_access(webview: &tauri::Webview, connection: &str) -> Result<Option<fints::Access>, String> {
    Ok(banks(&entries(webview)?).fints.remove(connection))
}

pub fn set_fints_access(webview: &tauri::Webview, connection: String, access: Option<fints::Access>) -> Result<(), String> {
    change_banks(&path(webview)?, &secret(webview)?, |banks| match access {
        Some(access) => drop(banks.fints.insert(connection, access)),
        None => drop(banks.fints.remove(&connection)),
    })
}

/// Der Zugang zum Kursanbieter bleibt. Ist Thesarium gesperrt, geht nur alles zusammen.
#[tauri::command(async)]
pub fn vault_delete(webview: tauri::Webview) -> Result<(), String> {
    auth::forget(None);
    fints::forget_all();
    match secret(&webview) {
        Ok(secret) => forget_banks(&folder(&webview)?, &secret),
        Err(_) => delete_file(&folder(&webview)?),
    }
}

/// Wer Zugänge löscht, meint auch die unlesbaren.
fn forget_banks(folder: &Path, secret: &Secret) -> Result<(), String> {
    let path = folder.join(FILE);
    if load(&path, secret)?.is_none() {
        return delete_file(folder);
    }
    change(&path, secret, |entries| drop(entries.remove(SYNC)))?;
    remove_set_aside(folder)
}

pub fn delete_file(folder: &Path) -> Result<(), String> {
    let _turn = TURN.lock().map_err(|e| e.to_string())?;
    remove_if_present(&folder.join(FILE))?;
    remove_set_aside(folder)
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
        assert_eq!(load(&path, &secret).unwrap().unwrap().get(SYNC).map(String::as_str), Some("sehr geheim"));
        assert!(load(&path, &Secret::random().unwrap()).unwrap().is_none());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }

        change(&path, &secret, Entries::clear).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn die_uebersicht_verraet_keine_geheimnisse() {
        let folder = TestFolder::new();
        let path = folder.path().join(FILE);
        let secret = Secret::random().unwrap();
        // So lag es in 0.2.1 auf der Platte.
        let old = r#"{"sessions":{"4":"freigabe"},"enableBanking":{"appId":"app","privateKeyPem":"PEM-GEHEIM","redirectUrl":"https://localhost"},"comdirect":{"clientId":"ID-GEHEIM","clientSecret":"SECRET-GEHEIM","username":"12345678"}}"#;
        change(&path, &secret, |e| drop(e.insert(SYNC.to_string(), old.to_string()))).unwrap();
        change_banks(&path, &secret, |b| drop(b.sessions.remove("4"))).unwrap();

        let entries = load(&path, &secret).unwrap().unwrap();
        let text = serde_json::to_string(&overview(Some(&entries))).unwrap();
        assert_eq!(
            text,
            r#"{"enableBanking":{"appId":"app","redirectUrl":"https://localhost"},"comdirect":{"usernameEnd":"678"},"sessions":{},"alpaca":false,"unreadable":false}"#
        );
        assert_eq!(banks(&entries).enable_banking.unwrap().private_key_pem, "PEM-GEHEIM");
    }

    #[test]
    fn eine_unlesbare_datei_wird_nie_ueberschrieben() {
        let folder = TestFolder::new();
        let path = folder.path().join(FILE);
        let (old, own) = (Secret::random().unwrap(), Secret::random().unwrap());
        change(&path, &old, |e| drop(e.insert(SYNC.to_string(), "alt".to_string()))).unwrap();
        let before = fs::read(&path).unwrap();
        assert!(overview(load(&path, &own).unwrap().as_ref()).unreadable);
        assert_eq!(fs::read(&path).unwrap(), before);

        change(&path, &own, |e| drop(e.insert(SYNC.to_string(), "neu".to_string()))).unwrap();
        assert_eq!(load(&path, &own).unwrap().unwrap()[SYNC], "neu");
        let aside = |folder: &Path| {
            fs::read_dir(folder).unwrap().flatten().map(|e| e.path()).find(|p| p.file_name().unwrap().to_string_lossy().starts_with(ASIDE))
        };
        let kept = aside(folder.path()).unwrap();
        assert_eq!(fs::read(&kept).unwrap(), before);
        assert_eq!(load(&kept, &old).unwrap().unwrap()[SYNC], "alt");

        // Auch was gar kein Text ist, bleibt erhalten. Erst „Zugangsdaten entfernen“ räumt alles weg.
        fs::write(&path, [0xff, 0x00, 0xfe]).unwrap();
        assert!(load(&path, &own).unwrap().is_none());
        forget_banks(folder.path(), &own).unwrap();
        assert!(!path.exists() && aside(folder.path()).is_none());
    }

    #[test]
    fn zugaenge_ziehen_auf_den_neuen_schluessel_um() {
        let folder = TestFolder::new();
        let path = folder.path().join(FILE);
        let (old, new) = (Secret::random().unwrap(), Secret::random().unwrap());
        change_key(folder.path(), &old, &new).unwrap();
        assert!(!path.exists());
        change(&path, &old, |e| drop(e.insert(SYNC.to_string(), "zugang".to_string()))).unwrap();
        for _ in 0..2 {
            change_key(folder.path(), &old, &new).unwrap();
            assert!(load(&path, &old).unwrap().is_none());
            assert_eq!(load(&path, &new).unwrap().unwrap()[SYNC], "zugang");
        }
    }

    /// Dann gehört die Datei noch zum alten Code. Beiseite gelegt fände sie der nächste Start nicht mehr.
    #[test]
    fn mitten_im_wechsel_weicht_die_datei_keiner_neuen() {
        let folder = TestFolder::new();
        let path = folder.path().join(FILE);
        let (old, new) = (Secret::random().unwrap(), Secret::random().unwrap());
        change(&path, &old, |e| drop(e.insert(SYNC.to_string(), "zugang".to_string()))).unwrap();
        fs::write(folder.path().join("codewechsel.tresor"), "").unwrap();
        assert!(change(&path, &new, Entries::clear).is_err());
        assert_eq!(load(&path, &old).unwrap().unwrap()[SYNC], "zugang");
    }
}
