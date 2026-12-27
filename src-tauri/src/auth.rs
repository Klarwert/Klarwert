//! Anmeldung bei Banken und Kursanbietern.
//!
//! Schlüssel, Kennwörter und die Zugangsmarken der Bank bleiben hier. Die Oberfläche sagt nur, bei wem
//! sie anfragen will, und bekommt die Antwort. Selbst wenn dort fremder Code liefe, fände er nichts,
//! womit sich jemand außerhalb von Thesarium bei einer Bank anmelden könnte.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD};
use reqwest::Url;
use ring::rand::SystemRandom;
use ring::signature::{RsaKeyPair, RSA_PKCS1_SHA256};
use rustls::pki_types::{pem::PemObject, PrivateKeyDer};
use serde::Deserialize;
use serde_json::json;
use zeroize::Zeroizing;

use crate::vault::{Alpaca, Comdirect, EnableBanking};

const TOKEN_PATH: &str = "/oauth/token";
/// Gilt nur für die eine Anfrage. Die Viertelstunde fängt Uhren auf, die etwas nachgehen.
const JWT_SECONDS: u64 = 900;

/// Laufende Anmeldung bei comdirect. Die Zugangsmarke gilt zehn Minuten und steht nur im Speicher.
struct Login {
    access: Comdirect,
    token: Zeroizing<String>,
}

static LOGINS: Mutex<Option<HashMap<String, Login>>> = Mutex::new(None);

/// `access` steht nur bei der Einrichtung dabei: Thesarium prüft neue Zugangsdaten, bevor es sie ablegt.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Auth {
    EnableBanking { access: Option<EnableBanking> },
    /// Anmeldung mit PIN. `session` ist eine frei gewählte Kennung für die folgenden Aufrufe.
    ComdirectLogin { session: String, pin: Zeroizing<String>, access: Option<Comdirect> },
    /// Nach der TAN: die Zugangsmarke gegen eine für Konten und Depot tauschen
    ComdirectConfirmed { session: String },
    Comdirect { session: String },
    Alpaca,
}

/// Was die Anfrage zusätzlich braucht
#[derive(Default)]
pub struct Extra {
    pub headers: Vec<(&'static str, String)>,
    pub body: Option<String>,
}

/// Liest gespeicherte Zugangsdaten. Austauschbar für Tests.
pub trait Access {
    fn enable_banking(&self) -> Result<Option<EnableBanking>, String>;
    fn comdirect(&self) -> Result<Option<Comdirect>, String>;
    fn alpaca(&self) -> Result<Option<Alpaca>, String>;
}

const MISSING: &str = "missing_credentials";

fn invalid_key(reason: &str) -> String {
    format!("invalid_key: {reason}")
}

fn load_key(pem: &str) -> Result<RsaKeyPair, String> {
    let pem = pem.trim_start_matches('\u{feff}');
    let key = PrivateKeyDer::from_pem_slice(pem.as_bytes()).map_err(|_| invalid_key("Die Datei enthält keinen privaten Schlüssel"))?;
    match &key {
        PrivateKeyDer::Pkcs8(der) => RsaKeyPair::from_pkcs8(der.secret_pkcs8_der()),
        PrivateKeyDer::Pkcs1(der) => RsaKeyPair::from_der(der.secret_pkcs1_der()),
        _ => return Err(invalid_key("Der Schlüssel ist kein RSA-Schlüssel")),
    }
    .map_err(|e| invalid_key(&e.to_string()))
}

/// Kurzlebiger Ausweis, mit dem sich eine Anwendung bei Enable Banking meldet.
/// https://enablebanking.com/docs/api/reference/#authentication
fn sign_jwt(access: &EnableBanking, now: u64) -> Result<String, String> {
    let encode = |value: serde_json::Value| BASE64_URL_SAFE_NO_PAD.encode(value.to_string());
    let unsigned = format!(
        "{}.{}",
        encode(json!({ "typ": "JWT", "alg": "RS256", "kid": access.app_id })),
        encode(json!({ "iss": "enablebanking.com", "aud": "api.enablebanking.com", "iat": now, "exp": now + JWT_SECONDS })),
    );
    let key = load_key(&access.private_key_pem)?;
    let mut signature = vec![0; key.public().modulus_len()];
    key.sign(&RSA_PKCS1_SHA256, &SystemRandom::new(), unsigned.as_bytes(), &mut signature).map_err(|_| invalid_key("Unterschreiben ist fehlgeschlagen"))?;
    Ok(format!("{unsigned}.{}", BASE64_URL_SAFE_NO_PAD.encode(signature)))
}

fn form(fields: &[(&str, &str)]) -> Result<String, String> {
    let mut url = Url::parse("https://localhost").map_err(|e| e.to_string())?;
    url.query_pairs_mut().extend_pairs(fields);
    Ok(url.query().unwrap_or_default().to_string())
}

/// Zugriff auf die Anmeldung mit dieser Kennung. Ohne sie muss man sich neu anmelden.
fn with_login<T>(session: &str, action: impl FnOnce(&mut Login) -> T) -> Result<T, String> {
    let mut logins = LOGINS.lock().map_err(|e| e.to_string())?;
    logins.as_mut().and_then(|l| l.get_mut(session)).map(action).ok_or_else(|| "session_expired".to_string())
}

/// Vergisst eine Anmeldung, beim Sperren (`None`) alle.
pub fn forget(session: Option<&str>) {
    if let Ok(mut logins) = LOGINS.lock() {
        match (session, logins.as_mut()) {
            (Some(session), Some(logins)) => drop(logins.remove(session)),
            _ => *logins = None,
        }
    }
}

fn token_request(access: &Comdirect, fields: &[(&str, &str)]) -> Result<Extra, String> {
    let mut all = vec![("client_id", access.client_id.as_str()), ("client_secret", access.client_secret.as_str())];
    all.extend_from_slice(fields);
    Ok(Extra { headers: vec![("content-type", "application/x-www-form-urlencoded".to_string())], body: Some(form(&all)?) })
}

impl Auth {
    fn host(&self) -> &'static str {
        match self {
            Self::EnableBanking { .. } => "api.enablebanking.com",
            Self::ComdirectLogin { .. } | Self::ComdirectConfirmed { .. } | Self::Comdirect { .. } => "api.comdirect.de",
            Self::Alpaca => "data.alpaca.markets",
        }
    }

