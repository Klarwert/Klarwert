//! Gespräche mit echten Banken, nachgespielt. Woher die Antworten stammen, steht in `recorded/README.md`.
//!
//! Jeder Test prüft zweierlei: Thesarium schickt dieselben Aufträge, die diese Bank angenommen hat, und versteht ihre Antworten.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use zeroize::Zeroizing;

use super::dialog::{Access, Data, Dialog, Step, Task, Transport};
use super::syntax::{parse, to_latin1};

/// Spielt die Bank nach einem Mitschnitt und verlangt, dass die Aufträge dazu passen.
struct Recording {
    answers: Mutex<VecDeque<(String, String)>>,
    sent: Arc<Mutex<Vec<String>>>,
}

impl Transport for Recording {
    async fn send(&self, message: Zeroizing<Vec<u8>>) -> Result<Vec<u8>, String> {
        let outer = parse(&message)?;
        let inner = outer.iter().find(|s| s.name == "HNVSD").expect("Hülle").bytes(1, 0);
        let orders: Vec<_> = parse(inner)?.into_iter().filter(|s| s.name.starts_with("HK")).collect();
        let names = orders.iter().map(|s| format!("{}:{}", s.name, s.version)).collect::<Vec<_>>().join(" ");
        for order in &orders {
            let fields = (1..order.len()).map(|e| order.parts(e).iter().map(|p| super::syntax::decode(p)).collect::<Vec<_>>().join(":"));
            self.sent.lock().unwrap().push(format!("{} {}", order.name, fields.collect::<Vec<_>>().join("+")));
        }
        let (expected, answer) = self.answers.lock().unwrap().pop_front().unwrap_or_else(|| panic!("Mit {names} rechnet der Mitschnitt nicht mehr"));
        assert_eq!(names, expected);
        to_latin1(&format!("HNHBK:1:3+000000000001+300+D1+1'HNVSD:999:1+@{}@{answer}'HNHBS:9:1+1'", answer.chars().count()))
    }
}

struct Call {
    dialog: Dialog<Recording>,
    sent: Arc<Mutex<Vec<String>>>,
}

impl Call {
    fn new(code: &str, recording: &str) -> Self {
        // Git legt die Dateien unter Windows mit anderen Zeilenenden ab.
        let recording = recording.replace("\r\n", "\n");
        let answers = recording.trim_end().split("\n\n").map(|block| {
            let (orders, answer) = block.split_once('\n').unwrap_or((block, ""));
            (orders.trim_start_matches("> ").to_string(), answer.replace('\n', ""))
        });
        let sent = Arc::new(Mutex::new(Vec::new()));
        let bank = Recording { answers: Mutex::new(answers.collect()), sent: sent.clone() };
        let access = Access { bank_code: code.into(), user: "max".into(), system_id: None, method: None, medium: None };
        Self { dialog: Dialog::new(bank, Zeroizing::new("TEST".into()), super::bic, access, Zeroizing::new("pin".into())), sent }
    }

    async fn read(&mut self, task: Task) -> Data {
        match self.dialog.run(task).await.unwrap() {
            Step::Done { data } => data,
            other => panic!("Unerwartete Rückfrage: {other:?}"),
        }
    }

    /// Kontonummer, Depot, Kreditkarte und Tage, für die es Umsätze gibt
    async fn accounts(&mut self) -> Vec<(String, bool, bool, Option<u64>)> {
        let Data::Accounts { accounts } = self.read(Task::Accounts).await else { panic!() };
        let read = |a| {
            let json = serde_json::to_value(a).unwrap();
            (json["id"].as_str().unwrap().to_string(), json["depot"] == true, json["card"] == true, json["historyDays"].as_u64())
        };
        accounts.iter().map(read).collect()
    }

    fn sent(&self, order: &str) -> Vec<String> {
        let start = format!("{order} ");
        self.sent.lock().unwrap().iter().filter_map(|s| s.strip_prefix(&start).map(str::to_string)).collect()
    }
}

const DONE: Step = Step::Done { data: Data::Nothing };

