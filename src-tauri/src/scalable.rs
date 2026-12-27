//! Ruft das offizielle Kommandozeilenprogramm von Scalable Capital auf.
//!
//! Das Programm kann auch handeln. Thesarium kennt deshalb nur die fünf festen Lesebefehle unten;
//! die Oberfläche kann weder andere Befehle noch eigene Parameter übergeben.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::AppHandle;

use crate::ensure_main_window;
use crate::protection::config_folder;

const TIMEOUT: Duration = Duration::from_secs(60);
/// Eine Seite mit 100 Buchungen braucht einen Bruchteil davon.
const MAX_OUTPUT: u64 = 20 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct CliOutput {
    exit_code: i32,
    stdout: String,
    stderr: String,
}

/// `sc` ist unter Windows ein Systemprogramm (Dienststeuerung), dort zählt nur der lange Name.
fn binary_names() -> &'static [&'static str] {
    if cfg!(windows) {
        &["scalable-cli.exe"]
    } else {
        &["scalable-cli", "sc"]
    }
}

pub fn find_binary() -> Option<PathBuf> {
    // Aus dem Dock gestartete Programme kennen den PATH des Terminals nicht.
    let mut dirs: Vec<PathBuf> = ["/opt/homebrew/bin", "/usr/local/bin"]
        .iter()
        .map(PathBuf::from)
        .collect();
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(Path::new(&home).join(".local/bin"));
    }
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    dirs.iter()
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| binary_names().iter().map(move |name| dir.join(name)))
        .find(|candidate| candidate.is_file())
}

/// Merkt sich, welches Programm der Nutzer bestätigt hat. `sc` ist ein kurzer Name, so könnte auch etwas anderes heißen.
const APPROVED_FILE: &str = "scalable-programm.txt";

fn is_approved(config: &Path, binary: &Path) -> bool {
    fs::read_to_string(config.join(APPROVED_FILE)).is_ok_and(|text| Path::new(text.trim_end_matches('\n')) == binary)
}

fn approve(config: &Path, binary: &Path) -> Result<(), String> {
    let text = binary.to_str().ok_or("Der Pfad enthält Zeichen, die Thesarium nicht lesen kann.")?;
    fs::write(config.join(APPROVED_FILE), text).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct Program {
    path: PathBuf,
    approved: bool,
}

/// Das Programm, das Thesarium aufrufen würde. `None`: nicht installiert.
#[tauri::command(async)]
pub fn scalable_program(app: AppHandle, webview: tauri::Webview) -> Result<Option<Program>, String> {
    ensure_main_window(&webview)?;
    let config = config_folder(&app)?;
    Ok(find_binary().map(|path| Program { approved: is_approved(&config, &path), path }))
}

/// Die Oberfläche nennt den Pfad, den der Nutzer gesehen hat. Gilt inzwischen ein anderer, muss sie neu fragen.
#[tauri::command(async)]
pub fn scalable_approve(app: AppHandle, webview: tauri::Webview, path: PathBuf) -> Result<(), String> {
    ensure_main_window(&webview)?;
    if find_binary().as_ref() != Some(&path) {
        return Err("program_unconfirmed: Das Programm hat sich inzwischen geändert".to_string());
    }
    approve(&config_folder(&app)?, &path)
}

fn is_cursor(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 4000
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "+/=_.:-".contains(c))
}

fn build_args(
    command: &str,
    cursor: Option<&str>,
    crypto_cursor: Option<&str>,
) -> Result<Vec<String>, String> {
    let words: &[&str] = match command {
        "whoami" => &["whoami"],
        "portfolios" => &["broker", "portfolios"],
        "holdings" => &["broker", "holdings"],
        "cash" => &["broker", "cash-breakdown"],
        "transactions" => &["broker", "transactions", "--page-size=100"],
        _ => return Err(format!("Unbekannter Befehl: {command}")),
    };
    let mut args: Vec<String> = words.iter().map(|w| w.to_string()).collect();
    if command == "transactions" {
        for (flag, value) in [("--cursor", cursor), ("--crypto-cursor", crypto_cursor)] {
            if let Some(value) = value {
                if !is_cursor(value) {
                    return Err("Ungültige Seitenmarke".to_string());
                }
                args.push(format!("{flag}={value}"));
            }
        }
    }
    args.push("--json".to_string());
    Ok(args)
}

