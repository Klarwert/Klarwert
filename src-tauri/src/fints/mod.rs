//! FinTS 3.0 mit PIN und TAN: Umsätze, Kontostände und Depotbestand direkt von der Bank, ohne Dienst dazwischen.
//!
//! Die Oberfläche kennt nur die Befehle unten: anmelden, TAN, lesen. Was an die Bank geht, baut allein dieser Teil, und
//! er kennt keinen Auftrag, der Geld bewegt. Die PIN bleibt im Speicher, bis das Gespräch endet.
//!
//! | Datei | Aufgabe |
//! |---|---|
//! | `banks.json` | welche Bank unter welcher Adresse, gebaut von `scripts/build-fints-banks.mjs` |
//! | `product.rs` | Registriernummer, kommt beim Bauen aus der Umgebung |
//! | `syntax.rs`, `message.rs` | Schreibweise von FinTS, Nachricht mit Unterschrift und Hülle |
//! | `dialog.rs` | Ablauf eines Gesprächs |
//! | `recorded.rs` | Tests mit Antworten echter Banken |

mod dialog;
mod message;
mod product;
#[cfg(test)]
mod recorded;
mod syntax;

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

pub use dialog::Access;
use dialog::{Dialog, Step, Task, Transport};

use crate::{ensure_main_window, http, vault};

/// Nach so vielen abgelehnten Anmeldungen fragt Thesarium nicht weiter. Die meisten Banken sperren nach der dritten.
const MAX_REJECTED: u8 = 2;

#[derive(Deserialize)]
struct Bank {
    group: String,
    code: String,
    bic: String,
    name: String,
    url: String,
}

#[derive(Serialize)]
pub struct BankInfo {
    group: &'static str,
    code: &'static str,
    name: &'static str,
    /// An diesen Server geht die PIN. Die Oberfläche zeigt ihn vor der Anmeldung.
    server: &'static str,
}

fn banks() -> &'static [Bank] {
    static BANKS: OnceLock<Vec<Bank>> = OnceLock::new();
    BANKS.get_or_init(|| serde_json::from_str(include_str!("banks.json")).expect("banks.json ist ungültig"))
}

fn find_bank(code: &str) -> Option<&'static Bank> {
    banks().iter().find(|b| b.code == code)
}

fn bic(code: &str) -> &'static str {
    find_bank(code).map_or("", |b| &b.bic)
}

