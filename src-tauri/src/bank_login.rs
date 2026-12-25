//! Eigenes Fenster für die Anmeldung auf der Seite der Bank.
//!
//! Das Fenster ist privat (keine gespeicherten Cookies) und hat keinen Zugriff auf Klarwert-Befehle.
//! Zugangsdaten tippt der Nutzer direkt bei der Bank ein, Klarwert liest am Ende nur die
//! Rücksprungadresse mit dem einmaligen Code.

use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::ensure_main_window;

const LABEL: &str = "bank-login";

fn is_redirect(target: &Url, redirect: &Url) -> bool {
    target.scheme() == redirect.scheme()
        && target.host_str() == redirect.host_str()
        && target.port_or_known_default() == redirect.port_or_known_default()
        && target.path().trim_end_matches('/') == redirect.path().trim_end_matches('/')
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
    let start = Url::parse(&url).map_err(|e| e.to_string())?;
    let redirect = Url::parse(&redirect_url).map_err(|e| e.to_string())?;
    if start.scheme() != "https" {
        return Err("Die Anmeldeseite muss verschlüsselt sein (https)".to_string());
    }
    if let Some(open) = app.get_webview_window(LABEL) {
        let _ = open.set_focus();
        return Err("Es ist bereits eine Anmeldung geöffnet".to_string());
    }

    let (sender, mut receiver) = tauri::async_runtime::channel::<Option<String>>(4);
    let on_redirect = sender.clone();
    let window = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(start))
        .title(title)
        .inner_size(560.0, 780.0)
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
        })
        .build()
        .map_err(|e| e.to_string())?;
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = sender.try_send(None);
        }
    });

    let result = receiver.recv().await.flatten();
    let _ = window.close();
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn erkennt_nur_die_eigene_ruecksprungadresse() {
        let redirect = Url::parse("https://localhost/klarwert/callback").unwrap();
        let hit = Url::parse("https://localhost/klarwert/callback?code=1&state=2").unwrap();
        let miss = Url::parse("https://localhost.example.org/klarwert/callback?code=1").unwrap();
        assert!(is_redirect(&hit, &redirect));
        assert!(!is_redirect(&miss, &redirect));
    }
}
