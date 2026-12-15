//! Per-subject immutable events. A public update can only move its publisher's
//! pointer. The verified pointer and decision number move on trusted writes.
use crate::{
    metadata, next_revision,
    roles::{Policy, Role},
    Manifest,
};
use cosmwasm_std::{
    from_json, to_json_binary, to_json_vec, Binary, DepsMut, MessageInfo, Order, Response,
    StdError, StdResult, Storage,
};
use serde::{Deserialize, Serialize};

fn err(msg: &str) -> StdError {
    StdError::generic_err(msg)
}
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Chain,
    Asset,
    Version,
    Ibc,
    Collection,
    Contract,
    Dapp,
    Validator,
}
impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Chain => "chain",
            Self::Asset => "asset",
            Self::Version => "version",
            Self::Ibc => "ibc",
            Self::Collection => "collection",
            Self::Contract => "contract",
            Self::Dapp => "dapp",
            Self::Validator => "validator",
        }
    }
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Subject {
    pub chain_name: String,
    pub kind: Kind,
    pub id: String,
}
impl Subject {
    fn validate(&self) -> StdResult<()> {
        metadata::validate_name(&self.chain_name)?;
        if self.id.is_empty()
            || self.id.len() > 512
            || self.id.trim() != self.id
            || self.id.chars().any(char::is_control)
            || (self.kind == Kind::Chain && self.id != self.chain_name)
        {
            return Err(err("invalid listing identity"));
        }
        Ok(())
    }
    // Length prefix keeps denoms containing slashes distinct from key suffixes.
    fn key(&self) -> String {
        format!(
            "{}/{}/{}:{}",
            self.chain_name,
            self.kind.name(),
            self.id.len(),
            self.id
        )
    }
    fn head(&self) -> String {
        format!("head/{}", self.key())
    }
    fn event(&self, n: u32) -> String {
        format!("event/{}/{n}", self.key())
    }
    fn index(&self, publisher: Option<&str>) -> String {
        let suffix = match publisher {
            None => "0".into(),
            Some(p) => format!("1/{}:{p}", p.len()),
        };
        format!(
            "live/{}/{}/{suffix}/{}:{}",
            self.chain_name,
            self.kind.name(),
            self.id.len(),
            self.id
        )
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Image {
    uri: String,
    sha256: String,
}
impl Image {
    fn validate(&self) -> StdResult<()> {
        let valid = self
            .uri
            .strip_prefix("https://")
            .or_else(|| self.uri.strip_prefix("ipfs://"))
            .is_some_and(|v| !v.is_empty() && !v.starts_with('/') && !v.contains('@'));
        if !valid
            || self.uri.len() > 512
            || self
                .uri
                .chars()
                .any(|c| c.is_whitespace() || c.is_control())
            || self.sha256.len() != 64
            || !self.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(err("expected HTTPS or IPFS image and SHA-256 hex digest"));
        }
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Submission {
    subject: Subject,
    expected_revision: u32,
    expected_decision: Option<u32>,
    document: Binary,
    image: Option<Image>,
    source: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Approve { publisher: String, revision: u32 },
    Revoke {},
    Remove { publisher: String, revision: u32 },
    Block {},
    Reinstate {},
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Moderation {
    subject: Subject,
    expected_decision: u32,
    action: Action,
    reason: Option<String>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Entry {
    subject: Subject,
    publisher: String,
    revision: u32,
    height: u64,
    document: Binary,
    image: Option<Image>,
    source: Option<String>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Approval {
    publisher: String,
    revision: u32,
    verified_by: String,
    height: u64,
}
#[derive(Default, Serialize, Deserialize)]
pub struct Head {
    sequence: u32,
    decision: u32,
    verified: Option<Approval>,
    blocked: bool,
}
#[derive(Serialize, Deserialize)]
struct Event {
    action: String,
    actor: String,
    height: u64,
    revision: u32,
    reason: Option<String>,
    entry: Option<Entry>,
    state: Head,
}
#[derive(Serialize, Deserialize)]
struct Pointer {
    subject: Subject,
    revision: u32,
}
#[derive(Serialize)]
struct View {
    trust: &'static str,
    entry: Entry,
    decision: u32,
    approval: Option<Approval>,
}
#[derive(Serialize)]
struct Page {
    listings: Vec<View>,
    next: Option<Binary>,
}

fn load<T: serde::de::DeserializeOwned>(s: &dyn Storage, k: &str) -> StdResult<Option<T>> {
    s.get(k.as_bytes()).map(from_json).transpose()
}
fn head(s: &dyn Storage, k: &Subject) -> StdResult<Head> {
    k.validate()?;
    Ok(load(s, &k.head())?.unwrap_or_default())
}
fn entry(s: &dyn Storage, k: &Subject, n: u32) -> StdResult<Entry> {
    load::<Event>(s, &k.event(n))?
        .and_then(|e| e.entry)
        .ok_or_else(|| StdError::not_found("revision"))
}
fn latest(s: &dyn Storage, k: &Subject, p: &str) -> StdResult<u32> {
    Ok(load::<Pointer>(s, &k.index(Some(p)))?
        .map(|v| v.revision)
        .unwrap_or_default())
}
fn text(v: &Option<String>) -> StdResult<()> {
    if v.as_ref()
        .is_some_and(|s| s.trim().is_empty() || s.len() > 256 || s.chars().any(char::is_control))
    {
        return Err(err("invalid source or reason"));
    }
    Ok(())
}
pub type Writes = Vec<(Vec<u8>, Option<Vec<u8>>)>;
fn put<T: Serialize>(w: &mut Writes, k: String, value: &T) -> StdResult<()> {
    w.push((k.into_bytes(), Some(to_json_vec(value)?)));
    Ok(())
}
pub fn apply(s: &mut dyn Storage, w: Writes) {
    for (k, v) in w {
        if let Some(v) = v {
            s.set(&k, &v)
        } else {
            s.remove(&k)
        }
    }
}
fn stage(w: &mut Writes, k: &Subject, mut event: Event, decision: bool) -> StdResult<()> {
    let h = &mut event.state;
    h.sequence = next_revision(h.sequence)?;
    if decision {
        h.decision = h.sequence;
        match &h.verified {
            Some(a) => put(
                w,
                k.index(None),
                &Pointer {
                    subject: k.clone(),
                    revision: a.revision,
                },
            )?,
            None => w.push((k.index(None).into_bytes(), None)),
        }
    }
    put(w, k.head(), h)?;
    let key = k.event(h.sequence);
    put(w, key, &event)
}
fn publish(w: &mut Writes, mut h: Head, e: Entry, verified: bool) -> StdResult<()> {
    if h.blocked {
        return Err(err("listing blocked"));
    }
    let k = e.subject.clone();
    if verified {
        h.verified = Some(Approval {
            publisher: e.publisher.clone(),
            revision: e.revision,
            verified_by: e.publisher.clone(),
            height: e.height,
        });
    }
    put(
        w,
        k.index(Some(&e.publisher)),
        &Pointer {
            subject: k.clone(),
            revision: e.revision,
        },
    )?;
    let event = Event {
        action: if verified { "publish" } else { "submit" }.into(),
        actor: e.publisher.clone(),
        height: e.height,
        revision: e.revision,
        reason: None,
        entry: Some(e),
        state: h,
    };
    stage(w, &k, event, verified)
}

// Batch imports use the same identities and moderation rules as individual records.
// All writes are staged until the entire batch has passed validation.
pub struct Import<'a> {
    pub actor: &'a str,
    pub height: u64,
}
pub fn import(
    s: &dyn Storage,
    w: &mut Writes,
    k: Subject,
    doc: Option<&Binary>,
    by: &Import,
    source: &Option<String>,
) -> StdResult<()> {
    let mut h = head(s, &k)?;
    text(source)?;
    if let Some(doc) = doc {
        let revision = next_revision(h.sequence)?;
        publish(
            w,
            h,
            Entry {
                subject: k,
                revision,
                publisher: by.actor.into(),
                height: by.height,
                document: doc.clone(),
                image: None,
                source: source.clone(),
            },
            true,
        )
    } else {
        let old = h
            .verified
            .take()
            .ok_or_else(|| StdError::not_found("verified listing"))?;
        if latest(s, &k, &old.publisher)? == old.revision {
            w.push((k.index(Some(&old.publisher)).into_bytes(), None));
        }
        stage(
            w,
            &k,
            Event {
                action: "remove".into(),
                actor: by.actor.into(),
                height: by.height,
                revision: old.revision,
                reason: Some("Removed by registry publication".into()),
                entry: None,
                state: h,
            },
            true,
        )
    }
}

pub fn submit(
    deps: DepsMut,
    m: &Manifest,
    height: u64,
    info: MessageInfo,
    submission: Submission,
) -> StdResult<Response> {
    let Submission {
        subject: k,
        expected_revision,
        expected_decision,
        document,
        image,
        source,
    } = submission;
    let p = Policy::read(deps.storage)?;
    let role = p.role(m, &info.sender);
    let response = p.charge(m, &info, role)?;
    let trusted = role != Role::Publisher;
    let h = head(deps.storage, &k)?;
    if trusted && expected_decision != Some(h.decision) {
        return Err(err("stale or missing decision"));
    }
    if latest(deps.storage, &k, info.sender.as_str())? != expected_revision {
        return Err(err("stale publisher revision"));
    }
    text(&source)?;
    if let Some(i) = &image {
        i.validate()?;
    }
    metadata::validate_listing(deps.storage, m, &k, &document)?;
    let revision = next_revision(h.sequence)?;
    let e = Entry {
        subject: k.clone(),
        publisher: info.sender.to_string(),
        revision,
        height,
        document,
        image,
        source,
    };
    let mut w = vec![];
    publish(&mut w, h, e.clone(), trusted)?;
    if trusted {
        metadata::mirror(deps.storage, m, &k, Some(e.document))?;
    }
    apply(deps.storage, w);
    Ok(response
        .add_attribute("action", "submit_listing")
        .add_attribute("publisher", info.sender)
        .add_attribute("trust", if trusted { "verified" } else { "basic" })
        .add_attribute("revision", revision.to_string()))
}

pub fn moderate(
    deps: DepsMut,
    m: &Manifest,
    height: u64,
    info: MessageInfo,
    msg: Moderation,
) -> StdResult<Response> {
    let Moderation {
        subject: k,
        expected_decision,
        action,
        reason,
    } = msg;
    let mut h = head(deps.storage, &k)?;
    let admin = !matches!(action, Action::Approve { .. } | Action::Revoke {});
    Policy::read(deps.storage)?
        .role(m, &info.sender)
        .require(admin)?;
    if expected_decision != h.decision {
        return Err(err("stale decision"));
    }
    if h.blocked != matches!(action, Action::Reinstate {}) {
        return Err(err("invalid moderation state"));
    }
    text(&reason)?;
    if reason.is_none() && !matches!(action, Action::Approve { .. }) {
        return Err(err("reason required"));
    }
    let mut w = vec![];
    let was_verified = h.verified.is_some();
    let mut promote = None;
    let actor = info.sender.to_string();
    let (name, revision) = match action {
        Action::Approve {
            publisher,
            revision,
        } => {
            if revision == 0 || latest(deps.storage, &k, &publisher)? != revision {
                return Err(err("stale submission"));
            }
            if h.verified.as_ref().is_some_and(|a| a.revision == revision) {
                return Err(err("already verified"));
            }
            let e = entry(deps.storage, &k, revision)?;
            metadata::validate_listing(deps.storage, m, &k, &e.document)?;
            h.verified = Some(Approval {
                publisher: e.publisher,
                revision,
                verified_by: actor.clone(),
                height,
            });
            promote = Some(e.document);
            ("approve", revision)
        }
        Action::Revoke {} => {
            let a = h
                .verified
                .take()
                .ok_or_else(|| StdError::not_found("approval"))?;
            ("revoke", a.revision)
        }
        Action::Remove {
            publisher,
            revision,
        } => {
            let canonical = h
                .verified
                .as_ref()
                .is_some_and(|a| a.publisher == publisher && a.revision == revision);
            let current = revision != 0 && latest(deps.storage, &k, &publisher)? == revision;
            if !current && !canonical {
                return Err(err("stale removal"));
            }
            if canonical {
                h.verified = None;
            }
            if current {
                w.push((k.index(Some(&publisher)).into_bytes(), None));
            }
            ("remove", revision)
        }
        Action::Block {} => {
            h.blocked = true;
            ("block", h.verified.take().map_or(0, |a| a.revision))
        }
        Action::Reinstate {} => {
            h.blocked = false;
            ("reinstate", 0)
        }
    };
    let decision = next_revision(h.sequence)?;
    let demote = was_verified && h.verified.is_none();
    stage(
        &mut w,
        &k,
        Event {
            action: name.into(),
            actor,
            height,
            revision,
            reason,
            entry: None,
            state: h,
        },
        true,
    )?;
    if promote.is_some() || demote {
        metadata::mirror(deps.storage, m, &k, promote)?;
    }
    apply(deps.storage, w);
    Ok(Response::new()
        .add_attribute("action", name)
        .add_attribute("decision", decision.to_string())
        .add_attribute("sender", info.sender))
}

pub fn status(s: &dyn Storage, k: Subject, publisher: Option<String>) -> StdResult<Binary> {
    #[derive(Serialize)]
    struct Status {
        state: Head,
        publisher_revision: Option<u32>,
    }
    to_json_binary(&Status {
        state: head(s, &k)?,
        publisher_revision: publisher.map(|p| latest(s, &k, &p)).transpose()?,
    })
}
pub fn history(s: &dyn Storage, k: Subject, n: u32) -> StdResult<Binary> {
    k.validate()?;
    s.get(k.event(n).as_bytes())
        .map(Binary::from)
        .ok_or_else(|| StdError::not_found("event"))
}
fn visible(s: &dyn Storage, k: &Subject) -> StdResult<bool> {
    if k.kind != Kind::Chain {
        let parent = Subject {
            chain_name: k.chain_name.clone(),
            kind: Kind::Chain,
            id: k.chain_name.clone(),
        };
        let h = head(s, &parent)?;
        if h.verified.is_none() || h.blocked {
            return Ok(false);
        }
    }
    Ok(!head(s, k)?.blocked)
}
fn view(s: &dyn Storage, p: Pointer, basic: bool) -> StdResult<Option<View>> {
    let k = &p.subject;
    if !visible(s, k)? {
        return Ok(None);
    }
    let h = head(s, k)?;
    let approval = h.verified.filter(|a| a.revision == p.revision);
    if basic && approval.is_some() {
        return Ok(None);
    }
    if !basic && approval.is_none() {
        return Err(err("inconsistent verified listing"));
    }
    Ok(Some(View {
        trust: if basic { "basic" } else { "verified" },
        decision: h.decision,
        approval,
        entry: entry(s, k, p.revision)?,
    }))
}
pub fn one(
    s: &dyn Storage,
    k: Subject,
    publisher: Option<String>,
    trust_all: bool,
) -> StdResult<Binary> {
    let h = head(s, &k)?;
    let p = publisher.as_deref();
    if p.is_some() && !trust_all {
        return Err(err("publisher lookup requires trust_all"));
    }
    let ptr: Pointer = load(s, &k.index(p))?.ok_or_else(|| StdError::not_found("listing"))?;
    let basic = !h.verified.is_some_and(|a| a.revision == ptr.revision);
    to_json_binary(&view(s, ptr, basic)?.ok_or_else(|| StdError::not_found("listing"))?)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Browse {
    chain_name: String,
    kind: Kind,
    #[serde(default)]
    trust_all: bool,
    start_after: Option<Binary>,
    limit: Option<u32>,
}
pub fn browse(s: &dyn Storage, q: Browse) -> StdResult<Binary> {
    metadata::validate_name(&q.chain_name)?;
    let limit = q.limit.unwrap_or(10);
    if !(1..=30).contains(&limit) {
        return Err(err("limit must be 1 to 30"));
    }
    let prefix = format!(
        "live/{}/{}/{}",
        q.chain_name,
        q.kind.name(),
        if q.trust_all { "" } else { "0/" }
    )
    .into_bytes();
    let mut end = prefix.clone();
    *end.last_mut().unwrap() += 1;
    let mut start = prefix.clone();
    if let Some(cursor) = q.start_after {
        if !cursor.starts_with(&prefix) || cursor.len() > 1024 {
            return Err(err("invalid cursor"));
        }
        start = cursor.to_vec();
        start.push(0);
    }
    let mut page = Page {
        listings: vec![],
        next: None,
    };
    let mut size = 0;
    let mut last = None;
    for (i, (key, val)) in s
        .range(Some(&start), Some(&end), Order::Ascending)
        .enumerate()
    {
        if i >= 60 || page.listings.len() == limit as usize {
            page.next = last;
            break;
        }
        let p: Pointer = from_json(val)?;
        let basic = key != p.subject.index(None).as_bytes();
        if let Some(v) = view(s, p, basic)? {
            size += to_json_vec(&v)?.len();
            if size > 90 * 1024 {
                page.next = last;
                break;
            }
            page.listings.push(v);
        }
        last = Some(Binary::from(key));
    }
    to_json_binary(&page)
}
