//! Zeigt dem Aufräumen im Terminal, ob Thesarium gerade läuft.
//!
//! Die App hält eine Sperre auf eine leere Datei. Endet sie, auch durch einen Absturz, gibt das
//! System die Sperre von selbst frei.

use std::fs::{create_dir_all, File, TryLockError};
use std::path::Path;

const FILE: &str = "laeuft.lock";

/// Die Sperre gilt, solange der Rückgabewert lebt.
pub fn claim(config: &Path) -> Option<File> {
    create_dir_all(config).ok()?;
    let file = File::create(config.join(FILE)).ok()?;
    file.try_lock().ok()?;
    Some(file)
}

pub fn is_running(config: &Path) -> bool {
    let Ok(file) = File::open(config.join(FILE)) else {
        return false;
    };
    matches!(file.try_lock_shared(), Err(TryLockError::WouldBlock))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_folder::TestFolder;

    #[test]
    fn erkennt_die_laufende_app() {
        let folder = TestFolder::new();
        assert!(!is_running(folder.path()));
        let claimed = claim(folder.path());
        assert!(claimed.is_some() && is_running(folder.path()));
        drop(claimed);
        assert!(!is_running(folder.path()));
    }
}
