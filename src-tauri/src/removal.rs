//! Thesarium restlos entfernen, ohne Rückstände auf dem Rechner.
//!
//! Eine laufende App kann ihren eigenen Zwischenspeicher nicht zuverlässig löschen: Die Webansicht
//! hält die Dateien offen und schreibt beim Beenden noch einmal. Deshalb startet Thesarium sich selbst
//! mit `--delete-all-data`, beendet sich, und dieser zweite Lauf räumt ohne Fenster auf. Denselben
//! Aufruf nutzt die Deinstallation unter Windows, und er geht auch im Terminal.

use std::ffi::OsStr;
use std::fs;
use std::io::{IsTerminal, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::AppHandle;

use crate::{backups, ensure_main_window, instance, keychain, protection, umzug, vault};

const FLAG: &str = "--delete-all-data";
const KEEP_DOCUMENTS: &str = "--keep-documents";
const YES: &str = "--yes";
/// Der Aufruf kommt aus der App und wartet, bis sie beendet ist.
const FROM_APP: &str = "--from-app";

/// So heißt der Ordner der Webansicht, wenn Thesarium ohne Installation gestartet wurde.
#[cfg(target_os = "macos")]
const BINARY: &str = "thesarium";

/// Alles, was Thesarium auf dem Rechner ablegt, ohne den Ordner in „Dokumente“.
pub(crate) fn app_paths(identifier: &str) -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = [dirs::config_dir(), dirs::data_dir(), dirs::data_local_dir(), dirs::cache_dir()]
        .into_iter()
        .flatten()
        .map(|dir| dir.join(identifier))
        .collect();
    #[cfg(target_os = "macos")]
    if let Some(library) = dirs::home_dir().map(|home| home.join("Library")) {
        for folder in ["WebKit", "Caches", "Logs", "HTTPStorages"] {
            paths.push(library.join(folder).join(identifier));
        }
        for folder in ["WebKit", "Caches", "HTTPStorages"] {
            paths.push(library.join(folder).join(BINARY));
        }
        paths.push(library.join("HTTPStorages").join(format!("{identifier}.binarycookies")));
        paths.push(library.join("Saved Application State").join(format!("{identifier}.savedState")));
        paths.push(library.join("Preferences").join(format!("{identifier}.plist")));
        // Bleibt nur nach einem Absturz liegen.
        paths.push(Path::new("/private/tmp").join(format!("{}_si.sock", identifier.replace(['.', '-'], "_"))));
    }
    paths.sort();
    paths.dedup();
    paths
}

/// Der Ordner gehört der installierten App. Ein Entwicklungsbau würde dort alte Sicherungen mit seinem
/// eigenen Schlüssel verschlüsseln oder verdrängen.
pub fn documents_path() -> Option<PathBuf> {
    dirs::document_dir().filter(|_| !cfg!(debug_assertions)).map(|dir| dir.join("Thesarium"))
}

/// Sicherungen in einem selbst gewählten Ordner. Dort liegen auch fremde Dateien, deshalb einzeln.
fn copies_elsewhere(identifier: &str) -> Vec<PathBuf> {
    let chosen = dirs::config_dir().and_then(|dir| backups::own_folder(&dir.join(identifier)));
    chosen.map(|folder| backups::list(&[folder])).unwrap_or_default()
}

pub(crate) fn exists(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

fn size(path: &Path) -> u64 {
    let Ok(info) = fs::symlink_metadata(path) else {
        return 0;
    };
    if !info.is_dir() {
        return info.len();
    }
    fs::read_dir(path).map(|entries| entries.flatten().map(|e| size(&e.path())).sum()).unwrap_or(0)
}

/// Einer Verknüpfung wird nicht gefolgt, gelöscht wird nur sie selbst.
pub(crate) fn delete(path: &Path) -> std::io::Result<()> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
        Ok(info) if info.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
    }
}

/// Unter Windows geben die Hilfsprozesse der Webansicht ihre Dateien erst nach und nach frei.
fn delete_patiently(path: &Path) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..40 {
        match delete(path) {
            Ok(()) => return Ok(()),
            Err(e) => last = format!("{}: {e}", path.display()),
        }
        thread::sleep(Duration::from_millis(250));
    }
    Err(last)
}

/// macOS hält Einstellungen im Speicher und schriebe die Datei sonst später wieder hin.
#[cfg(target_os = "macos")]
fn forget_preferences(identifier: &str) {
    let _ = Command::new("/usr/bin/defaults").args(["delete", identifier]).stdout(Stdio::null()).stderr(Stdio::null()).status();
}

