//! Schreibweise von FinTS 3.0: Segmente enden mit `'`, Elemente trennt `+`, ihre Teile `:`.
//! `?` hebt ein Sonderzeichen auf, Binärdaten stehen als `@Länge@Inhalt`. Der Zeichensatz ist ISO 8859-1.

/// Zerlegtes Segment. `elements[0]` ist der Kopf, danach zählen die Felder wie in der Spezifikation ab 1.
#[derive(Clone)]
pub struct Segment {
    pub name: String,
    pub version: u16,
    elements: Vec<Vec<Vec<u8>>>,
}

pub fn from_latin1(bytes: &[u8]) -> String {
    bytes.iter().map(|b| *b as char).collect()
}

/// Manche Banken antworten trotz Vorgabe in UTF-8.
pub fn decode(bytes: &[u8]) -> String {
    String::from_utf8(bytes.to_vec()).unwrap_or_else(|_| from_latin1(bytes))
}

pub fn to_latin1(text: &str) -> Result<Vec<u8>, String> {
    text.chars().map(|c| u8::try_from(u32::from(c)).map_err(|_| format!("invalid_credentials: Das Zeichen „{c}“ kennt FinTS nicht"))).collect()
}

pub fn escape(text: &str) -> String {
    text.chars().flat_map(|c| matches!(c, '?' | '+' | ':' | '\'' | '@').then_some('?').into_iter().chain([c])).collect()
}

/// Binärfeld aus Zeichen im Bereich von ISO 8859-1
pub fn binary(text: &str) -> String {
    format!("@{}@{text}", text.chars().count())
}

impl Segment {
    pub fn bytes(&self, element: usize, part: usize) -> &[u8] {
        self.elements.get(element).and_then(|e| e.get(part)).map_or(&[], Vec::as_slice)
    }

    /// Fehlende Angaben sind leer.
    pub fn text(&self, element: usize, part: usize) -> String {
        decode(self.bytes(element, part)).trim().to_string()
    }

    pub fn parts(&self, element: usize) -> &[Vec<u8>] {
        self.elements.get(element).map_or(&[], Vec::as_slice)
    }

    pub fn len(&self) -> usize {
        self.elements.len()
    }
}

pub fn parse(bytes: &[u8]) -> Result<Vec<Segment>, String> {
    let broken = || "unexpected: Die Antwort der Bank ist unvollständig".to_string();
    let mut segments = Vec::new();
    let mut elements = vec![vec![Vec::new()]];
    let mut i = 0;
    while i < bytes.len() {
        let between = elements.len() == 1 && elements[0].len() == 1 && elements[0][0].is_empty();
        let group = elements.last_mut().ok_or_else(broken)?;
        let part = group.last_mut().ok_or_else(broken)?;
        match bytes[i] {
            b'?' => {
                part.push(*bytes.get(i + 1).ok_or_else(broken)?);
                i += 1;
            }
            b'@' if part.is_empty() => {
                let digits = bytes[i + 1..].iter().position(|b| *b == b'@').filter(|n| (1..=9).contains(n)).ok_or_else(broken)?;
                let start = i + digits + 2;
                let length: usize = from_latin1(&bytes[i + 1..i + 1 + digits]).parse().map_err(|_| broken())?;
                part.extend_from_slice(bytes.get(start..start + length).ok_or_else(broken)?);
                i = start + length - 1;
            }
            b':' => group.push(Vec::new()),
            b'+' => elements.push(vec![Vec::new()]),
            b'\'' => {
                let elements = std::mem::replace(&mut elements, vec![vec![Vec::new()]]);
                let head = |n: usize| elements[0].get(n).map(|p| from_latin1(p)).unwrap_or_default();
                let version = head(2).parse().map_err(|_| broken())?;
                segments.push(Segment { name: head(0), version, elements });
            }
            // Einzelne Banken setzen Zeilenumbrüche zwischen die Segmente.
            b'\r' | b'\n' if between => {}
            other => part.push(other),
        }
        i += 1;
    }
    if elements.len() == 1 && elements[0].len() == 1 && elements[0][0].is_empty() { Ok(segments) } else { Err(broken()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zerlegt_aufgehobene_zeichen_und_binaerdaten() {
        let segments = parse(b"HIRMS:3:2+0020::Alles gut?: 5 ?+ 5'\r\nHIKAZ:4:7+@6@a+b':c+@0@+x'").unwrap();
        assert_eq!(segments.len(), 2);
        assert_eq!((segments[0].name.as_str(), segments[0].version), ("HIRMS", 2));
        assert_eq!(segments[0].text(1, 2), "Alles gut: 5 + 5");
        assert_eq!(segments[1].bytes(1, 0), b"a+b':c");
        assert_eq!(segments[1].text(3, 0), "x");
        assert_eq!(segments[1].text(9, 9), "");
    }

    #[test]
    fn geschriebenes_laesst_sich_wieder_lesen() {
        let text = "Grüße: a+b?'@";
        let line = format!("HKIDN:1:2+{}+{}'", escape(text), binary("x'y"));
        let segment = parse(&to_latin1(&line).unwrap()).unwrap().remove(0);
        assert_eq!(segment.text(1, 0), text);
        assert_eq!(segment.text(2, 0), "x'y");
        assert!(to_latin1("€").is_err());
    }

    #[test]
    fn abgeschnittene_antworten_fallen_auf() {
        for text in ["HIRMG:2:2+0010", "HIKAZ:4:7+@99@kurz'", "HIKAZ:4:7+@x@'", "HIKAZ:4:7+?", "HIKAZ'"] {
            assert!(parse(text.as_bytes()).is_err(), "{text}");
        }
        assert!(parse(b"").unwrap().is_empty());
    }
}
