//! Einziger Weg, auf dem Thesarium Bank- und Kursdaten abruft.
//!
//! Die Oberfläche darf nur Adressen aufrufen, die in `http_rules.json` stehen. Das ist nicht nur
//! Ordnung, sondern Schutz: Der comdirect-Zugang kennt keinen reinen Lesemodus, mit demselben Token
//! wären auch Überweisungen und Orders möglich. Solche Adressen fehlen in der Liste, deshalb kann
//! Thesarium sie auch dann nicht aufrufen, wenn in der Oberfläche etwas schiefgeht.
//!
//! Womit sich Thesarium anmeldet, setzt `auth.rs` ein. Eigene Anmeldedaten nimmt der Abruf nicht an.

use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

use base64::prelude::{Engine, BASE64_STANDARD};
use reqwest::{header::HeaderValue, redirect, Client, Method, Url};
use serde::{Deserialize, Serialize};

use crate::auth::Auth;
use crate::{ensure_main_window, vault};

const MAX_RESPONSE_BYTES: usize = 20 * 1024 * 1024;

const ALLOWED_REQUEST_HEADERS: &[&str] = &[
    "accept",
    "content-type",
    "x-http-request-info",
    "x-once-authentication",
    "x-once-authentication-info",
];

const RETURNED_RESPONSE_HEADERS: &[&str] =
    &["content-type", "retry-after", "x-once-authentication-info"];

#[derive(Debug, Deserialize)]
struct Rule {
    host: String,
    method: String,
    path: String,
}

#[derive(Deserialize)]
pub struct HttpRequest {
    method: String,
    url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    body: Option<String>,
    auth: Option<Auth>,
}

#[derive(Debug, Serialize)]
pub struct HttpResponse {
    status: u16,
    headers: HashMap<String, String>,
    body: String,
}

fn rules() -> &'static [Rule] {
    static RULES: OnceLock<Vec<Rule>> = OnceLock::new();
    RULES.get_or_init(|| {
        serde_json::from_str(include_str!("http_rules.json")).expect("http_rules.json ist ungültig")
    })
}

/// `*` steht für genau ein nicht leeres Pfadsegment.
fn path_matches(pattern: &str, path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    if lower.contains("%2f") || lower.contains("%5c") || path.contains('\\') {
        return false;
    }
    let expected: Vec<&str> = pattern.split('/').collect();
    let actual: Vec<&str> = path.split('/').collect();
    expected.len() == actual.len()
        && expected
            .iter()
            .zip(actual.iter())
            .all(|(e, a)| if *e == "*" { !a.is_empty() } else { e == a })
}

fn check_allowed(method: &str, url: &str) -> Result<Url, String> {
    let parsed = Url::parse(url).map_err(|e| format!("Ungültige Adresse: {e}"))?;
    let plain = parsed.scheme() == "https"
        && parsed.port().is_none()
        && parsed.username().is_empty()
        && parsed.password().is_none();
    let host = parsed.host_str().unwrap_or_default();
    let listed = rules()
        .iter()
        .any(|r| r.host == host && r.method == method && path_matches(&r.path, parsed.path()));
    if plain && listed {
        Ok(parsed)
    } else {
        Err(format!(
            "Thesarium darf diese Adresse nicht aufrufen: {method} {host}{}",
            parsed.path()
        ))
    }
}

fn client() -> Result<&'static Client, String> {
    static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            // Schlägt nur fehl, wenn der Updater den Anbieter schon gesetzt hat.
            // rustls rät zu aws-lc-rs, weil ring keine Verfahren gegen Quantencomputer hat. ring bleibt sicher
            // und baut überall ohne weitere Werkzeuge.
            #[allow(deprecated)]
            let _ = rustls::crypto::ring::default_provider().install_default();
            Client::builder()
                .user_agent("Thesarium")
                .redirect(redirect::Policy::none())
                .connect_timeout(Duration::from_secs(15))
                .timeout(Duration::from_secs(60))
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(|e| e.clone())
}

/// comdirect liefert Fehlertexte teils als ISO-8859-1 aus.
fn decode_body(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => bytes.iter().map(|b| *b as char).collect(),
    }
}