/// Ohne Schlüsselbund gibt es dort auch nichts zu löschen. Liegt der Schlüssel aber darin, ist er nur gerade
/// nicht erreichbar, etwa bei einer Anmeldung aus der Ferne. Das darf nicht als gelöscht gelten.
fn delete_secrets(identifier: &str) -> Result<(), String> {
    let expected = dirs::config_dir().is_some_and(|dir| protection::key_in_keychain(&dir.join(identifier)));
    if keychain::is_missing() && !expected {
        return Ok(());
    }
    vault::delete_old_entries()?;
    umzug::remove_keys()?;
    keychain::remove(protection::KEYCHAIN_NAME)
}

fn delete_everything(identifier: &str, with_documents: bool) -> Vec<String> {
    let mut problems = Vec::new();
    // Zuerst: Wo der Schlüssel liegt, steht im Ordner der App, der gleich mit verschwindet.
    if let Err(e) = delete_secrets(identifier) {
        problems.push(format!("Schlüsselbund: {e}"));
    }
    #[cfg(target_os = "macos")]
    forget_preferences(identifier);
    let mut paths = Vec::new();
    if with_documents {
        // Zuerst, denn welcher Ordner es ist, steht in einer Datei, die gleich mit verschwindet.
        paths.extend(copies_elsewhere(identifier));
        paths.extend(documents_path());
    }
    paths.extend(app_paths(identifier));
    problems.extend(paths.iter().filter_map(|path| delete_patiently(path).err()));
    problems
}

/// Zeigt das Programm selbst, damit man es gleich mit entfernen kann.
fn show_program() {
    #[cfg(target_os = "macos")]
    if let Some(bundle) = std::env::current_exe().ok().and_then(|exe| bundle_of(&exe)) {
        let _ = Command::new("/usr/bin/open").arg("-R").arg(bundle).status();
    }
    // Über den Explorer, damit Windows bei Bedarf nach der Berechtigung fragt.
    #[cfg(windows)]
    if let Some(uninstaller) = std::env::current_exe().ok().map(|exe| exe.with_file_name("uninstall.exe")).filter(|p| p.is_file()) {
        let _ = Command::new("explorer.exe").arg(uninstaller).spawn();
    }
    #[cfg(target_os = "linux")]
    if let Some(folder) = std::env::var_os("APPIMAGE").and_then(|p| PathBuf::from(p).parent().map(Path::to_path_buf)) {
        let _ = Command::new("xdg-open").arg(folder).spawn();
    }
}

#[cfg(any(target_os = "macos", test))]
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    exe.ancestors().find(|p| p.extension() == Some(OsStr::new("app"))).map(Path::to_path_buf)
}

/// Im Terminal gibt es keine gewählte Sprache, nur die des Systems.
fn say<'a>(german: &'a str, english: &'a str) -> &'a str {
    let language = ["LC_ALL", "LC_MESSAGES", "LANG"].iter().find_map(|name| std::env::var(name).ok().filter(|v| !v.is_empty()));
    if language.is_some_and(|l| !l.starts_with("de")) {
        english
    } else {
        german
    }
}

/// Läuft vor der App. Gibt den Rückgabewert des Programms zurück, wenn der Aufruf nur zum Aufräumen da war.
pub fn handle_command_line(identifier: &str) -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |flag: &str| args.iter().any(|a| a == flag);
    if !has(FLAG) {
        return None;
    }
    let with_documents = !has(KEEP_DOCUMENTS);
    if has(FROM_APP) {
        // Endet die App, schließt das System ihre Seite der Leitung.
        let _ = std::io::stdin().read_to_end(&mut Vec::new());
    }
    if !wait_for_exit(identifier, if has(FROM_APP) { 40 } else { 4 }) {
        eprintln!("{}", say("Thesarium läuft noch. Bitte beende es zuerst.", "Thesarium is still running. Please quit it first."));
        return Some(1);
    }
    // Ohne einen Start seit dem Umzug trüge alles noch den alten Namen und bliebe liegen.
    let chosen: Vec<PathBuf> = dirs::config_dir().and_then(|dir| backups::own_folder(&dir.join(identifier))).into_iter().collect();
    umzug::move_documents(documents_path().as_deref(), &chosen);
    if !has(YES) && !confirmed(identifier, with_documents) {
        println!("{}", say("Es wurde nichts gelöscht.", "Nothing was deleted."));
        return Some(1);
    }
    let problems = delete_everything(identifier, with_documents);
    if has(FROM_APP) {
        show_program();
    }
    if problems.is_empty() {
        println!("{}", say("Alle Daten von Thesarium sind gelöscht.", "All Thesarium data has been deleted."));
        return Some(0);
    }
    eprintln!("{}\n{}", say("Das ließ sich nicht löschen:", "This could not be deleted:"), problems.join("\n"));
    Some(1)
}

fn wait_for_exit(identifier: &str, attempts: u32) -> bool {
    let Some(config) = dirs::config_dir().map(|dir| dir.join(identifier)) else {
        return true;
    };
    for _ in 0..attempts {
        if !instance::is_running(&config) {
            return true;
        }
        thread::sleep(Duration::from_millis(250));
    }
    false
}

