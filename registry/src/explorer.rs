//! Only local module keys may be published. Explorer resolves the routes and
//! labels and intersects this list with the modules enabled on its lane.
use super::Manifest;
use cosmwasm_std::{from_json, to_json_vec, Response, StdError, StdResult, Storage};
use serde::{Deserialize, Serialize};

const KEY: &[u8] = b"explorer";

#[derive(Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Page {
    Dashboard,
    Staking,
    Alliances,
    Treasury,
    Governance,
    DaoDao,
    CommunityPool,
    Blocks,
    Tx,
    Uptime,
    Parameters,
    Ibc,
    Assets,
    Supply,
    Consensus,
    Cosmwasm,
    Ecosystem,
    Account,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Explorer {
    pub version: u32,
    pub chain_id: String,
    pub lane: String,
    pub revision: u32,
    pub pages: Vec<Page>,
}

impl Explorer {
    pub fn initial(m: &Manifest, pages: Vec<Page>) -> Self {
        Self {
            version: 1,
            chain_id: m.chain_id.clone(),
            lane: m.lane.clone(),
            revision: 1,
            pages,
        }
    }

    pub fn read(storage: &dyn Storage, m: &Manifest) -> StdResult<Self> {
        match storage.get(KEY) {
            Some(data) => from_json(data),
            None => Ok(Self::initial(m, vec![])),
        }
    }

    pub fn advance(&mut self) -> StdResult<()> {
        self.revision = super::next_revision(self.revision)?;
        Ok(())
    }

    pub fn save(&self, storage: &mut dyn Storage) -> StdResult<()> {
        if self.pages.len() > 18
            || self
                .pages
                .iter()
                .enumerate()
                .any(|(i, page)| self.pages[..i].contains(page))
        {
            return Err(StdError::generic_err("expected distinct explorer modules"));
        }
        storage.set(KEY, &to_json_vec(self)?);
        Ok(())
    }

    pub fn publish(
        storage: &mut dyn Storage,
        m: &Manifest,
        expected: u32,
        pages: Vec<Page>,
    ) -> StdResult<Response> {
        let mut explorer = Self::read(storage, m)?;
        if explorer.revision != expected {
            return Err(StdError::generic_err("stale explorer revision"));
        }
        explorer.advance()?;
        explorer.pages = pages;
        explorer.save(storage)?;
        Ok(Response::new()
            .add_attribute("action", "publish_explorer")
            .add_attribute("revision", explorer.revision.to_string()))
    }
}
