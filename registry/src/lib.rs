//! Declarative wallet and explorer menus. Optional submission fees go directly to the owner.
use cosmwasm_std::{
    entry_point, from_json, to_json_binary, to_json_vec, Addr, Binary, Deps, DepsMut, Env, Event,
    MessageInfo, Response, StdError, StdResult, Storage,
};
use serde::{Deserialize, Serialize};
mod explorer;
mod listings;
mod metadata;
mod roles;
use explorer::{Explorer, Page};
use listings::{Browse, Import, Moderation, Subject, Submission};
use metadata::Update;
use roles::{Policy, Role};

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Tab {
    query: String,
    action: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Init {
    #[serde(alias = "controller")]
    owner: String,
    lane: String,
    tabs: Vec<Tab>,
    #[serde(default)]
    explorer_pages: Vec<Page>,
    chain_name: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Execute {
    SetRole {
        address: String,
        role: Role,
    },
    SetSubmissionFee {
        fee: Option<cosmwasm_std::Coin>,
    },
    SubmitListing(Submission),
    ModerateListing(Moderation),
    PublishMetadata(Update),
    PublishExplorer {
        expected_revision: u32,
        pages: Vec<Page>,
    },
    Publish {
        expected_revision: u32,
        tabs: Vec<Tab>,
    },
    TransferOwnership {
        new_owner: String,
    },
    AcceptOwnership {},
    CancelOwnershipTransfer {},
}

// The chain dispatches this entry point. Never expose a sudo wrapper in Execute.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum SudoMsg {
    PublishMetadata(Box<Update>),
    PublishExplorer {
        expected_revision: u32,
        pages: Vec<Page>,
    },
    Publish {
        expected_revision: u32,
        tabs: Vec<Tab>,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Query {
    Policy {},
    ListingStatus {
        subject: Subject,
        publisher: Option<String>,
    },
    ListingHistory {
        subject: Subject,
        sequence: u32,
    },
    Listing {
        subject: Subject,
        publisher: Option<String>,
        #[serde(default)]
        trust_all: bool,
    },
    Listings(Browse),
    Wallet {},
    Explorer {},
    Manifest {},
    Config {},
    Directory {},
    Metadata {
        chain_name: Option<String>,
    },
    Chain {
        chain_name: Option<String>,
    },
    Assetlist {
        chain_name: Option<String>,
        offset: Option<u32>,
        limit: Option<u32>,
    },
    Asset {
        chain_name: Option<String>,
        base: String,
    },
    Versions {
        chain_name: Option<String>,
        offset: Option<u32>,
        limit: Option<u32>,
    },
    Version {
        chain_name: Option<String>,
        name: String,
    },
    Ibc {
        chain_name: Option<String>,
        counterparty: String,
    },
    MemoKeys {},
}

#[derive(Serialize, Deserialize)]
struct Config {
    owner: Addr,
    new_owner: Option<Addr>,
}

#[derive(Serialize, Deserialize)]
struct Manifest {
    version: u32,
    revision: u32,
    chain_id: String,
    lane: String,
    tabs: Vec<Tab>,
    // Preserve both the v1 storage layout and the manifest wire format.
    #[serde(rename = "controller")]
    owner: Addr,
}

const KEY: &[u8] = b"manifest";
const NOMINEE: &[u8] = b"new_owner";

fn read(storage: &dyn Storage) -> StdResult<Manifest> {
    from_json(
        storage
            .get(KEY)
            .ok_or_else(|| StdError::not_found("manifest"))?,
    )
}

fn pending(storage: &dyn Storage) -> StdResult<Option<Addr>> {
    storage.get(NOMINEE).map(from_json).transpose()
}

fn nonpayable(info: &MessageInfo) -> StdResult<()> {
    if !info.funds.is_empty() {
        return Err(StdError::generic_err("registry accepts no funds"));
    }
    Ok(())
}

fn next_revision(revision: u32) -> StdResult<u32> {
    revision
        .checked_add(1)
        .ok_or_else(|| StdError::generic_err("revision exhausted"))
}

impl Manifest {
    fn assert_owner(&self, sender: &Addr) -> StdResult<()> {
        if sender != self.owner {
            return Err(StdError::generic_err("unauthorized: sender is not owner"));
        }
        Ok(())
    }

    fn advance(&mut self) -> StdResult<()> {
        self.revision = next_revision(self.revision)?;
        Ok(())
    }

    fn save(&self, storage: &mut dyn Storage) -> StdResult<Response> {
        if self.tabs.is_empty() || self.tabs.len() > 5 {
            return Err(StdError::generic_err("expected 1 to 5 tabs"));
        }
        for (i, tab) in self.tabs.iter().enumerate() {
            let action = match tab.query.as_str() {
                "bank.v1" | "gov.v1" | "tla.v1" => None,
                "creda.v1" => Some("withdraw-dao.v1"),
                "xluna.v1" => Some("deposit.v1"),
                _ => return Err(StdError::generic_err("unknown query")),
            };
            if self.tabs[..i].iter().any(|t| t.query == tab.query)
                || (tab.action.is_some() && tab.action.as_deref() != action)
            {
                return Err(StdError::generic_err("invalid action or duplicate tab"));
            }
        }
        storage.set(KEY, &to_json_vec(self)?);
        Ok(Response::new().add_attribute("revision", self.revision.to_string()))
    }

    fn publish(
        mut self,
        storage: &mut dyn Storage,
        expected: u32,
        tabs: Vec<Tab>,
    ) -> StdResult<Response> {
        if expected != self.revision {
            return Err(StdError::generic_err("stale revision"));
        }
        self.advance()?;
        self.tabs = tabs;
        Ok(self.save(storage)?.add_attribute("action", "publish"))
    }
}

#[entry_point]
pub fn instantiate(deps: DepsMut, env: Env, info: MessageInfo, init: Init) -> StdResult<Response> {
    nonpayable(&info)?;
    let owner = deps.api.addr_validate(&init.owner)?;
    if init.lane.is_empty()
        || init.lane.len() > 48
        || !init
            .lane
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err(StdError::generic_err("invalid lane"));
    }
    let m = Manifest {
        version: 1,
        revision: 1,
        chain_id: env.block.chain_id,
        lane: init.lane,
        tabs: init.tabs,
        owner,
    };
    let home = init.chain_name.unwrap_or_else(|| m.lane.clone());
    metadata::validate_name(&home)?;
    let explorer = Explorer::initial(&m, init.explorer_pages);
    let result = m.save(deps.storage)?;
    explorer.save(deps.storage)?;
    metadata::initialize(deps.storage, home)?;
    Ok(result
        .add_attribute("action", "instantiate")
        .add_attribute("owner", m.owner))
}

#[entry_point]
pub fn execute(deps: DepsMut, env: Env, info: MessageInfo, msg: Execute) -> StdResult<Response> {
    if !matches!(msg, Execute::SubmitListing(_)) {
        nonpayable(&info)?;
    }
    let mut m = read(deps.storage)?;
    let height = env.block.height;
    match msg {
        Execute::SetRole { address, role } => roles::set_role(deps, &m, info.sender, address, role),
        Execute::SetSubmissionFee { fee } => roles::set_fee(deps.storage, &m, info.sender, fee),
        Execute::SubmitListing(sub) => listings::submit(deps, &m, height, info, sub),
        Execute::ModerateListing(change) => listings::moderate(deps, &m, height, info, change),
        Execute::PublishMetadata(update) => {
            let role = Policy::read(deps.storage)?.role(&m, &info.sender);
            role.require(update.removes() || update.global())?;
            Ok(metadata::publish(
                deps.storage,
                &m,
                update,
                Some(Import {
                    actor: info.sender.as_str(),
                    height,
                }),
            )?
            .add_attribute("authority", role.label())
            .add_attribute("sender", info.sender))
        }
        Execute::PublishExplorer {
            expected_revision,
            pages,
        } => {
            m.assert_owner(&info.sender)?;
            Ok(
                Explorer::publish(deps.storage, &m, expected_revision, pages)?
                    .add_attribute("authority", "owner")
                    .add_attribute("sender", info.sender),
            )
        }
        Execute::Publish {
            expected_revision,
            tabs,
        } => {
            m.assert_owner(&info.sender)?;
            Ok(m.publish(deps.storage, expected_revision, tabs)?
                .add_attribute("authority", "owner")
                .add_attribute("sender", info.sender))
        }
        Execute::TransferOwnership { new_owner } => {
            m.assert_owner(&info.sender)?;
            let nominee = deps.api.addr_validate(&new_owner)?;
            if nominee == m.owner {
                return Err(StdError::generic_err("already owner"));
            }
            deps.storage.set(NOMINEE, &to_json_vec(&nominee)?);
            Ok(Response::new()
                .add_attribute("action", "transfer_ownership")
                .add_attribute("owner", m.owner)
                .add_attribute("new_owner", nominee))
        }
        Execute::CancelOwnershipTransfer {} => {
            m.assert_owner(&info.sender)?;
            let nominee =
                pending(deps.storage)?.ok_or_else(|| StdError::not_found("pending transfer"))?;
            deps.storage.remove(NOMINEE);
            Ok(Response::new()
                .add_attribute("action", "cancel_ownership_transfer")
                .add_attribute("owner", m.owner)
                .add_attribute("cancelled_nominee", nominee))
        }
        Execute::AcceptOwnership {} => {
            if pending(deps.storage)?.as_ref() != Some(&info.sender) {
                return Err(StdError::generic_err(
                    "unauthorized: sender is not new owner",
                ));
            }
            let previous = std::mem::replace(&mut m.owner, info.sender);
            // Invalidate reviews and publications prepared under the previous owner.
            let mut explorer = Explorer::read(deps.storage, &m)?;
            explorer.advance()?;
            let mut directory = metadata::directory(deps.storage, &m)?;
            directory.advance()?;
            m.advance()?;
            let response = m
                .save(deps.storage)?
                .add_attribute("explorer_revision", explorer.revision.to_string())
                .add_attribute("metadata_revision", directory.revision.to_string());
            explorer.save(deps.storage)?;
            directory.save(deps.storage)?;
            Policy::on_handoff(deps.storage, &m.owner)?;
            deps.storage.remove(NOMINEE);
            Ok(response
                .add_attribute("action", "accept_ownership")
                .add_event(
                    Event::new("registry/ownership_transferred")
                        .add_attribute("previous_owner", previous)
                        .add_attribute("new_owner", m.owner),
                ))
        }
    }
}

#[entry_point]
pub fn sudo(deps: DepsMut, env: Env, msg: SudoMsg) -> StdResult<Response> {
    let m = read(deps.storage)?;
    let result = match msg {
        SudoMsg::PublishMetadata(update) => metadata::publish(
            deps.storage,
            &m,
            *update,
            Some(Import {
                actor: "@sudo",
                height: env.block.height,
            }),
        )?,
        SudoMsg::Publish {
            expected_revision,
            tabs,
        } => m.publish(deps.storage, expected_revision, tabs)?,
        SudoMsg::PublishExplorer {
            expected_revision,
            pages,
        } => Explorer::publish(deps.storage, &m, expected_revision, pages)?,
    };
    Ok(result.add_attribute("authority", "sudo"))
}

#[entry_point]
pub fn query(deps: Deps, _env: Env, msg: Query) -> StdResult<Binary> {
    let m = read(deps.storage)?;
    match msg {
        Query::Policy {} => to_json_binary(&Policy::read(deps.storage)?),
        Query::ListingStatus { subject, publisher } => {
            listings::status(deps.storage, subject, publisher)
        }
        Query::ListingHistory { subject, sequence } => {
            listings::history(deps.storage, subject, sequence)
        }
        Query::Listing {
            subject,
            publisher,
            trust_all,
        } => listings::one(deps.storage, subject, publisher, trust_all),
        Query::Listings(q) => listings::browse(deps.storage, q),
        Query::Directory {} => to_json_binary(&metadata::directory(deps.storage, &m)?),
        Query::Metadata { chain_name } => metadata::summary(deps.storage, &m, chain_name),
        Query::Chain { chain_name } => metadata::one(deps.storage, &m, chain_name, "chain", ""),
        Query::Asset { chain_name, base } => {
            metadata::one(deps.storage, &m, chain_name, "asset", &base)
        }
        Query::Version { chain_name, name } => {
            metadata::one(deps.storage, &m, chain_name, "version", &name)
        }
        Query::Ibc {
            chain_name,
            counterparty,
        } => metadata::one(deps.storage, &m, chain_name, "ibc", &counterparty),
        Query::MemoKeys {} => metadata::memo(deps.storage),
        Query::Assetlist {
            chain_name,
            offset,
            limit,
        } => metadata::list(
            deps.storage,
            &m,
            chain_name,
            metadata::List::Assets,
            offset,
            limit,
        ),
        Query::Versions {
            chain_name,
            offset,
            limit,
        } => metadata::list(
            deps.storage,
            &m,
            chain_name,
            metadata::List::Versions,
            offset,
            limit,
        ),
        Query::Explorer {} => to_json_binary(&Explorer::read(deps.storage, &m)?),
        Query::Wallet {} | Query::Manifest {} => to_json_binary(&m),
        Query::Config {} => to_json_binary(&Config {
            owner: m.owner,
            new_owner: pending(deps.storage)?,
        }),
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod trust_tests;
