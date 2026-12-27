//! FinTS 3.0 mit PIN und TAN: Umsätze, Kontostände und Depotbestand direkt von der Bank, ohne Dienst dazwischen.
//!
//! Vorbereitet, aber abgeschaltet, bis die Registriernummer da ist (`product.rs`). Die Oberfläche kennt nur
//! die Befehle unten: anmelden, TAN, lesen. Was an die Bank geht, baut allein dieser Teil, und er kennt
//! keinen Auftrag, der Geld bewegt. Die PIN bleibt im Speicher, bis das Gespräch endet.

mod dialog;
mod message;
mod product;
mod syntax;

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};

pub use dialog::Access;
use dialog::{Dialog, Step, Task, Transport};
use product::PRODUCT;

use crate::{ensure_main_window, http, vault};

#[derive(Deserialize)]
struct Bank {
    code: String,
    name: String,
    url: String,
}

#[derive(Serialize)]
pub struct BankInfo {
    code: &'static str,
    name: &'static str,
}

fn banks() -> &'static [Bank] {
    static BANKS: OnceLock<Vec<Bank>> = OnceLock::new();
    BANKS.get_or_init(|| serde_json::from_str(include_str!("banks.json")).expect("banks.json ist ungültig"))
}

/// Nur Adressen aus der eigenen Liste, nie eine aus der Oberfläche
struct Server(&'static str);

impl Transport for Server {
    async fn send(&self, message: Vec<u8>) -> Result<Vec<u8>, String> {
        http::post_fints(self.0, &message).await
    }
}

type Open = Arc<tauri::async_runtime::Mutex<Dialog<Server>>>;

static DIALOGS: Mutex<Option<HashMap<String, Open>>> = Mutex::new(None);

fn find(session: &str) -> Result<Open, String> {
    let dialogs = DIALOGS.lock().map_err(|e| e.to_string())?;
    dialogs.as_ref().and_then(|d| d.get(session)).cloned().ok_or_else(|| "session_expired".to_string())
}

fn remove(session: &str) -> Option<Open> {
    DIALOGS.lock().ok()?.as_mut()?.remove(session)
}

/// Beim Sperren bleibt keine PIN im Speicher.
pub fn forget_all() {
    if let Ok(mut dialogs) = DIALOGS.lock() {
        *dialogs = None;
    }
}

/// Banken, die über FinTS erreichbar sind. Leer, solange die Registriernummer fehlt.
#[tauri::command]
pub fn fints_banks(webview: tauri::Webview) -> Result<Vec<BankInfo>, String> {
    ensure_main_window(&webview)?;
    let known = if PRODUCT.is_some() { banks() } else { &[] };
    Ok(known.iter().map(|b| BankInfo { code: &b.code, name: &b.name }).collect())
}

/// Beginnt ein Gespräch, mit neuen Angaben (`access`) oder für eine gespeicherte Verbindung.
#[tauri::command]
pub async fn fints_open(
    webview: tauri::Webview,
    session: String,
    pin: String,
    access: Option<Access>,
    connection: Option<String>,
) -> Result<Step, String> {
    ensure_main_window(&webview)?;
    let product = PRODUCT.ok_or("not_registered")?;
    let access = match (access, connection) {
        (Some(new), _) => new,
        (None, Some(connection)) => vault::fints_access(&webview, &connection)?.ok_or("missing_credentials")?,
        (None, None) => return Err("missing_credentials".to_string()),
    };
    let bank = banks().iter().find(|b| b.code == access.bank_code).ok_or("unexpected: Diese Bank ist nicht in der Liste")?;
    let dialog = Arc::new(tauri::async_runtime::Mutex::new(Dialog::new(Server(&bank.url), product, access, pin)));
    DIALOGS.lock().map_err(|e| e.to_string())?.get_or_insert_default().insert(session.clone(), dialog.clone());
    let step = dialog.lock().await.open().await;
    if step.is_err() {
        remove(&session);
    }
    step
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Action {
    Method { id: String },
    Medium { id: String },
    /// Ohne TAN fragt Thesarium nach, ob in der App der Bank schon freigegeben wurde.
    Tan { tan: Option<String> },
    Read { task: Task },
}

#[tauri::command]
pub async fn fints_continue(webview: tauri::Webview, session: String, action: Action) -> Result<Step, String> {
    ensure_main_window(&webview)?;
    let dialog = find(&session)?;
    let mut dialog = dialog.lock().await;
    match action {
        Action::Method { id } => dialog.pick_method(id).await,
        Action::Medium { id } => dialog.pick_medium(id).await,
        Action::Tan { tan } => dialog.answer(tan.as_deref()).await,
        Action::Read { task } => dialog.run(task).await,
    }
}

/// Merkt sich den Zugang für spätere Abrufe, ohne die PIN.
#[tauri::command]
pub async fn fints_save(webview: tauri::Webview, session: String, connection: String) -> Result<(), String> {
    ensure_main_window(&webview)?;
    let access = find(&session)?.lock().await.access();
    vault::set_fints_access(&webview, connection, Some(access))
}

#[tauri::command(async)]
pub fn fints_forget(webview: tauri::Webview, connection: String) -> Result<(), String> {
    vault::set_fints_access(&webview, connection, None)
}

#[tauri::command]
pub async fn fints_close(webview: tauri::Webview, session: String) -> Result<(), String> {
    ensure_main_window(&webview)?;
    if let Some(dialog) = remove(&session) {
        dialog.lock().await.close().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::dialog::Data;
    use super::syntax::{parse, to_latin1, Segment};
    use super::*;

    /// Spielt die Bank: bekommt die entpackten Aufträge und liefert Segmente ohne Hülle.
    struct Fake<F>(F, Mutex<Vec<String>>);

    impl<F: Fn(&[Segment]) -> String + Send + Sync> Transport for Fake<F> {
        async fn send(&self, message: Vec<u8>) -> Result<Vec<u8>, String> {
            let outer = parse(&message)?;
            let inner = match outer.iter().find(|s| s.name == "HNVSD") {
                Some(shell) => parse(shell.bytes(1, 0))?,
                None => outer.clone(),
            };
            let names: Vec<&str> = inner.iter().map(|s| s.name.as_str()).filter(|n| !n.starts_with("HN")).collect();
            self.1.lock().unwrap().push(names.join(" "));
            let answer = (self.0)(&inner);
            to_latin1(&format!("HNHBK:1:3+000000000001+300+D1+1'HNVSD:999:1+@{}@{answer}'HNHBS:9:1+1'", answer.chars().count()))
        }
    }

    const METHODS_7: &str = "HITANS:5:7:4+1+1+1+N:N:0:\
        940:2:A:Decoupled::App-Freigabe:::x:2048:N:1:N:0:0:N:N:00:0:N:1:30:2:3:N:J:\
        941:2:B:photoTAN:1.0:photoTAN:7:1:x:2048:N:1:N:0:0:N:J:00:0:N:1:::::'";
    const BANK: &str = "HIRMG:2:2+0010::ok'HIBPA:3:3+7+280:12030000+Testbank+1+1+300'\
        HIPINS:4:1:4+1+1+0+5:20:6:::HKCAZ:J:HKSAL:N'\
        HICAZS:4:1:4+1+1+0+90:N:N:urn?:iso?:std?:iso?:20022?:tech?:xsd?:camt.052.001.02'\
        HISALS:4:7:4+1+1+0'HISPAS:4:1:4+1+1+0+J:N:N'HIWPDS:4:6:4+1+1+0'";
    const ACCOUNTS: &str = "HIUPD:6:6+111:EUR:280:12030000+DE02120300000000202051+M1+1+EUR+Max Mustermann++Girokonto'\
        HIUPD:7:6+222::280:12030000++M1+30+EUR+Max Mustermann++Depot'";

    fn has<'a>(segments: &'a [Segment], name: &str) -> Option<&'a Segment> {
        segments.iter().find(|s| s.name == name)
    }

    fn sign_in(inner: &[Segment], allowed: &str) -> Option<String> {
        if has(inner, "HNSHK").is_none() {
            return Some(format!("{BANK}{METHODS_7}"));
        }
        has(inner, "HKSYN").map(|_| format!("HIRMG:2:2+0010::ok'HIRMS:3:2+3920::Verfahren:{allowed}'HISYN:4:4+GERAET1'"))
    }

    fn dialog<F: Fn(&[Segment]) -> String + Send + Sync>(bank: F) -> Dialog<Fake<F>> {
        let access = Access { bank_code: "12030000".into(), user: "max".into(), system_id: None, method: None, medium: None };
        Dialog::new(Fake(bank, Mutex::default()), "TEST", access, "pin".into())
    }

    #[tokio::test]
    async fn freigabe_in_der_app_und_umsaetze_ueber_mehrere_seiten() {
        let asked = Mutex::new(0);
        let mut dialog = dialog(|inner| {
            if let Some(answer) = sign_in(inner, "940") {
                return answer;
            }
            let tan = has(inner, "HKTAN").map(|t| (t.text(1, 0), t.text(5, 0)));
            if let Some(order) = has(inner, "HKCAZ") {
                assert_eq!(order.text(1, 0), "DE02120300000000202051");
                assert_eq!(order.text(1, 1), "BYLADEM1001");
                assert_eq!(order.text(2, 0), "urn:iso:std:iso:20022:tech:xsd:camt.052.001.02");
                assert_eq!(order.text(4, 0), "20261001");
                return if order.text(7, 0).is_empty() {
                    "HIRMG:2:2+0010::ok'HIRMS:3:2+3040::mehr:SEITE?:2'HITAN:5:7+4++noref+nochallenge'HICAZ:4:1+x+y+@4@<a/>:@4@<b/>'".into()
                } else {
                    assert_eq!(order.text(7, 0), "SEITE:2");
                    "HIRMG:2:2+0020::ok'HICAZ:4:1+x+y+@4@<c/>'".into()
                };
            }
            if has(inner, "HKSPA").is_some() {
                return "HIRMG:2:2+0010::ok'HISPA:3:1+J:DE02120300000000202051:BYLADEM1001:111:EUR:280:12030000'".into();
            }
            if has(inner, "HKSAL").is_some() {
                return "HIRMG:2:2+0010::ok'HISAL:3:7+x+Giro+EUR+D:1234,5:EUR:20261224'".into();
            }
            match tan {
                Some((process, reference)) if process == "S" => {
                    assert_eq!(reference, "R?1");
                    *asked.lock().unwrap() += 1;
                    if *asked.lock().unwrap() < 2 { "HIRMG:2:2+0010::ok'HIRMS:3:2+3956::noch offen'".into() } else { format!("HIRMG:2:2+0020::ok'{ACCOUNTS}") }
                }
                _ => "HIRMG:2:2+0010::ok'HIRMS:3:2+3955::in der App freigeben'HITAN:5:7+4++R??1+Bitte freigeben'".into(),
            }
        });

        let waiting = |wait| Step::Tan { in_app: true, text: "Bitte freigeben".into(), image: None, wait };
        assert_eq!(dialog.open().await.unwrap(), waiting(2));
        assert!(dialog.run(Task::Accounts).await.is_err());
        assert_eq!(dialog.answer(None).await.unwrap(), waiting(3));
        assert_eq!(dialog.answer(None).await.unwrap(), Step::Done { data: Data::Nothing });
        assert_eq!(dialog.access().system_id.as_deref(), Some("GERAET1"));

        let Step::Done { data: Data::Accounts { accounts, history_days } } = dialog.run(Task::Accounts).await.unwrap() else { panic!() };
        assert_eq!(accounts.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), ["DE02120300000000202051", "222/"]);
        assert_eq!(history_days, Some(90));

        let giro = || "DE02120300000000202051".to_string();
        let data = dialog.run(Task::Transactions { account: giro(), from: "2026-10-01".into() }).await.unwrap();
        assert_eq!(data, Step::Done { data: Data::Documents { format: "camt", documents: vec!["<a/>".into(), "<b/>".into(), "<c/>".into()] } });
        let data = dialog.run(Task::Balance { account: giro() }).await.unwrap();
        assert_eq!(data, Step::Done { data: Data::Balance { amount: "-1234.5".into(), currency: "EUR".into(), date: "20261224".into() } });
        assert!(dialog.run(Task::Balance { account: "fremd".into() }).await.unwrap_err().starts_with("no_accounts"));
    }

    #[tokio::test]
    async fn laesst_das_verfahren_waehlen_und_zeigt_das_bild() {
        let mut dialog = dialog(|inner| {
            if let Some(answer) = sign_in(inner, "940:941") {
                return answer;
            }
            if let Some(tan) = has(inner, "HNSHA").map(|s| s.text(3, 1)).filter(|t| !t.is_empty()) {
                assert_eq!(tan, "1234567");
                return format!("HIRMG:2:2+0020::ok'{ACCOUNTS}");
            }
            if has(inner, "HKEND").is_some() {
                return "HIRMG:2:2+0100::beendet'".into();
            }
            assert_eq!(has(inner, "HNSHK").unwrap().text(2, 0), "941");
            "HIRMG:2:2+0010::ok'HIRMS:3:2+0030::TAN noetig'HITAN:5:7+4++R1+Scanne das Bild+@16@\0\u{9}image/png\0\u{3}abc'".into()
        });
        let Step::Method { choices } = dialog.open().await.unwrap() else { panic!() };
        assert_eq!(serde_json::to_string(&choices).unwrap(), r#"[{"id":"940","name":"App-Freigabe"},{"id":"941","name":"photoTAN"}]"#);
        let step = dialog.pick_method("941".into()).await.unwrap();
        assert_eq!(step, Step::Tan { in_app: false, text: "Scanne das Bild".into(), image: Some("YWJj".into()), wait: 2 });
        assert_eq!(dialog.answer(Some("1234567")).await.unwrap(), Step::Done { data: Data::Nothing });
        // Eine TAN gilt nur einmal.
        assert!(dialog.answer(Some("1234567")).await.is_err());
    }

    #[tokio::test]
    async fn eine_falsche_pin_wird_genau_einmal_gesendet() {
        let sent = Arc::new(Mutex::new(0));
        let count = sent.clone();
        let mut dialog = dialog(move |inner| {
            if has(inner, "HNSHK").is_none() {
                return format!("{BANK}{METHODS_7}");
            }
            *count.lock().unwrap() += 1;
            "HIRMG:2:2+9050::Teilweise fehlerhaft'HIRMS:3:2+9942::PIN für Erika Mustermann, DE89370400440532013000 falsch'".into()
        });
        assert_eq!(dialog.open().await.unwrap_err(), "invalid_credentials: FinTS 9942");
        assert_eq!(*sent.lock().unwrap(), 1);
    }

    #[tokio::test]
    async fn ohne_tan_verfahren_genuegt_die_pin() {
        let mut dialog = dialog(|inner| {
            assert!(has(inner, "HKTAN").is_none());
            match has(inner, "HKSYN") {
                Some(_) => "HIRMG:2:2+0010::ok'HISYN:4:4+G'".into(),
                None if has(inner, "HKKAZ").is_some() => "HIRMG:2:2+0010::ok'HIKAZ:3:5+@5@:20:x'".into(),
                None => format!("HIRMG:2:2+0010::ok'HIKAZS:4:5:4+1+1+365:J:N'{ACCOUNTS}"),
            }
        });
        assert_eq!(dialog.open().await.unwrap(), Step::Done { data: Data::Nothing });
        let task = Task::Transactions { account: "DE02120300000000202051".into(), from: "2026-10-01".into() };
        assert_eq!(dialog.run(task).await.unwrap(), Step::Done { data: Data::Documents { format: "mt940", documents: vec![":20:x".into()] } });
    }

    #[test]
    fn die_liste_nennt_nur_verschluesselte_adressen() {
        assert!(banks().iter().all(|b| b.url.starts_with("https://") && b.code.len() == 8 && !b.name.is_empty()));
    }
}
