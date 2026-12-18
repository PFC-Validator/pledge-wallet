//! Predict the Terra governance deployment from the actual optimized bytes.
use bech32::{ToBase32, Variant};
use cosmwasm_std::{instantiate2_address, CanonicalAddr};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{env, error::Error, fs};

const SALT: &[u8] = b"pledge.registry.v1";

fn terra(bytes: &[u8]) -> Result<String, bech32::Error> {
    bech32::encode("terra", bytes.to_base32(), Variant::Bech32)
}

fn main() -> Result<(), Box<dyn Error>> {
    let wasm = fs::read(env::args().nth(1).ok_or("expected a Wasm file")?)?;
    let hash = Sha256::digest(&wasm);
    // Cosmos SDK's traditional module address is the first 20 bytes of SHA256(name).
    let creator = CanonicalAddr::from(&Sha256::digest(b"gov")[..20]);
    let predicted = instantiate2_address(&hash, &creator, SALT)?;
    let plan = json!({
        "wasm_sha256": format!("{hash:x}"),
        "creator": terra(creator.as_slice())?,
        "salt_hex": SALT.iter().map(|byte| format!("{byte:02x}")).collect::<String>(),
        "fix_msg": false,
        "predicted_address": terra(predicted.as_slice())?,
    });
    println!("{}", serde_json::to_string_pretty(&plan)?);
    Ok(())
}
