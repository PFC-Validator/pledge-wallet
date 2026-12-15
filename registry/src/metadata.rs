//! Chain Registry v1 documents. Only identity and indexing fields are decoded.
//! Original JSON bytes retain extension fields and decimal numbers exactly.
use super::{
    listings::{self, Import, Kind, Subject},
    next_revision, Manifest,
};
use cosmwasm_std::{
    from_json, to_json_binary, to_json_vec, Binary, Response, StdError, StdResult, Storage,
};
use serde::{
    de::{DeserializeOwned, IgnoredAny},
    Deserialize, Serialize,
};
use std::collections::BTreeSet;

const DIRECTORY: &[u8] = b"directory";
const MEMO: &[u8] = b"memo_keys";
const MAX_BYTES: usize = 24 * 1024;
const MAX_RECORDS: usize = 32;
const MAX_INDEX: usize = 128 * 1024;
const MAX_RESULT: usize = 96 * 1024;

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct Update {
    expected_revision: u32,
    chain_name: String,
    source: Option<String>,
    chain: Option<Binary>,
    #[serde(default)]
    assets: Vec<Binary>,
    #[serde(default)]
    versions: Vec<Binary>,
    #[serde(default)]
    ibc: Vec<Binary>,
    memo_keys: Option<Binary>,
    #[serde(default)]
    remove_assets: Vec<String>,
    #[serde(default)]
    remove_versions: Vec<String>,
    #[serde(default)]
    remove_ibc: Vec<String>,
}

#[derive(Serialize, Deserialize, Default)]
pub(super) struct Directory {
    pub revision: u32,
    home: String,
    chains: Vec<String>,
    #[serde(default)]
    has_memo_keys: bool,
}

impl Directory {
    pub fn advance(&mut self) -> StdResult<()> {
        self.revision = next_revision(self.revision)?;
        Ok(())
    }
    pub fn save(&self, s: &mut dyn Storage) -> StdResult<()> {
        s.set(DIRECTORY, &to_json_vec(self)?);
        Ok(())
    }
}

