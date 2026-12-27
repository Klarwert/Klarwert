//! Zugriff auf den Schlüsselbund des Systems: Schlüsselbund (macOS), Anmeldeinformationsverwaltung
//! (Windows), Secret Service wie GNOME Keyring oder KWallet (Linux).
//!
//! Hier liegt genau ein Wert: der Schlüssel der Datenbank. Zugangsdaten zu Banken liegen damit
//! verschlüsselt in einer Datei (`vault.rs`).

use std::sync::OnceLock;

static SERVICE: OnceLock<String> = OnceLock::new();

/// Alle Einträge laufen unter der Kennung der App. Ein Testbau mit eigener Kennung kommt so nie an
/// die echten Zugangsdaten.
pub fn init(identifier: &str) {
    let _ = SERVICE.set(identifier.to_string());
}

fn service() -> Result<&'static str, String> {
    SERVICE.get().map(String::as_str).ok_or_else(|| "Der Schlüsselbund ist noch nicht bereit".to_string())
}

/// Ein fehlender Eintrag ist `None`. Ein gesperrter Schlüsselbund ist ein Fehler, sonst würde beim
/// nächsten Speichern ein leerer Wert den echten Schlüssel ersetzen.
pub fn read(name: &str) -> Result<Option<String>, String> {
    system::read(service()?, name)
}

/// Aus dem Eintrag einer anderen Kennung, nur für den Umzug
pub fn read_from(service: &str, name: &str) -> Result<Option<String>, String> {
    system::read(service, name)
}

pub fn remove_from(service: &str, name: &str) -> Result<(), String> {
    system::remove(service, name)
}

pub fn write(name: &str, value: &str) -> Result<(), String> {
    system::write(service()?, name, value)
}

pub fn remove(name: &str) -> Result<(), String> {
    system::remove(service()?, name)
}

/// Schlanke Linux-Desktops haben gar keinen Schlüsselbund, oder er ist nur gerade nicht erreichbar.
pub fn is_missing() -> bool {
    system::is_missing()
}

#[cfg(not(target_os = "macos"))]
mod system {
    use keyring::{Entry, Error};

    fn entry(service: &str, name: &str) -> Result<Entry, String> {
        Entry::new(service, name).map_err(|e| e.to_string())
    }

    pub fn read(service: &str, name: &str) -> Result<Option<String>, String> {
        match entry(service, name)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn is_missing() -> bool {
        matches!(Entry::new("thesarium", "test"), Err(Error::NoDefaultStore))
    }

    pub fn write(service: &str, name: &str, value: &str) -> Result<(), String> {
        entry(service, name)?.set_password(value).map_err(|e| e.to_string())
    }

    pub fn remove(service: &str, name: &str) -> Result<(), String> {
        match entry(service, name)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

/// macOS bindet einen Eintrag an das Programm, das ihn anlegt. Ohne Zertifikat von Apple gilt jede neue
/// Version als fremd, und nach jedem Update käme die Frage nach dem Mac-Passwort. Legt Apples eigenes
/// Werkzeug den Eintrag an, bleibt sie aus. Der Preis: Andere Programme desselben Benutzers könnten den
/// Eintrag ebenso lesen, wie unter Windows und Linux. Davor schützt das App-Passwort.
#[cfg(target_os = "macos")]
mod system {
    use std::io::Write;
    use std::process::{Command, Output, Stdio};

    const TOOL: &str = "/usr/bin/security";
    /// errSecItemNotFound
    const NOT_FOUND: i32 = 44;

    fn failed(output: &Output) -> String {
        let text = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if text.is_empty() { "Der Schlüsselbund antwortet nicht".to_string() } else { text }
    }

    fn run(action: &str, service: &str, name: &str, more: &[&str]) -> Result<Output, String> {
        Command::new(TOOL).args([action, "-s", service, "-a", name]).args(more).stdin(Stdio::null()).output().map_err(|e| e.to_string())
    }

    pub fn read(service: &str, name: &str) -> Result<Option<String>, String> {
        let output = run("find-generic-password", service, name, &["-w"])?;
        match output.status.code() {
            Some(0) => Ok(Some(String::from_utf8_lossy(&output.stdout).trim().to_string())),
            Some(NOT_FOUND) => Ok(None),
            _ => Err(failed(&output)),
        }
    }

    pub fn is_missing() -> bool {
        false
    }

    /// Der Wert geht über die Eingabe. Als Argument stünde er in der Liste der laufenden Programme.
    pub fn write(service: &str, name: &str, value: &str) -> Result<(), String> {
        let safe = |text: &str| text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.'));
        if ![service, name, value].into_iter().all(safe) {
            return Err("Dieser Wert passt nicht in den Schlüsselbund".to_string());
        }
        let mut tool = Command::new(TOOL)
            .arg("-i")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let line = format!("add-generic-password -U -s {service} -a {name} -l Thesarium -w {value}\n");
        tool.stdin.take().ok_or("Der Schlüsselbund antwortet nicht")?.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        let output = tool.wait_with_output().map_err(|e| e.to_string())?;
        // Im Eingabemodus meldet das Werkzeug Fehler nur als Text.
        if output.status.success() && output.stderr.is_empty() { Ok(()) } else { Err(failed(&output)) }
    }

    pub fn remove(service: &str, name: &str) -> Result<(), String> {
        let output = run("delete-generic-password", service, name, &[])?;
        match output.status.code() {
            Some(0 | NOT_FOUND) => Ok(()),
            _ => Err(failed(&output)),
        }
    }
}
