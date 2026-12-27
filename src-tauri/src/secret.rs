//! Das Geheimnis, mit dem Thesarium die Datenbank verschlüsselt.
//!
//! Es sind 128 zufällige Bit. Als Text geschrieben ist es zugleich der Wiederherstellungscode, den man
//! sich aufheben kann. Der eigentliche Schlüssel (AES-256) wird daraus abgeleitet.

use std::num::NonZeroU32;

use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use ring::digest::{digest, SHA256};
use ring::hkdf::{Salt, HKDF_SHA256};
use ring::pbkdf2;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use crate::umzug;

/// Ohne I, L, O und U, damit sich beim Abschreiben nichts verwechseln lässt (Crockford Base32).
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const SECRET_BYTES: usize = 16;
/// 26 Zeichen Geheimnis, 2 Zeichen Prüfsumme gegen Tippfehler
const CODE_CHARS: usize = 28;

const ITERATIONS: u32 = 600_000;
/// Eine manipulierte Datei soll das Entsperren nicht minutenlang aufhalten.
const MAX_ITERATIONS: u32 = 5_000_000;

/// Damit entstehen aus demselben Geheimnis andere Schlüssel als in jedem anderen Programm.
const SALT: &[u8] = b"thesarium";

#[derive(Clone, PartialEq)]
pub struct Secret {
    bytes: [u8; SECRET_BYTES],
    salt: &'static [u8],
}

/// Nach dem Sperren steht nichts mehr im Speicher.
impl Drop for Secret {
    fn drop(&mut self) {
        self.bytes.zeroize();
    }
}

/// Ein mit dem App-Passwort verpacktes Geheimnis, so wie es auf der Platte liegt.
#[derive(Serialize, Deserialize)]
pub struct Sealed {
    iterations: u32,
    salt: String,
    nonce: String,
    data: String,
}

fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0u8; N];
    SystemRandom::new().fill(&mut bytes).map_err(|_| "Das System liefert keine Zufallszahlen".to_string())?;
    Ok(bytes)
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) || !text.is_ascii() {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}

fn checksum(secret: &[u8]) -> [u8; 2] {
    let hash = digest(&SHA256, secret);
    let bytes = hash.as_ref();
    [bytes[0] & 31, bytes[1] & 31]
}

fn password_key(password: &str, salt: &[u8], iterations: NonZeroU32) -> Result<LessSafeKey, String> {
    let mut key = Zeroizing::new([0u8; 32]);
    pbkdf2::derive(pbkdf2::PBKDF2_HMAC_SHA256, iterations, salt, password.as_bytes(), &mut *key);
    UnboundKey::new(&AES_256_GCM, &*key).map(LessSafeKey::new).map_err(|_| "Der Schlüssel ist ungültig".to_string())
}

impl Secret {
    fn new(bytes: [u8; SECRET_BYTES]) -> Self {
        Self { bytes, salt: SALT }
    }

    /// So entstanden die Schlüssel bis 0.2.4. Der Code dazu ist derselbe.
    pub fn with_old_salt(&self) -> Self {
        Self { bytes: self.bytes, salt: umzug::OLD_SALT }
    }

    pub fn random() -> Result<Self, String> {
        random().map(Self::new)
    }

    /// Der Wiederherstellungscode: sieben Gruppen zu vier Zeichen.
    pub fn code(&self) -> String {
        let bits = u128::from_be_bytes(self.bytes);
        let mut symbols: Vec<u8> = (0..26).rev().map(|i| ((bits >> (5 * i)) & 31) as u8).collect();
        symbols.extend(checksum(&self.bytes));
        let text: Vec<char> = symbols.iter().map(|s| ALPHABET[*s as usize] as char).collect();
        text.chunks(4).map(|group| group.iter().collect::<String>()).collect::<Vec<_>>().join("-")
    }

    /// Liest einen Code, auch klein geschrieben, ohne Striche oder mit verwechselten Zeichen.
    pub fn from_code(code: &str) -> Option<Self> {
        let symbols: Vec<u8> = code
            .chars()
            .filter(|c| !c.is_whitespace() && *c != '-')
            .map(|c| match c.to_ascii_uppercase() {
                'I' | 'L' => '1',
                'O' => '0',
                other => other,
            })
            .map(|c| ALPHABET.iter().position(|a| *a as char == c).map(|i| i as u8))
            .collect::<Option<_>>()?;
        // 26 Zeichen fassen 130 Bit, das erste darf deshalb höchstens 7 sein.
        if symbols.len() != CODE_CHARS || symbols[0] > 7 {
            return None;
        }
        let bits = symbols[..26].iter().fold(0u128, |sum, s| (sum << 5) | u128::from(*s));
        let secret = bits.to_be_bytes();
        (checksum(&secret) == symbols[26..]).then_some(Self::new(secret))
    }

    /// Schlüssel in der Form, die SQLCipher ohne weitere Ableitung übernimmt.
    fn derive(&self, purpose: &str) -> Zeroizing<[u8; 32]> {
        let mut key = Zeroizing::new([0u8; 32]);
        Salt::new(HKDF_SHA256, self.salt)
            .extract(&self.bytes)
            .expand(&[purpose.as_bytes()], HKDF_SHA256)
            .and_then(|okm| okm.fill(&mut *key))
            .expect("32 Byte sind für HKDF-SHA256 immer möglich");
        key
    }

