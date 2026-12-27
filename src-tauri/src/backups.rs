//! Automatische Sicherungen: anlegen, aufräumen, zurückholen.
//!
//! Eine Sicherung ist eine Kopie der verschlüsselten Datenbank und braucht denselben Schlüssel. Auf
//! Wunsch landet jede zusätzlich in einem Ordner nach Wahl, zum Beispiel in einer Cloud oder auf einem
//! USB-Stick.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::database_file::{self, copy_consistent, kind, restrict_access, Kind, RestoreResult, DATABASE};
use crate::ensure_main_window;
use crate::protection::{self, config_folder, required, Unlocked};
use crate::removal;
use crate::secret::Secret;

/// Merkt sich den Ordner nach Wahl. Er steht nicht in der Datenbank, damit die Oberfläche ihn nicht
/// auf einen beliebigen Pfad setzen kann und das Entfernen ihn auch ohne Schlüssel findet.
const OWN_FOLDER_FILE: &str = "sicherungsordner.txt";
const KEEP_NEWEST: usize = 10;
/// Dazu bleibt aus jedem der letzten Monate die jeweils neueste.
const KEEP_MONTHS: usize = 12;

pub fn own_folder(config: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(config.join(OWN_FOLDER_FILE)).ok()?;
    Some(PathBuf::from(text.trim())).filter(|p| p.is_absolute())
}

/// Der erste Ordner, in den sich schreiben lässt, bekommt neue Sicherungen. macOS kann den Zugriff
/// auf „Dokumente“ verweigern, dann liegen sie neben der Datenbank.
pub fn standard_folders(app: &AppHandle) -> Vec<PathBuf> {
    let documents = removal::documents_path().map(|d| d.join("Backups"));
    let own = app.path().app_config_dir().ok().map(|d| d.join("Backups"));
    [documents, own].into_iter().flatten().collect()
}

pub fn folders(app: &AppHandle) -> Vec<PathBuf> {
    let chosen = config_folder(app).ok().and_then(|config| own_folder(&config));
    standard_folders(app).into_iter().chain(chosen).collect()
}

fn is_backup_name(name: &str) -> bool {
    name.strip_prefix("thesarium-")
        .and_then(|rest| rest.strip_suffix(".db"))
        .is_some_and(|stamp| stamp.len() >= 10 && stamp.chars().all(|c| c.is_ascii_digit() || "-TZ".contains(c)))
}

fn name_of(path: &Path) -> &str {
    path.file_name().and_then(|n| n.to_str()).unwrap_or_default()
}

/// Alle Sicherungen in den angegebenen Ordnern, neueste zuerst.
pub fn list(folders: &[PathBuf]) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = folders
        .iter()
        .filter_map(|folder| fs::read_dir(folder).ok())
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && is_backup_name(name_of(path)))
        .collect();
    found.sort_by(|a, b| name_of(b).cmp(name_of(a)));
    found
}

/// Namen, neueste zuerst. Behält die neuesten und aus jedem der letzten Monate eine.
fn outdated<'a>(names: &[&'a str]) -> Vec<&'a str> {
    let mut months = HashSet::new();
    names
        .iter()
        .enumerate()
        .filter(|(i, name)| {
            // "thesarium-2026-12"
            let first_of_month = months.len() < KEEP_MONTHS && months.insert(name.get(..17).unwrap_or(name));
            *i >= KEEP_NEWEST && !first_of_month
        })
        .map(|(_, name)| *name)
        .collect()
}

fn tidy(folder: &Path) {
    let backups = list(&[folder.to_path_buf()]);
    let names: Vec<&str> = backups.iter().map(|p| name_of(p)).collect();
    for name in outdated(&names) {
        let _ = fs::remove_file(folder.join(name));
    }
}

