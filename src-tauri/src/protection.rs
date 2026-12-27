//! Entscheidet, woher der Schlüssel der Datenbank kommt.
//!
//! - Normalfall: Das Geheimnis liegt im Schlüsselbund des Systems. Der Nutzer merkt nichts davon.
//! - Mit App-Passwort: Es liegt nur noch mit diesem Passwort verpackt in `schutz.json`.
//! - Ohne Schlüsselbund (manche Linux-Systeme): Es liegt offen in `schutz.json`, lesbar nur für den
//!   eigenen Benutzer. Das schützt Kopien und Sicherungen, nicht den Rechner selbst.
//!
//! In allen Fällen hilft der Wiederherstellungscode, wenn der übliche Weg versperrt ist.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_sql::DatabaseKey;

use crate::auth;
use crate::backups;
use crate::database_file::{self, encrypt_in_place, is_readable, kind, opens, restrict_access, Kind, DATABASE};
use crate::ensure_main_window;
use crate::fints;
use crate::keychain;
use crate::removal;
use crate::secret::{Sealed, Secret};
use crate::umzug;
use crate::vault;

const FILE: &str = "schutz.json";
/// Solange der Wiederherstellungscode wechselt, steht hier das neue Geheimnis, lesbar nur mit dem alten.
pub(crate) const CHANGE_FILE: &str = "codewechsel.tresor";
const CHANGE_OPEN: &str = "Der letzte Wechsel des Wiederherstellungscodes ist noch nicht fertig. Starte Thesarium neu.";
pub const KEYCHAIN_NAME: &str = "recovery-code";
/// So lange darf das Öffnen einer Sicherung dauern.
const BACKUP_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Default)]
pub struct Unlocked {
    /// Das Geheimnis, solange Thesarium entsperrt ist
    secret: Mutex<Option<Secret>>,
    /// Lässt immer nur einen Vorgang an Schlüssel und Datei. Zwei gleichzeitige erste Starts legten sonst
    /// zwei Schlüssel an.
    pub turn: tauri::async_runtime::Mutex<()>,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "art", rename_all = "lowercase")]