/// `None`, wenn das Programm mehr ausgibt, als eine echte Antwort je braucht.
fn read_in_background<R: Read + Send + 'static>(source: Option<R>) -> thread::JoinHandle<Option<String>> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(reader) = source {
            let _ = reader.take(MAX_OUTPUT + 1).read_to_end(&mut bytes);
        }
        (bytes.len() as u64 <= MAX_OUTPUT).then(|| String::from_utf8_lossy(&bytes).into_owned())
    })
}

fn run(binary: &Path, args: &[String]) -> Result<CliOutput, String> {
    let mut command = Command::new(binary);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let stdout = read_in_background(child.stdout.take());
    let stderr = read_in_background(child.stderr.take());

    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if started.elapsed() > TIMEOUT {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Das Scalable-Programm hat nicht rechtzeitig geantwortet".to_string());
        }
        thread::sleep(Duration::from_millis(50));
    };

    let text = |output: thread::JoinHandle<Option<String>>| {
        output.join().unwrap_or_default().ok_or_else(|| "Das Scalable-Programm hat unerwartet viel ausgegeben".to_string())
    };
    Ok(CliOutput { exit_code: status.code().unwrap_or(-1), stdout: text(stdout)?, stderr: text(stderr)? })
}

/// `None`, wenn das Programm nicht installiert ist.
#[tauri::command]
pub async fn scalable_cli(
    app: AppHandle,
    webview: tauri::Webview,
    command: String,
    cursor: Option<String>,
    crypto_cursor: Option<String>,
) -> Result<Option<CliOutput>, String> {
    ensure_main_window(&webview)?;
    let args = build_args(&command, cursor.as_deref(), crypto_cursor.as_deref())?;
    let Some(binary) = find_binary() else {
        return Ok(None);
    };
    if !is_approved(&config_folder(&app)?, &binary) {
        return Err(format!("program_unconfirmed: {}", binary.display()));
    }
    tauri::async_runtime::spawn_blocking(move || run(&binary, &args))
        .await
        .map_err(|e| e.to_string())?
        .map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_folder::TestFolder;

    #[test]
    fn ein_anderes_programm_braucht_eine_neue_bestaetigung() {
        let folder = TestFolder::new();
        let (own, other) = (Path::new("/opt/homebrew/bin/sc"), Path::new("/Users/test/.local/bin/sc"));
        assert!(!is_approved(folder.path(), own));
        approve(folder.path(), own).unwrap();
        assert!(is_approved(folder.path(), own));
        assert!(!is_approved(folder.path(), other));
    }

    #[test]
    fn kennt_nur_lesebefehle() {
        assert!(build_args("holdings", None, None).is_ok());
        assert!(build_args("buy", None, None).is_err());
        assert!(build_args("broker trade", None, None).is_err());
    }

    #[test]
    fn seitenmarken_koennen_keine_parameter_einschleusen() {
        assert_eq!(
            build_args("transactions", Some("abc=="), None).unwrap(),
            vec!["broker", "transactions", "--page-size=100", "--cursor=abc==", "--json"]
        );
        assert!(build_args("transactions", Some("x --confirm"), None).is_err());
    }

    #[test]
    fn eine_endlose_ausgabe_fuellt_den_speicher_nicht() {
        let read = |length: u64| read_in_background(Some(std::io::repeat(b'x').take(length))).join().unwrap();
        assert_eq!(read(MAX_OUTPUT).map(|text| text.len() as u64), Some(MAX_OUTPUT));
        assert_eq!(read(u64::MAX), None);
    }
}