pub(super) fn initialize(s: &mut dyn Storage, home: String) -> StdResult<()> {
    Directory {
        home,
        ..Default::default()
    }
    .save(s)
}
pub(super) fn directory(s: &dyn Storage, m: &Manifest) -> StdResult<Directory> {
    match s.get(DIRECTORY) {
        Some(b) => from_json(b),
        None => Ok(Directory {
            home: m.lane.clone(),
            ..Default::default()
        }),
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Index {
    assets: Vec<String>,
    versions: Vec<String>,
    ibc: Vec<String>,
}

#[derive(Deserialize)]
struct Chain {
    chain_name: String,
    chain_id: Option<String>,
    chain_type: String,
    status: String,
}
#[derive(Deserialize)]
struct Unit {
    denom: String,
    exponent: u32,
}
#[derive(Deserialize)]
struct Asset {
    base: String,
    display: String,
    symbol: String,
    name: String,
    type_asset: String,
    denom_units: Vec<Unit>,
}
#[derive(Deserialize)]
struct Release {
    name: String,
}
#[derive(Deserialize)]
struct End {
    chain_name: String,
}
#[derive(Deserialize)]
struct Path {
    chain_1: End,
    chain_2: End,
    channels: Vec<IgnoredAny>,
}
#[derive(Deserialize)]
struct Memos {
    memo_keys: Vec<IgnoredAny>,
}

fn invalid(why: &str) -> StdError {
    StdError::generic_err(why)
}
pub(super) fn validate_name(name: &str) -> StdResult<()> {
    if name.is_empty()
        || name.len() > 64
        || !name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
    {
        return Err(invalid("invalid registry chain name"));
    }
    Ok(())
}
fn decode<T: DeserializeOwned>(b: &Binary) -> StdResult<T> {
    if b.iter().find(|c| !c.is_ascii_whitespace()) != Some(&b'{') {
        return Err(invalid("expected JSON object"));
    }
    serde_json::from_slice(b)
        .map_err(|_| invalid("invalid registry JSON or missing required fields"))
}
fn key(name: &str, kind: &str, id: &str) -> Vec<u8> {
    format!("metadata/{name}/{kind}/{id}").into_bytes()
}
fn idx(s: &dyn Storage, name: &str) -> StdResult<Index> {
    s.get(&key(name, "index", ""))
        .map(from_json)
        .transpose()?
        .ok_or_else(|| StdError::not_found("chain"))
}
fn record_key(kind: &str, doc: &Binary, chain: &str) -> StdResult<String> {
    match kind {
        "asset" => {
            let a: Asset = decode(doc)?;
            let mut units = BTreeSet::new();
            if a.symbol.is_empty()
                || a.name.is_empty()
                || a.type_asset.is_empty()
                || !a
                    .denom_units
                    .iter()
                    .all(|u| !u.denom.is_empty() && units.insert(&u.denom))
                || !a
                    .denom_units
                    .iter()
                    .any(|u| u.denom == a.base && u.exponent == 0)
                || !units.contains(&a.display)
            {
                return Err(invalid("invalid asset denomination units"));
            }
            Ok(a.base)
        }
        "version" => Ok(decode::<Release>(doc)?.name),
        "ibc" => {
            let Path {
                chain_1,
                chain_2,
                channels: _channels,
            } = decode(doc)?;
            let other = if chain_1.chain_name == chain {
                chain_2.chain_name
            } else if chain_2.chain_name == chain {
                chain_1.chain_name
            } else {
                return Err(invalid("IBC path does not include selected chain"));
            };
            validate_name(&other)?;
            if other == chain {
                return Err(invalid("expected distinct IBC endpoints"));
            }
            Ok(other)
        }
        _ => Err(invalid("unknown record kind")),
    }
}

impl Update {
    pub fn removes(&self) -> bool {
        !(self.remove_assets.is_empty()
            && self.remove_versions.is_empty()
            && self.remove_ibc.is_empty())
    }
    pub fn global(&self) -> bool {
        self.memo_keys.is_some()
    }
}

fn validate_chain(doc: &Binary, dir: &Directory, m: &Manifest, name: &str) -> StdResult<()> {
    let c: Chain = decode(doc)?;
    if c.chain_name != name
        || c.chain_type.is_empty()
        || c.status.is_empty()
        || (name == dir.home && c.chain_id.as_deref() != Some(&m.chain_id))
        || (name != dir.home && c.chain_id.as_deref() == Some(&m.chain_id))
    {
        return Err(invalid("chain identity mismatch"));
    }
    Ok(())
}

pub fn validate_listing(s: &dyn Storage, m: &Manifest, k: &Subject, doc: &Binary) -> StdResult<()> {
    if doc.len() > MAX_BYTES {
        return Err(invalid("listing exceeds 24 KiB"));
    }
    let dir = directory(s, m)?;
    if k.kind == Kind::Chain {
        return validate_chain(doc, &dir, m, &k.chain_name);
    }
    if !dir.chains.contains(&k.chain_name) {
        return Err(invalid("register chain first"));
    }
    let id = match k.kind {
        Kind::Asset | Kind::Ibc | Kind::Version => record_key(k.kind.name(), doc, &k.chain_name)?,
        _ => {
            #[derive(Deserialize)]
            struct Profile {
                id: String,
                name: String,
            }
            let profile: Profile = decode(doc)?;
            if profile.name.trim().is_empty()
                || profile.name.len() > 128
                || profile.name.chars().any(char::is_control)
            {
                return Err(invalid("invalid profile name"));
            }
            profile.id
        }
    };
    if id != k.id {
        return Err(invalid("listing identity mismatch"));
    }
    Ok(())
}

// Keep the v1 verified-only queries consistent with moderation decisions.
pub fn mirror(
    s: &mut dyn Storage,
    m: &Manifest,
    k: &Subject,
    doc: Option<Binary>,
) -> StdResult<()> {
    let mut dir = directory(s, m)?;
    let mut u = Update {
        chain_name: k.chain_name.clone(),
        expected_revision: dir.revision,
        ..Update::default()
    };
    match (k.kind, doc) {
        (Kind::Chain, None) => {
            dir.chains.retain(|n| n != &k.chain_name);
            dir.advance()?;
            return dir.save(s);
        }
        (Kind::Chain, d) => u.chain = d,
        (Kind::Asset, Some(d)) => u.assets.push(d),
        (Kind::Version, Some(d)) => u.versions.push(d),
        (Kind::Ibc, Some(d)) => u.ibc.push(d),
        (Kind::Asset, None) => u.remove_assets.push(k.id.clone()),
        (Kind::Version, None) => u.remove_versions.push(k.id.clone()),
        (Kind::Ibc, None) => u.remove_ibc.push(k.id.clone()),
        _ => {
            dir.advance()?;
            return dir.save(s);
        }
    }
    publish(s, m, u, None)?;
    Ok(())
}

pub(super) fn publish(
    s: &mut dyn Storage,
    m: &Manifest,
    u: Update,
    import: Option<Import>,
) -> StdResult<Response> {
    let mut dir = directory(s, m)?;
    if u.expected_revision != dir.revision {
        return Err(invalid("stale metadata revision"));
    }
    let name = &u.chain_name;
    validate_name(name)?;
    let docs = u
        .chain
        .iter()
        .chain(&u.assets)
        .chain(&u.versions)
        .chain(&u.ibc)
        .chain(&u.memo_keys);
    let count =
        docs.clone().count() + u.remove_assets.len() + u.remove_versions.len() + u.remove_ibc.len();
    if count == 0 || count > MAX_RECORDS || docs.map(|d| d.len()).sum::<usize>() > MAX_BYTES {
        return Err(invalid(
            "expected 1 to 32 records and at most 24 KiB of JSON",
        ));
    }
    let mut index = if dir.chains.contains(name) {
        idx(s, name)?
    } else {
        if u.chain.is_none() || dir.chains.len() >= 1024 {
            return Err(invalid(
                "new directory entry requires chain.json and available space",
            ));
        }
        dir.chains.push(name.clone());
        // A temporarily hidden chain can only return under its original identity.
        if s.get(&key(name, "index", "")).is_some() {
            idx(s, name)?
        } else {
            Index::default()
        }
    };
    let mut changes = Vec::new();
    let mut writes = vec![];
    let mut record = |kind, id: &str, doc: Option<&Binary>| -> StdResult<()> {
        if let Some(by) = &import {
            listings::import(
                s,
                &mut writes,
                Subject {
                    chain_name: name.clone(),
                    kind,
                    id: id.into(),
                },
                doc,
                by,
                &u.source,
            )?;
        }
        Ok(())
    };
    if let Some(doc) = u.chain {
        validate_chain(&doc, &dir, m, name)?;
        if let Some(previous) = s.get(&key(name, "chain", "")) {
            let old: Chain = decode(&Binary::from(previous))?;
            let new: Chain = decode(&doc)?;
            if old.chain_id != new.chain_id {
                return Err(invalid("registered chain ID cannot change"));
            }
        }
        record(Kind::Chain, name, Some(&doc))?;
        changes.push((key(name, "chain", ""), Some(doc)));
    }
    if let Some(doc) = u.memo_keys {
        let Memos { memo_keys: _keys } = decode(&doc)?;
        dir.has_memo_keys = true;
        changes.push((MEMO.to_vec(), Some(doc)));
    }
    for (tag, keys, add, remove) in [
        (Kind::Asset, &mut index.assets, u.assets, u.remove_assets),
        (
            Kind::Version,
            &mut index.versions,
            u.versions,
            u.remove_versions,
        ),
        (Kind::Ibc, &mut index.ibc, u.ibc, u.remove_ibc),
    ] {
        let kind = tag.name();
        let mut seen = BTreeSet::new();
        for id in remove {
            let i = keys
                .iter()
                .position(|k| k == &id)
                .ok_or_else(|| StdError::not_found(kind))?;
            keys.remove(i);
            record(tag, &id, None)?;
            changes.push((key(name, kind, &id), None));
            seen.insert(id);
        }
        for doc in add {
            let id = record_key(kind, &doc, name)?;
            if id.trim().is_empty()
                || id.len() > 512
                || id.chars().any(char::is_control)
                || !seen.insert(id.clone())
            {
                return Err(invalid("invalid or duplicate record key"));
            }
            record(tag, &id, Some(&doc))?;
            changes.push((key(name, kind, &id), Some(doc)));
            if !keys.contains(&id) {
                keys.push(id)
            }
        }
    }
    let encoded = to_json_vec(&index)?;
    if encoded.len() > MAX_INDEX {
        return Err(invalid("chain index exceeds 128 KiB"));
    }
    dir.advance()?;
    // All records pass validation before the first write.
    dir.save(s)?;
    listings::apply(s, writes);
    s.set(&key(name, "index", ""), &encoded);
    for (k, v) in changes {
        match v {
            Some(doc) => s.set(&k, &doc),
            None => s.remove(&k),
        }
    }
    Ok(Response::new()
        .add_attribute("action", "publish_metadata")
        .add_attribute("chain_name", name)
        .add_attribute("revision", dir.revision.to_string())
        .add_attribute("records", count.to_string()))
}

fn resolve(s: &dyn Storage, m: &Manifest, name: Option<String>) -> StdResult<String> {
    let name = match name {
        Some(n) => n,
        None => directory(s, m)?.home,
    };
    validate_name(&name)?;
    if !directory(s, m)?.chains.contains(&name) {
        return Err(StdError::not_found("chain"));
    }
    Ok(name)
}
pub(super) fn one(
    s: &dyn Storage,
    m: &Manifest,
    name: Option<String>,
    kind: &str,
    id: &str,
) -> StdResult<Binary> {
    let name = resolve(s, m, name)?;
    s.get(&key(&name, kind, id))
        .map(Binary::from)
        .ok_or_else(|| StdError::not_found(kind))
}
pub(super) fn memo(s: &dyn Storage) -> StdResult<Binary> {
    s.get(MEMO)
        .map(Binary::from)
        .ok_or_else(|| StdError::not_found("memo_keys"))
}
#[derive(Serialize)]
struct Summary {
    chain_name: String,
    revision: u32,
    assets: usize,
    versions: usize,
    ibc: Vec<String>,
}
pub(super) fn summary(s: &dyn Storage, m: &Manifest, name: Option<String>) -> StdResult<Binary> {
    let chain_name = resolve(s, m, name)?;
    let i = idx(s, &chain_name)?;
    to_json_binary(&Summary {
        chain_name,
        revision: directory(s, m)?.revision,
        assets: i.assets.len(),
        versions: i.versions.len(),
        ibc: i.ibc,
    })
}
pub(super) enum List {
    Assets,
    Versions,
}
pub(super) fn list(
    s: &dyn Storage,
    m: &Manifest,
    name: Option<String>,
    kind: List,
    offset: Option<u32>,
    limit: Option<u32>,
) -> StdResult<Binary> {
    let name = resolve(s, m, name)?;
    let i = idx(s, &name)?;
    let (schema, field, kind, keys) = match kind {
        List::Assets => ("assetlist", "assets", "asset", i.assets),
        List::Versions => ("versions", "versions", "version", i.versions),
    };
    let size = limit.unwrap_or(100);
    if !(1..=100).contains(&size) {
        return Err(invalid("limit must be 1 to 100"));
    }
    let mut out =
        format!(r#"{{"$schema":"../{schema}.schema.json","chain_name":"{name}","{field}":["#)
            .into_bytes();
    for (n, id) in keys
        .iter()
        .skip(offset.unwrap_or(0) as usize)
        .take(size as usize)
        .enumerate()
    {
        let b = s
            .get(&key(&name, kind, id))
            .ok_or_else(|| StdError::not_found(kind))?;
        if out.len() + b.len() + 3 > MAX_RESULT {
            return Err(invalid("page exceeds 96 KiB, use a smaller limit"));
        }
        if n > 0 {
            out.push(b',')
        }
        out.extend_from_slice(&b);
    }
    out.extend_from_slice(b"]}");
    Ok(Binary::from(out))
}