fn server_name(url: &'static str) -> &'static str {
    url.trim_start_matches("https://").split('/').next().unwrap_or_default()
}

/// Nur Adressen aus der eigenen Liste, nie eine aus der Oberfläche
struct Server(&'static str);

impl Transport for Server {
    async fn send(&self, message: Zeroizing<Vec<u8>>) -> Result<Vec<u8>, String> {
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

/// Zählt abgelehnte Anmeldungen je Zugang, bis Thesarium beendet wird.
#[derive(Default)]
struct Rejected(HashMap<(String, String), u8>);

static REJECTED: Mutex<Option<Rejected>> = Mutex::new(None);

impl Rejected {
    fn check(&self, access: &Access) -> Result<(), String> {
        let count = self.0.get(&(access.bank_code.clone(), access.user.clone())).copied().unwrap_or(0);
        if count >= MAX_REJECTED { Err("pin_stopped".to_string()) } else { Ok(()) }
    }

    /// Erst die fertige Anmeldung beweist, dass die PIN stimmt. Manche Bank fragt vorher noch nach dem TAN-Verfahren.
    fn note(&mut self, access: &Access, result: &Result<Step, String>) {
        let key = (access.bank_code.clone(), access.user.clone());
        match result {
            Ok(Step::Done { .. }) => drop(self.0.remove(&key)),
            Ok(_) => {}
            Err(e) if e.starts_with("invalid_credentials") => *self.0.entry(key).or_default() += 1,
            Err(_) => {}
        }
    }
}

fn rejected<T>(work: impl FnOnce(&mut Rejected) -> T) -> Result<T, String> {
    Ok(work(REJECTED.lock().map_err(|e| e.to_string())?.get_or_insert_default()))
}

/// Der Nutzer hat sich im Online-Banking angemeldet, seine Zugangsdaten stimmen also. Jetzt darf er es hier wieder versuchen.
#[tauri::command]
pub fn fints_allow_login(webview: tauri::Webview) -> Result<(), String> {
    ensure_main_window(&webview)?;
    rejected(|r| r.0.clear())
}

/// Banken, die über FinTS erreichbar sind. Leer, wenn die Registriernummer in diesem Bau fehlt.
#[tauri::command]
pub fn fints_banks(webview: tauri::Webview) -> Result<Vec<BankInfo>, String> {
    ensure_main_window(&webview)?;
    let known = if product::AVAILABLE { banks() } else { &[] };
    Ok(known.iter().map(|b| BankInfo { group: &b.group, code: &b.code, name: &b.name, server: server_name(&b.url) }).collect())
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
    let pin = Zeroizing::new(pin);
    ensure_main_window(&webview)?;
    let product = product::id().ok_or("not_registered")?;
    let access = match (access, connection) {
        (Some(new), _) => new,
        (None, Some(connection)) => vault::fints_access(&webview, &connection)?.ok_or("missing_credentials")?,
        (None, None) => return Err("missing_credentials".to_string()),
    };
    rejected(|r| r.check(&access))??;
    let bank = find_bank(&access.bank_code).ok_or("unexpected: Diese Bank ist nicht in der Liste")?;
    let dialog = Arc::new(tauri::async_runtime::Mutex::new(Dialog::new(Server(&bank.url), product, bic, access.clone(), pin)));
    DIALOGS.lock().map_err(|e| e.to_string())?.get_or_insert_default().insert(session.clone(), dialog.clone());
    let step = dialog.lock().await.open().await;
    rejected(|r| r.note(&access, &step))?;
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
    Tan { tan: Option<Zeroizing<String>> },
    Read { task: Task },
}

#[tauri::command]
pub async fn fints_continue(webview: tauri::Webview, session: String, action: Action) -> Result<Step, String> {
    ensure_main_window(&webview)?;
    let dialog = find(&session)?;
    let mut dialog = dialog.lock().await;
    let step = match action {
        Action::Method { id } => dialog.pick_method(id).await,
        Action::Medium { id } => dialog.pick_medium(id).await,
        Action::Tan { tan } => dialog.answer(tan.as_ref().map(|t| t.as_str())).await,
        Action::Read { task } => dialog.run(task).await,
    };
    rejected(|r| r.note(&dialog.access(), &step))?;
    step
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
        async fn send(&self, message: Zeroizing<Vec<u8>>) -> Result<Vec<u8>, String> {
            let outer = parse(&message)?;
            let inner = parse(outer.iter().find(|s| s.name == "HNVSD").expect("Hülle").bytes(1, 0))?;
            let names: Vec<&str> = inner.iter().map(|s| s.name.as_str()).filter(|n| !n.starts_with("HN")).collect();
            self.1.lock().unwrap().push(names.join(" "));
            let answer = (self.0)(&inner);
            to_latin1(&format!("HNHBK:1:3+000000000001+300+D1+1'HNVSD:999:1+@{}@{answer}'HNHBS:9:1+1'", answer.chars().count()))
        }
    }

    const METHODS_7: &str = "HITANS:5:7:4+1+1+1+N:N:0:\
        940:2:A:Decoupled::App-Freigabe:::x:2048:N:1:N:0:0:N:N:00:0:N:1:2:2:3:N:J:\
        941:2:B:photoTAN:1.0:photoTAN:7:1:x:2048:N:1:N:0:0:N:J:00:0:N:1:::::'";
    const BANK: &str = "HIRMG:2:2+0010::ok'HIBPA:3:3+7+280:12030000+Testbank+1+1+300'\
        HIPINS:4:1:4+1+1+0+5:20:6:::HKCAZ:J:HKSAL:N'\
        HICAZS:4:1:4+1+1+0+90:N:N:urn?:iso?:std?:iso?:20022?:tech?:xsd?:camt.052.001.02:urn?:iso?:std?:iso?:20022?:tech?:xsd?:camt.052.001.08'\
        HISALS:4:7:4+1+1+0'HISPAS:4:1:4+1+1+0+J:N:N'HIWPDS:4:6:4+1+1+0'";
    const ACCOUNTS: &str = "HIUPD:6:6+111:EUR:280:12030000+DE02120300000000202051+M1+1+EUR+Max Mustermann++Girokonto'\
        HIUPD:7:6+222::280:12030000++M1+30+EUR+Max Mustermann++Depot'";
    const GIRO: &str = "111/EUR";

    fn has<'a>(segments: &'a [Segment], name: &str) -> Option<&'a Segment> {
        segments.iter().find(|s| s.name == name)
    }

    fn register(inner: &[Segment], allowed: &str) -> Option<String> {
        has(inner, "HKSYN").map(|_| format!("{BANK}{METHODS_7}HIRMS:3:2+3920::Verfahren:{allowed}'HISYN:4:4+GERAET1'"))
    }

    fn access() -> Access {
        Access { bank_code: "12030000".into(), user: "max".into(), system_id: None, method: None, medium: None }
    }

    fn dialog<F: Fn(&[Segment]) -> String + Send + Sync>(access: Access, bank: F) -> Dialog<Fake<F>> {
        Dialog::new(Fake(bank, Mutex::default()), Zeroizing::new("TEST".into()), bic, access, Zeroizing::new("pin".into()))
    }

    #[tokio::test]
    async fn freigabe_in_der_app_und_umsaetze_ueber_mehrere_seiten() {
        let asked = Mutex::new(0);
        let sent = Arc::new(Mutex::new(Vec::new()));
        let log = sent.clone();
        let bank = move |inner: &[Segment]| {
            log.lock().unwrap().push(inner.iter().map(|s| s.name.clone()).filter(|n| !n.starts_with("HN")).collect::<Vec<_>>().join(" "));
            if let Some(answer) = register(inner, "940") {
                return answer;
            }
            let tan = has(inner, "HKTAN").map(|t| (t.text(1, 0), t.text(5, 0)));
            if let Some(order) = has(inner, "HKCAZ") {
                assert_eq!(order.text(1, 0), "DE02120300000000202051");
                assert_eq!(order.text(1, 1), "BYLADEM1001");
                assert_eq!(order.parts(1).len(), 2, "Die Bank erlaubt keine Kontonummer neben der IBAN");
                assert_eq!(order.text(2, 0), "urn:iso:std:iso:20022:tech:xsd:camt.052.001.08");
                assert_eq!(order.text(4, 0), "20261001");
                return if order.text(7, 0).is_empty() {
                    "HIRMG:2:2+0010::ok'HIRMS:3:2+3040::mehr:SEITE?:2'HITAN:5:7+4++noref+nochallenge'HICAZ:4:1+x+y+@4@<a/>:@4@<b/>'".into()
                } else {
                    assert_eq!(order.text(7, 0), "SEITE:2");
                    "HIRMG:2:2+0020::ok'HICAZ:4:1+x+y+@4@<c/>'".into()
                };
            }
            if has(inner, "HKSAL").is_some() {
                return "HIRMG:2:2+0010::ok'HISAL:3:7+x+Giro+EUR+D:1234,5:EUR:20261224'".into();
            }
            match tan {
                Some((process, reference)) if process == "S" => {
                    assert_eq!(reference, "R?1");
                    *asked.lock().unwrap() += 1;
                    if *asked.lock().unwrap() < 2 { "HIRMG:2:2+0010::ok'HIRMS:3:2+3956::noch offen'".into() } else { format!("HIRMG:2:2+0020::ok'{BANK}{METHODS_7}{ACCOUNTS}") }
                }
                _ => "HIRMG:2:2+0010::ok'HIRMS:3:2+3955::in der App freigeben'HITAN:5:7+4++R??1+Bitte freigeben'".into(),
            }
        };
        let mut first = dialog(access(), bank);

        let waiting = |wait| Step::Tan { in_app: true, text: "Bitte freigeben".into(), image: None, wait, automatic: true };
        assert_eq!(first.open().await.unwrap(), waiting(2));
        assert!(first.run(Task::Accounts).await.is_err());
        assert_eq!(first.answer(None).await.unwrap(), waiting(3));
        assert_eq!(first.answer(None).await.unwrap(), Step::Done { data: Data::Nothing });
        assert_eq!(first.access().system_id.as_deref(), Some("GERAET1"));

        // Die Anmeldung hat schon alles genannt, eine eigene Frage nach den Konten könnte eine weitere TAN kosten.
        let Step::Done { data: Data::Accounts { accounts } } = first.run(Task::Accounts).await.unwrap() else { panic!() };
        let known = serde_json::to_string(&accounts).unwrap();
        assert_eq!(
            known,
            r#"[{"id":"111/EUR","iban":"DE02120300000000202051","name":"Girokonto","currency":"EUR","depot":false,"card":false,"historyDays":90},{"id":"222/","iban":"","name":"Depot","currency":"EUR","depot":true,"card":false,"historyDays":90}]"#
        );

        let data = first.run(Task::Transactions { account: GIRO.into(), from: "2026-10-01".into() }).await.unwrap();
        assert_eq!(data, Step::Done { data: Data::Documents { format: "camt", documents: vec!["<a/>".into(), "<b/>".into(), "<c/>".into()] } });
        let data = first.run(Task::Balance { account: GIRO.into() }).await.unwrap();
        assert_eq!(data, Step::Done { data: Data::Balance { amount: "-1234.5".into(), currency: "EUR".into(), date: "20261224".into() } });
        assert!(first.run(Task::Balance { account: "fremd".into() }).await.unwrap_err().starts_with("no_accounts"));
        // Ein umbenanntes Unterkonto bleibt dasselbe Konto.
        assert!(first.run(Task::Balance { account: "111/ALT".into() }).await.is_ok());

        // Der nächste Abruf braucht nur noch ein Gespräch: Die PIN geht einmal hinaus, und in der App erscheint eine Anfrage.
        sent.lock().unwrap().clear();
        let saved: Access = serde_json::from_str(&serde_json::to_string(&first.access()).unwrap()).unwrap();
        let again = sent.clone();
        let mut second = dialog(saved, move |inner| {
            again.lock().unwrap().push(inner.iter().map(|s| s.name.clone()).filter(|n| !n.starts_with("HN")).collect::<Vec<_>>().join(" "));
            format!("{BANK}{METHODS_7}{ACCOUNTS}HIRMS:3:2+3076::keine TAN'HITAN:5:7+4++noref+nochallenge'")
        });
        assert_eq!(second.open().await.unwrap(), Step::Done { data: Data::Nothing });
        assert_eq!(*sent.lock().unwrap(), ["HKIDN HKVVB HKTAN"]);
    }

    #[tokio::test]
    async fn laesst_das_verfahren_waehlen_und_zeigt_das_bild() {
        let mut dialog = dialog(access(), |inner| {
            if let Some(answer) = register(inner, "940:941") {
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
        assert!(dialog.pick_method("999".into()).await.is_err());
        let step = dialog.pick_method("941".into()).await.unwrap();
        assert_eq!(step, Step::Tan { in_app: false, text: "Scanne das Bild".into(), image: Some("YWJj".into()), wait: 2, automatic: true });
        assert_eq!(dialog.answer(Some("1234567")).await.unwrap(), Step::Done { data: Data::Nothing });
        // Eine TAN gilt nur einmal.
        assert!(dialog.answer(Some("1234567")).await.is_err());
    }

    /// pushTAN der Sparkassen, Verfahren aus den Angaben der Kreissparkasse Biberach
    const PUSH_TAN: &str = "HIRMG:2:2+0010::ok'HISYN:4:4+G'HITABS:4:4:4+1+1+0'\
        HITANS:5:6:4+1+1+1+J:N:0:911:2:HHD1.3.2OPT:HHDOPT1:1.3.2:chipTAN optisch:6:1:TAN-Nummer:3:J:2:N:0:0:N:N:00:0:N:1'\
        HITANS:5:7:4+1+1+1+N:N:0:922:2:pushTAN-dec:Decoupled::pushTAN 2.0:::Aufforderung:2048:J:2:N:0:0:N:N:00:2:N:2:180:1:1:J:J'";

    #[tokio::test]
    async fn fragt_nach_dem_geraet_und_bietet_keine_blinkende_grafik_an() {
        let mut dialog = dialog(access(), |inner| {
            if has(inner, "HKSYN").is_some() {
                return format!("{PUSH_TAN}HIRMS:3:2+3920::Verfahren:911:922'");
            }
            if has(inner, "HKTAB").is_some() {
                return "HIRMG:2:2+0010::ok'HITAB:5:4:3+0+M:1:::::::::::Mein Handy::::::::+M:1:::::::::::Tablet::::::::+M:2:::::::::::Altes Handy::::::::'".into();
            }
            match has(inner, "HKTAN").map(|t| (t.text(2, 0), t.text(11, 0))) {
                Some((order, medium)) if order == "HKIDN" => assert_eq!(medium, "Tablet"),
                _ => return "HIRMG:2:2+0010::ok'HITAN:5:7+4++noref+nochallenge'".into(),
            }
            format!("HIRMG:2:2+0010::ok'HIRMS:3:2+3076::keine TAN'{ACCOUNTS}")
        });
        let Step::Medium { choices } = dialog.open().await.unwrap() else { panic!() };
        assert_eq!(serde_json::to_string(&choices).unwrap(), r#"[{"id":"Mein Handy","name":"Mein Handy"},{"id":"Tablet","name":"Tablet"}]"#);
        assert_eq!(dialog.pick_medium("Tablet".into()).await.unwrap(), Step::Done { data: Data::Nothing });
    }

    #[tokio::test]
    async fn eine_freigabe_vor_der_frage_nach_dem_geraet_genuegt() {
        let mut dialog = dialog(access(), |inner| {
            if has(inner, "HKSYN").is_some() {
                return format!("{PUSH_TAN}HIRMS:3:2+3920::Verfahren:922'");
            }
            match has(inner, "HKTAN").map(|t| (t.text(1, 0), t.text(2, 0))) {
                Some((process, _)) if process == "S" => format!("HIRMG:2:2+0020::ok'{ACCOUNTS}"),
                Some((_, order)) if order == "HKTAB" => "HIRMG:2:2+0010::ok'HIRMS:3:2+3955::App'HITAN:5:7+4++R1+Bitte'".into(),
                Some(other) => panic!("Eine zweite Anfrage in der App: {other:?}"),
                None => "HIRMG:2:2+0100::beendet'".into(),
            }
        });
        assert!(matches!(dialog.open().await.unwrap(), Step::Tan { in_app: true, .. }));
        assert_eq!(dialog.answer(None).await.unwrap(), Step::Done { data: Data::Nothing });
    }

    #[tokio::test]
    async fn sagt_wenn_nur_ein_verfahren_bleibt_das_thesarium_nicht_kann() {
        let mut dialog = dialog(access(), |_| format!("{PUSH_TAN}HIRMS:3:2+3920::Verfahren:911'"));
        assert_eq!(dialog.open().await.unwrap_err(), "method_unsupported");
    }

    #[tokio::test]
    async fn hoert_auf_zu_fragen_wenn_die_bank_genug_hat() {
        let mut dialog = dialog(access(), |inner| {
            register(inner, "940").unwrap_or_else(|| {
                let code = if has(inner, "HKTAN").is_some_and(|t| t.text(1, 0) == "S") { "3956" } else { "3955" };
                format!("HIRMG:2:2+0010::ok'HIRMS:3:2+{code}::App'HITAN:5:7+4++R1+Bitte'")
            })
        });
        assert!(matches!(dialog.open().await.unwrap(), Step::Tan { .. }));
        for _ in 0..2 {
            assert!(matches!(dialog.answer(None).await.unwrap(), Step::Tan { .. }));
        }
        assert_eq!(dialog.answer(None).await.unwrap_err(), "tan_timeout");
    }

    #[tokio::test]
    async fn eine_falsche_pin_wird_genau_einmal_gesendet() {
        let sent = Arc::new(Mutex::new(0));
        let count = sent.clone();
        let mut dialog = dialog(access(), move |_| {
            *count.lock().unwrap() += 1;
            "HIRMG:2:2+9050::Teilweise fehlerhaft'HIRMS:3:2+9942::PIN für Erika Mustermann, DE89370400440532013000 falsch'".into()
        });
        assert_eq!(dialog.open().await.unwrap_err(), "invalid_credentials: FinTS 9942");
        // Auch der Abschied enthielte sie noch einmal.
        dialog.close().await;
        assert_eq!(*sent.lock().unwrap(), 1);
    }

    #[test]
    fn nach_zwei_falschen_pins_ist_schluss() {
        let mut rejected = Rejected::default();
        let wrong = || Err("invalid_credentials: FinTS 9942".to_string());
        let other = Access { user: "erika".into(), ..access() };
        rejected.note(&access(), &wrong());
        assert!(rejected.check(&access()).is_ok());
        rejected.note(&access(), &Err("network: offline".into()));
        // Die Frage nach dem Verfahren sagt noch nichts über die PIN.
        rejected.note(&access(), &Ok(Step::Method { choices: Vec::new() }));
        rejected.note(&access(), &wrong());
        assert_eq!(rejected.check(&access()).unwrap_err(), "pin_stopped");
        assert!(rejected.check(&other).is_ok());
        rejected.note(&access(), &Ok(Step::Done { data: Data::Nothing }));
        assert!(rejected.check(&access()).is_ok());
    }

    #[tokio::test]
    async fn ein_abgeschafftes_verfahren_fuehrt_zur_neuen_einrichtung() {
        let method = r#"{"id":"921","version":6,"name":"alt","kind":"","needsMedium":false,"firstWait":2,"nextWait":2,"maxPolls":0,"automatic":true}"#;
        let saved = Access { system_id: Some("G".into()), method: serde_json::from_str(method).unwrap(), ..access() };
        let mut dialog = dialog(saved, |_| "HIRMG:2:2+9800::Abbruch'HIRMS:3:2+9210::Verfahren unbekannt+3920::Verfahren:940'".into());
        assert!(dialog.open().await.unwrap_err().starts_with("session_expired"));
    }

    #[test]
    fn die_liste_nennt_nur_bekannte_server() {
        let own = |url: &str| {
            let server = url.strip_prefix("https://").and_then(|rest| rest.split('/').next()).unwrap_or_default();
            ["fints1.atruvia.de", "fints2.atruvia.de", "fints.dkb.de", "fints.ing.de", "fints.comdirect.de", "brokerage-hbci.consorsbank.de", "fints.commerzbank.de",
                "fints.deutsche-bank.de", "hbci.postbank.de", "fints.norisbank.de", "hbci-01.hypovereinsbank.de", "fints.1822direkt.com", "fints.targobank.de"]
                .contains(&server)
                || (server.starts_with("banking-") && server.split_once(".s-fints-pt-").is_some_and(|(left, right)| left[8..10] == right[..2] && &right[2..] == ".de"))
        };
        assert!(banks().iter().all(|b| own(&b.url) && b.code.len() == 8 && b.code.bytes().all(|c| c.is_ascii_digit()) && !b.name.is_empty() && !b.group.is_empty()));
        let mut codes: Vec<_> = banks().iter().map(|b| &b.code).collect();
        codes.sort();
        codes.dedup();
        assert_eq!(codes.len(), banks().len(), "Eine Bankleitzahl steht doppelt in der Liste");
        assert_eq!((bic("12030000"), bic("00000000")), ("BYLADEM1001", ""));
        assert_eq!(server_name("https://fints.dkb.de/fints"), "fints.dkb.de");
    }
}
