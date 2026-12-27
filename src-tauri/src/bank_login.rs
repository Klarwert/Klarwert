//! Anmeldung bei der Bank: im Browser des Nutzers oder ersatzweise in einem eigenen Fenster.
//!
//! Der Browser ist der übliche Weg. Er zeigt die Adresse der Seite, und der Passwortmanager des Nutzers hilft dort beim Erkennen
//! falscher Seiten. Das Fenster ist privat (keine gespeicherten Cookies) und hat keinen Zugriff auf Thesarium-Befehle.
//! Seine Zugangsdaten tippt der Nutzer auf der Seite von Enable Banking oder der Bank ein, Thesarium liest
//! am Ende nur die Rücksprungadresse mit dem einmaligen Code.

use std::time::Duration;

use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;

use crate::ensure_main_window;

const LABEL: &str = "bank-login";
/// So schmal, dass es bei 1512 Punkten Bildschirmbreite (MacBook) noch neben den Dialog passt
const SIZE: LogicalSize<f64> = LogicalSize { width: 490.0, height: 780.0 };
/// Von der Mitte des Hauptfensters bis neben den Dialog mit der Anleitung (520 breit)
const BESIDE_DIALOG: f64 = 276.0;

/// Kommt die Freigabe in der Banking-App nicht an, wartet die Seite von Enable Banking ohne Ende und
/// ohne Meldung. So lange braucht auch niemand, der erst sein Telefon sucht.
const LIMIT: Duration = Duration::from_secs(600);

/// Jede Anmeldung beginnt bei Enable Banking, erst von dort geht es zur Bank.
fn starts_at_enable_banking(url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && (host == "enablebanking.com" || host.ends_with(".enablebanking.com"))
}

/// Öffnet die Anmeldung im Browser. Andere Adressen darf die Oberfläche hier nicht unterschieben.
#[tauri::command(async)]
pub fn open_bank_page(app: AppHandle, webview: tauri::Webview, url: String) -> Result<(), String> {
    ensure_main_window(&webview)?;
    let start = Url::parse(&url).map_err(|e| format!("login_failed: {e}"))?;
    if !starts_at_enable_banking(&start) {
        return Err("login_failed: Die Anmeldung beginnt nicht bei Enable Banking".to_string());
    }
    app.opener().open_url(start, None::<&str>).map_err(|e| format!("login_failed: {e}"))
}

fn is_redirect(target: &Url, redirect: &Url) -> bool {
    target.scheme() == redirect.scheme()
        && target.host_str() == redirect.host_str()
        && target.port_or_known_default() == redirect.port_or_known_default()
        && target.path().trim_end_matches('/') == redirect.path().trim_end_matches('/')
}

/// Neben dem Dialog, damit seine Hinweise lesbar bleiben, aber nie über den Rand des Bildschirms.
fn beside_dialog(main: (LogicalPosition<f64>, LogicalSize<f64>), screen: (LogicalPosition<f64>, LogicalSize<f64>)) -> LogicalPosition<f64> {
    let ((at, size), (edge, space)) = (main, screen);
    let x = at.x + size.width / 2.0 + BESIDE_DIALOG;
    let y = at.y + (size.height - SIZE.height) / 2.0;
    LogicalPosition {
        x: x.min(edge.x + space.width - SIZE.width).max(edge.x),
        y: y.min(edge.y + space.height - SIZE.height).max(edge.y),
    }
}

fn position(main: &WebviewWindow) -> Option<LogicalPosition<f64>> {
    let scale = main.scale_factor().ok()?;
    let window = (main.outer_position().ok()?.to_logical(scale), main.outer_size().ok()?.to_logical(scale));
    let monitor = main.current_monitor().ok()??;
    Some(beside_dialog(window, (monitor.position().to_logical(scale), monitor.size().to_logical(scale))))
}

