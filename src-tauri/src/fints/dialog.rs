//! Ablauf eines Gesprächs mit der Bank: Gerät anmelden, TAN-Verfahren wählen, lesen.
//!
//! Beim ersten Mal gibt es zwei Gespräche: Das erste meldet nur das Gerät an und nennt die TAN-Verfahren, das zweite
//! liest. Danach genügt eins, die PIN geht je Abruf einmal zur Bank.
//!
//! Jeder Schritt kann eine TAN verlangen. Dann hält der Ablauf an und liefert `Step::Tan`, `answer` setzt ihn
//! fort. Anmeldung und TAN wiederholt er nie von selbst: Mehrere falsche PINs oder offene TANs sperren den Zugang.
//!
//! Wo Banken von der Spezifikation abweichen, steht die Bank im Kommentar. Alle Fälle stammen aus Mitschnitten echter
//! Gespräche, siehe `recorded.rs`.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::future::Future;
use std::time::SystemTime;

use base64::prelude::{Engine, BASE64_STANDARD};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use super::message::{build, part, Frame, Part, Signer};
use super::syntax::{decode, escape, parse, Segment};

const NO_SYSTEM: &str = "0";
const NO_METHOD: &str = "999";
/// Schutz vor einer Bank, die endlos weitere Seiten ankündigt
const MAX_PAGES: usize = 200;
/// Blinkende Grafik am Bildschirm und Leser am USB-Anschluss kann Thesarium nicht bedienen.
const UNSUPPORTED: [&str; 2] = ["HHDOPT1", "HHDUSB1"];
/// So meldet `failure`, dass die Bank für einen Auftrag die Ankündigung einer TAN vermisst.
const NEEDS_TAN: &str = "unexpected: FinTS 9075";

