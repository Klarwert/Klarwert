//! Baut Nachrichten an die Bank: Kopf, Unterschrift mit PIN und TAN, Hülle, Abschluss.

use ring::rand::{SecureRandom, SystemRandom};
use zeroize::Zeroizing;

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
    pub signer: Signer<'a>,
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

/// Setzt die Nachricht zusammen. Sie enthält die PIN, deshalb überschreibt Thesarium jede Zwischenstufe nach Gebrauch.
pub fn build(frame: &Frame, parts: &[Part]) -> Result<Zeroizing<Vec<u8>>, String> {
    if let Some(wrong) = parts.iter().find(|p| !READ_ONLY.contains(&p.name)) {
        return Err(format!("Thesarium sendet diesen Auftrag nicht: {}", wrong.name));
    }
    let mut number = 1;
    let mut next = || {
        number += 1;
        number
    };
    let Signer { user, system_id, function, pin, tan } = &frame.signer;
    let profile = if one_step(function) { "PIN:1" } else { "PIN:2" };
    let system = escape(system_id);
    let moment = format!("1:{}:{}", frame.now.0, frame.now.1);
    let key = |kind: char| format!("280:{}:{}:{kind}:0:0", escape(frame.bank_code), escape(user));
    let reference = random_reference()?;

    // Gleich groß genug angelegt: Beim Wachsen bliebe sonst eine Kopie im Speicher liegen.
    let mut inner = Zeroizing::new(String::with_capacity(4096));
    inner.push_str(&format!("HNSHK:{}:4+{profile}+{function}+{reference}+1+1+1::{system}+1+{moment}+1:999:1+6:10:16+{}'", next(), key('S')));
    for p in parts {
        inner.push_str(&line(p.name, next(), p.version, &p.fields));
    }
    inner.push_str(&format!("HNSHA:{}:2+{reference}++", next()));
    inner.push_str(&Zeroizing::new(escape(pin)));
    if let Some(tan) = tan {
        inner.push(':');
        inner.push_str(&Zeroizing::new(escape(tan)));
    }
    inner.push('\'');

    // Die „Verschlüsselung“ von FinTS mit PIN und TAN ist nur eine Hülle. Geschützt ist die Übertragung durch TLS.
    let shell = format!("HNVSK:998:3+{profile}+998+1+1::{system}+{moment}+2:2:13:{}:5:1+{}+0'", binary(&"\0".repeat(8)), key('V'));
    let dialog = escape(frame.dialog);
    let head = |size: usize| format!("HNHBK:1:3+{size:012}+300+{dialog}+{}'", frame.number);
    let tail = format!("HNHBS:{}:1+{}'", next(), frame.number);
    let data = Zeroizing::new(format!("HNVSD:999:1+{}'", *Zeroizing::new(binary(&inner))));
    let size = [head(0).as_str(), &shell, &data, &tail].iter().map(|text| text.chars().count()).sum();

    let mut message = Zeroizing::new(Vec::with_capacity(size));
    for text in [head(size).as_str(), &shell, &data, &tail] {
        message.extend_from_slice(&Zeroizing::new(to_latin1(text)?));
    }
    Ok(message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fints::syntax::parse;

    fn frame(function: &'static str, tan: Option<&'static str>) -> Frame<'static> {
        let signer = Signer { user: "max+m", system_id: "0", function, pin: "gehe'im", tan };
        Frame { bank_code: "12030000", dialog: "0", number: 1, signer, now: ("20261226".into(), "120000".into()) }
    }

    #[test]
    fn laenge_und_nummern_stimmen() {
        let bytes = build(&frame("940", Some("123456")), &[part("HKIDN", 2, ["280:12030000", "max?+m", "0", "1"]), part("HKSYN", 3, ["0", "", ""])]).unwrap();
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
    fn auftraege_die_geld_bewegen_lassen_sich_nicht_bauen() {
        // Überweisung, Echtzeitüberweisung, Lastschrift, Dauerauftrag, Wertpapierorder
        for name in ["HKCCS", "HKIPZ", "HKDSE", "HKCDE", "HKWPO"] {
            assert!(build(&frame("999", None), &[part(name, 1, ["x"])]).is_err(), "{name}");
        }
    }
}
