//! Die Schlüsseldatei von Enable Banking: auswählen und danach in den Papierkorb legen.
//!
//! Sie liegt nach dem Einrichten lesbar im Ordner „Downloads“. Thesarium merkt sich genau die Datei, die im Dialog des
//! Systems gewählt wurde. Die Oberfläche nennt keinen Pfad und kann deshalb auch keine andere Datei wegwerfen.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::ensure_main_window;

/// Ein RSA-Schlüssel mit 4096 Bit braucht gut 3 KB.
const MAX_SIZE: u64 = 64 * 1024;

#[derive(Default)]
pub struct Chosen(Mutex<Option<PathBuf>>);

#[derive(Debug, PartialEq, Serialize)]
pub struct KeyFile {
    name: String,
    pem: String,
}

fn read(path: &Path) -> Result<KeyFile, String> {
    let mut pem = String::new();
    let file = fs::File::open(path).map_err(|e| e.to_string())?;
    // Was kein Text ist, ist auch kein Schlüssel.
    let read = file.take(MAX_SIZE + 1).read_to_string(&mut pem).unwrap_or(0) as u64;
    if read > MAX_SIZE || !pem.contains("PRIVATE KEY-----") {
        return Err("invalid_key: In dieser Datei steht kein privater Schlüssel".to_string());
    }
    Ok(KeyFile { name: path.file_name().unwrap_or_default().to_string_lossy().into_owned(), pem })
}

/// `None`: abgebrochen
#[tauri::command(async)]
pub fn pick_key_file(app: AppHandle, webview: tauri::Webview) -> Result<Option<KeyFile>, String> {
    ensure_main_window(&webview)?;
    let Some(file) = app.dialog().file().add_filter("Enable Banking", &["pem"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    let key = read(&path)?;
    *app.state::<Chosen>().0.lock().map_err(|e| e.to_string())? = Some(path);
    Ok(Some(key))
}

/// Legt die gewählte Datei in den Papierkorb, aber nur einmal und nur, wenn dort immer noch der Schlüssel steht.
fn discard(chosen: &Chosen, trash: impl Fn(&Path) -> Result<(), String>) -> Result<(), String> {
    let mut chosen = chosen.0.lock().map_err(|e| e.to_string())?;
    let path = chosen.as_ref().ok_or("Es ist keine Schlüsseldatei ausgewählt")?;
    read(path)?;
    trash(path)?;
    *chosen = None;
    Ok(())
}

#[tauri::command(async)]
pub fn trash_key_file(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    discard(&app.state::<Chosen>(), move_to_trash)
}

#[cfg(target_os = "macos")]
fn move_to_trash(path: &Path) -> Result<(), String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let text = path.to_str().ok_or("Der Name der Datei enthält Zeichen, die Thesarium nicht lesen kann.")?;
    let url = NSURL::fileURLWithPath(&NSString::from_str(text));
    NSFileManager::defaultManager().trashItemAtURL_resultingItemURL_error(&url, None).map_err(|e| e.localizedDescription().to_string())
}

#[cfg(windows)]
fn move_to_trash(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW,
    };
    // Windows erwartet eine Liste von Pfaden, die mit einer doppelten Null endet.
    let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
    // SAFETY: Alle Felder dürfen null sein.
    let mut operation: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    operation.wFunc = FO_DELETE;
    operation.pFrom = from.as_ptr();
    operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as _;
    // SAFETY: `from` lebt länger als der Aufruf und endet mit zwei Nullen.
    let result = unsafe { SHFileOperationW(&mut operation) };
    if result == 0 && operation.fAnyOperationsAborted == 0 {
        Ok(())
    } else {
        Err(format!("Windows meldet Fehler {result}"))
    }
}

/// `gio` gehört zu GLib, ohne das Thesarium nicht läuft. Fehlt der Befehl, bleibt die Datei liegen und es gibt eine Meldung.
#[cfg(target_os = "linux")]
fn move_to_trash(path: &Path) -> Result<(), String> {
    let output = std::process::Command::new("gio").args(["trash", "--"]).arg(path).output().map_err(|e| e.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_folder::TestFolder;

    const PEM: &str = "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n";

    fn delete(path: &Path) -> Result<(), String> {
        fs::remove_file(path).map_err(|e| e.to_string())
    }

    #[test]
    fn nur_die_gewaehlte_schluesseldatei_landet_im_papierkorb() {
        let folder = TestFolder::new();
        let (key, other) = (folder.path().join("app.pem"), folder.path().join("fotos.txt"));
        fs::write(&key, PEM).unwrap();
        fs::write(&other, "Urlaub").unwrap();

        let chosen = Chosen::default();
        assert!(discard(&chosen, delete).is_err());
        *chosen.0.lock().unwrap() = Some(key.clone());
        discard(&chosen, delete).unwrap();
        assert!(!key.exists() && other.exists());

        // Danach gilt die Auswahl nicht mehr, auch nicht für eine neue Datei mit demselben Namen.
        fs::write(&key, PEM).unwrap();
        assert!(discard(&chosen, delete).is_err());
        // Steht an der Stelle inzwischen etwas anderes, bleibt es liegen.
        fs::write(&key, "Steuererklärung").unwrap();
        *chosen.0.lock().unwrap() = Some(key.clone());
        assert!(discard(&chosen, delete).is_err());
        assert!(key.exists());
    }

    #[test]
    fn liest_nur_schluesseldateien() {
        let folder = TestFolder::new();
        let path = folder.path().join("app.pem");
        fs::write(&path, PEM).unwrap();
        assert_eq!(read(&path), Ok(KeyFile { name: "app.pem".to_string(), pem: PEM.to_string() }));
        fs::write(&path, [0xff, 0xfe, 0x00]).unwrap();
        assert!(read(&path).is_err());
        fs::write(&path, PEM.to_string() + &"x".repeat(MAX_SIZE as usize)).unwrap();
        assert!(read(&path).is_err());
    }
}