enum Stored {
    Password(Sealed),
    File { code: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Place {
    Keychain,
    Password,
    File,
}

enum Prepared {
    Ready(Secret),
    Locked,
    /// Verschlüsselte Daten, aber kein Schlüssel auf diesem Gerät
    NeedsCode,
    /// Es gibt einen Schlüssel, aber die Datenbank lässt sich damit nicht lesen: Sie ist beschädigt
    /// oder stammt von einem anderen Gerät. Sicherungen lassen sich trotzdem zurückholen.
    Unreadable(Secret, Option<String>),
    /// Der Schlüsselbund ist gesperrt oder der Zugriff wurde abgelehnt.
    NoKeychain(String),
}

#[derive(Serialize)]
pub struct Status {
    state: &'static str,
    place: Place,
    detail: Option<String>,
    /// Kennung des Schlüssels, solange Thesarium entsperrt ist
    key_id: Option<String>,
}

/// Der Schlüsselbund, austauschbar für Tests.
pub trait Store: Sync {
    fn read(&self) -> Result<Option<String>, String>;
    fn write(&self, code: &str) -> Result<(), String>;
    fn remove(&self) -> Result<(), String>;
}

pub struct Keychain;

impl Store for Keychain {
    fn read(&self) -> Result<Option<String>, String> {
        match keychain::read(KEYCHAIN_NAME)? {
            Some(code) => Ok(Some(code)),
            None => umzug::take_key(KEYCHAIN_NAME),
        }
    }
    fn write(&self, code: &str) -> Result<(), String> {
        keychain::write(KEYCHAIN_NAME, code)
    }
    fn remove(&self) -> Result<(), String> {
        keychain::remove(KEYCHAIN_NAME)
    }
}

fn read_stored(folder: &Path) -> Result<Option<Stored>, String> {
    match fs::read_to_string(folder.join(FILE)) {
        Ok(text) => serde_json::from_str(&text).map(Some).map_err(|e| format!("{FILE} ist beschädigt: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn write_stored(folder: &Path, stored: &Stored) -> Result<(), String> {
    write_private(&folder.join(FILE), &serde_json::to_string(stored).map_err(|e| e.to_string())?)
}

/// Ersetzt eine Datei in einem Zug. Lesen darf sie nur der eigene Benutzer.
pub fn write_private(path: &Path, text: &str) -> Result<(), String> {
    let temporary = path.with_extension("neu");
    // Rechte vor dem Inhalt setzen, sonst wäre er einen Moment lang für andere lesbar.
    fs::write(&temporary, "").map_err(|e| e.to_string())?;
    restrict_access(&temporary);
    fs::write(&temporary, text).map_err(|e| e.to_string())?;
    database_file::flush(&temporary).map_err(|e| e.to_string())?;
    fs::rename(&temporary, path).map_err(|e| e.to_string())
}

/// Erst schreiben, dann zurücklesen. Manche Linux-Systeme nehmen den Eintrag an und vergessen ihn.
fn keep_in_keychain(store: &dyn Store, secret: &Secret) -> bool {
    let code = secret.code();
    store.write(&code).is_ok() && store.read().is_ok_and(|read| read.as_deref() == Some(code.as_str()))
}

/// Legt das Geheimnis ohne Passwort ab: im Schlüsselbund, sonst in der Datei.
fn keep(folder: &Path, store: &dyn Store, secret: &Secret) -> Result<Place, String> {
    if keep_in_keychain(store, secret) {
        database_file::remove_if_present(&folder.join(FILE))?;
        return Ok(Place::Keychain);
    }
    write_stored(folder, &Stored::File { code: secret.code() })?;
    Ok(Place::File)
}

/// Solange ein Wechsel offen ist, muss am üblichen Ort das alte Geheimnis bleiben. Nur damit kommt der nächste Start ans neue.
pub fn no_open_change(folder: &Path) -> Result<(), String> {
    if folder.join(CHANGE_FILE).exists() { Err(CHANGE_OPEN.to_string()) } else { Ok(()) }
}

fn place(folder: &Path) -> Place {
    match read_stored(folder) {
        Ok(Some(Stored::File { .. })) => Place::File,
        Ok(None) => Place::Keychain,
        // Eine beschädigte Datei gab es nur, wenn ein Passwort oder die Datei selbst im Spiel war.
        Ok(Some(Stored::Password(_))) | Err(_) => Place::Password,
    }
}

/// Liegt der Schlüssel zu vorhandenen Daten im Schlüsselbund?
pub fn key_in_keychain(folder: &Path) -> bool {
    folder.join(DATABASE).exists() && place(folder) == Place::Keychain
}

async fn prepare(folder: &Path, store: &dyn Store, backups: &[PathBuf]) -> Result<Prepared, String> {
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    restrict_access(folder);
    let database = folder.join(DATABASE);
    let found = kind(&database)?;

    let secret = match read_stored(folder) {
        Err(_) => return Ok(Prepared::NeedsCode),
        Ok(Some(Stored::Password(_))) => return Ok(Prepared::Locked),
        Ok(Some(Stored::File { code })) => {
            let Some(secret) = Secret::from_code(&code) else {
                return Ok(Prepared::NeedsCode);
            };
            // Inzwischen kann es einen Schlüsselbund geben.
            keep(folder, store, &secret)?;
            secret
        }
        Ok(None) => match store.read() {
            Ok(Some(code)) => match Secret::from_code(&code) {
                Some(secret) => secret,
                None if found == Kind::Encrypted => return Ok(Prepared::NeedsCode),
                None => create(folder, store)?,
            },
            Ok(None) if found == Kind::Encrypted => return Ok(Prepared::NeedsCode),
            Err(e) if found == Kind::Encrypted => return Ok(Prepared::NoKeychain(e)),
            Ok(None) | Err(_) => create(folder, store)?,
        },
    };
    let secret = finish_change(folder, store, secret, None, backups).await?;
    open_or_encrypt(&database, found, secret).await
}

fn create(folder: &Path, store: &dyn Store) -> Result<Secret, String> {
    let secret = Secret::random()?;
    keep(folder, store, &secret)?;
    Ok(secret)
}

async fn open_or_encrypt(database: &Path, found: Kind, secret: Secret) -> Result<Prepared, String> {
    match found {
        Kind::Missing => {}
        // Daten aus einer Version vor 0.2. Bei einem Fehler bleiben sie, wie sie sind.
        Kind::Plain => {
            if let Err(e) = encrypt_in_place(database, None, &secret).await {
                return Ok(Prepared::Unreadable(secret, Some(e)));
            }
        }
        Kind::Encrypted if opens(database, &secret).await => {}
        Kind::Encrypted => return Ok(Prepared::Unreadable(secret, None)),
    }
    Ok(Prepared::Ready(secret))
}

fn unlock_with_password(folder: &Path, password: &str) -> Result<Option<Secret>, String> {
    match read_stored(folder)? {
        Some(Stored::Password(sealed)) => Ok(Secret::unseal(&sealed, password)),
        _ => Err("Es ist kein Passwort festgelegt".to_string()),
    }
}

/// Der Code ersetzt ein vergessenes Passwort: Danach gilt wieder der Schlüsselbund.
async fn unlock_with_code(folder: &Path, store: &dyn Store, code: &str, backups: &[PathBuf]) -> Result<Option<Secret>, String> {
    let Some(secret) = Secret::from_code(code) else {
        return Ok(None);
    };
    let secret = finish_change(folder, store, secret, None, backups).await?;
    let database = folder.join(DATABASE);
    let found = kind(&database)?;
    match open_or_encrypt(&database, found, secret).await? {
        Prepared::Ready(secret) => {
            if no_open_change(folder).is_ok() {
                keep(folder, store, &secret)?;
            }
            Ok(Some(secret))
        }
        _ => Ok(None),
    }
}

/// Letzter Ausweg ohne Schlüssel und Sicherung. Die alte Datei bleibt liegen, falls der Code später
/// doch noch auftaucht.
fn start_over(folder: &Path, store: &dyn Store) -> Result<Secret, String> {
    let seconds = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let database = folder.join(DATABASE);
    if kind(&database)? != Kind::Missing {
        fs::rename(&database, folder.join(format!("thesarium-unlesbar-{seconds}.db"))).map_err(|e| e.to_string())?;
    }
    database_file::remove_side_files(&database)?;
    database_file::remove_if_present(&folder.join(FILE))?;
    database_file::remove_if_present(&folder.join(CHANGE_FILE))?;
    // Mit dem neuen Schlüssel wären die alten Zugänge ohnehin unlesbar.
    vault::delete_file(folder)?;
    create(folder, store)
}

/// Erst liegt das Geheimnis am neuen Ort, dann verschwindet es am alten.
fn change_password(folder: &Path, store: &dyn Store, secret: &Secret, password: Option<&str>) -> Result<Place, String> {
    no_open_change(folder)?;
    let Some(password) = password else {
        return keep(folder, store, secret);
    };
    let before = place(folder);
    write_stored(folder, &Stored::Password(secret.seal(password)?))?;
    if before == Place::Keychain {
        if let Err(e) = store.remove() {
            // Läge der Schlüssel dort weiter offen, wäre der Schutz nur vorgetäuscht.
            keep(folder, store, secret)?;
            return Err(e);
        }
    }
    Ok(Place::Password)
}

/// Verschlüsselt die Sicherungen neu und liefert, wie viele beim alten Schlüssel geblieben sind.
pub(crate) async fn change_backups(backups: &[PathBuf], old: &Secret, new: &Secret) -> usize {
    let mut left = 0;
    // Muss eine Cloud die Dateien erst holen, wartet Thesarium nicht bei jeder einzelnen.
    let mut unreachable: Option<&Path> = None;
    for backup in backups {
        if unreachable.is_some() && backup.parent() == unreachable {
            left += 1;
            continue;
        }
        match tokio::time::timeout(BACKUP_TIMEOUT, opens(backup, old)).await {
            Err(_) => {
                unreachable = backup.parent();
                left += 1;
            }
            // Entweder schon umgestellt, unverschlüsselt oder von einem anderen Gerät. Oder sie lässt sich hier nur lesen, nicht ändern.
            Ok(false) => {
                if kind(backup).is_err() || is_readable(backup, old).await {
                    left += 1;
                }
            }
            Ok(true) => {
                if let Err(e) = encrypt_in_place(backup, Some(old), new).await {
                    eprintln!("Sicherung nicht umgestellt: {e}");
                    left += 1;
                }
            }
        }
    }
    left
}

/// Stellt alles von `old` auf `new` um. Jeder Schritt lässt sich gefahrlos wiederholen. Ein Fehler heißt: Die Datenbank
/// gehört noch zum alten Geheimnis. Ist sie umgestellt, gibt es kein Zurück mehr, dann läuft der Rest durch.
async fn change_everything(
    folder: &Path,
    store: &dyn Store,
    (old, new): (&Secret, &Secret),
    password: Option<&str>,
    backups: &[PathBuf],
) -> Result<usize, String> {
    let database = folder.join(DATABASE);
    if kind(&database)? != Kind::Missing && !opens(&database, new).await {
        let changed = encrypt_in_place(&database, Some(old), new).await;
        if !opens(&database, new).await {
            return Err(changed.err().unwrap_or_else(|| "Die Datenbank ließ sich nicht neu verschlüsseln".to_string()));
        }
    }
    let vault = vault::change_key(folder, old, new);
    let left = change_backups(backups, old, new).await;
    // Erst wenn auch die Zugangsdaten umgestellt sind, darf das alte Geheimnis weg. Klappt etwas davon nicht, bleiben
    // beide liegen, und der nächste Start holt es nach.
    let finished = vault
        .and_then(|()| match password {
            Some(password) => new.seal(password).and_then(|sealed| write_stored(folder, &Stored::Password(sealed))),
            None => keep(folder, store, new).map(|_| ()),
        })
        .and_then(|()| database_file::remove_if_present(&folder.join(CHANGE_FILE)));
    if let Err(e) = finished {
        eprintln!("Der Wechsel ist noch nicht fertig: {e}");
    }
    Ok(left)
}

/// Nach einem Fehler. Das neue Geheimnis verschwindet nur, wenn die Datenbank nachweislich noch zum alten gehört. Lässt sie
/// sich gerade gar nicht lesen, kann sie schon umgestellt sein.
async fn give_up_change(folder: &Path, old: &Secret) -> Result<bool, String> {
    let unchanged = opens(&folder.join(DATABASE), old).await;
    if unchanged {
        database_file::remove_if_present(&folder.join(CHANGE_FILE))?;
    }
    Ok(unchanged)
}

/// Ein neuer Wiederherstellungscode. Der alte öffnet danach weder Datenbank noch Zugangsdaten noch die erreichbaren Sicherungen.
///
/// Damit bei einem Stromausfall mittendrin nichts verloren geht, liegt das neue Geheimnis zuerst verschlüsselt bereit.
/// Am üblichen Ort steht bis zum Schluss das alte, und damit kommt der nächste Start immer weiter (`finish_change`).
async fn change_secret(
    folder: &Path,
    store: &dyn Store,
    old: &Secret,
    password: Option<&str>,
    backups: &[PathBuf],
) -> Result<(Secret, usize), String> {
    no_open_change(folder)?;
    let new = Secret::random()?;
    write_private(&folder.join(CHANGE_FILE), &old.encrypt(&new.code())?)?;
    match change_everything(folder, store, (old, &new), password, backups).await {
        Ok(left) => Ok((new, left)),
        Err(e) => {
            give_up_change(folder, old).await?;
            Err(e)
        }
    }
}

/// Holt den Umzug vom alten Namen nach, bringt einen unterbrochenen Wechsel zu Ende und liefert das Geheimnis, das danach gilt.
async fn finish_change(folder: &Path, store: &dyn Store, secret: Secret, password: Option<&str>, backups: &[PathBuf]) -> Result<Secret, String> {
    umzug::take_over(folder, &secret, backups).await?;
    let path = folder.join(CHANGE_FILE);
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(secret),
        Err(e) => return Err(e.to_string()),
    };
    if let Some(new) = secret.decrypt(&text).and_then(|code| Secret::from_code(&code)) {
        return match change_everything(folder, store, (&secret, &new), password, backups).await {
            Ok(_) => Ok(new),
            Err(e) => {
                eprintln!("Der Wechsel ist noch nicht fertig: {e}");
                // Mit dem Geheimnis, das hier herauskommt, holt der Nutzer notfalls eine Sicherung zurück.
                let converted = !give_up_change(folder, &secret).await? && backups::any_opens(backups, &new).await;
                Ok(if converted { new } else { secret })
            }
        };
    }
    // Entweder ist der Wechsel fertig, oder jemand hat einen falschen Code eingegeben. Nur im ersten Fall darf die Datei weg.
    if opens(&folder.join(DATABASE), &secret).await {
        database_file::remove_if_present(&path)?;
    }
    Ok(secret)
}

/// Sicherungen aus Versionen vor 0.2 sind noch lesbar für jeden. Klappt das Verschlüsseln nicht,
/// bleiben sie, wie sie sind, und der nächste Start versucht es wieder.
async fn encrypt_old_backups(folders: Vec<PathBuf>, secret: Secret) {
    for backup in backups::list(&folders) {
        if kind(&backup) == Ok(Kind::Plain) {
            if let Err(e) = encrypt_in_place(&backup, None, &secret).await {
                eprintln!("Sicherung nicht verschlüsselt: {e}");
            }
        }
    }
}

// --- Befehle für die Oberfläche -----------------------------------------------------

pub fn config_folder(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

fn current(app: &AppHandle) -> Result<Option<Secret>, String> {
    app.state::<Unlocked>().secret.lock().map(|s| s.clone()).map_err(|e| e.to_string())
}

pub fn required(app: &AppHandle) -> Result<Secret, String> {
    current(app)?.ok_or_else(|| "Thesarium ist gesperrt".to_string())
}

fn set_current(app: &AppHandle, secret: Option<Secret>) -> Result<(), String> {
    *app.state::<DatabaseKey>().0.lock().map_err(|e| e.to_string())? = secret.as_ref().map(Secret::database_key);
    *app.state::<Unlocked>().secret.lock().map_err(|e| e.to_string())? = secret;
    Ok(())
}

pub async fn lock(app: &AppHandle) -> Result<(), String> {
    tauri_plugin_sql::close_all(app).await;
    auth::forget(None);
    fints::forget_all();
    set_current(app, None)
}

/// Mit App-Passwort bleibt der Schlüssel, wie er ist. Ihn neu zu verpacken bräuchte das Passwort.
pub fn can_adopt(folder: &Path) -> bool {
    place(folder) != Place::Password
}

/// Übernimmt den Schlüssel eines anderen Geräts.
pub fn adopt(app: &AppHandle, secret: Secret) -> Result<(), String> {
    let folder = config_folder(app)?;
    keep(&folder, &Keychain, &secret)?;
    database_file::remove_if_present(&folder.join(CHANGE_FILE))?;
    vault::delete_file(&folder)?;
    set_current(app, Some(secret))
}

/// Bereitet die Datenbank vor. Die Oberfläche ruft das vor allem anderen auf.
#[tauri::command]
pub async fn protection_status(app: AppHandle, webview: tauri::Webview) -> Result<Status, String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    umzug::check()?;
    let folder = config_folder(&app)?;
    let prepared = match current(&app)? {
        // Nach dem Neuladen der Oberfläche, zum Beispiel nach dem Zurückholen einer Sicherung
        Some(secret) => open_or_encrypt(&folder.join(DATABASE), kind(&folder.join(DATABASE))?, secret).await?,
        None => {
            umzug::move_documents(removal::documents_path().as_deref(), &backups::folders(&app));
            prepare(&folder, &Keychain, &backups::list(&backups::folders(&app))).await?
        }
    };
    let (name, detail) = match prepared {
        Prepared::Ready(secret) => {
            set_current(&app, Some(secret))?;
            ("ready", None)
        }
        Prepared::Unreadable(secret, e) => {
            set_current(&app, Some(secret))?;
            ("unreadable", e)
        }
        Prepared::Locked => ("locked", None),
        Prepared::NeedsCode => ("needs_code", None),
        Prepared::NoKeychain(e) => ("no_keychain", Some(e)),
    };
    let key_id = current(&app)?.map(|secret| secret.id());
    Ok(Status { state: name, place: place(&folder), detail, key_id })
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Unlock {
    Ready,
    Wrong,
    Unreadable,
}

#[tauri::command]
pub async fn protection_unlock(app: AppHandle, webview: tauri::Webview, password: Option<String>, code: Option<String>) -> Result<Unlock, String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    let folder = config_folder(&app)?;
    let own = backups::list(&backups::folders(&app));
    let secret = match (password, code) {
        (Some(password), None) => match unlock_with_password(&folder, &password)? {
            Some(secret) => Some(finish_change(&folder, &Keychain, secret, Some(&password), &own).await?),
            None => None,
        },
        (None, Some(code)) => unlock_with_code(&folder, &Keychain, &code, &own).await?,
        _ => return Err("Passwort oder Code fehlt".to_string()),
    };
    let Some(secret) = secret else {
        return Ok(Unlock::Wrong);
    };
    let database = folder.join(DATABASE);
    match open_or_encrypt(&database, kind(&database)?, secret).await? {
        Prepared::Ready(secret) => set_current(&app, Some(secret)).map(|()| Unlock::Ready),
        Prepared::Unreadable(secret, _) => set_current(&app, Some(secret)).map(|()| Unlock::Unreadable),
        _ => Ok(Unlock::Wrong),
    }
}

#[tauri::command]
pub async fn protection_start_over(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    tauri_plugin_sql::close_all(&app).await;
    let secret = start_over(&config_folder(&app)?, &Keychain)?;
    set_current(&app, Some(secret))
}

#[tauri::command]
pub async fn protection_lock(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    if place(&config_folder(&app)?) != Place::Password {
        return Err("Ohne Passwort lässt sich Thesarium nicht sperren".to_string());
    }
    lock(&app).await
}

/// Prüft das bisherige Passwort. Ohne Passwort gibt es nichts zu prüfen.
fn confirm(folder: &Path, password: Option<&str>) -> Result<bool, String> {
    match place(folder) {
        Place::Password => Ok(unlock_with_password(folder, password.unwrap_or_default())?.is_some()),
        _ => Ok(true),
    }
}

/// Setzt, ändert oder entfernt (`next` fehlt) das App-Passwort. `false`: Das bisherige stimmt nicht.
#[tauri::command]
pub async fn protection_set_password(
    app: AppHandle,
    webview: tauri::Webview,
    current: Option<String>,
    next: Option<String>,
) -> Result<bool, String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    let (folder, secret) = (config_folder(&app)?, required(&app)?);
    if !confirm(&folder, current.as_deref())? {
        return Ok(false);
    }
    change_password(&folder, &Keychain, &secret, next.as_deref()).map(|_| true)
}

/// Erst wenn der Code sicher abgelegt ist. Bis dahin bleiben die alten Sicherungen als Rückweg lesbar.
#[tauri::command]
pub async fn protection_encrypt_old_backups(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    encrypt_old_backups(backups::folders(&app), required(&app)?).await;
    Ok(())
}

/// Der Wiederherstellungscode, `None` bei falschem Passwort.
#[tauri::command]
pub async fn protection_code(app: AppHandle, webview: tauri::Webview, password: Option<String>) -> Result<Option<String>, String> {
    ensure_main_window(&webview)?;
    let secret = required(&app)?;
    Ok(confirm(&config_folder(&app)?, password.as_deref())?.then(|| secret.code()))
}

/// Erneuert den Wiederherstellungscode. Danach muss die Oberfläche neu laden. `None`: Das Passwort stimmt nicht. Sonst die
/// Zahl der Sicherungen, die sich nicht umstellen ließen und weiter nur mit dem alten Code aufgehen.
#[tauri::command]
pub async fn protection_renew_code(app: AppHandle, webview: tauri::Webview, password: Option<String>) -> Result<Option<usize>, String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    let (folder, old) = (config_folder(&app)?, required(&app)?);
    if !confirm(&folder, password.as_deref())? {
        return Ok(None);
    }
    let password = password.filter(|_| place(&folder) == Place::Password);
    // Bis der Wechsel fertig ist, kommt niemand an das alte Geheimnis und schreibt damit. Nach einem Fehler bleibt es dabei:
    // Dann liest das Neuladen alles frisch von der Platte.
    set_current(&app, None)?;
    tauri_plugin_sql::close_all(&app).await;
    let own = backups::list(&backups::folders(&app));
    let (new, left) = change_secret(&folder, &Keychain, &old, password.as_deref(), &own).await?;
    set_current(&app, Some(new))?;
    Ok(Some(left))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_folder::TestFolder;
    use sqlx::sqlite::SqliteConnectOptions;
    use sqlx::{Connection, Executor, SqliteConnection};

    /// Ein Schlüsselbund im Speicher. `broken`: Es gibt keinen, oder er ist gesperrt.
    #[derive(Default)]
    struct Fake {
        value: Mutex<Option<String>>,
        broken: Mutex<bool>,
    }

    impl Fake {
        fn check(&self) -> Result<(), String> {
            if *self.broken.lock().unwrap() { Err("gesperrt".to_string()) } else { Ok(()) }
        }
        fn set_broken(&self, broken: bool) {
            *self.broken.lock().unwrap() = broken;
        }
    }

    impl Store for Fake {
        fn read(&self) -> Result<Option<String>, String> {
            self.check()?;
            Ok(self.value.lock().unwrap().clone())
        }
        fn write(&self, code: &str) -> Result<(), String> {
            self.check()?;
            *self.value.lock().unwrap() = Some(code.to_string());
            Ok(())
        }
        fn remove(&self) -> Result<(), String> {
            self.check()?;
            *self.value.lock().unwrap() = None;
            Ok(())
        }
    }

    async fn write_database(folder: &Path, secret: Option<&Secret>) {
        let mut options = SqliteConnectOptions::new().filename(folder.join(DATABASE)).create_if_missing(true);
        if let Some(secret) = secret {
            options = options.pragma("key", format!("\"{}\"", secret.database_key()));
        }
        let mut db = SqliteConnection::connect_with(&options).await.unwrap();
        db.execute("create table t (a); insert into t values (1)").await.unwrap();
        db.close().await.unwrap();
    }

    fn secret_of(prepared: Prepared) -> Secret {
        match prepared {
            Prepared::Ready(secret) => secret,
            Prepared::Locked => panic!("gesperrt"),
            Prepared::NeedsCode => panic!("Code nötig"),
            Prepared::Unreadable(..) => panic!("nicht lesbar"),
            Prepared::NoKeychain(e) => panic!("{e}"),
        }
    }

    #[tokio::test]
    async fn alte_daten_werden_beim_ersten_start_verschluesselt() {
        let (folder, store) = (TestFolder::new(), Fake::default());
        write_database(folder.path(), None).await;
        let secret = secret_of(prepare(folder.path(), &store, &[]).await.unwrap());
        assert_eq!(kind(&folder.path().join(DATABASE)), Ok(Kind::Encrypted));
        assert_eq!(place(folder.path()), Place::Keychain);
        // Der nächste Start findet denselben Schlüssel.
        assert!(secret_of(prepare(folder.path(), &store, &[]).await.unwrap()) == secret);
    }

    #[tokio::test]
    async fn mit_passwort_steht_der_schluessel_nirgends_offen() {
        let (folder, store) = (TestFolder::new(), Fake::default());
        let secret = secret_of(prepare(folder.path(), &store, &[]).await.unwrap());
        write_database(folder.path(), Some(&secret)).await;

        assert_eq!(change_password(folder.path(), &store, &secret, Some("Geheim123")).unwrap(), Place::Password);
        assert_eq!(store.read().unwrap(), None);
        assert!(!fs::read_to_string(folder.path().join(FILE)).unwrap().contains(&secret.code()));
        assert!(matches!(prepare(folder.path(), &store, &[]).await.unwrap(), Prepared::Locked));
        assert!(unlock_with_password(folder.path(), "falsch").unwrap().is_none());
        assert!(unlock_with_password(folder.path(), "Geheim123").unwrap() == Some(secret.clone()));
        assert!(!confirm(folder.path(), None).unwrap());

        assert_eq!(change_password(folder.path(), &store, &secret, None).unwrap(), Place::Keychain);
        assert!(secret_of(prepare(folder.path(), &store, &[]).await.unwrap()) == secret);
    }

    #[tokio::test]
    async fn der_code_hilft_bei_vergessenem_passwort_und_leerem_schluesselbund() {
        let (folder, store) = (TestFolder::new(), Fake::default());
        let secret = secret_of(prepare(folder.path(), &store, &[]).await.unwrap());
        write_database(folder.path(), Some(&secret)).await;
        change_password(folder.path(), &store, &secret, Some("vergessen")).unwrap();

        let foreign = Secret::random().unwrap().code();
        assert!(unlock_with_code(folder.path(), &store, &foreign, &[]).await.unwrap().is_none());
        assert!(matches!(prepare(folder.path(), &store, &[]).await.unwrap(), Prepared::Locked));
        assert!(unlock_with_code(folder.path(), &store, &secret.code(), &[]).await.unwrap() == Some(secret.clone()));
        assert_eq!(place(folder.path()), Place::Keychain);

        store.remove().unwrap();
        assert!(matches!(prepare(folder.path(), &store, &[]).await.unwrap(), Prepared::NeedsCode));
        assert!(unlock_with_code(folder.path(), &store, &secret.code(), &[]).await.unwrap().is_some());
        assert!(secret_of(prepare(folder.path(), &store, &[]).await.unwrap()) == secret);
    }

    #[tokio::test]
    async fn eine_beschaedigte_datenbank_ist_kein_falsches_passwort() {
        let (folder, store) = (TestFolder::new(), Fake::default());
        let secret = secret_of(prepare(folder.path(), &store, &[]).await.unwrap());
        fs::write(folder.path().join(DATABASE), [42u8; 9000]).unwrap();
        assert!(matches!(prepare(folder.path(), &store, &[]).await.unwrap(), Prepared::Unreadable(found, _) if found == secret));

        fs::write(folder.path().join("zugaenge.tresor"), "alt").unwrap();
        let fresh = start_over(folder.path(), &store).unwrap();
        assert!(!folder.path().join("zugaenge.tresor").exists());
        assert!(fresh != secret);
        assert!(secret_of(prepare(folder.path(), &store, &[]).await.unwrap()) == fresh);
        // Eine Datei aus der Zeit vor 0.2, die sich nicht umwandeln lässt, ist auch kein Grund für einen Absturz.
        fs::write(folder.path().join(DATABASE), [b"SQLite format 3\0".as_slice(), &[7u8; 5000]].concat()).unwrap();
        assert!(matches!(prepare(folder.path(), &store, &[]).await.unwrap(), Prepared::Unreadable(_, Some(_))));
        // Die unlesbare Datei bleibt liegen.
        let kept = fs::read_dir(folder.path()).unwrap().flatten().any(|e| e.file_name().to_string_lossy().starts_with("thesarium-unlesbar-"));
        assert!(kept);
    }

    #[tokio::test]
    async fn ein_gesperrter_schluesselbund_ueberschreibt_nichts() {
        let (folder, store) = (TestFolder::new(), Fake::default());
        let secret = secret_of(prepare(folder.path(), &store, &[]).await.unwrap());
        write_database(folder.path(), Some(&secret)).await;
        store.set_broken(true);
        assert!(matches!(prepare(folder.path(), &store, &[]).await.unwrap(), Prepared::NoKeychain(_)));
        store.set_broken(false);
        assert!(secret_of(prepare(folder.path(), &store, &[]).await.unwrap()) == secret);
    }

    #[tokio::test]
    async fn ohne_schluesselbund_genuegt_eine_datei_bis_es_einen_gibt() {
        let (folder, store) = (TestFolder::new(), Fake::default());
        store.set_broken(true);
        let secret = secret_of(prepare(folder.path(), &store, &[]).await.unwrap());
        assert_eq!(place(folder.path()), Place::File);
        write_database(folder.path(), Some(&secret)).await;
        assert!(!key_in_keychain(folder.path()));
        assert!(secret_of(prepare(folder.path(), &store, &[]).await.unwrap()) == secret);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(folder.path().join(FILE)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        store.set_broken(false);
        assert!(secret_of(prepare(folder.path(), &store, &[]).await.unwrap()) == secret);
        assert_eq!(place(folder.path()), Place::Keychain);
        assert!(key_in_keychain(folder.path()));
    }

    /// Datenbank, Zugänge und zwei Sicherungen mit demselben Geheimnis
    async fn filled(folder: &Path, store: &Fake) -> (Secret, Vec<PathBuf>) {
        let secret = secret_of(prepare(folder, store, &[]).await.unwrap());
        write_database(folder, Some(&secret)).await;
        write_private(&folder.join("zugaenge.tresor"), &secret.encrypt("{\"sync\":\"zugang\"}").unwrap()).unwrap();
        let backups = ["2026-12-01", "2026-12-02"].map(|day| folder.join(format!("thesarium-{day}T08-00-00-000Z.db"))).to_vec();
        for backup in &backups {
            database_file::copy_consistent(&folder.join(DATABASE), &secret, backup).await.unwrap();
        }
        (secret, backups)
    }

    /// Welche der vier Dateien öffnet dieses Geheimnis? Datenbank, Zugänge, dann die Sicherungen.
    async fn opened(folder: &Path, backups: &[PathBuf], secret: &Secret) -> Vec<bool> {
        let vault = fs::read_to_string(folder.join("zugaenge.tresor")).unwrap();
        let mut open = vec![opens(&folder.join(DATABASE), secret).await, secret.decrypt(&vault).is_some()];
        for backup in backups {
            open.push(opens(backup, secret).await);
        }
        open
    }

    /// Einmal ohne und einmal mit App-Passwort
    fn passwords() -> [Option<String>; 2] {
        [None, Some(Secret::random().unwrap().code())]
    }

    #[tokio::test]
    async fn der_alte_code_oeffnet_nach_dem_wechsel_nichts_mehr() {
        for password in passwords() {
            let password = password.as_deref();
            let (folder, store) = (TestFolder::new(), Fake::default());
            let (old, backups) = filled(folder.path(), &store).await;
            let before = change_password(folder.path(), &store, &old, password).unwrap();

            let (new, left) = change_secret(folder.path(), &store, &old, password, &backups).await.unwrap();
            assert_eq!(left, 0);
            assert_eq!(opened(folder.path(), &backups, &old).await, [false; 4]);
            assert_eq!(opened(folder.path(), &backups, &new).await, [true; 4]);
            assert!(!folder.path().join(CHANGE_FILE).exists());
            assert_eq!(place(folder.path()), before);
            assert!(unlock_with_code(folder.path(), &store, &old.code(), &backups).await.unwrap().is_none());
            match password {
                Some(password) => assert!(unlock_with_password(folder.path(), password).unwrap() == Some(new)),
                None => assert!(secret_of(prepare(folder.path(), &store, &backups).await.unwrap()) == new),
            }
        }
    }

    #[tokio::test]
    async fn ein_unterbrochener_wechsel_verliert_nichts() {
        for (step, password) in (0..4).flat_map(|step| passwords().map(|password| (step, password))) {
            let password = password.as_deref();
            let (folder, store) = (TestFolder::new(), Fake::default());
            let (old, backups) = filled(folder.path(), &store).await;
            change_password(folder.path(), &store, &old, password).unwrap();

            // So weit kam der Wechsel, dann fiel der Strom aus.
            let new = Secret::random().unwrap();
            write_private(&folder.path().join(CHANGE_FILE), &old.encrypt(&new.code()).unwrap()).unwrap();
            if step > 0 {
                encrypt_in_place(&folder.path().join(DATABASE), Some(&old), &new).await.unwrap();
            }
            if step > 1 {
                vault::change_key(folder.path(), &old, &new).unwrap();
            }
            if step > 2 {
                encrypt_in_place(&backups[0], Some(&old), &new).await.unwrap();
            }

            // Ein falscher Code richtet dabei keinen Schaden an.
            let foreign = Secret::random().unwrap().code();
            assert!(unlock_with_code(folder.path(), &store, &foreign, &backups).await.unwrap().is_none());

            let found = match password {
                Some(password) => {
                    let secret = unlock_with_password(folder.path(), password).unwrap().unwrap();
                    finish_change(folder.path(), &store, secret, Some(password), &backups).await.unwrap()
                }
                None => secret_of(prepare(folder.path(), &store, &backups).await.unwrap()),
            };
            assert!(found == new, "Schritt {step}");
            assert_eq!(opened(folder.path(), &backups, &new).await, [true; 4], "Schritt {step}");
            assert!(!folder.path().join(CHANGE_FILE).exists());
            if let Some(password) = password {
                assert!(unlock_with_password(folder.path(), password).unwrap() == Some(new));
            }
        }
    }

    #[tokio::test]
    async fn scheitert_der_wechsel_gilt_der_alte_code_weiter() {
        let (folder, store) = (TestFolder::new(), Fake::default());
        let (old, backups) = filled(folder.path(), &store).await;
        // Ein Ordner mit dem Namen der neuen Datei: So lässt sie sich nicht anlegen.
        fs::create_dir(folder.path().join("thesarium.db.neu")).unwrap();
        assert!(change_secret(folder.path(), &store, &old, None, &backups).await.is_err());
        assert_eq!(opened(folder.path(), &backups, &old).await, [true; 4]);
        assert!(!folder.path().join(CHANGE_FILE).exists());
        assert!(secret_of(prepare(folder.path(), &store, &backups).await.unwrap()) == old);
    }

    /// Alles ist umgestellt, nur das neue Geheimnis liegt noch nicht am üblichen Ort. Jetzt ist die Datenbank einmal nicht lesbar.
    #[tokio::test]
    async fn eine_kurz_nicht_lesbare_datenbank_kostet_nicht_das_neue_geheimnis() {
        for password in passwords() {
            let password = password.as_deref();
            let (folder, store) = (TestFolder::new(), Fake::default());
            let (old, backups) = filled(folder.path(), &store).await;
            change_password(folder.path(), &store, &old, password).unwrap();
            let (database, aside) = (folder.path().join(DATABASE), folder.path().join("beiseite"));
            let new = Secret::random().unwrap();
            write_private(&folder.path().join(CHANGE_FILE), &old.encrypt(&new.code()).unwrap()).unwrap();
            encrypt_in_place(&database, Some(&old), &new).await.unwrap();
            vault::change_key(folder.path(), &old, &new).unwrap();
            assert_eq!(change_backups(&backups, &old, &new).await, 0);

            fs::rename(&database, &aside).unwrap();
            fs::write(&database, [42u8; 9000]).unwrap();
            // Die Sicherungen gehören schon zum neuen. Nur damit ließe sich jetzt eine zurückholen.
            assert!(finish_change(folder.path(), &store, old.clone(), password, &backups).await.unwrap() == new);
            assert!(finish_change(folder.path(), &store, old.clone(), password, &[]).await.unwrap() == old);
            assert!(folder.path().join(CHANGE_FILE).exists());

            fs::rename(&aside, &database).unwrap();
            assert!(unlock_with_code(folder.path(), &store, &old.code(), &backups).await.unwrap() == Some(new.clone()));
            assert!(!folder.path().join(CHANGE_FILE).exists());
            assert!(secret_of(prepare(folder.path(), &store, &backups).await.unwrap()) == new);
        }
    }

    #[tokio::test]
    async fn der_naechste_start_holt_nach_was_beim_wechsel_nicht_ging() {
        // So lassen sich einmal die Zugangsdaten und einmal das neue Geheimnis nicht schreiben.
        let [_, password] = passwords();
        let password = password.as_deref();
        for blocked in ["zugaenge.neu", "schutz.neu"] {
            let (folder, store) = (TestFolder::new(), Fake::default());
            let (old, backups) = filled(folder.path(), &store).await;
            change_password(folder.path(), &store, &old, password).unwrap();
            fs::create_dir(folder.path().join(blocked)).unwrap();
            let (new, left) = change_secret(folder.path(), &store, &old, password, &backups).await.unwrap();
            assert_eq!(left, 0);
            assert!(folder.path().join(CHANGE_FILE).exists());

            // Bis dahin darf nichts das alte Geheimnis verdrängen: kein zweiter Wechsel, kein anderes Passwort, nicht der Code.
            assert!(change_secret(folder.path(), &store, &new, password, &backups).await.is_err());
            assert!(change_password(folder.path(), &store, &new, None).is_err());
            if blocked == "zugaenge.neu" {
                assert!(unlock_with_code(folder.path(), &store, &old.code(), &backups).await.unwrap() == Some(new.clone()));
            }
            assert!(unlock_with_password(folder.path(), password.unwrap()).unwrap() == Some(old.clone()));

            fs::remove_dir(folder.path().join(blocked)).unwrap();
            assert!(finish_change(folder.path(), &store, old.clone(), password, &backups).await.unwrap() == new);
            assert_eq!(opened(folder.path(), &backups, &new).await, [true; 4], "{blocked}");
            assert_eq!(opened(folder.path(), &backups, &old).await, [false; 4], "{blocked}");
            assert!(!folder.path().join(CHANGE_FILE).exists());
            assert!(unlock_with_password(folder.path(), password.unwrap()).unwrap() == Some(new));
        }
    }

    #[tokio::test]
    async fn ohne_schluesselbund_liegt_auch_der_neue_code_in_der_datei() {
        let (folder, store) = (TestFolder::new(), Fake::default());
        store.set_broken(true);
        let (old, backups) = filled(folder.path(), &store).await;
        let (new, _) = change_secret(folder.path(), &store, &old, None, &backups).await.unwrap();
        assert_eq!(place(folder.path()), Place::File);
        assert_eq!(opened(folder.path(), &backups, &old).await, [false; 4]);
        assert!(secret_of(prepare(folder.path(), &store, &backups).await.unwrap()) == new);
    }

    /// Im WAL-Modus braucht SQLite zum Öffnen Hilfsdateien daneben, und die lassen sich hier nicht anlegen.
    #[cfg(unix)]
    #[tokio::test]
    async fn zaehlt_sicherungen_die_sich_nur_lesen_lassen() {
        use std::os::unix::fs::PermissionsExt;
        let folder = TestFolder::new();
        let (old, new) = (Secret::random().unwrap(), Secret::random().unwrap());
        let backup = folder.path().join("Backups").join("thesarium-2026-12-01T08-00-00-000Z.db");
        let within = |mode| fs::set_permissions(backup.parent().unwrap(), fs::Permissions::from_mode(mode)).unwrap();
        fs::create_dir(backup.parent().unwrap()).unwrap();
        database_file::tests::encrypted_database(&backup, &old, "stand").await;
        within(0o555);
        let left = change_backups(std::slice::from_ref(&backup), &old, &new).await;
        within(0o755);
        assert_eq!(left, 1);
        assert_eq!(change_backups(std::slice::from_ref(&backup), &old, &new).await, 0);
        assert_eq!(change_backups(std::slice::from_ref(&backup), &old, &new).await, 0);
        assert!(opens(&backup, &new).await);
    }
}