pub trait Transport: Send + Sync {
    fn send(&self, message: Zeroizing<Vec<u8>>) -> impl Future<Output = Result<Vec<u8>, String>> + Send;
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
        /// Darf Thesarium von selbst nachfragen? Sonst sagt der Nutzer, dass er freigegeben hat.
        automatic: bool,
    },
    Done { data: Data },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Data {
    Nothing,
    Accounts { accounts: Vec<Account> },
    /// Betrag mit Punkt und Vorzeichen, Datum als JJJJMMTT
    Balance { amount: String, currency: String, date: String },
    /// Umsätze als `camt` (XML) oder `mt940`, Bestände als `mt535`
    Documents { format: &'static str, documents: Vec<String> },
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// Kontonummer und Unterkonto. Die IBAN taugt nicht dafür: Bei comdirect teilen sich Konto und Depot eine, und
    /// Kreditkarten haben keine.
    pub id: String,
    iban: String,
    name: String,
    currency: String,
    depot: bool,
    card: bool,
    /// So viele Tage bewahrt die Bank Umsätze auf.
    history_days: Option<u32>,
    #[serde(skip)]
    bic: String,
    #[serde(skip)]
    number: String,
    #[serde(skip)]
    sub: String,
    #[serde(skip)]
    bank_code: String,
    /// Aufträge, die für dieses Konto erlaubt sind. Leer heißt, dass die Bank nichts dazu sagt.
    #[serde(skip)]
    orders: Vec<String>,
}

impl Account {
    fn allows(&self, order: &str) -> bool {
        self.orders.is_empty() || self.orders.iter().any(|o| o == order)
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Task {
    Accounts,
    Balance { account: String },
    Transactions { account: String, from: String },
    Holdings { account: String },
}

/// TAN-Verfahren, wie die Bank es beschreibt. Das gewählte bleibt gespeichert, damit ein Abruf ohne Vorgespräch auskommt.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Method {
    id: String,
    /// Fassung von HKTAN, zu der dieses Verfahren gehört
    version: u16,
    name: String,
    /// Kennung des technischen Verfahrens, zum Beispiel `Decoupled`
    kind: String,
    needs_medium: bool,
    first_wait: u32,
    next_wait: u32,
    /// So oft darf Thesarium nach der Freigabe fragen, 0 ohne Grenze.
    max_polls: u32,
    automatic: bool,
}

impl Method {
    fn in_app(&self) -> bool {
        self.kind.to_lowercase().starts_with("decoupled")
    }
}

#[derive(Default)]
struct Bank {
    /// Welche Fassungen eines Auftrags die Bank kennt, zum Beispiel `HIKAZS` → 5, 6, 7
    offered: HashMap<String, BTreeSet<u16>>,
    methods: Vec<Method>,
    needs_tan: HashSet<String>,
    history: HashMap<String, u32>,
    camt: Option<String>,
    /// `false`: Neben der IBAN darf keine Kontonummer stehen. comdirect liefert sonst stillschweigend nichts.
    national: Option<bool>,
}

struct Work {
    task: Task,
    order: &'static str,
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
    polls: u32,
}

/// Geräte für das TAN-Verfahren. Eine Sparkasse kann schon auf die Frage danach mit einer TAN antworten.
enum Media {
    Names(Vec<String>),
    Tan(Vec<Segment>),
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
    pub method: Option<Method>,
    #[serde(default)]
    pub medium: Option<String>,
}

pub struct Dialog<T: Transport> {
    transport: T,
    product: Zeroizing<String>,
    /// BIC zu einer Bankleitzahl. Die DKB nennt für ihre Konten keine, verlangt sie aber beim Abruf.
    bic: fn(&str) -> &'static str,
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

/// Rückmeldungen ab 9000 sind Fehler, dazu zwei Warnungen: Sparkassen und Postbank melden einen gesperrten Zugang so und
/// machen dann ohne Konten weiter. Hinter unserem Code steht nur die Nummer: Im Text der Bank können Name oder IBAN
/// stehen, und er landet sonst in der Datenbank und in Fehlermeldungen.
fn failure(segments: &[Segment]) -> Option<String> {
    let found: Vec<_> = codes(segments).filter(|(code, _, _)| code.starts_with('9') || matches!(code.as_str(), "3931" | "3938")).collect();
    let find = |wanted: &[&str]| found.iter().find(|(code, _, _)| wanted.contains(&code.as_str())).map(|(code, _, _)| code);
    let kind_of = |code: &str, kind: &str| Some(format!("{kind}: FinTS {}", number(code)));
    if let Some((code, _, _)) = found.iter().find(|(_, text, _)| names_registration(text)) {
        return kind_of(code, "not_registered");
    }
    // Das Schwerwiegendste zählt: Neben „falsche PIN“ steht oft auch „Nachricht fehlerhaft“.
    let kinds: [(&[&str], &str); 3] = [
        (&["3931", "3938", "9930", "9931"], "access_locked"),
        (&["9340", "9910", "9942"], "invalid_credentials"),
        (&["9941", "9951"], "login_failed"),
    ];
    for (wanted, kind) in kinds {
        if let Some(code) = find(wanted) {
            return kind_of(code, kind);
        }
    }
    let (code, _, _) = found.iter().find(|(c, _, _)| !matches!(c.as_str(), "9010" | "9050" | "9800")).or(found.first())?;
    kind_of(code, "unexpected")
}

/// „Nicht registriert“ kann auch ein Gerät sein. Gemeint ist hier nur das Programm.
fn names_registration(text: &str) -> bool {
    let text = text.to_lowercase();
    text.contains("registr") && ["produkt", "product", "software", "fints", "hbci"].iter().any(|word| text.contains(word))
}

fn number(text: &str) -> u32 {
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
            kind: f[3].clone(),
            needs_medium: f[18] == "2",
            max_polls: f.get(21).map_or(0, |n| number(n)),
            first_wait: f.get(22).map_or(0, |t| number(t)).clamp(2, 60),
            next_wait: f.get(23).map_or(0, |t| number(t)).clamp(2, 60),
            automatic: f.get(25).is_none_or(|allowed| allowed != "N"),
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
                // Die Angaben stehen im letzten Feld. Bis Fassung 5 fehlt davor die Sicherheitsklasse.
                let last = segment.len() - 1;
                let days = number(&segment.text(last, 0));
                match name {
                    "HIKAZS" | "HICAZS" if days > 0 => drop(self.history.insert(name.to_string(), days)),
                    "HISPAS" => self.national = Some(segment.text(last, 1) == "J"),
                    _ => {}
                }
                if name == "HICAZS" {
                    self.camt = newest_camt(segment.parts(last));
                }
            }
            _ => {}
        }
    }
}