fn since(account: &str) -> Task {
    Task::Transactions { account: account.into(), from: "2026-10-01".into() }
}

fn balance(account: &str) -> Task {
    Task::Balance { account: account.into() }
}

#[tokio::test]
async fn dkb_mit_einer_freigabe_je_abruf() {
    let mut call = Call::new("12030000", include_str!("recorded/dkb.txt"));
    let waiting = |wait| Step::Tan { in_app: true, text: "Bitte bestätigen".into(), image: None, wait, automatic: true };
    assert_eq!(call.dialog.open().await.unwrap(), waiting(5));
    assert_eq!(call.dialog.answer(None).await.unwrap(), waiting(3));
    assert_eq!(call.dialog.answer(None).await.unwrap(), DONE);

    let (giro, card) = ("5565824196/00", "7638917565824200/00");
    // Die Frage nach den Konten (HKSPA) kostet hier eine eigene Freigabe. Die BIC kommt deshalb aus der Bankenliste.
    assert_eq!(call.accounts().await, [(giro.into(), false, false, Some(450)), (card.into(), false, true, Some(450))]);
    assert!(matches!(call.read(balance(giro)).await, Data::Balance { amount, .. } if amount == "1.11"));
    assert!(matches!(call.read(since(giro)).await, Data::Documents { format: "camt", documents } if documents == ["<a/>"]));
    assert!(matches!(call.read(balance(card)).await, Data::Balance { .. }));
    assert!(matches!(call.read(since(card)).await, Data::Documents { format: "camt", .. }));
    call.dialog.close().await;

    let camt = "urn:iso:std:iso:20022:tech:xsd:camt.052.001.08";
    assert_eq!(
        call.sent("HKCAZ"),
        [format!("DE08120300005565824196:BYLADEM1001:5565824196:00:280:12030000+{camt}+N+20261001"), format!("::7638917565824200:00:280:12030000+{camt}+N+20261001")]
    );
}

#[tokio::test]
async fn comdirect_mit_konto_und_depot_unter_derselben_nummer() {
    let mut call = Call::new("20041155", include_str!("recorded/comdirect.txt"));
    assert_eq!(call.dialog.open().await.unwrap(), DONE);
    // Im Mitschnitt war das Unterkonto unkenntlich. Echt unterscheidet es Konto und Depot.
    let (account, depot) = ("186234590/01", "186234590/02");
    assert_eq!(call.accounts().await, [(account.into(), false, false, Some(9999)), (depot.into(), true, false, Some(540))]);
    assert!(matches!(call.read(balance(account)).await, Data::Balance { amount, .. } if amount == "1.11"));
    assert!(matches!(call.read(since(account)).await, Data::Documents { format: "camt", .. }));
    assert!(matches!(call.read(Task::Holdings { account: depot.into() }).await, Data::Documents { format: "mt535", documents } if documents == [":16R:GENL"]));
    // Für ein Depot gibt es hier keinen Kontostand. Danach zu fragen, würde den ganzen Abruf scheitern lassen.
    assert_eq!(call.read(balance(depot)).await, Data::Nothing);
    call.dialog.close().await;

    // Mit Kontonummer neben der IBAN antwortet comdirect „ungültig“ und liefert keine Umsätze.
    assert_eq!(call.sent("HKCAZ"), ["DE81200411550186234590:COBADEHD055+urn:iso:std:iso:20022:tech:xsd:camt.052.001.02+N+20261001"]);
    assert_eq!(call.sent("HKWPD"), ["186234590:02:280:20041155"]);
}