/// Liefert die Rücksprungadresse oder `None`, wenn das Fenster vorher geschlossen wurde.
#[tauri::command]
pub async fn open_bank_login(
    app: AppHandle,
    webview: tauri::Webview,
    url: String,
    redirect_url: String,
    title: String,
) -> Result<Option<String>, String> {
    ensure_main_window(&webview)?;
    let start = Url::parse(&url).map_err(|e| format!("login_failed: {e}"))?;
    let redirect = Url::parse(&redirect_url).map_err(|e| format!("login_failed: {e}"))?;
    if start.scheme() != "https" {
        return Err("login_failed: Die Anmeldeseite muss verschlüsselt sein (https)".to_string());
    }
    if let Some(open) = app.get_webview_window(LABEL) {
        let _ = open.set_focus();
        return Err("login_failed: Es ist bereits eine Anmeldung geöffnet".to_string());
    }

    let (sender, mut receiver) = tauri::async_runtime::channel::<Option<String>>(4);
    let on_redirect = sender.clone();
    let mut builder = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(start))
        .title(title)
        .inner_size(SIZE.width, SIZE.height)
        .incognito(true)
        .on_navigation(move |target| {
            if is_redirect(target, &redirect) {
                let _ = on_redirect.try_send(Some(target.to_string()));
                return false;
            }
            target.scheme() == "https" || target.as_str() == "about:blank"
        })
        // Der Titel zeigt immer, auf welcher Seite man gerade ist. Das Fenster hat keine Adresszeile.
        .on_page_load(|window, payload| {
            if let Some(host) = payload.url().host_str() {
                let _ = window.set_title(host);
            }
        });
    if let Some(main) = app.get_webview_window("main") {
        if let Some(LogicalPosition { x, y }) = position(&main) {
            builder = builder.position(x, y);
        }
        // Bleibt vor dem Hauptfenster. Sonst verschwindet es beim ersten Klick dahinter.
        builder = builder.parent(&main).map_err(|e| format!("login_failed: {e}"))?;
    }
    let window = builder.build().map_err(|e| format!("login_failed: {e}"))?;
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = sender.try_send(None);
        }
    });

    let result = tokio::time::timeout(LIMIT, receiver.recv()).await;
    let _ = window.close();
    result.map(Option::flatten).map_err(|_| "login_timeout".to_string())
}

/// Bricht die laufende Anmeldung ab. `open_bank_login` liefert dann `None`.
#[tauri::command]
pub fn close_bank_login(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    app.get_webview_window(LABEL).map_or(Ok(()), |window| window.close()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn im_browser_oeffnet_sich_nur_enable_banking() {
        let allowed = |url: &str| starts_at_enable_banking(&Url::parse(url).unwrap());
        assert!(allowed("https://auth.enablebanking.com/ais/start?sessionid=1"));
        assert!(allowed("https://tilisy.enablebanking.com/welcome"));
        for url in [
            "http://auth.enablebanking.com/ais/start",
            "https://auth.enablebanking.com:8443/ais/start",
            "https://enablebanking.com.example.org/",
            "https://falschenablebanking.com/",
            "https://example.org/auth.enablebanking.com",
            "https://auth.enablebanking.com@example.org/",
            "https://jemand@auth.enablebanking.com/",
            "file:///etc/passwd",
        ] {
            assert!(!allowed(url), "{url}");
        }
    }

    #[test]
    fn erkennt_nur_die_eigene_ruecksprungadresse() {
        let redirect = Url::parse("https://localhost/thesarium/callback").unwrap();
        let hit = Url::parse("https://localhost/thesarium/callback?code=1&state=2").unwrap();
        let miss = Url::parse("https://localhost.example.org/thesarium/callback?code=1").unwrap();
        assert!(is_redirect(&hit, &redirect));
        assert!(!is_redirect(&miss, &redirect));
    }

    #[test]
    fn das_fenster_bleibt_neben_dem_dialog_und_auf_dem_bildschirm() {
        let rect = |x, y, width, height| (LogicalPosition { x, y }, LogicalSize { width, height });
        let at = |main, screen| {
            let LogicalPosition { x, y } = beside_dialog(main, screen);
            (x, y)
        };
        // Großer Bildschirm: rechts neben dem Dialog
        assert_eq!(at(rect(100.0, 50.0, 1200.0, 800.0), rect(0.0, 0.0, 2560.0, 1440.0)), (976.0, 60.0));
        // Kleiner Bildschirm: am rechten Rand, oben nicht abgeschnitten
        assert_eq!(at(rect(0.0, 0.0, 1440.0, 700.0), rect(0.0, 0.0, 1440.0, 900.0)), (950.0, 0.0));
        // MacBook: Der Dialog endet bei 1016 und bleibt ganz frei
        assert_eq!(at(rect(116.0, 66.0, 1280.0, 820.0), rect(0.0, 0.0, 1512.0, 982.0)), (1022.0, 86.0));
        // Zweiter Bildschirm links vom ersten
        assert_eq!(at(rect(-1500.0, 100.0, 1200.0, 900.0), rect(-1920.0, 0.0, 1920.0, 1080.0)), (-624.0, 160.0));
    }
}