    pub fn database_key(&self) -> String {
        format!("x'{}'", to_hex(&*self.derive("database")))
    }

    /// Kennung, an der sich zwei Geheimnisse unterscheiden lassen, ohne sie zu verraten.
    pub fn id(&self) -> String {
        to_hex(&self.derive("id")[..4])
    }

    fn vault_key(&self) -> Result<LessSafeKey, String> {
        UnboundKey::new(&AES_256_GCM, &*self.derive("vault")).map(LessSafeKey::new).map_err(|_| "Der Schlüssel ist ungültig".to_string())
    }

    /// Verschlüsselt einen Text für die Ablage neben der Datenbank.
    pub fn encrypt(&self, text: &str) -> Result<String, String> {
        let nonce = random::<12>()?;
        let mut data = text.as_bytes().to_vec();
        self.vault_key()?
            .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::empty(), &mut data)
            .map_err(|_| "Das Verschlüsseln ist fehlgeschlagen".to_string())?;
        Ok(to_hex(&nonce) + &to_hex(&data))
    }

    /// `None`, wenn der Text verändert oder mit einem anderen Geheimnis verschlüsselt wurde.
    pub fn decrypt(&self, text: &str) -> Option<String> {
        let bytes = from_hex(text.trim())?;
        let (nonce, data) = bytes.split_first_chunk::<12>()?;
        let mut data = data.to_vec();
        let open = self.vault_key().ok()?.open_in_place(Nonce::assume_unique_for_key(*nonce), Aad::empty(), &mut data).ok()?.to_vec();
        String::from_utf8(open).ok()
    }

    pub fn seal(&self, password: &str) -> Result<Sealed, String> {
        let (salt, nonce) = (random::<16>()?, random::<12>()?);
        let iterations = NonZeroU32::new(ITERATIONS).ok_or("Ungültige Einstellung")?;
        let mut data = self.bytes.to_vec();
        password_key(password, &salt, iterations)?
            .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::empty(), &mut data)
            .map_err(|_| "Das Verschlüsseln ist fehlgeschlagen".to_string())?;
        Ok(Sealed { iterations: ITERATIONS, salt: to_hex(&salt), nonce: to_hex(&nonce), data: to_hex(&data) })
    }

    /// `None`, wenn das Passwort nicht stimmt oder die Datei verändert wurde.
    pub fn unseal(sealed: &Sealed, password: &str) -> Option<Self> {
        let iterations = NonZeroU32::new(sealed.iterations).filter(|n| n.get() <= MAX_ITERATIONS)?;
        let nonce: [u8; 12] = from_hex(&sealed.nonce)?.try_into().ok()?;
        let mut data = from_hex(&sealed.data)?;
        let opened = password_key(password, &from_hex(&sealed.salt)?, iterations)
            .ok()?
            .open_in_place(Nonce::assume_unique_for_key(nonce), Aad::empty(), &mut data)
            .ok()?;
        opened.try_into().ok().map(Self::new)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn der_code_fuehrt_zum_selben_geheimnis() {
        for _ in 0..200 {
            let secret = Secret::random().unwrap();
            let code = secret.code();
            assert_eq!(code.len(), 34);
            assert!(Secret::from_code(&code) == Some(secret.clone()));
            assert!(Secret::from_code(&code.to_lowercase().replace('-', " ")) == Some(secret));
        }
    }

    #[test]
    fn tippfehler_fallen_auf() {
        let code = Secret::new([9; 16]).code();
        let wrong = format!("{}{}", if code.starts_with('0') { '1' } else { '0' }, &code[1..]);
        assert!(Secret::from_code(&wrong).is_none());
        assert!(Secret::from_code(&code[..30]).is_none());
        assert!(Secret::from_code("").is_none());
        assert!(Secret::from_code("ÄÖÜ").is_none());
    }

    #[test]
    fn das_passwort_oeffnet_das_geheimnis() {
        let secret = Secret::random().unwrap();
        let mut sealed = secret.seal("Grüße vom Meer").unwrap();
        assert!(Secret::unseal(&sealed, "Grüße vom Meer") == Some(secret));
        assert!(Secret::unseal(&sealed, "grüße vom meer").is_none());
        sealed.data.replace_range(0..2, if sealed.data.starts_with("00") { "01" } else { "00" });
        assert!(Secret::unseal(&sealed, "Grüße vom Meer").is_none());
        sealed.iterations = u32::MAX;
        assert!(Secret::unseal(&sealed, "Grüße vom Meer").is_none());
    }

    #[test]
    fn der_schluessel_haengt_nur_vom_geheimnis_ab() {
        let key = Secret::new([1; 16]).database_key();
        assert_eq!(key.len(), 67);
        assert_eq!(key, Secret::new([1; 16]).database_key());
        assert_ne!(Secret::new([1; 16]).id(), Secret::new([2; 16]).id());
        assert!(!key.contains(&Secret::new([1; 16]).id()));
        assert_ne!(key, Secret::new([2; 16]).database_key());
        let old = Secret::new([1; 16]).with_old_salt();
        assert_ne!(key, old.database_key());
        assert_eq!(old.code(), Secret::new([1; 16]).code());
    }
}