fn confirmed(identifier: &str, with_documents: bool) -> bool {
    if !std::io::stdin().is_terminal() {
        eprintln!("{} {YES}", say("Zum Löschen ohne Rückfrage bitte anhängen:", "To delete without being asked, please add:"));
        return false;
    }
    println!(
        "{}",
        say(
            "Thesarium löscht unwiderruflich deine Zugangsdaten und diese Ordner und Dateien:",
            "Thesarium will permanently delete your credentials and these folders and files:"
        )
    );
    let kept_on_request = documents_path().into_iter().chain(copies_elsewhere(identifier)).filter(|_| with_documents);
    for path in app_paths(identifier).into_iter().chain(kept_on_request).filter(|p| exists(p)) {
        println!("  {}", path.display());
    }
    print!("{} ", say("Zum Bestätigen „ja“ eingeben:", "Type “yes” to confirm:"));
    let _ = std::io::stdout().flush();
    let mut answer = String::new();
    std::io::stdin().read_line(&mut answer).is_ok() && ["ja", "yes"].contains(&answer.trim().to_lowercase().as_str())
}

#[derive(Serialize)]
pub struct Remains {
    path: PathBuf,
    size: u64,
    /// Sicherungen und Exporte. Sie lassen sich auf Wunsch behalten.
    in_documents: bool,
}

/// Was beim restlosen Entfernen gelöscht würde.
#[tauri::command(async)]
pub fn removal_preview(app: AppHandle, webview: tauri::Webview) -> Result<Vec<Remains>, String> {
    ensure_main_window(&webview)?;
    let own = app_paths(&app.config().identifier).into_iter().map(|path| (path, false));
    Ok(own
        .chain(documents_path().map(|path| (path, true)))
        .chain(copies_elsewhere(&app.config().identifier).into_iter().map(|path| (path, true)))
        .filter(|(path, _)| exists(path))
        .map(|(path, in_documents)| Remains { size: size(&path), path, in_documents })
        .collect())
}

/// Löscht alles und beendet Thesarium.
#[tauri::command]
pub async fn remove_thesarium(app: AppHandle, webview: tauri::Webview, keep_documents: bool) -> Result<(), String> {
    ensure_main_window(&webview)?;
    // Ein AppImage ist nach dem Beenden nicht mehr eingehängt, deshalb startet dort die Datei selbst.
    let program = match std::env::var_os("APPIMAGE").filter(|_| cfg!(target_os = "linux")) {
        Some(path) => PathBuf::from(path),
        None => std::env::current_exe().map_err(|e| e.to_string())?,
    };
    let mut command = Command::new(program);
    command.args([FLAG, YES, FROM_APP]).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    if keep_documents {
        command.arg(KEEP_DOCUMENTS);
    }
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    // Die Leitung bleibt offen, bis dieser Prozess endet. Darauf wartet der zweite Lauf.
    std::mem::forget(child.stdin.take());

    protection::lock(&app).await?;
    let _ = webview.clear_all_browsing_data();
    app.exit(0);
    Ok(())
}

/// Zeigt die App, wenn der Nutzer sie entfernen, seine Daten aber behalten will.
#[tauri::command(async)]
pub fn show_thesarium_program(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    show_program();
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_folder::TestFolder;

    #[test]
    fn loescht_nur_eigene_ordner() {
        let identifier = "com.example.thesarium-test";
        let paths = app_paths(identifier);
        assert!(!paths.is_empty());
        for path in &paths {
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            let own = name.starts_with(identifier) || name == "com_example_thesarium_test_si.sock" || name == "thesarium";
            assert!(own, "{}", path.display());
            assert!(path.parent().unwrap().components().count() > 2);
        }
        assert!(documents_path().is_none_or(|p| p.ends_with("Thesarium")));
    }

    #[test]
    fn folgt_keinen_verknuepfungen() {
        let folder = TestFolder::new();
        let (target, own) = (folder.path().join("fremd"), folder.path().join("eigen"));
        fs::create_dir_all(target.join("tief")).unwrap();
        fs::write(target.join("wichtig.txt"), "x").unwrap();
        fs::create_dir_all(&own).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&target, own.join("link")).unwrap();
        assert!(size(&target) >= 1);
        delete(&own).unwrap();
        delete(&own).unwrap();
        assert!(!exists(&own));
        assert!(target.join("wichtig.txt").is_file());
    }

    #[test]
    fn findet_das_programm_im_finder() {
        assert_eq!(
            bundle_of(Path::new("/Applications/Thesarium.app/Contents/MacOS/thesarium")),
            Some(PathBuf::from("/Applications/Thesarium.app"))
        );
        assert_eq!(bundle_of(Path::new("/usr/bin/thesarium")), None);
    }
}
