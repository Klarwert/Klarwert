//! Ablauf eines Gesprächs mit der Bank: Bankdaten holen, Gerät anmelden, TAN-Verfahren wählen, lesen.
//!
//! Jeder Schritt kann eine TAN verlangen. Dann hält der Ablauf an und liefert `Step::Tan`, `answer` setzt ihn
//! fort. Von selbst wird nie etwas wiederholt: Mehrere falsche PINs oder offene TANs sperren den Zugang.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::future::Future;
use std::time::SystemTime;

use base64::prelude::{Engine, BASE64_STANDARD};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use super::message::{build, part, Frame, Part, Signer};
use super::syntax::{decode, escape, parse, Segment};

const ANONYMOUS: &str = "9999999999";
const NO_SYSTEM: &str = "0";
const NO_METHOD: &str = "999";
/// Schutz vor einer Bank, die endlos weitere Seiten ankündigt
const MAX_PAGES: usize = 200;
const CAMT: &str = "urn:iso:std:iso:20022:tech:xsd:camt.052.001.02";

pub trait Transport: Send + Sync {
    fn send(&self, message: Vec<u8>) -> impl Future<Output = Result<Vec<u8>, String>> + Send;
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Choice {
    id: String,
    name: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Step {
    /// Mehrere TAN-Verfahren stehen zur Wahl.
    Method { choices: Vec<Choice> },
    /// Mehrere Geräte sind für das Verfahren angemeldet.
    Medium { choices: Vec<Choice> },
    Tan {
        /// Freigabe in der App der Bank, es gibt nichts einzutippen
        in_app: bool,
        text: String,
        /// Bild für photoTAN oder QR-TAN als Base64
        image: Option<String>,
        /// Sekunden bis zur nächsten Nachfrage
        wait: u32,
    },
    Done { data: Data },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Data {
    Nothing,
    Accounts { accounts: Vec<Account>, history_days: Option<u32> },
    /// Betrag mit Punkt und Vorzeichen, Datum als JJJJMMTT
    Balance { amount: String, currency: String, date: String },
    /// Umsätze als `camt` (XML) oder `mt940`, Bestände als `mt535`
    Documents { format: &'static str, documents: Vec<String> },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    iban: String,
    bic: String,
    number: String,
    sub: String,
    name: String,
    currency: String,
    depot: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Task {
    Accounts,
    Balance { account: String },
    Transactions { account: String, from: String },
    Holdings { account: String },
}

struct Method {
    id: String,
    version: u16,
    name: String,
    in_app: bool,
    needs_medium: bool,
    first_wait: u32,
    next_wait: u32,
}

#[derive(Default)]
struct Bank {
    version: String,
    /// Welche Fassungen eines Auftrags die Bank kennt, zum Beispiel `HIKAZS` → 5, 6, 7
    offered: HashMap<String, BTreeSet<u16>>,
    methods: Vec<Method>,
    needs_tan: HashSet<String>,
    history: HashMap<String, u32>,
    camt: Option<String>,
}

struct Work {
    task: Task,
    next: Option<String>,
    documents: Vec<String>,
    found: Data,
    pages: usize,
}

enum Waiting {
    Login,
    Work(Work),
}

struct Pending {
    reference: String,
    step: Challenge,
    then: Waiting,
}

#[derive(Clone)]
struct Challenge {
    in_app: bool,
    text: String,
    image: Option<String>,
}

/// Was von einem Zugang gespeichert bleibt. Die PIN gehört nicht dazu.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Access {
    pub bank_code: String,
    pub user: String,
    /// Kennung, unter der die Bank dieses Gerät wiedererkennt
    #[serde(default)]
    pub system_id: Option<String>,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub medium: Option<String>,
}

pub struct Dialog<T: Transport> {
    transport: T,
    product: String,
    access: Access,
    pin: Zeroizing<String>,
    bank: Bank,
    allowed: Vec<String>,
    accounts: Vec<Account>,
    id: String,
    number: u32,
    pending: Option<Pending>,
}

fn codes(segments: &[Segment]) -> impl Iterator<Item = (String, String, String)> + '_ {
    segments
        .iter()
        .filter(|s| s.name == "HIRMG" || s.name == "HIRMS")
        .flat_map(|s| (1..s.len()).map(move |i| (s.text(i, 0), s.text(i, 2), s.text(i, 3))))
}

fn has_code(segments: &[Segment], code: &str) -> bool {
    codes(segments).any(|(c, _, _)| c == code)
}

/// Rückmeldungen ab 9000 sind Fehler. Hinter unserem Code steht nur die Nummer: Im Text der Bank können Name oder
/// IBAN stehen, und er landet sonst in der Datenbank und in Fehlermeldungen.
fn failure(segments: &[Segment]) -> Option<String> {
    let errors: Vec<_> = codes(segments).filter(|(code, _, _)| code.starts_with('9')).collect();
    let (code, text, _) = errors.iter().find(|(c, _, _)| !matches!(c.as_str(), "9010" | "9050" | "9800")).or(errors.first())?;
    let kind = match code.as_str() {
        _ if text.to_lowercase().contains("registr") => "not_registered",
        "9340" | "9910" | "9930" | "9931" | "9942" => "invalid_credentials",
        "9941" | "9951" => "login_failed",
        _ => "unexpected",
    };
    Some(format!("{kind}: FinTS {}", is_number(code)))
}

fn is_number(text: &str) -> u32 {
    text.parse().unwrap_or(0)
}

fn read_methods(segment: &Segment) -> Vec<Method> {
    let size = if segment.version >= 7 { 26 } else { 21 };
    // Vor den Verfahren stehen drei Angaben zur Bank.
    let fields: Vec<String> = segment.parts(4).iter().skip(3).map(|f| decode(f)).collect();
    fields
        .chunks(size)
        .filter(|f| f.len() > 18 && f[1] == "2")
        .map(|f| Method {
            id: f[0].clone(),
            version: segment.version,
            name: f[5].clone(),
            in_app: f[3].to_lowercase().starts_with("decoupled"),
            needs_medium: f[18] == "2",
            first_wait: f.get(22).map_or(0, |t| is_number(t)).clamp(2, 60),
            next_wait: f.get(23).map_or(0, |t| is_number(t)).clamp(2, 60),
        })
        .collect()
}

/// Das Bild steht hinter seinem Typ, beide mit vorangestellter Länge in zwei Bytes.
fn read_image(bytes: &[u8]) -> Option<String> {
    let block = |from: usize| -> Option<(&[u8], usize)> {
        let start = from + 2;
        let length = usize::from(u16::from_be_bytes([*bytes.get(from)?, *bytes.get(from + 1)?]));
        Some((bytes.get(start..start + length)?, start + length))
    };
    let (kind, next) = block(0)?;
    let (image, _) = block(next)?;
    kind.starts_with(b"image/").then(|| BASE64_STANDARD.encode(image))
}

impl Bank {
    fn best(&self, order: &str, known: &[u16]) -> Option<u16> {
        let offered = self.offered.get(&format!("{}S", order.replacen("HK", "HI", 1)))?;
        known.iter().copied().filter(|v| offered.contains(v)).max()
    }

    fn learn(&mut self, segment: &Segment) {
        match segment.name.as_str() {
            "HIBPA" => self.version = segment.text(1, 0),
            "HITANS" if segment.version >= 6 => {
                for method in read_methods(segment) {
                    match self.methods.iter_mut().find(|m| m.id == method.id) {
                        Some(known) if known.version < method.version => *known = method,
                        Some(_) => {}
                        None => self.methods.push(method),
                    }
                }
            }
            "HIPINS" => {
                // Fünf Angaben zu PIN und TAN, danach immer Auftrag und J oder N.
                let fields: Vec<String> = segment.parts(4).iter().skip(5).map(|f| decode(f)).collect();
                self.needs_tan = fields.as_chunks::<2>().0.iter().filter(|[_, tan]| tan == "J").map(|[name, _]| name.clone()).collect();
            }
            name if name.len() == 6 && name.starts_with("HI") && name.ends_with('S') => {
                self.offered.entry(name.to_string()).or_default().insert(segment.version);
                let days = is_number(&segment.text(4, 0));
                if days > 0 {
                    self.history.insert(name.to_string(), days);
                }
                if name == "HICAZS" {
                    let formats: Vec<String> = segment.parts(4).iter().map(|f| decode(f)).filter(|f| f.contains("camt.052")).collect();
                    self.camt = formats.iter().find(|f| f.as_str() == CAMT).or(formats.first()).cloned();
                }
            }
            _ => {}
        }
    }
}

impl<T: Transport> Dialog<T> {
    pub fn new(transport: T, product: &str, access: Access, pin: String) -> Self {
        Self {
            transport,
            product: product.to_string(),
            access,
            pin: Zeroizing::new(pin),
            bank: Bank::default(),
            allowed: Vec::new(),
            accounts: Vec::new(),
            id: NO_SYSTEM.to_string(),
            number: 1,
            pending: None,
        }
    }

    pub fn access(&self) -> Access {
        self.access.clone()
    }

    fn system_id(&self) -> &str {
        self.access.system_id.as_deref().unwrap_or(NO_SYSTEM)
    }

    fn method(&self) -> Option<&Method> {
        self.bank.methods.iter().find(|m| Some(&m.id) == self.access.method.as_ref())
    }

    // --- Nachrichten ----------------------------------------------------------------

    async fn exchange(&mut self, parts: &[Part], function: Option<&str>, tan: Option<&str>) -> Result<Vec<Segment>, String> {
        let stamp = crate::backups::timestamp(SystemTime::now()).replace('-', "");
        let (date, time) = stamp.split_once('T').ok_or("Die Uhrzeit fehlt")?;
        let signer = function.map(|function| Signer { user: &self.access.user, system_id: self.system_id(), function, pin: &self.pin, tan });
        let frame = Frame {
            bank_code: &self.access.bank_code,
            dialog: &self.id,
            number: self.number,
            signer,
            now: (date.to_string(), time[..6].to_string()),
        };
        let message = build(&frame, parts)?;
        let answer = parse(&self.transport.send(message).await?)?;
        self.number += 1;

        let mut segments = Vec::new();
        for segment in answer {
            match segment.name.as_str() {
                "HNVSD" => segments.extend(parse(segment.bytes(1, 0))?),
                "HNHBK" => self.id = segment.text(3, 0),
                _ => segments.push(segment),
            }
        }
        for segment in &segments {
            self.bank.learn(segment);
            self.learn(segment);
        }
        match failure(&segments) {
            Some(error) => Err(error),
            None => Ok(segments),
        }
    }

    fn learn(&mut self, segment: &Segment) {
        match segment.name.as_str() {
            "HISYN" => self.access.system_id = Some(segment.text(1, 0)).filter(|id| !id.is_empty()),
            "HIRMS" => {
                // 3920: die für diesen Kunden zugelassenen TAN-Verfahren
                for i in (1..segment.len()).filter(|i| segment.text(*i, 0) == "3920") {
                    self.allowed = segment.parts(i).iter().skip(3).map(|f| decode(f)).filter(|f| !f.is_empty()).collect();
                }
            }
            "HIUPD" => {
                let (iban, number, sub) = (segment.text(2, 0), segment.text(1, 0), segment.text(1, 1));
                let kind = is_number(&segment.text(4, 0));
                let id = if iban.is_empty() { format!("{number}/{sub}") } else { iban.clone() };
                // Kredite, Bausparen und Fonds kennt Thesarium auf diesem Weg nicht.
                if self.accounts.iter().any(|a| a.id == id) || !(1..=39).contains(&kind) || number.is_empty() {
                    return;
                }
                let name = segment.text(8, 0);
                self.accounts.push(Account {
                    id,
                    iban,
                    bic: String::new(),
                    number,
                    sub,
                    name: if name.is_empty() { segment.text(6, 0) } else { name },
                    currency: Some(segment.text(5, 0)).filter(|c| !c.is_empty()).unwrap_or_else(|| "EUR".to_string()),
                    depot: kind >= 30,
                });
            }
            "HISPA" => {
                for i in 1..segment.len() {
                    if let Some(account) = self.accounts.iter_mut().find(|a| !a.iban.is_empty() && a.iban == segment.text(i, 1)) {
                        account.bic = segment.text(i, 2);
                    }
                }
            }
            _ => {}
        }
    }

    fn identification(&self, user: &str, known: bool) -> Vec<Part> {
        let bank = format!("280:{}", escape(&self.access.bank_code));
        let version = if self.bank.version.is_empty() { "0" } else { &self.bank.version };
        let app: String = env!("CARGO_PKG_VERSION").chars().take(5).collect();
        let system = if known { self.system_id() } else { NO_SYSTEM };
        vec![
            part("HKIDN", 2, [&bank, &escape(user), &escape(system), if known { "1" } else { "0" }]),
            part("HKVVB", 3, [version, "0", "1", &escape(&self.product), &app]),
        ]
    }

    /// Kündigt an, dass der Auftrag eine TAN brauchen kann.
    fn announce(&self, order: &str) -> Option<Part> {
        let method = self.method()?;
        let medium = self.access.medium.as_deref().map(escape).unwrap_or_default();
        Some(part("HKTAN", method.version, ["4", order, "", "", "", "", "", "", "", "", &medium]))
    }

    fn reset(&mut self) {
        self.id = NO_SYSTEM.to_string();
        self.number = 1;
    }

    pub async fn close(&mut self) {
        if self.id == NO_SYSTEM {
            return;
        }
        let end = [part("HKEND", 1, [&escape(&self.id)])];
        let function = self.access.method.clone().unwrap_or_else(|| NO_METHOD.to_string());
        // Meldet sich die Bank nicht mehr, läuft das Gespräch dort von selbst ab.
        let _ = self.exchange(&end, Some(&function), None).await;
        self.reset();
    }

    // --- Anmelden -------------------------------------------------------------------

    pub async fn open(&mut self) -> Result<Step, String> {
        // Die Bankdaten gibt es ohne Anmeldung. Verweigert die Bank das, kommen sie mit dem nächsten Schritt.
        let _ = self.exchange(&self.identification(ANONYMOUS, false), None, None).await;
        self.reset();
        if self.access.system_id.is_none() || self.bank.methods.is_empty() {
            self.register().await?;
        }
        self.choose().await
    }

    /// Meldet dieses Gerät an und erfährt dabei, welche TAN-Verfahren der Kunde nutzen darf.
    async fn register(&mut self) -> Result<(), String> {
        let mut parts = self.identification(&self.access.user, true);
        if let Some(version) = self.bank.methods.iter().map(|m| m.version).max() {
            parts.push(part("HKTAN", version, ["4", "HKIDN"]));
        }
        if self.access.system_id.is_none() {
            parts.push(part("HKSYN", 3, ["0"]));
        }
        self.exchange(&parts, Some(NO_METHOD), None).await?;
        let end = [part("HKEND", 1, [&escape(&self.id)])];
        let _ = self.exchange(&end, Some(NO_METHOD), None).await;
        self.reset();
        Ok(())
    }

    async fn choose(&mut self) -> Result<Step, String> {
        let usable = |m: &&Method| self.allowed.is_empty() || self.allowed.contains(&m.id);
        let methods: Vec<&Method> = self.bank.methods.iter().filter(usable).collect();
        let chosen = methods.iter().find(|m| Some(&m.id) == self.access.method.as_ref()).or(if methods.len() == 1 { methods.first() } else { None });
        let (id, needs_medium) = match chosen {
            Some(method) => (Some(method.id.clone()), method.needs_medium),
            // Ohne eigenes Verfahren (zum Beispiel ING) reicht die PIN zum Lesen.
            None if methods.is_empty() => (None, false),
            None => {
                let choices = methods.iter().map(|m| Choice { id: m.id.clone(), name: m.name.clone() }).collect();
                return Ok(Step::Method { choices });
            }
        };
        self.access.method = id;
        if needs_medium && self.access.medium.is_none() {
            let media = self.load_media().await?;
            match media.as_slice() {
                [only] => self.access.medium = Some(only.clone()),
                [] => {}
                _ => return Ok(Step::Medium { choices: media.into_iter().map(|m| Choice { id: m.clone(), name: m }).collect() }),
            }
        }
        self.start().await
    }

    pub async fn pick_method(&mut self, id: String) -> Result<Step, String> {
        self.access.medium = None;
        self.access.method = Some(id);
        self.choose().await
    }

    pub async fn pick_medium(&mut self, id: String) -> Result<Step, String> {
        self.access.medium = Some(id);
        self.choose().await
    }

    async fn load_media(&mut self) -> Result<Vec<String>, String> {
        let Some(version) = self.bank.best("HKTAB", &[4, 5]) else { return Ok(Vec::new()) };
        let function = self.access.method.clone();
        let mut parts = self.identification(&self.access.user, true);
        parts.extend(self.announce("HKTAB"));
        self.exchange(&parts, function.as_deref(), None).await?;
        let segments = self.exchange(&[part("HKTAB", version, ["0", "A"])], function.as_deref(), None).await?;
        self.close().await;
        // Fassung 5 hat an dritter Stelle ein Feld mehr.
        let name = if version >= 5 { 13 } else { 12 };
        let mut media: Vec<String> = segments
            .iter()
            .filter(|s| s.name == "HITAB")
            .flat_map(|s| (2..s.len()).filter(|i| matches!(s.text(*i, 1).as_str(), "1" | "3")).map(|i| s.text(i, name)).collect::<Vec<_>>())
            .filter(|n| !n.is_empty())
            .collect();
        media.dedup();
        Ok(media)
    }

    async fn start(&mut self) -> Result<Step, String> {
        let mut parts = self.identification(&self.access.user, true);
        parts.extend(self.announce("HKIDN"));
        let segments = self.exchange_signed(&parts).await?;
        self.go_on(&segments, Waiting::Login).await
    }

    async fn exchange_signed(&mut self, parts: &[Part]) -> Result<Vec<Segment>, String> {
        let function = self.access.method.clone().unwrap_or_else(|| NO_METHOD.to_string());
        self.exchange(parts, Some(&function), None).await
    }

    // --- TAN ------------------------------------------------------------------------

    fn challenge(&self, segments: &[Segment]) -> Option<(String, Challenge)> {
        if !has_code(segments, "0030") && !has_code(segments, "3955") {
            return None;
        }
        let tan = segments.iter().find(|s| s.name == "HITAN")?;
        let reference = tan.text(3, 0);
        if reference.is_empty() || reference == "noref" {
            return None;
        }
        let in_app = has_code(segments, "3955") || self.method().is_some_and(|m| m.in_app);
        Some((reference, Challenge { in_app, text: tan.text(4, 0), image: read_image(tan.bytes(5, 0)) }))
    }

    fn ask(&self, challenge: &Challenge, first: bool) -> Step {
        let wait = self.method().map_or(5, |m| if first { m.first_wait } else { m.next_wait });
        Step::Tan { in_app: challenge.in_app, text: challenge.text.clone(), image: challenge.image.clone(), wait }
    }

    /// Setzt nach einer TAN fort. `None` fragt nach, ob in der App schon freigegeben wurde.
    pub async fn answer(&mut self, tan: Option<&str>) -> Result<Step, String> {
        let pending = self.pending.take().ok_or("unexpected: Es ist keine TAN offen")?;
        let version = self.method().map(|m| m.version).ok_or("unexpected: Das TAN-Verfahren fehlt")?;
        let in_app = pending.step.in_app;
        if !in_app && tan.is_none() {
            return Err("login_cancelled".to_string());
        }
        let process = if in_app { "S" } else { "2" };
        let parts = [part("HKTAN", version, [process, "", "", "", &escape(&pending.reference), "N"])];
        let function = self.access.method.clone();
        let segments = self.exchange(&parts, function.as_deref(), if in_app { None } else { tan }).await?;
        if in_app && has_code(&segments, "3956") {
            let step = self.ask(&pending.step, false);
            self.pending = Some(pending);
            return Ok(step);
        }
        self.go_on_after_tan(&segments, pending.then).await
    }

    async fn go_on(&mut self, segments: &[Segment], then: Waiting) -> Result<Step, String> {
        if let Some((reference, challenge)) = self.challenge(segments) {
            let step = self.ask(&challenge, true);
            self.pending = Some(Pending { reference, step: challenge, then });
            return Ok(step);
        }
        self.go_on_after_tan(segments, then).await
    }

    async fn go_on_after_tan(&mut self, segments: &[Segment], then: Waiting) -> Result<Step, String> {
        let mut work = match then {
            Waiting::Login => return Ok(Step::Done { data: Data::Nothing }),
            Waiting::Work(work) => work,
        };
        let mut received = segments.to_vec();
        while work.take(&received)? {
            let parts = self.order(&work)?;
            received = self.exchange_signed(&parts).await?;
            if let Some((reference, challenge)) = self.challenge(&received) {
                let step = self.ask(&challenge, true);
                self.pending = Some(Pending { reference, step: challenge, then: Waiting::Work(work) });
                return Ok(step);
            }
        }
        Ok(Step::Done { data: self.result(work) })
    }

    // --- Lesen ----------------------------------------------------------------------

    pub async fn run(&mut self, task: Task) -> Result<Step, String> {
        if self.pending.is_some() {
            return Err("unexpected: Es ist noch eine TAN offen".to_string());
        }
        let work = Work { task, next: None, documents: Vec::new(), found: Data::Nothing, pages: 0 };
        // Manche Banken nennen die Konten schon bei der Anmeldung und kennen den Auftrag dafür nicht.
        if matches!(work.task, Task::Accounts) && self.bank.best("HKSPA", &[1]).is_none() {
            return Ok(Step::Done { data: self.result(work) });
        }
        let parts = self.order(&work)?;
        let segments = self.exchange_signed(&parts).await?;
        self.go_on(&segments, Waiting::Work(work)).await
    }

    fn history_days(&self) -> Option<u32> {
        let name = if self.bank.best("HKCAZ", &[1]).is_some() { "HICAZS" } else { "HIKAZS" };
        self.bank.history.get(name).copied()
    }

    fn result(&self, work: Work) -> Data {
        match work.task {
            Task::Accounts => Data::Accounts { accounts: self.accounts.clone(), history_days: self.history_days() },
            Task::Balance { .. } => work.found,
            Task::Transactions { .. } => {
                Data::Documents { format: if self.bank.best("HKCAZ", &[1]).is_some() { "camt" } else { "mt940" }, documents: work.documents }
            }
            Task::Holdings { .. } => Data::Documents { format: "mt535", documents: work.documents },
        }
    }

    fn order(&self, work: &Work) -> Result<Vec<Part>, String> {
        let unknown = || "unexpected: Die Bank bietet diesen Abruf nicht an".to_string();
        let next = work.next.as_deref().map(escape).unwrap_or_default();
        let find = |id: &str| self.accounts.iter().find(|a| a.id == id).ok_or_else(|| "no_accounts: Das Konto gehört nicht zu diesem Zugang".to_string());
        // Ab Fassung 7 steht das Konto mit IBAN da, vorher nur mit Kontonummer.
        let account = |a: &Account, international: bool| {
            let national = format!("{}:{}:280:{}", escape(&a.number), escape(&a.sub), escape(&self.access.bank_code));
            if international { format!("{}:{}:{national}", escape(&a.iban), escape(&a.bic)) } else { national }
        };
        let order = match &work.task {
            Task::Accounts => part("HKSPA", 1, []),
            Task::Balance { account: id } => {
                let version = self.bank.best("HKSAL", &[5, 6, 7]).ok_or_else(unknown)?;
                part("HKSAL", version, [&account(find(id)?, version >= 7), "N", "", &next])
            }
            Task::Transactions { account: id, from } => {
                let from: String = from.chars().filter(char::is_ascii_digit).collect();
                if self.bank.best("HKCAZ", &[1]).is_some() {
                    let format = escape(self.bank.camt.as_deref().unwrap_or(CAMT));
                    part("HKCAZ", 1, [&account(find(id)?, true), &format, "N", &from, "", "", &next])
                } else {
                    let version = self.bank.best("HKKAZ", &[5, 6, 7]).ok_or_else(unknown)?;
                    part("HKKAZ", version, [&account(find(id)?, version >= 7), "N", &from, "", "", &next])
                }
            }
            Task::Holdings { account: id } => {
                let version = self.bank.best("HKWPD", &[5, 6]).ok_or_else(unknown)?;
                part("HKWPD", version, [&account(find(id)?, false), "", "", "", &next])
            }
        };
        let announce = if self.bank.needs_tan.contains(order.name) { self.announce(order.name) } else { None };
        Ok([Some(order), announce].into_iter().flatten().collect())
    }
}

impl Work {
    /// Nimmt eine Antwort auf. `true`, wenn die Bank weitere Seiten ankündigt.
    fn take(&mut self, segments: &[Segment]) -> Result<bool, String> {
        for segment in segments {
            match segment.name.as_str() {
                "HICAZ" => self.documents.extend(segment.parts(3).iter().filter(|p| !p.is_empty()).map(|p| decode(p))),
                "HIKAZ" | "HIWPD" if !segment.bytes(1, 0).is_empty() => self.documents.push(decode(segment.bytes(1, 0))),
                "HISAL" => {
                    let sign = if segment.text(4, 0) == "D" { "-" } else { "" };
                    let amount = segment.text(4, 1).replace(',', ".");
                    self.found = Data::Balance {
                        amount: format!("{sign}{}", amount.trim_end_matches('.')),
                        currency: segment.text(4, 2),
                        date: segment.text(4, 3),
                    };
                }
                _ => {}
            }
        }
        self.next = codes(segments).find(|(code, _, next)| code == "3040" && !next.is_empty()).map(|(_, _, next)| next);
        self.pages += 1;
        if self.next.is_some() && self.pages >= MAX_PAGES {
            return Err("unexpected: Die Bank liefert endlos weitere Seiten".to_string());
        }
        Ok(self.next.is_some())
    }
}