#[tokio::test]
async fn consorsbank_verlangt_die_tan_ankuendigung_obwohl_ihre_liste_nein_sagt() {
    let mut call = Call::new("76030080", include_str!("recorded/consorsbank.txt"));
    let Step::Method { choices } = call.dialog.open().await.unwrap() else { panic!() };
    // Die App steht vor dem Generator.
    let names = serde_json::to_value(&choices).unwrap();
    assert_eq!((names[0]["id"].as_str(), names[1]["id"].as_str()), (Some("901"), Some("900")));
    assert_eq!(call.dialog.pick_method("901".into()).await.unwrap(), DONE);

    let (account, depot) = ("432426128/", "432426134/");
    assert_eq!(call.accounts().await, [(account.into(), false, false, Some(90)), (depot.into(), true, false, Some(90))]);
    assert!(matches!(call.read(balance(account)).await, Data::Balance { .. }));
    assert!(matches!(call.read(since(account)).await, Data::Documents { format: "mt940", documents } if documents == [":20:x"]));
    assert!(matches!(call.read(Task::Holdings { account: depot.into() }).await, Data::Documents { format: "mt535", .. }));
    call.dialog.close().await;
    assert_eq!(call.sent("HKKAZ")[1], "DE74760300800432426128:CSDBDE71XXX:432426128::280:76030080+N+20261001");
}

#[tokio::test]
async fn ing_ohne_tan_und_ohne_kontoart() {
    let mut call = Call::new("50010517", include_str!("recorded/ing.txt"));
    assert_eq!(call.dialog.open().await.unwrap(), DONE);
    let account = "5575453216/";
    assert_eq!(call.accounts().await, [(account.into(), false, false, Some(390))]);
    assert!(matches!(call.read(balance(account)).await, Data::Balance { .. }));
    assert_eq!(call.read(since(account)).await, Data::Documents { format: "mt940", documents: Vec::new() });
    assert_eq!(call.sent("HKKAZ"), ["5575453216::280:50010517+N+20261001"]);
}

/// Sparkasse und Postbank melden eine Sperre nur als Warnung und tun sonst so, als wäre alles in Ordnung.
#[tokio::test]
async fn ein_gesperrter_zugang_faellt_auf() {
    let savings_bank = "> HKIDN:2 HKVVB:3 HKSYN:3\nHIRMG:3:2+3060::Bitte beachten Sie die enthaltenen Warnungen/Hinweise.'\n\
        HIRMS:4:2:4+3938::Ihr Zugang ist vorläufig gesperrt - Bitte PIN-Sperre aufheben.+3920::Zugelassene Zwei-Schritt-Verfahren für den Benutzer.:910:911+0020::ok'";
    let postbank = "> HKIDN:2 HKVVB:3 HKSYN:3\nHIRMG:2:2+0020::Dialoginitialisierung erfolgreich.'\n\
        HIRMS:3:2:2+3931::Vorläufige Sperre liegt vor. Entsperren mit GV ?'PIN-Sperre aufheben?' möglich.'\nHISYN:8:4:6+KENNUNG'";
    for (code, answer, expected) in [("60050101", savings_bank, "access_locked: FinTS 3938"), ("10010010", postbank, "access_locked: FinTS 3931")] {
        let mut call = Call::new(code, answer);
        assert_eq!(call.dialog.open().await.unwrap_err(), expected);
        // Danach geht keine Nachricht mit PIN mehr hinaus.
        call.dialog.close().await;
        assert_eq!(call.sent("HKIDN").len(), 1);
    }
}

/// ING, außerhalb der Hülle und ohne eigenen Fehler je Auftrag
#[tokio::test]
async fn eine_abgelehnte_pin_heisst_auch_so() {
    let answer = "> HKIDN:2 HKVVB:3 HKSYN:3\nHIRMG:2:2:+9800::Der Dialog wurde abgebrochen.+9942::Log-in fehlgeschlagen. 3 Fehlversuche führen zur Sperrung.'";
    assert_eq!(Call::new("50010517", answer).dialog.open().await.unwrap_err(), "invalid_credentials: FinTS 9942");
    // comdirect bei falscher Bankleitzahl
    let answer = "> HKIDN:2 HKVVB:3 HKSYN:3\nHIRMG:2:2+9050::Fehler+9800::Abbruch+9210::Bankleitzahl passt nicht zum Benutzer.+9340::Ungültige Signatur.'";
    assert_eq!(Call::new("20041111", answer).dialog.open().await.unwrap_err(), "invalid_credentials: FinTS 9340");
}
