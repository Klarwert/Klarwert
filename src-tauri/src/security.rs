//! Prüft auf Knopfdruck, ob der Schutz wirklich da ist.
//!
//! Jede Angabe stammt aus einer Prüfung, die gerade eben stattgefunden hat, keine aus einer Einstellung.
//! Nur so darf die Oberfläche „verschlüsselt“ oder „geprüft“ sagen.

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::backups::{self, Checked};
use crate::database_file::{is_intact, kind, Kind, DATABASE};
use crate::ensure_main_window;
use crate::protection::{config_folder, required, Unlocked};
use crate::scalable;

/// Stürzt Thesarium ab, soll kein Abbild des Speichers mit Schlüssel und Buchungen auf der Platte landen.
/// Gilt auch für alle Programme, die Thesarium startet.
#[cfg(unix)]
pub fn forbid_core_dumps() {
    let none = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
    // SAFETY: Der Zeiger gilt für die Dauer des Aufrufs, mehr verlangt setrlimit nicht.
    if unsafe { libc::setrlimit(libc::RLIMIT_CORE, &none) } != 0 {
        eprintln!("Speicherabbilder ließen sich nicht abschalten: {}", std::io::Error::last_os_error());
    }
}

#[cfg(not(unix))]
pub fn forbid_core_dumps() {}

#[derive(Serialize)]
pub struct Report {
    /// Am Anfang der Datei abgelesen: Unverschlüsselt stünde dort „SQLite format 3“.
    encrypted: bool,
    /// Die laufende Datenbank ließ sich vollständig lesen.
    intact: bool,
    /// Neueste Sicherung im üblichen Ordner
    backup: Option<Checked>,
    /// Neueste Sicherung im Ordner nach Wahl
    copy: Option<Checked>,
    /// Das Programm von Scalable, das Thesarium aufrufen würde
    scalable: Option<PathBuf>,
}

#[tauri::command]
pub async fn security_check(app: AppHandle, webview: tauri::Webview) -> Result<Report, String> {
    ensure_main_window(&webview)?;
    let state = app.state::<Unlocked>();
    let _turn = state.turn.lock().await;
    let secret = required(&app)?;
    let config = config_folder(&app)?;
    let database = config.join(DATABASE);
    let chosen: Vec<PathBuf> = backups::own_folder(&config).into_iter().collect();
    Ok(Report {
        encrypted: kind(&database) == Ok(Kind::Encrypted),
        intact: is_intact(&database, &secret).await,
        backup: backups::check_newest(&backups::standard_folders(&app), &secret).await,
        copy: backups::check_newest(&chosen, &secret).await,
        scalable: scalable::find_binary(),
    })
}

#[cfg(all(test, unix))]
mod tests {
    #[test]
    fn ein_absturz_hinterlaesst_kein_speicherabbild() {
        super::forbid_core_dumps();
        let mut limit = libc::rlimit { rlim_cur: 1, rlim_max: 1 };
        assert_eq!(unsafe { libc::getrlimit(libc::RLIMIT_CORE, &mut limit) }, 0);
        assert_eq!((limit.rlim_cur, limit.rlim_max), (0, 0));
    }
}
