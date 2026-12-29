use std::collections::hash_map::RandomState;
use std::hash::BuildHasher;
use std::path::Path;
use std::{env, fs};

const NAME: &str = "FINTS_PRODUCT_ID";
const LENGTH: usize = 25;

fn main() {
    write_product_id();
    tauri_build::build()
}

/// Bringt die Registriernummer für FinTS in den Bau. Sie kommt aus der Umgebung und steht nie im Quelltext.
///
/// Im fertigen Programm liegt sie mit einem Zufallswert verrechnet, der bei jedem Bau neu ist. So verlangt es die
/// Deutsche Kreditwirtschaft: Sie darf enthalten, aber nicht offen lesbar sein. Ein Schloss ist das nicht, denn wer
/// das Programm zerlegt, findet beide Teile. Mit der Nummer kommt aber auch niemand an ein Konto.
fn write_product_id() {
    println!("cargo:rerun-if-env-changed={NAME}");
    println!("cargo:rerun-if-changed=build.rs");
    let id = env::var(NAME).unwrap_or_default();
    let id = id.trim();
    let hidden = if id.is_empty() {
        "None".to_string()
    } else {
        // Die Meldung nennt die Nummer nicht, sie stünde sonst im Protokoll des Baus.
        assert!(
            id.len() == LENGTH && id.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase()),
            "{NAME} hat {} statt {LENGTH} Zeichen oder enthält anderes als Ziffern und Großbuchstaben",
            id.chars().count()
        );
        let mask: Vec<u8> = (0..LENGTH).map(|i| RandomState::new().hash_one(i).to_le_bytes()[0]).collect();
        let masked: Vec<u8> = id.bytes().zip(&mask).map(|(a, b)| a ^ b).collect();
        format!("Some(({masked:?}, {mask:?}))")
    };
    let code = format!("const HIDDEN: Option<([u8; {LENGTH}], [u8; {LENGTH}])> = {hidden};\n");
    let folder = env::var("OUT_DIR").expect("Cargo setzt OUT_DIR");
    fs::write(Path::new(&folder).join("product.rs"), code).expect("Die Registriernummer ließ sich nicht ablegen");
}