#[tauri::command]
pub async fn http_request(
    webview: tauri::Webview,
    request: HttpRequest,
) -> Result<HttpResponse, String> {
    ensure_main_window(&webview)?;
    let url = check_allowed(&request.method, &request.url)?;
    Auth::check(request.auth.as_ref(), &url)?;
    let extra = match &request.auth {
        Some(auth) => auth.extra(&vault::Stored(&webview))?,
        None => Default::default(),
    };
    let host = url.host_str().unwrap_or_default().to_string();
    let method =
        Method::from_bytes(request.method.as_bytes()).map_err(|_| "Ungültige Methode".to_string())?;

    let mut builder = client()?.request(method, url.clone());
    for (name, value) in &request.headers {
        if !ALLOWED_REQUEST_HEADERS.contains(&name.to_ascii_lowercase().as_str()) {
            return Err(format!("Kopfzeile nicht erlaubt: {name}"));
        }
        builder = builder.header(name.as_str(), value.as_str());
    }
    for (name, value) in extra.headers {
        let mut value = HeaderValue::from_str(&value).map_err(|_| "Die Zugangsdaten enthalten unerlaubte Zeichen".to_string())?;
        value.set_sensitive(true);
        builder = builder.header(name, value);
    }
    if let Some(body) = extra.body.or(request.body) {
        builder = builder.body(body);
    }

    let sent = builder.send().await;
    if let Some(auth) = &request.auth {
        auth.finish(&url);
    }
    let mut response = sent.map_err(|e| {
        if e.is_timeout() {
            format!("{host} hat nicht rechtzeitig geantwortet")
        } else if e.is_connect() {
            format!("Keine Verbindung zu {host}")
        } else {
            // Ohne Adresse: Abfrageparameter gehören nicht in Fehlermeldungen.
            e.without_url().to_string()
        }
    })?;

    let status = response.status().as_u16();
    let headers = RETURNED_RESPONSE_HEADERS
        .iter()
        .filter_map(|name| {
            let value = response.headers().get(*name)?.to_str().ok()?;
            Some((name.to_string(), value.to_string()))
        })
        .collect();

    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| e.without_url().to_string())?
    {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(format!("Die Antwort von {host} ist zu groß"));
        }
        bytes.extend_from_slice(&chunk);
    }

    let body = decode_body(&bytes);
    let body = match &request.auth {
        Some(auth) => auth.keep_token(status, body)?,
        None => body,
    };
    Ok(HttpResponse { status, headers, body })
}

/// FinTS überträgt Nachrichten als Base64. Die Adresse kommt aus der festen Liste in `fints/banks.json`.
pub async fn post_fints(url: &str, message: &[u8]) -> Result<Vec<u8>, String> {
    let failed = |e: reqwest::Error| format!("network: {}", e.without_url());
    let sent = client()?.post(url).header("content-type", "text/plain").body(BASE64_STANDARD.encode(message)).send().await;
    let mut response = sent.map_err(failed)?;
    if !response.status().is_success() {
        return Err(format!("bank_unavailable: HTTP {}", response.status().as_u16()));
    }
    let mut text: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        if text.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("unexpected: Die Antwort der Bank ist zu groß".to_string());
        }
        text.extend(chunk.iter().filter(|b| !b.is_ascii_whitespace()));
    }
    BASE64_STANDARD.decode(text).map_err(|_| "unexpected: Die Bank antwortet nicht in FinTS".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(method: &str, url: &str) -> bool {
        check_allowed(method, url).is_ok()
    }

    #[test]
    fn erlaubt_gelistete_lesezugriffe() {
        assert!(allowed("GET", "https://api.enablebanking.com/aspsps?country=DE"));
        assert!(allowed(
            "GET",
            "https://api.comdirect.de/api/banking/v1/accounts/ABC/transactions?paging-first=0"
        ));
        assert!(allowed(
            "GET",
            "https://query2.finance.yahoo.com/v8/finance/chart/EUNL.DE?interval=1d"
        ));
    }

    #[test]
    fn verbietet_orders_und_ueberweisungen() {
        assert!(!allowed("POST", "https://api.comdirect.de/api/brokerage/v3/orders"));
        assert!(!allowed(
            "POST",
            "https://api.comdirect.de/api/banking/v1/accounts/ABC/transactions"
        ));
        assert!(!allowed("POST", "https://api.enablebanking.com/payments"));
        assert!(allowed("POST", "https://api.openfigi.com/v3/mapping"));
        assert!(!allowed("POST", "https://api.openfigi.com/v3/search"));
    }

    #[test]
    fn verbietet_fremde_ziele_und_umgehungen() {
        assert!(!allowed("GET", "http://api.enablebanking.com/aspsps"));
        assert!(!allowed("GET", "https://api.enablebanking.com:8443/aspsps"));
        assert!(!allowed("GET", "https://user:pw@api.enablebanking.com/aspsps"));
        assert!(!allowed("GET", "https://api.enablebanking.com.example.org/aspsps"));
        assert!(!allowed(
            "GET",
            "https://api.comdirect.de/api/banking/v1/accounts/..%2F..%2Forders/transactions"
        ));
        assert!(!allowed(
            "GET",
            "https://api.comdirect.de/api/banking/v1/accounts//transactions"
        ));
    }

    #[test]
    fn liest_iso_8859_1() {
        assert_eq!(decode_body(&[0x55, 0x6e, 0x67, 0xfc]), "Ungü");
    }
}