    /// Diese Anfragen liefern eine Zugangsmarke.
    fn wants_token(&self) -> bool {
        matches!(self, Self::ComdirectLogin { .. } | Self::ComdirectConfirmed { .. })
    }

    /// Jeder Zugang gilt nur für seinen Anbieter, und eine Marke gibt es nur auf dem dafür gedachten Weg.
    pub fn check(auth: Option<&Self>, url: &Url) -> Result<(), String> {
        let expected = auth.is_none_or(|a| url.host_str() == Some(a.host()));
        let wants_token = auth.is_some_and(Self::wants_token);
        if expected && wants_token == (url.path() == TOKEN_PATH) {
            Ok(())
        } else {
            Err("Diese Anmeldung passt nicht zur Adresse".to_string())
        }
    }

    pub fn extra(&self, stored: &dyn Access) -> Result<Extra, String> {
        let bearer = |token: &str| Extra { headers: vec![("authorization", format!("Bearer {token}"))], body: None };
        match self {
            Self::EnableBanking { access } => {
                let saved = if access.is_none() { stored.enable_banking()? } else { None };
                let access = access.as_ref().or(saved.as_ref()).ok_or(MISSING)?;
                let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
                Ok(bearer(&sign_jwt(access, now)?))
            }
            Self::Comdirect { session } => with_login(session, |login| bearer(&login.token)),
            Self::ComdirectLogin { session, pin, access } => {
                let access = match access {
                    Some(new) => new.clone(),
                    None => stored.comdirect()?.ok_or(MISSING)?,
                };
                let extra = token_request(&access, &[("grant_type", "password"), ("username", &access.username), ("password", pin)])?;
                let login = Login { access, token: Zeroizing::default() };
                LOGINS.lock().map_err(|e| e.to_string())?.get_or_insert_default().insert(session.clone(), login);
                Ok(extra)
            }
            Self::ComdirectConfirmed { session } => {
                with_login(session, |login| token_request(&login.access, &[("grant_type", "cd_secondary"), ("token", &login.token)]))?
            }
            Self::Alpaca => {
                let access = stored.alpaca()?.ok_or(MISSING)?;
                Ok(Extra { headers: vec![("apca-api-key-id", access.key), ("apca-api-secret-key", access.secret)], body: None })
            }
        }
    }

    /// Behält die Zugangsmarke hier und gibt nur den Rest der Antwort weiter.
    pub fn keep_token(&self, status: u16, body: String) -> Result<String, String> {
        #[derive(Deserialize)]
        struct Answer {
            access_token: String,
        }
        match self {
            Self::ComdirectLogin { session, .. } | Self::ComdirectConfirmed { session } if status == 200 => {
                let answer: Answer = serde_json::from_str(&body).map_err(|_| "comdirect hat keine Zugangsmarke geliefert".to_string())?;
                with_login(session, |login| login.token = Zeroizing::new(answer.access_token))?;
                Ok("{}".to_string())
            }
            Self::ComdirectLogin { session, .. } => {
                forget(Some(session));
                Ok(body)
            }
            _ => Ok(body),
        }
    }

