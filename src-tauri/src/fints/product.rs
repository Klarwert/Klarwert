//! Registriernummer der Deutschen Kreditwirtschaft. Banken lassen nur registrierte Programme zu.
//!
//! Sie steht nicht im Quelltext. `build.rs` nimmt sie beim Bauen aus `FINTS_PRODUCT_ID`, bei einem Release aus den
//! Geheimnissen auf GitHub. Fehlt sie, gibt es den Weg über FinTS in diesem Bau nicht, alles andere geht wie gewohnt.
//! Wer Thesarium selbst baut oder weiterentwickelt, braucht eine eigene Nummer: `docs/adr/012-fints.md`

use std::hint::black_box;

use zeroize::Zeroizing;

include!(concat!(env!("OUT_DIR"), "/product.rs"));

pub const AVAILABLE: bool = HIDDEN.is_some();

pub fn id() -> Option<Zeroizing<String>> {
    // Ohne `black_box` rechnet der Compiler die Nummer schon beim Bauen aus, und sie stünde doch lesbar im Programm.
    let (masked, mask) = black_box(&HIDDEN).as_ref()?;
    Some(Zeroizing::new(masked.iter().zip(black_box(mask)).map(|(a, b)| char::from(a ^ b)).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn die_nummer_uebersteht_das_verstecken() {
        assert_eq!(id().is_some(), AVAILABLE);
        assert_eq!(id().map(|id| id.to_string()), option_env!("FINTS_PRODUCT_ID").map(str::trim).filter(|id| !id.is_empty()).map(str::to_string));
    }
}