/// Genau eine Fassung: Mit mehreren kommen Sparkassen nicht zurecht. comdirect nennt jede doppelt, einmal als Dateiname.
fn newest_camt(formats: &[Vec<u8>]) -> Option<String> {
    formats.iter().map(|f| decode(f)).filter(|f| f.contains("camt.052") && !f.ends_with(".xsd")).max()
}

impl<T: Transport> Dialog<T> {
    pub fn new(transport: T, product: Zeroizing<String>, bic: fn(&str) -> &'static str, access: Access, pin: Zeroizing<String>) -> Self {
        Self {
            transport,
            product,
            bic,
            access,
            pin,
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

    /// Sicherheitsfunktion in der Unterschrift: das gewählte TAN-Verfahren, sonst nur die PIN
    fn function(&self) -> String {
        self.access.method.as_ref().map_or(NO_METHOD, |m| &m.id).to_string()
    }

    // --- Nachrichten ----------------------------------------------------------------

    async fn exchange(&mut self, parts: &[Part], function: &str, tan: Option<&str>) -> Result<Vec<Segment>, String> {
        let stamp = crate::backups::timestamp(SystemTime::now()).replace('-', "");
        let (date, time) = stamp.split_once('T').ok_or("Die Uhrzeit fehlt")?;
        let frame = Frame {
            bank_code: &self.access.bank_code,
            dialog: &self.id,
            number: self.number,
            signer: Signer { user: &self.access.user, system_id: self.system_id(), function, pin: &self.pin, tan },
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
        let failed = failure(&segments);
        // Hat die Bank aufgelegt oder die PIN abgelehnt, geht auch zum Abschied keine Nachricht mit PIN mehr hinaus.
        if has_code(&segments, "9800") || failed.as_ref().is_some_and(|e| e.starts_with("invalid_credentials") || e.starts_with("access_locked")) {
            self.reset();
        }
        match failed {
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
            "HIUPD" if segment.version >= 6 => {
                if let Some(account) = read_account(segment) {
                    self.add(account);
                }
            }
            "HISPA" => {
                for i in 1..segment.len() {
                    let (iban, bic, number, sub) = (segment.text(i, 1), segment.text(i, 2), segment.text(i, 3), segment.text(i, 4));
                    let same = |a: &&mut Account| if a.iban.is_empty() { !a.depot && !a.card && a.number == number && a.sub == sub } else { a.iban == iban };
                    match self.accounts.iter_mut().find(same) {
                        Some(account) => (account.iban, account.bic) = (iban, bic),
                        None if number.is_empty() || iban.is_empty() => {}
                        // Diese Bank nennt die Konten erst auf Nachfrage.
                        None => self.add(Account { iban, bic, number, sub, bank_code: segment.text(i, 6), currency: "EUR".into(), ..Account::default() }),
                    }
                }
            }
            _ => {}
        }
    }

    fn add(&mut self, mut account: Account) {
        account.id = format!("{}/{}", account.number, account.sub);
        if account.bank_code.is_empty() {
            account.bank_code.clone_from(&self.access.bank_code);
        }
        if account.bic.is_empty() {
            account.bic = (self.bic)(&account.bank_code).to_string();
        }
        if account.name.is_empty() {
            account.name.clone_from(&account.number);
        }
        if !self.accounts.iter().any(|a| a.id == account.id) {
            self.accounts.push(account);
        }
    }

    fn identification(&self) -> Vec<Part> {
        let bank = format!("280:{}", escape(&self.access.bank_code));
        let app: String = env!("CARGO_PKG_VERSION").chars().take(5).collect();
        vec![
            part("HKIDN", 2, [&bank, &escape(&self.access.user), &escape(self.system_id()), "1"]),
            // Zweimal 0: Thesarium speichert die Angaben der Bank nicht und bekommt sie deshalb jedes Mal neu.
            part("HKVVB", 3, ["0", "0", "1", &escape(&self.product), &app]),
        ]
    }

    /// Kündigt an, dass der Auftrag eine TAN brauchen kann.
    fn announce(&self, order: &str) -> Option<Part> {
        let method = self.access.method.as_ref()?;
        let medium = self.access.medium.as_deref().map(escape).unwrap_or_default();
        Some(part("HKTAN", method.version, ["4", order, "", "", "", "", "", "", "", "", &medium]))
    }

    fn reset(&mut self) {
        self.id = NO_SYSTEM.to_string();
        self.number = 1;
        self.pending = None;
    }

    pub async fn close(&mut self) {
        if self.id == NO_SYSTEM {
            return;
        }
        let end = [part("HKEND", 1, [&escape(&self.id)])];
        // Meldet sich die Bank nicht mehr, läuft das Gespräch dort von selbst ab.
        let _ = self.exchange(&end, &self.function(), None).await;
        self.reset();
    }

    // --- Anmelden -------------------------------------------------------------------

    pub async fn open(&mut self) -> Result<Step, String> {
        if self.access.system_id.is_some() {
            return self.start().await;
        }
        self.register().await?;
        self.choose().await
    }

    /// Meldet dieses Gerät an und erfährt dabei, welche TAN-Verfahren der Kunde nutzen darf. Hier genügt die PIN. HKTAN
    /// bleibt weg: Die Consorsbank lehnt es zusammen mit dieser Anmeldung ab.
    async fn register(&mut self) -> Result<(), String> {
        let mut parts = self.identification();
        parts.push(part("HKSYN", 3, ["0"]));
        self.exchange(&parts, NO_METHOD, None).await?;
        let end = [part("HKEND", 1, [&escape(&self.id)])];
        let _ = self.exchange(&end, NO_METHOD, None).await;
        self.reset();
        if self.access.system_id.is_none() {
            return Err("unexpected: Die Bank hat dieses Gerät nicht angemeldet".to_string());
        }
        Ok(())
    }

    async fn choose(&mut self) -> Result<Step, String> {
        let offered: Vec<&Method> = self.bank.methods.iter().filter(|m| self.allowed.is_empty() || self.allowed.contains(&m.id)).collect();
        let mut usable: Vec<&Method> = offered.iter().copied().filter(|m| !UNSUPPORTED.contains(&m.kind.as_str())).collect();
        if usable.is_empty() && !offered.is_empty() {
            return Err("method_unsupported".to_string());
        }
        // Die Freigabe in der App ist am bequemsten und steht oben.
        usable.sort_by_key(|m| !m.in_app());
        let wanted = self.access.method.as_ref().map(|m| m.id.as_str());
        let chosen = usable.iter().find(|m| Some(m.id.as_str()) == wanted).or(if usable.len() == 1 { usable.first() } else { None }).copied().cloned();
        if chosen.is_none() && !usable.is_empty() {
            return Ok(Step::Method { choices: usable.iter().map(|m| Choice { id: m.id.clone(), name: m.name.clone() }).collect() });
        }
        // Ohne eigenes Verfahren (zum Beispiel ING) reicht die PIN zum Lesen.
        let needs_medium = chosen.as_ref().is_some_and(|m| m.needs_medium);
        self.access.method = chosen;
        if needs_medium && self.access.medium.is_none() {
            match self.load_media().await? {
                Media::Tan(segments) => return self.go_on(&segments, Waiting::Login).await,
                Media::Names(names) => match names.as_slice() {
                    [only] => self.access.medium = Some(only.clone()),
                    [] => {}
                    _ => return Ok(Step::Medium { choices: names.into_iter().map(|n| Choice { id: n.clone(), name: n }).collect() }),
                },
            }
        }
        self.start().await
    }

    pub async fn pick_method(&mut self, id: String) -> Result<Step, String> {
        self.access.medium = None;
        self.access.method = Some(self.bank.methods.iter().find(|m| m.id == id).cloned().ok_or("unexpected: Dieses TAN-Verfahren bietet die Bank nicht an")?);
        self.choose().await
    }

    pub async fn pick_medium(&mut self, id: String) -> Result<Step, String> {
        self.access.medium = Some(id);
        self.choose().await
    }

    async fn load_media(&mut self) -> Result<Media, String> {
        let Some(version) = self.bank.best("HKTAB", &[4, 5]) else { return Ok(Media::Names(Vec::new())) };
        let mut parts = self.identification();
        parts.extend(self.announce("HKTAB"));
        let segments = self.exchange(&parts, &self.function(), None).await?;
        if self.challenge(&segments)?.is_some() {
            return Ok(Media::Tan(segments));
        }
        let segments = match self.exchange(&[part("HKTAB", version, ["0", "A"])], &self.function(), None).await {
            Ok(segments) => segments,
            // Manche Banken nennen die Geräte nicht und kommen dann auch ohne Angabe aus.
            Err(e) if e.starts_with("unexpected") => Vec::new(),
            Err(e) => return Err(e),
        };
        self.close().await;
        // Fassung 5 hat an dritter Stelle ein Feld mehr.
        let name = if version >= 5 { 13 } else { 12 };
        let media = |states: &[&str]| -> Vec<String> {
            let mut names = Vec::new();
            for segment in segments.iter().filter(|s| s.name == "HITAB") {
                for i in (2..segment.len()).filter(|i| states.contains(&segment.text(*i, 1).as_str())) {
                    let name = segment.text(i, name);
                    if !name.is_empty() && !names.contains(&name) {
                        names.push(name);
                    }
                }
            }
            names
        };
        // 1 und 3: aktiv. Sonst lieber die übrigen zur Wahl stellen als gar keins.
        let active = media(&["1", "3"]);
        Ok(Media::Names(if active.is_empty() { media(&["2", "4"]) } else { active }))
    }

    async fn start(&mut self) -> Result<Step, String> {
        let mut parts = self.identification();
        parts.extend(self.announce("HKIDN"));
        match self.exchange(&parts, &self.function(), None).await {
            Ok(segments) => self.go_on(&segments, Waiting::Login).await,
            Err(e) if e.starts_with("unexpected") && self.method_is_gone() => Err("session_expired: Das gewählte TAN-Verfahren gibt es nicht mehr".to_string()),
            Err(e) => Err(e),
        }
    }

    /// Hat die Bank das gespeicherte TAN-Verfahren abgeschafft oder geändert? Dann hilft nur neu einrichten.
    fn method_is_gone(&self) -> bool {
        let Some(own) = &self.access.method else { return false };
        let methods = &self.bank.methods;
        (!self.allowed.is_empty() && !self.allowed.contains(&own.id)) || (!methods.is_empty() && !methods.iter().any(|m| m.id == own.id && m.version == own.version))
    }

    // --- TAN ------------------------------------------------------------------------

    fn challenge(&self, segments: &[Segment]) -> Result<Option<(String, Challenge)>, String> {
        // Nur 3955 heißt Freigabe in der App. Die Consorsbank kann beim App-Verfahren auch eine TAN zum Eintippen verlangen.
        let in_app = has_code(segments, "3955");
        if !in_app && !has_code(segments, "0030") {
            return Ok(None);
        }
        let tan = segments.iter().find(|s| s.name == "HITAN").ok_or("unexpected: Die Bank verlangt eine TAN, sagt aber nicht wofür")?;
        let reference = tan.text(3, 0);
        if reference.is_empty() || reference == "noref" {
            return Ok(None);
        }
        Ok(Some((reference, Challenge { in_app, text: tan.text(4, 0), image: read_image(tan.bytes(5, 0)) })))
    }

    fn ask(&self, challenge: &Challenge, polls: u32) -> Step {
        let method = self.access.method.as_ref();
        Step::Tan {
            in_app: challenge.in_app,
            text: challenge.text.clone(),
            image: challenge.image.clone(),
            wait: method.map_or(5, |m| if polls == 0 { m.first_wait } else { m.next_wait }),
            automatic: method.is_none_or(|m| m.automatic),
        }
    }

    fn wait_for(&mut self, (reference, step): (String, Challenge), then: Waiting) -> Step {
        let question = self.ask(&step, 0);
        self.pending = Some(Pending { reference, step, then, polls: 0 });
        question
    }

    /// Setzt nach einer TAN fort. `None` fragt nach, ob in der App schon freigegeben wurde.
    pub async fn answer(&mut self, tan: Option<&str>) -> Result<Step, String> {
        let mut pending = self.pending.take().ok_or("unexpected: Es ist keine TAN offen")?;
        let (version, limit) = self.access.method.as_ref().map(|m| (m.version, m.max_polls)).ok_or("unexpected: Das TAN-Verfahren fehlt")?;
        let in_app = pending.step.in_app;
        if !in_app && tan.is_none() {
            return Err("login_cancelled".to_string());
        }
        if in_app && limit > 0 && pending.polls >= limit {
            return Err("tan_timeout".to_string());
        }
        let process = if in_app { "S" } else { "2" };
        let parts = [part("HKTAN", version, [process, "", "", "", &escape(&pending.reference), "N"])];
        let segments = self.exchange(&parts, &self.function(), if in_app { None } else { tan }).await?;
        if in_app && has_code(&segments, "3956") {
            pending.polls += 1;
            let step = self.ask(&pending.step, pending.polls);
            self.pending = Some(pending);
            return Ok(step);
        }
        self.go_on_after_tan(&segments, pending.then).await
    }

    async fn go_on(&mut self, segments: &[Segment], then: Waiting) -> Result<Step, String> {
        match self.challenge(segments)? {
            Some(challenge) => Ok(self.wait_for(challenge, then)),
            None => self.go_on_after_tan(segments, then).await,
        }
    }

    async fn go_on_after_tan(&mut self, segments: &[Segment], then: Waiting) -> Result<Step, String> {
        let mut work = match then {
            Waiting::Login => return Ok(Step::Done { data: Data::Nothing }),
            Waiting::Work(work) => work,
        };
        let mut received = segments.to_vec();
        while work.take(&received)? {
            received = self.request(&work).await?;
            if let Some(challenge) = self.challenge(&received)? {
                return Ok(self.wait_for(challenge, Waiting::Work(work)));
            }
        }
        Ok(Step::Done { data: self.result(work) })
    }

    // --- Lesen ----------------------------------------------------------------------

    pub async fn run(&mut self, task: Task) -> Result<Step, String> {
        if self.pending.is_some() {
            return Err("unexpected: Es ist noch eine TAN offen".to_string());
        }
        let Some(order) = self.order_for(&task)? else {
            let work = Work { task, order: "", next: None, documents: Vec::new(), found: Data::Nothing, pages: 0 };
            return Ok(Step::Done { data: self.result(work) });
        };
        let work = Work { task, order, next: None, documents: Vec::new(), found: Data::Nothing, pages: 0 };
        let segments = match self.request(&work).await {
            // Die Konten stehen schon aus der Anmeldung fest, hier fehlt nur die BIC.
            Err(e) if matches!(work.task, Task::Accounts) && e.starts_with("unexpected") && !self.accounts.is_empty() => {
                return Ok(Step::Done { data: self.result(work) });
            }
            result => result?,
        };
        self.go_on(&segments, Waiting::Work(work)).await
    }

    /// Welcher Auftrag liefert das? `None`, wenn es nichts zu fragen gibt.
    fn order_for(&self, task: &Task) -> Result<Option<&'static str>, String> {
        let offers = |order: &str| self.bank.offered.contains_key(&format!("{}S", order.replacen("HK", "HI", 1)));
        Ok(match task {
            // Die DKB verlangt dafür eine eigene Freigabe. Deshalb nur, wenn die Anmeldung nicht schon alles gesagt hat.
            Task::Accounts => {
                let complete = |a: &Account| a.depot || a.card || (!a.iban.is_empty() && !a.bic.is_empty());
                let ask = offers("HKSPA") && (self.accounts.is_empty() || !self.accounts.iter().all(complete));
                ask.then_some("HKSPA")
            }
            // Gehört das nicht zum Konto, lehnt die Bank ab, und der ganze Abruf schlüge fehl.
            Task::Balance { account } => (offers("HKSAL") && self.account(account)?.allows("HKSAL")).then_some("HKSAL"),
            Task::Holdings { account } => (offers("HKWPD") && self.account(account)?.allows("HKWPD")).then_some("HKWPD"),
            Task::Transactions { account, .. } => {
                let account = self.account(account)?;
                if self.bank.camt.is_some() && account.allows("HKCAZ") {
                    Some("HKCAZ")
                } else if offers("HKKAZ") && account.allows("HKKAZ") {
                    Some("HKKAZ")
                } else {
                    return Err("unexpected: Die Bank bietet für dieses Konto keine Umsätze an".to_string());
                }
            }
        })
    }

    /// Schickt den Auftrag. Fehlt der Bank die Ankündigung einer TAN, folgt er noch einmal mit: Die Consorsbank verlangt
    /// sie, obwohl ihre eigene Liste das Gegenteil sagt. Dabei entsteht keine zusätzliche TAN.
    async fn request(&mut self, work: &Work) -> Result<Vec<Segment>, String> {
        let parts = self.order(work)?;
        let announced = parts.len() > 1;
        let result = self.exchange(&parts, &self.function(), None).await;
        let refused = result.as_ref().is_err_and(|e| e == NEEDS_TAN);
        if !refused || announced || self.id == NO_SYSTEM || self.access.method.is_none() {
            return result;
        }
        self.bank.needs_tan.insert(work.order.to_string());
        let parts = self.order(work)?;
        self.exchange(&parts, &self.function(), None).await
    }

    fn result(&self, work: Work) -> Data {
        match work.task {
            Task::Accounts => Data::Accounts {
                accounts: self.accounts.iter().map(|a| Account { history_days: self.history_days(a), ..a.clone() }).collect(),
            },
            Task::Balance { .. } => work.found,
            Task::Transactions { .. } => Data::Documents { format: if work.order == "HKCAZ" { "camt" } else { "mt940" }, documents: work.documents },
            Task::Holdings { .. } => Data::Documents { format: "mt535", documents: work.documents },
        }
    }

    fn history_days(&self, account: &Account) -> Option<u32> {
        let name = if self.bank.camt.is_some() && account.allows("HKCAZ") { "HICAZS" } else { "HIKAZS" };
        self.bank.history.get(name).copied()
    }

    fn account(&self, id: &str) -> Result<&Account, String> {
        if let Some(account) = self.accounts.iter().find(|a| a.id == id) {
            return Ok(account);
        }
        // Hat die Bank nur das Unterkonto umbenannt, bleibt es dasselbe Konto, solange die Nummer eindeutig ist.
        let number = id.rsplit_once('/').map_or(id, |(number, _)| number);
        let mut same = self.accounts.iter().filter(|a| a.number == number);
        match (same.next(), same.next()) {
            (Some(account), None) => Ok(account),
            _ => Err("no_accounts: Das Konto gehört nicht mehr zu diesem Zugang".to_string()),
        }
    }

    fn order(&self, work: &Work) -> Result<Vec<Part>, String> {
        let next = work.next.as_deref().map(escape).unwrap_or_default();
        let version = |known: &[u16]| self.bank.best(work.order, known).ok_or_else(|| "unexpected: Diese Fassung des Auftrags kennt Thesarium nicht".to_string());
        let national = |a: &Account| format!("{}:{}:280:{}", escape(&a.number), escape(&a.sub), escape(&a.bank_code));
        // Ab Fassung 7 steht das Konto mit IBAN da, vorher nur mit Kontonummer. Kreditkarten der DKB haben keine IBAN.
        let international = |a: &Account| {
            let mut text = format!("{}:{}", escape(&a.iban), if a.iban.is_empty() { String::new() } else { escape(&a.bic) });
            if a.iban.is_empty() || self.bank.national != Some(false) {
                text = format!("{text}:{}", national(a));
            }
            text
        };
        let order = match &work.task {
            Task::Accounts => part("HKSPA", version(&[1])?, []),
            Task::Balance { account } => {
                let (version, account) = (version(&[5, 6, 7, 8])?, self.account(account)?);
                part("HKSAL", version, [&if version >= 7 { international(account) } else { national(account) }, "N", "", &next])
            }
            Task::Transactions { account, from } => {
                let account = self.account(account)?;
                let from: String = from.chars().filter(char::is_ascii_digit).collect();
                if work.order == "HKCAZ" {
                    let format = self.bank.camt.as_deref().map(escape).unwrap_or_default();
                    part("HKCAZ", version(&[1])?, [&international(account), &format, "N", &from, "", "", &next])
                } else {
                    let version = version(&[5, 6, 7])?;
                    part("HKKAZ", version, [&if version >= 7 { international(account) } else { national(account) }, "N", &from, "", "", &next])
                }
            }
            Task::Holdings { account } => part("HKWPD", version(&[5, 6])?, [&national(self.account(account)?), "", "", "", &next]),
        };
        let announce = if self.bank.needs_tan.contains(work.order) { self.announce(work.order) } else { None };
        Ok([Some(order), announce].into_iter().flatten().collect())
    }
}

/// Ein Konto aus den Angaben zum Kunden, `None` für alles, was Thesarium auf diesem Weg nicht kennt.
fn read_account(segment: &Segment) -> Option<Account> {
    let number_text = segment.text(1, 0);
    if number_text.is_empty() {
        return None;
    }
    let orders: Vec<String> = (10..segment.len()).map(|i| segment.text(i, 0)).filter(|o| o.len() >= 5 && o.is_ascii()).collect();
    let may = |order: &str| orders.iter().any(|o| o == order);
    let (money, holdings) = (may("HKKAZ") || may("HKCAZ"), may("HKWPD"));
    let kind = number(&segment.text(4, 0));
    // ING, Consorsbank und comdirect lassen die Kontoart leer. Dann verraten die erlaubten Aufträge, was es ist.
    let depot = match kind {
        // Kredite, Bausparen, Fonds und Versicherungen
        40..=49 | 60.. => return None,
        30..=39 => true,
        0 if orders.is_empty() => return None,
        _ if orders.is_empty() => false,
        _ if money => false,
        _ if holdings => true,
        _ => return None,
    };
    if depot && !orders.is_empty() && !holdings {
        return None;
    }
    let name = segment.text(8, 0);
    Some(Account {
        iban: segment.text(2, 0),
        number: number_text,
        sub: segment.text(1, 1),
        bank_code: segment.text(1, 3),
        currency: Some(segment.text(5, 0)).filter(|c| !c.is_empty()).unwrap_or_else(|| "EUR".to_string()),
        name: if name.is_empty() { segment.text(6, 0) } else { name },
        depot,
        card: (50..=59).contains(&kind),
        orders,
        ..Account::default()
    })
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
