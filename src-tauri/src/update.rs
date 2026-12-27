//! Thesarium aktualisieren und in den Ordner „Programme“ legen.
//!
//! Installiert wird nur, was mit dem Schlüssel des Projekts unterschrieben ist. Der öffentliche Teil steht
//! wie die Adresse in `tauri.conf.json`. Die Oberfläche kann beides nicht ändern, sie sagt nur „suchen“,
//! „laden“ und „installieren“.

use std::sync::Mutex;
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{ensure_main_window, protection};

/// Die gefundene Version und, sobald geladen und geprüft, ihr Paket
#[derive(Default)]
pub struct Found(Mutex<Option<(Update, Vec<u8>)>>);

fn text(error: impl ToString) -> String {
    error.to_string()
}

/// Nummer der neuen Version. `None`: Thesarium ist aktuell.
#[tauri::command]
pub async fn update_check(app: AppHandle, webview: tauri::Webview, found: State<'_, Found>) -> Result<Option<String>, String> {
    ensure_main_window(&webview)?;
    let updater = app
        .updater_builder()
        .configure_client(|client| client.connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(60)))
        // Windows: Sonst verschwände das Fenster schon vor dem Start des Installationsprogramms. Blockiert das ein
        // Virenscanner, liefe Thesarium unsichtbar weiter, und niemand sähe die Meldung.
        .on_before_exit(|| {})
        .build()
        .map_err(text)?;
    let update = updater.check().await.map_err(text)?;
    let version = update.as_ref().map(|update| update.version.clone());
    *found.0.lock().map_err(text)? = update.map(|update| (update, Vec::new()));
    Ok(version)
}

/// Lädt die gefundene Version und prüft ihre Unterschrift. Meldet den Fortschritt in Prozent.
#[tauri::command]
pub async fn update_download(webview: tauri::Webview, found: State<'_, Found>, progress: Channel<u64>) -> Result<(), String> {
    ensure_main_window(&webview)?;
    if applications::must_move() {
        return Err("Leg Thesarium zuerst in den Ordner „Programme“. Vom Installationsfenster aus kann es sich nicht aktualisieren.".to_string());
    }
    let update = found.0.lock().map_err(text)?.as_ref().map(|(update, _)| update.clone());
    let update = update.ok_or("Bitte such zuerst nach einer neuen Version")?;
    let (mut loaded, mut shown) = (0, 0);
    let package = update
        .download(
            |bytes, total| {
                loaded += bytes as u64;
                let percent = total.filter(|total| *total > 0).map_or(0, |total| loaded * 100 / total);
                if percent > shown {
                    shown = percent;
                    let _ = progress.send(percent);
                }
            },
            || {},
        )
        .await
        .map_err(text)?;
    *found.0.lock().map_err(text)? = Some((update, package));
    Ok(())
}

/// Ersetzt Thesarium durch die geladene Version und startet neu. Unter Windows erledigt beides das
/// Installationsprogramm.
#[tauri::command]
pub async fn update_install(app: AppHandle, webview: tauri::Webview, found: State<'_, Found>) -> Result<(), String> {
    ensure_main_window(&webview)?;
    let ready = found.0.lock().map_err(text)?.take().filter(|(_, package)| !package.is_empty());
    let (update, package) = ready.ok_or("Bitte lade die neue Version zuerst")?;
    let again = update.clone();
    let installed = tauri::async_runtime::spawn_blocking(move || update.install(package)).await.map_err(text).and_then(|done| done.map_err(text));
    if let Err(error) = installed {
        // Etwa die Passwortfrage abgebrochen: Der nächste Klick soll es noch einmal versuchen können.
        *found.0.lock().map_err(text)? = Some((again, Vec::new()));
        return Err(error);
    }
    protection::lock(&app).await?;
    applications::restart(&app)
}

/// Läuft Thesarium noch vom Installationsfenster (macOS)?
#[tauri::command]
pub fn must_move_to_applications(webview: tauri::Webview) -> Result<bool, String> {
    ensure_main_window(&webview)?;
    Ok(applications::must_move())
}

/// Legt Thesarium in „Programme“, startet es von dort und wirft das Installationsfenster aus.
#[tauri::command]
pub async fn move_to_applications(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || applications::move_there(&handle)).await.map_err(text)??;
    protection::lock(&app).await?;
    app.exit(0);
    Ok(())
}

/// Gibt dem Programm nach dem Update seinen neuen Namen. `true`: Es startet gleich von dort neu.
pub fn take_new_name() -> bool {
    applications::take_new_name()
}

#[cfg(not(target_os = "macos"))]
mod applications {
    use tauri::AppHandle;

