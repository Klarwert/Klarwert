//! Baut Nachrichten an die Bank: Kopf, Unterschrift mit PIN und TAN, Hülle, Abschluss.

use ring::rand::{SecureRandom, SystemRandom};

use super::syntax::{binary, escape, to_latin1};

/// Alles, was Thesarium je senden kann. Aufträge, die Geld bewegen, stehen nicht darin und werden deshalb
/// auch bei einem Fehler im Programm nicht gebaut.
const READ_ONLY: [&str; 11] = ["HKIDN", "HKVVB", "HKSYN", "HKEND", "HKTAN", "HKTAB", "HKSPA", "HKSAL", "HKKAZ", "HKCAZ", "HKWPD"];

/// Ein Segment ohne Nummer. Die Felder sind schon in FinTS-Schreibweise.
pub struct Part {
    pub name: &'static str,
    pub version: u16,
    pub fields: Vec<String>,
}

pub fn part<const N: usize>(name: &'static str, version: u16, fields: [&str; N]) -> Part {
    Part { name, version, fields: fields.map(str::to_string).to_vec() }
}

pub struct Signer<'a> {
    pub user: &'a str,
    pub system_id: &'a str,
    /// Gewähltes TAN-Verfahren, `999` ohne
    pub function: &'a str,
    pub pin: &'a str,
    pub tan: Option<&'a str>,
}

pub struct Frame<'a> {
    pub bank_code: &'a str,
    pub dialog: &'a str,
    pub number: u32,
    /// `None` für den namenlosen Abruf der Bankdaten
    pub signer: Option<Signer<'a>>,
    /// Datum und Uhrzeit als `JJJJMMTT` und `hhmmss`
    pub now: (String, String),
}

pub fn one_step(function: &str) -> bool {
    function == "999"
}

fn random_reference() -> Result<u32, String> {
    let mut bytes = [0u8; 4];
    SystemRandom::new().fill(&mut bytes).map_err(|_| "Das System liefert keine Zufallszahlen".to_string())?;
    Ok(1_000_000 + u32::from_be_bytes(bytes) % 9_000_000)
}

fn line(name: &str, number: usize, version: u16, fields: &[String]) -> String {
    let filled = fields.iter().rposition(|f| !f.is_empty()).map_or(0, |i| i + 1);
    let mut text = format!("{name}:{number}:{version}");
    for field in &fields[..filled] {
        text.push('+');
        text.push_str(field);
    }
    text.push('\'');
    text
}

pub fn build(frame: &Frame, parts: &[Part]) -> Result<Vec<u8>, String> {
    if let Some(wrong) = parts.iter().find(|p| !READ_ONLY.contains(&p.name)) {
        return Err(format!("Thesarium sendet diesen Auftrag nicht: {}", wrong.name));
    }
    let mut number = 1;
    let mut next = || {
        number += 1;
        number
    };
    let body = match &frame.signer {
        None => parts.iter().map(|p| line(p.name, next(), p.version, &p.fields)).collect::<String>(),
        Some(signer) => {
            let profile = if one_step(signer.function) { "PIN:1" } else { "PIN:2" };
            let system = escape(signer.system_id);
            let moment = format!("1:{}:{}", frame.now.0, frame.now.1);
            let key = |kind: char| format!("280:{}:{}:{kind}:0:0", escape(frame.bank_code), escape(signer.user));
            let reference = random_reference()?;
            let mut inner = format!(
                "HNSHK:{}:4+{profile}+{}+{reference}+1+1+1::{system}+1+{moment}+1:999:1+6:10:16+{}'",
                next(),
                signer.function,
                key('S')
            );
            for p in parts {
                inner.push_str(&line(p.name, next(), p.version, &p.fields));
            }
            let tan = signer.tan.map(|t| format!(":{}", escape(t))).unwrap_or_default();
            inner.push_str(&format!("HNSHA:{}:2+{reference}++{}{tan}'", next(), escape(signer.pin)));
            // Die „Verschlüsselung“ von FinTS mit PIN und TAN ist nur eine Hülle. Geschützt ist die Übertragung durch TLS.
            format!(
                "HNVSK:998:3+{profile}+998+1+1::{system}+{moment}+2:2:13:{}:5:1+{}+0'HNVSD:999:1+{}'",
                binary(&"\0".repeat(8)),
                key('V'),
                binary(&inner)
            )
        }
    };
    let dialog = escape(frame.dialog);
    let head = |size: usize| format!("HNHBK:1:3+{size:012}+300+{dialog}+{}'", frame.number);
    let tail = format!("HNHBS:{}:1+{}'", next(), frame.number);
    let size = head(0).chars().count() + body.chars().count() + tail.chars().count();
    to_latin1(&(head(size) + &body + &tail))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fints::syntax::parse;

    fn frame(signer: Option<Signer<'static>>) -> Frame<'static> {
        Frame { bank_code: "12030000", dialog: "0", number: 1, signer, now: ("20261226".into(), "120000".into()) }
    }

    #[test]
    fn laenge_und_nummern_stimmen() {
        let signer = Signer { user: "max+m", system_id: "0", function: "940", pin: "gehe'im", tan: Some("123456") };
        let bytes = build(&frame(Some(signer)), &[part("HKIDN", 2, ["280:12030000", "max?+m", "0", "1"]), part("HKSYN", 3, ["0", "", ""])]).unwrap();
        let outer = parse(&bytes).unwrap();
        assert_eq!(outer.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["HNHBK", "HNVSK", "HNVSD", "HNHBS"]);
        assert_eq!(outer[0].text(1, 0).parse::<usize>().unwrap(), bytes.len());
        assert_eq!(outer[1].bytes(6, 3), [0u8; 8]);

        let inner = parse(outer[2].bytes(1, 0)).unwrap();
        assert_eq!(inner.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["HNSHK", "HKIDN", "HKSYN", "HNSHA"]);
        assert_eq!(inner.iter().map(|s| s.text(0, 1)).collect::<Vec<_>>(), ["2", "3", "4", "5"]);
        assert_eq!(outer[3].text(0, 1), "6");
        assert_eq!(inner[0].text(3, 0), inner[3].text(1, 0));
        assert_eq!((inner[3].text(3, 0), inner[3].text(3, 1)), ("gehe'im".to_string(), "123456".to_string()));
        assert_eq!(inner[1].text(2, 0), "max+m");
        assert_eq!(inner[2].len(), 2);
    }

    #[test]
    fn ohne_anmeldung_steht_nichts_geheimes_darin() {
        let bytes = build(&frame(None), &[part("HKVVB", 3, ["0", "0", "0", "x", "1"])]).unwrap();
        let segments = parse(&bytes).unwrap();
        assert_eq!(segments.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["HNHBK", "HKVVB", "HNHBS"]);
    }

    #[test]
    fn auftraege_die_geld_bewegen_lassen_sich_nicht_bauen() {
        // Überweisung, Echtzeitüberweisung, Lastschrift, Dauerauftrag, Wertpapierorder
        for name in ["HKCCS", "HKIPZ", "HKDSE", "HKCDE", "HKWPO"] {
            assert!(build(&frame(None), &[part(name, 1, ["x"])]).is_err(), "{name}");
        }
    }
}