/// Wie `new Date().toISOString()`, nur mit Bindestrichen, damit es als Dateiname geht.
pub(crate) fn timestamp(now: SystemTime) -> String {
    let since = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    let (days, rest) = ((since.as_secs() / 86_400) as i64, since.as_secs() % 86_400);
    // Tageszahl in Datum umrechnen (Howard Hinnant, „civil_from_days“)
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}-{:02}-{:02}-{:03}Z", rest / 3600, rest / 60 % 60, rest % 60, since.subsec_millis())
}

async fn write_backup(database: &Path, secret: &Secret, folder: &Path, name: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let target = folder.join(name);
    copy_consistent(database, secret, &target).await?;
    restrict_access(&target);
    Ok(target)
}

/// Kopiert eine fertige Sicherung in den Ordner nach Wahl. Bricht das ab, bleibt dort keine halbe Datei liegen.
fn write_copy(backup: &Path, folder: &Path) -> std::io::Result<PathBuf> {
    let target = folder.join(name_of(backup));
    let temporary = folder.join(format!("{}.neu", name_of(backup)));
    let written = fs::copy(backup, &temporary).and_then(|_| database_file::flush(&temporary)).and_then(|()| fs::rename(&temporary, &target));
    if written.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    written.map(|()| target)
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Created {
    path: PathBuf,
    /// Ob sich die Sicherung danach vollständig lesen ließ. Wenn nicht, ist die Datenbank selbst beschädigt.
    verified: bool,
    /// Ob die zweite Kopie im Ordner nach Wahl angekommen und lesbar ist. Fehlt ohne einen solchen Ordner.
    copied: Option<bool>,
}

async fn create(database: &Path, secret: &Secret, standard: &[PathBuf], chosen: Option<&Path>) -> Result<Created, String> {
    let name = format!("thesarium-{}.db", timestamp(SystemTime::now()));
    let mut result = Err("Kein Ordner für Sicherungen gefunden".to_string());
    for folder in standard {
        result = write_backup(database, secret, folder, &name).await;
        if result.is_ok() {
            break;
        }
    }
    let path = result?;
    // Nur eine geprüfte Sicherung darf ältere verdrängen. Sonst blieben von einer beschädigten Datenbank nach
    // zehn Tagen nur noch beschädigte Kopien übrig.
    let verified = database_file::is_readable(&path, secret).await;
    if let (true, Some(folder)) = (verified, path.parent()) {
        tidy(folder);
    }
    let copied = match chosen {
        None => None,
        // Ist der Stick nicht eingesteckt, soll an seiner Stelle kein leerer Ordner entstehen.
        Some(folder) if folder.is_dir() && kind(&path) == Ok(Kind::Encrypted) => {
            let done = match write_copy(&path, folder) {
                Ok(copy) => database_file::is_readable(&copy, secret).await,
                Err(_) => false,
            };
            if done {
                tidy(folder);
            }
            // Ist schon das Original beschädigt, liegt es nicht am Ordner.
            Some(done || !verified)
        }
        Some(_) => Some(false),
    };
    Ok(Created { path, verified, copied })
}

async fn create_for(app: &AppHandle, secret: &Secret) -> Result<Created, String> {
    let config = config_folder(app)?;
    create(&config.join(DATABASE), secret, &standard_folders(app), own_folder(&config).as_deref()).await
}

// --- Befehle für die Oberfläche -----------------------------------------------------

#[tauri::command]
pub async fn create_backup(app: AppHandle, webview: tauri::Webview) -> Result<Created, String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    create_for(&app, &required(&app)?).await
}

#[derive(Serialize)]
pub struct Backup {
    path: PathBuf,
    name: String,
    size: u64,
}

impl Backup {
    fn from(path: PathBuf) -> Self {
        Self { name: name_of(&path).to_string(), size: fs::metadata(&path).map(|m| m.len()).unwrap_or(0), path }
    }
}

/// Dieselbe Sicherung in zwei Ordnern erscheint nur einmal.
#[tauri::command(async)]
pub fn list_backups(app: AppHandle, webview: tauri::Webview) -> Result<Vec<Backup>, String> {
    ensure_main_window(&webview)?;
    let mut seen = HashSet::new();
    Ok(list(&folders(&app))
        .into_iter()
        .filter(|path| seen.insert(name_of(path).to_string()))
        .map(Backup::from)
        .collect())
}