    /// Nach dem Abmelden taugt die Zugangsmarke zu nichts mehr.
    pub fn finish(&self, url: &Url) {
        if let (Self::Comdirect { session }, "/oauth/revoke") = (self, url.path()) {
            forget(Some(session));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{KeyPair, UnparsedPublicKey, RSA_PKCS1_2048_8192_SHA256};

    /// Nur für diesen Test erzeugt, gehört zu keinem Zugang
    fn pem() -> String {
        format!("-----BEGIN PRIVATE KEY-----\n{}-----END PRIVATE KEY-----\n", include_str!("../testdata/testschluessel.txt"))
    }

    struct Saved;

    impl Access for Saved {
        fn enable_banking(&self) -> Result<Option<EnableBanking>, String> {
            Ok(Some(EnableBanking { app_id: "app".into(), private_key_pem: pem(), redirect_url: String::new() }))
        }
        fn comdirect(&self) -> Result<Option<Comdirect>, String> {
            Ok(Some(Comdirect { client_id: "id".into(), client_secret: "ge&heim".into(), username: "123".into() }))
        }
        fn alpaca(&self) -> Result<Option<Alpaca>, String> {
            Ok(None)
        }
    }

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn unterschreibt_mit_dem_eigenen_schluessel() {
        let access = Saved.enable_banking().unwrap().unwrap();
        let jwt = sign_jwt(&access, 1000).unwrap();
        let (unsigned, signature) = jwt.rsplit_once('.').unwrap();
        let key = load_key(&access.private_key_pem).unwrap();
        let public = UnparsedPublicKey::new(&RSA_PKCS1_2048_8192_SHA256, key.public_key().as_ref());
        public.verify(unsigned.as_bytes(), &BASE64_URL_SAFE_NO_PAD.decode(signature).unwrap()).unwrap();

        let part = |i: usize| -> serde_json::Value { serde_json::from_slice(&BASE64_URL_SAFE_NO_PAD.decode(unsigned.split('.').nth(i).unwrap()).unwrap()).unwrap() };
        assert_eq!(part(0), json!({ "typ": "JWT", "alg": "RS256", "kid": "app" }));
        assert_eq!(part(1), json!({ "iss": "enablebanking.com", "aud": "api.enablebanking.com", "iat": 1000, "exp": 1900 }));
        assert!(load_key(&format!("\u{feff}{}", pem().replace('\n', "\r\n"))).is_ok());
    }

    #[test]
    fn nennt_unbrauchbare_schluessel_beim_namen() {
        for text in ["", "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----", "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----"] {
            assert!(load_key(text).is_err_and(|e| e.starts_with("invalid_key")), "{text}");
        }
    }

    #[test]
    fn jeder_zugang_gilt_nur_fuer_seinen_anbieter() {
        let bank = Auth::EnableBanking { access: None };
        assert!(Auth::check(Some(&bank), &url("https://api.enablebanking.com/aspsps")).is_ok());
        assert!(Auth::check(Some(&bank), &url("https://query2.finance.yahoo.com/v1/finance/search")).is_err());
        assert!(Auth::check(Some(&Auth::Alpaca), &url("https://api.comdirect.de/oauth/token")).is_err());
        assert!(Auth::check(None, &url("https://query2.finance.yahoo.com/v1/finance/search")).is_ok());
    }

    #[test]
    fn die_zugangsmarke_verlaesst_den_nativen_teil_nie() {
        let token = url("https://api.comdirect.de/oauth/token");
        let login = Auth::ComdirectLogin { session: "a".into(), pin: Zeroizing::new("1+2".into()), access: None };
        let session = Auth::Comdirect { session: "a".into() };
        // Sonst käme die Marke als gewöhnliche Antwort zurück.
        assert!(Auth::check(Some(&session), &token).is_err());
        assert!(Auth::check(None, &token).is_err());
        assert!(Auth::check(Some(&login), &url("https://api.comdirect.de/api/session/clients/user/v1/sessions")).is_err());
        assert!(Auth::check(Some(&login), &token).is_ok());

        let body = login.extra(&Saved).unwrap().body.unwrap();
        assert_eq!(body, "client_id=id&client_secret=ge%26heim&grant_type=password&username=123&password=1%2B2");
        assert_eq!(login.keep_token(200, r#"{"access_token":"marke"}"#.into()).unwrap(), "{}");
        assert_eq!(session.extra(&Saved).unwrap().headers, vec![("authorization", "Bearer marke".to_string())]);

        let confirmed = Auth::ComdirectConfirmed { session: "a".into() };
        assert!(confirmed.extra(&Saved).unwrap().body.unwrap().ends_with("grant_type=cd_secondary&token=marke"));
        session.finish(&url("https://api.comdirect.de/oauth/revoke"));
        assert_eq!(session.extra(&Saved).err().as_deref(), Some("session_expired"));
    }

    #[test]
    fn ohne_zugangsdaten_geht_nichts_raus() {
        assert_eq!(Auth::Alpaca.extra(&Saved).err().as_deref(), Some(MISSING));
    }
}