    /// Unter Windows und Linux übernimmt das die Installation.
    pub fn take_new_name() -> bool {
        false
    }

    pub fn must_move() -> bool {
        false
    }

    pub fn move_there(_app: &AppHandle) -> Result<(), String> {
        Err("Das gibt es nur auf dem Mac".to_string())
    }

    pub fn restart(app: &AppHandle) -> Result<(), String> {
        app.restart()
    }
}

/// Ein Programm auf dem Installationsabbild ist schreibgeschützt: Es kann sich nicht aktualisieren, Spotlight
/// findet es nicht, und nach dem Auswerfen ist es weg.
#[cfg(target_os = "macos")]
mod applications {
    use std::ffi::{CStr, CString};
    use std::fs;
    use std::os::unix::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};

    use tauri::AppHandle;

    use crate::removal::bundle_of;
    use crate::umzug::OLD_BUNDLE;

    const FOLDER: &str = "/Applications";

    /// Wartet auf das Ende dieses Prozesses. Vorher brächte macOS nur das alte Fenster nach vorn.
    const START_AFTER_EXIT: &str = r#"
        while /bin/kill -0 "$1" 2>/dev/null; do /bin/sleep 0.2; done
        /usr/bin/open "$2"
        [ -z "$3" ] || /usr/sbin/diskutil eject "$3""#;

    fn own_bundle() -> Option<PathBuf> {
        bundle_of(&std::env::current_exe().ok()?)
    }

    /// Woher ein schreibgeschütztes Programm stammt. `None`, wenn es an einem beschreibbaren Ort liegt.
    pub(super) fn read_only_source(bundle: &Path) -> Option<PathBuf> {
        let path = CString::new(bundle.as_os_str().as_bytes()).ok()?;
        // SAFETY: `statfs` liest den Pfad und füllt nur die übergebene Struktur. Null ist darin überall gültig.
        let (failed, info) = unsafe {
            let mut info: libc::statfs = std::mem::zeroed();
            (libc::statfs(path.as_ptr(), &mut info) != 0, info)
        };
        if failed || info.f_flags & libc::MNT_RDONLY as u32 == 0 {
            return None;
        }
        // Geladene Programme startet macOS unter einem zufälligen Pfad. Woher sie stammen, steht im Dateisystem.
        // SAFETY: Der Kern schließt den Namen mit einer Null ab.
        let from = unsafe { CStr::from_ptr(info.f_mntfromname.as_ptr()) };
        let from = PathBuf::from(from.to_string_lossy().into_owned());
        Some(if bundle_of(&from).is_some() { from } else { bundle.to_path_buf() })
    }

    pub(super) fn volume_of(source: &Path) -> Option<&Path> {
        source.ancestors().find(|path| path.parent() == Some(Path::new("/Volumes")))
    }

    pub fn must_move() -> bool {
        own_bundle().is_some_and(|bundle| read_only_source(&bundle).is_some())
    }

    /// Ein Update ersetzt nur den Inhalt. Im Finder und im Dock hieße das Programm sonst weiter wie früher.
    pub fn take_new_name() -> bool {
        let Some((old, new)) = own_bundle().and_then(|bundle| renamed(&bundle).map(|new| (bundle, new))) else {
            return false;
        };
        fs::rename(&old, &new).is_ok() && start_after_exit(&new, None).is_ok()
    }

    /// `None`: Es heißt schon richtig, oder unter dem neuen Namen liegt schon etwas.
    pub(super) fn renamed(bundle: &Path) -> Option<PathBuf> {
        let new = bundle.with_file_name("Thesarium.app");
        (bundle.ends_with(OLD_BUNDLE) && fs::symlink_metadata(&new).is_err()).then_some(new)
    }

    pub fn restart(app: &AppHandle) -> Result<(), String> {
        start_after_exit(&own_bundle().ok_or("Thesarium findet sich selbst nicht")?, None)?;
        app.exit(0);
        Ok(())
    }

    pub fn move_there(app: &AppHandle) -> Result<(), String> {
        let bundle = own_bundle().ok_or("Thesarium findet sich selbst nicht")?;
        let source = read_only_source(&bundle).ok_or("Thesarium liegt schon an einem festen Ort")?;
        let target = Path::new(FOLDER).join(bundle.file_name().unwrap_or_default());
        // Ein altes Installationsfenster darf keine neuere Version ersetzen. Dieselbe schon: Wer sie von Hand kopiert
        // hat, müsste sie sonst noch einmal in macOS freigeben.
        if version_of(&target).is_none_or(|installed| installed <= app.package_info().version) {
            replace(&bundle, &target)?;
        }
        start_after_exit(&target, volume_of(&source))
    }

    fn version_of(bundle: &Path) -> Option<semver::Version> {
        let output = Command::new("/usr/bin/defaults").arg("read").arg(bundle.join("Contents/Info")).arg("CFBundleShortVersionString").output().ok()?;
        String::from_utf8_lossy(&output.stdout).trim().parse().ok()
    }

    /// Kopiert zuerst daneben. Bricht etwas ab, bleibt das bisherige Programm heil.
    ///
    /// `--noqtn` lässt die Markierung „aus dem Internet“ weg. Der Nutzer hat genau dieses Programm gerade in
    /// macOS freigegeben, sonst liefe es nicht. Mit ihr müsste er die Kopie noch einmal freigeben.
    pub(super) fn replace(bundle: &Path, target: &Path) -> Result<(), String> {
        let (fresh, old) = (target.with_extension("neu"), target.with_extension("alt"));
        for leftover in [&fresh, &old] {
            let _ = fs::remove_dir_all(leftover);
        }
        let copied = Command::new("/usr/bin/ditto").arg("--noqtn").arg(bundle).arg(&fresh).output().map_err(|e| e.to_string())?;
        if !copied.status.success() {
            let _ = fs::remove_dir_all(&fresh);
            return Err(String::from_utf8_lossy(&copied.stderr).trim().to_string());
        }
        let had_old = fs::symlink_metadata(target).is_ok();
        if had_old {
            fs::rename(target, &old).map_err(|e| e.to_string())?;
        }
        if let Err(e) = fs::rename(&fresh, target) {
            if had_old {
                let _ = fs::rename(&old, target);
            }
            return Err(e.to_string());
        }
        let _ = fs::remove_dir_all(&old);
        Ok(())
    }

    fn start_after_exit(bundle: &Path, eject: Option<&Path>) -> Result<(), String> {
        Command::new("/bin/sh")
            .args(["-c", START_AFTER_EXIT, "thesarium", &std::process::id().to_string()])
            .arg(bundle)
            .arg(eject.unwrap_or(Path::new("")))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::fs;
    use std::path::Path;

    use super::applications::{read_only_source, renamed, replace, volume_of};
    use crate::umzug::OLD_BUNDLE;
    use crate::test_folder::TestFolder;

    #[test]
    fn erkennt_das_installationsfenster() {
        assert_eq!(read_only_source(Path::new("/Applications")), None);
        assert_eq!(read_only_source(Path::new("/gibt/es/nicht")), None);
        // Die Systemprogramme liegen auf einem schreibgeschützten Teil der Platte.
        let system = Path::new("/System/Applications/Calculator.app");
        assert_eq!(read_only_source(system).as_deref(), Some(system));
        assert_eq!(volume_of(Path::new("/Volumes/Thesarium 1/Thesarium.app")), Some(Path::new("/Volumes/Thesarium 1")));
        assert_eq!(volume_of(Path::new("/Users/ich/Downloads/Thesarium.app")), None);
    }

    #[test]
    fn gibt_dem_programm_nur_einmal_seinen_neuen_namen() {
        let folder = TestFolder::new();
        let (old, new) = (folder.path().join(OLD_BUNDLE), folder.path().join("Thesarium.app"));
        assert_eq!(renamed(&old), Some(new.clone()));
        assert_eq!(renamed(&new), None);
        assert_eq!(renamed(&folder.path().join(format!("Mein {OLD_BUNDLE}"))), None);
        fs::create_dir(&new).unwrap();
        assert_eq!(renamed(&old), None);
    }

    #[test]
    fn ersetzt_das_programm_und_laesst_nichts_liegen() {
        let folder = TestFolder::new();
        let (source, target) = (folder.path().join("neu/Thesarium.app"), folder.path().join("Thesarium.app"));
        for (bundle, content) in [(&source, "neu"), (&target, "alt")] {
            fs::create_dir_all(bundle.join("Contents")).unwrap();
            fs::write(bundle.join("Contents/Info.plist"), content).unwrap();
        }
        fs::write(target.join("Contents/Rest"), "alt").unwrap();
        replace(&source, &target).unwrap();
        assert_eq!(fs::read_to_string(target.join("Contents/Info.plist")).unwrap(), "neu");
        assert!(!target.join("Contents/Rest").exists());

        assert!(replace(&folder.path().join("fehlt.app"), &target).is_err());
        assert!(target.join("Contents/Info.plist").is_file());
        let left: Vec<_> = fs::read_dir(folder.path()).unwrap().map(|entry| entry.unwrap().file_name()).collect();
        assert_eq!(left.len(), 2, "{left:?}");
    }
}