/// Die zuletzt im Dialog des Systems gewählte Datei. Nur sie darf von außerhalb der eigenen Ordner kommen.
#[derive(Default)]
pub struct Picked(Mutex<Option<PathBuf>>);

/// Eine Sicherung von einem Stick oder aus einer Cloud. `None`: abgebrochen.
#[tauri::command(async)]
pub fn pick_backup(app: AppHandle, webview: tauri::Webview) -> Result<Option<Backup>, String> {
    ensure_main_window(&webview)?;
    let Some(file) = app.dialog().file().add_filter("Thesarium", &["db"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    *app.state::<Picked>().0.lock().map_err(|e| e.to_string())? = Some(path.clone());
    Ok(Some(Backup::from(path)))
}

/// Ergebnis einer Prüfung, die gerade eben stattgefunden hat
#[derive(Debug, PartialEq, Serialize)]
pub struct Checked {
    name: String,
    /// Fehlt, wenn die Datei nicht rechtzeitig zu lesen war, zum Beispiel weil die Cloud sie erst holen muss.
    readable: Option<bool>,
}

/// So lange darf das Lesen einer Sicherung dauern.
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

/// Prüft die neueste Sicherung in einem dieser Ordner. `None`: Dort liegt keine.
pub async fn check_newest(folders: &[PathBuf], secret: &Secret) -> Option<Checked> {
    let newest = list(folders).into_iter().next()?;
    let readable = tokio::time::timeout(CHECK_TIMEOUT, database_file::is_readable(&newest, secret)).await.ok();
    Some(Checked { name: name_of(&newest).to_string(), readable })
}

/// Lässt sich eine der Sicherungen mit diesem Schlüssel öffnen?
pub async fn any_opens(backups: &[PathBuf], secret: &Secret) -> bool {
    for backup in backups {
        if kind(backup) == Ok(Kind::Encrypted) && database_file::opens(backup, secret).await {
            return true;
        }
    }
    false
}

/// Ersetzt die Datenbank durch eine Sicherung. Der jetzige Stand wird vorher selbst gesichert, soweit
/// er lesbar ist. Danach muss die Oberfläche neu laden.
///
/// `keep_code`: Auf einem neuen Gerät gilt der Code der Sicherung weiter, damit der Zettel stimmt.
#[tauri::command]
pub async fn restore_backup(
    app: AppHandle,
    webview: tauri::Webview,
    path: PathBuf,
    code: Option<String>,
    keep_code: bool,
) -> Result<RestoreResult, String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    let own = list(&folders(&app));
    let picked = app.state::<Picked>().0.lock().map_err(|e| e.to_string())?.clone();
    if !own.contains(&path) && picked.as_ref() != Some(&path) {
        return Err("Diese Sicherung gibt es nicht".to_string());
    }
    let secret = required(&app)?;
    let other = match code.as_deref().map(Secret::from_code) {
        Some(None) => return Ok(RestoreResult::OtherKey),
        Some(other) => other,
        None => None,
    };
    let folder = config_folder(&app)?;
    let database = folder.join(DATABASE);

    // Nur wenn hier noch nichts mit dem eigenen Schlüssel gesichert ist, sonst wären diese Sicherungen verloren.
    if let Some(other) = other.as_ref().filter(|_| keep_code) {
        if protection::can_adopt(&folder) && !any_opens(&own, &secret).await {
            let Some(staged) = database_file::stage(&path, &database, other, None).await? else {
                return Ok(RestoreResult::OtherKey);
            };
            tauri_plugin_sql::close_all(&app).await;
            protection::adopt(&app, other.clone())?;
            database_file::replace(&staged, &database)?;
            return Ok(RestoreResult::Restored);
        }
    }

    let Some(staged) = database_file::stage(&path, &database, &secret, other.as_ref()).await? else {
        return Ok(RestoreResult::OtherKey);
    };
    if database_file::opens(&database, &secret).await {
        create_for(&app, &secret).await?;
    }
    tauri_plugin_sql::close_all(&app).await;
    database_file::replace(&staged, &database)?;
    Ok(RestoreResult::Restored)
}

#[tauri::command(async)]
pub fn delete_backups(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    list(&folders(&app)).iter().try_for_each(|path| database_file::remove_if_present(path))
}

#[derive(Serialize)]
pub struct BackupFolders {
    /// Hier liegen die Sicherungen immer.
    standard: Option<PathBuf>,
    /// Ordner nach Wahl für die zweite Kopie
    chosen: Option<PathBuf>,
    /// `false`, wenn der Ordner gerade fehlt, zum Beispiel weil der Stick nicht steckt
    available: bool,
}

#[tauri::command(async)]
pub fn backup_folders(app: AppHandle, webview: tauri::Webview) -> Result<BackupFolders, String> {
    ensure_main_window(&webview)?;
    let chosen = own_folder(&config_folder(&app)?);
    let standard = standard_folders(&app);
    Ok(BackupFolders {
        standard: standard.iter().find(|folder| folder.is_dir()).or(standard.first()).cloned(),
        available: chosen.as_ref().is_some_and(|folder| folder.is_dir()),
        chosen,
    })
}

/// Der Ordner kommt aus dem Dialog des Systems, nie aus der Oberfläche. `false`: abgebrochen.
#[tauri::command(async)]
pub fn choose_backup_folder(app: AppHandle, webview: tauri::Webview) -> Result<bool, String> {
    ensure_main_window(&webview)?;
    let Some(folder) = app.dialog().file().blocking_pick_folder() else {
        return Ok(false);
    };
    let folder = folder.into_path().map_err(|e| e.to_string())?;
    let config = config_folder(&app)?;
    if folder.starts_with(&config) || standard_folders(&app).contains(&folder) {
        return Err("In diesem Ordner sichert Thesarium schon. Bitte wähle einen anderen.".to_string());
    }
    let text = folder.to_str().ok_or("Der Name des Ordners enthält Zeichen, die Thesarium nicht lesen kann.")?;
    fs::write(config.join(OWN_FOLDER_FILE), text).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Schreibt keine zweite Kopie mehr. Vorhandene bleiben liegen.
#[tauri::command(async)]
pub fn forget_backup_folder(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    database_file::remove_if_present(&config_folder(&app)?.join(OWN_FOLDER_FILE))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database_file::tests::{encrypted_database, value_of};
    use crate::test_folder::TestFolder;

    #[test]
    fn erkennt_nur_eigene_sicherungen() {
        assert!(is_backup_name("thesarium-2026-09-04T10-20-30-123Z.db"));
        assert!(!is_backup_name("thesarium.db"));
        assert!(!is_backup_name("thesarium-privat.db"));
        assert!(!is_backup_name("thesarium-unlesbar-1766650000.db"));
        assert!(!is_backup_name("thesarium-2026-09-04T10-20-30-123Z.db.neu"));
    }

    #[test]
    fn der_zeitpunkt_steht_im_namen() {
        let at = |seconds: u64| timestamp(UNIX_EPOCH + Duration::from_millis(seconds * 1000 + 7));
        assert_eq!(at(0), "1970-01-01T00-00-00-007Z");
        assert_eq!(at(1_709_210_096), "2024-02-29T12-34-56-007Z");
        assert_eq!(at(1_798_761_599), "2026-12-31T23-59-59-007Z");
        assert!(is_backup_name(&format!("thesarium-{}.db", at(1))));
    }

    #[test]
    fn behaelt_die_neuesten_und_eine_je_monat() {
        // Zwei Jahre lang jeden Tag eine, neueste zuerst
        let mut names = Vec::new();
        for month in (1..=24).rev() {
            for day in (1..=28).rev() {
                names.push(format!("thesarium-{}-{:02}-{day:02}T08-00-00-000Z.db", 2025 + (month - 1) / 12, (month - 1) % 12 + 1));
            }
        }
        let names: Vec<&str> = names.iter().map(String::as_str).collect();
        let removed: HashSet<&str> = outdated(&names).into_iter().collect();
        let kept: Vec<&str> = names.iter().copied().filter(|n| !removed.contains(n)).collect();
        assert_eq!(kept.len(), KEEP_NEWEST + KEEP_MONTHS - 1);
        assert_eq!(&kept[..KEEP_NEWEST], &names[..KEEP_NEWEST]);
        assert_eq!(kept.last(), Some(&"thesarium-2026-01-28T08-00-00-000Z.db"));
    }

    #[tokio::test]
    async fn erkennt_sicherungen_mit_eigenem_schluessel() {
        let folder = TestFolder::new();
        let path = folder.path().join("thesarium-2026-09-04T10-20-30-123Z.db");
        let (own, foreign) = (Secret::random().unwrap(), Secret::random().unwrap());
        encrypted_database(&path, &own, "stand").await;
        assert!(any_opens(&list(&[folder.path().to_path_buf()]), &own).await);
        assert!(!any_opens(&[path], &foreign).await);
    }

    #[tokio::test]
    async fn sichert_auch_in_den_zweiten_ordner() {
        let folder = TestFolder::new();
        let (database, chosen) = (folder.path().join(DATABASE), folder.path().join("stick"));
        let secret = Secret::random().unwrap();
        encrypted_database(&database, &secret, "stand").await;
        let standard = [folder.path().join("gibt/es"), folder.path().join("daneben")];

        let missing = create(&database, &secret, &standard, Some(&chosen)).await.unwrap();
        assert_eq!(missing.copied, Some(false));
        assert!(!chosen.exists());

        fs::create_dir(&chosen).unwrap();
        let created = create(&database, &secret, &standard, Some(&chosen)).await.unwrap();
        assert_eq!(created.copied, Some(true));
        assert!(created.verified);
        assert!(created.path.starts_with(&standard[0]));
        for path in [&created.path, &chosen.join(name_of(&created.path))] {
            assert_eq!(kind(path), Ok(Kind::Encrypted));
            assert_eq!(value_of(path, &secret).await, "stand");
        }
        assert_eq!(fs::read_dir(&chosen).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn eine_beschaedigte_sicherung_verdraengt_keine_gute() {
        let folder = TestFolder::new();
        let (database, standard) = (folder.path().join(DATABASE), [folder.path().join("Backups")]);
        let secret = Secret::random().unwrap();
        encrypted_database(&database, &secret, "stand").await;
        fs::create_dir(&standard[0]).unwrap();
        let old = |day: usize| standard[0].join(format!("thesarium-2026-01-{day:02}T08-00-00-000Z.db"));
        for day in 1..=KEEP_NEWEST + 5 {
            fs::copy(&database, old(day)).unwrap();
        }

        let mut bytes = fs::read(&database).unwrap();
        let middle = bytes.len() / 2;
        bytes[middle] ^= 1;
        fs::write(&database, bytes).unwrap();
        let created = create(&database, &secret, &standard, None).await.unwrap();
        assert!(!created.verified);
        assert_eq!(list(&standard).len(), KEEP_NEWEST + 6);
        assert_eq!(check_newest(&standard, &secret).await.unwrap().readable, Some(false));

        fs::copy(old(1), &database).unwrap();
        assert!(create(&database, &secret, &standard, None).await.unwrap().verified);
        // Die neueste aus dem Januar ist schon unter den letzten zehn.
        assert_eq!(list(&standard).len(), KEEP_NEWEST);
        assert_eq!(check_newest(&standard, &secret).await.unwrap().readable, Some(true));
        assert_eq!(check_newest(&[folder.path().join("leer")], &secret).await, None);
    }
}
