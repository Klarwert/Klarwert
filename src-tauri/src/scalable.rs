//! Ruft das offizielle Kommandozeilenprogramm von Scalable Capital auf.
//!
//! Das Programm kann auch handeln. Klarwert kennt deshalb nur die fünf festen Lesebefehle unten;
//! die Oberfläche kann weder andere Befehle noch eigene Parameter übergeben.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::ensure_main_window;

const TIMEOUT: Duration = Duration::from_secs(60);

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

fn find_binary() -> Option<PathBuf> {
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

fn read_in_background<R: Read + Send + 'static>(source: Option<R>) -> thread::JoinHandle<String> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut reader) = source {
            let _ = reader.read_to_end(&mut bytes);
        }
        String::from_utf8_lossy(&bytes).into_owned()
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

    Ok(CliOutput {
        exit_code: status.code().unwrap_or(-1),
        stdout: stdout.join().unwrap_or_default(),
        stderr: stderr.join().unwrap_or_default(),
    })
}

/// `None`, wenn das Programm nicht installiert ist.
#[tauri::command]
pub async fn scalable_cli(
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
    tauri::async_runtime::spawn_blocking(move || run(&binary, &args))
        .await
        .map_err(|e| e.to_string())?
        .map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
