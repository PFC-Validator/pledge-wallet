//! The transferable owner delegates metadata moderation, never menu or ownership writes.
use crate::{nonpayable, Manifest};
use cosmwasm_std::{
    from_json, to_json_vec, Addr, BankMsg, Coin, DepsMut, MessageInfo, Response, StdError,
    StdResult, Storage,
};
use serde::{Deserialize, Serialize};

const POLICY: &[u8] = b"policy";
const MAX_ROLES: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Publisher,
    Maintainer,
    Admin,
    Owner,
}

#[derive(Default, Serialize, Deserialize)]
pub struct Policy {
    admins: Vec<Addr>,
    maintainers: Vec<Addr>,
    submission_fee: Option<Coin>,
}

impl Policy {
    pub fn read(s: &dyn Storage) -> StdResult<Self> {
        Ok(s.get(POLICY)
            .map(from_json)
            .transpose()?
            .unwrap_or_default())
    }
    fn save(&self, s: &mut dyn Storage) -> StdResult<()> {
        s.set(POLICY, &to_json_vec(self)?);
        Ok(())
    }
    pub fn role(&self, m: &Manifest, who: &Addr) -> Role {
        if who == m.owner {
            Role::Owner
        } else if self.admins.contains(who) {
            Role::Admin
        } else if self.maintainers.contains(who) {
            Role::Maintainer
        } else {
            Role::Publisher
        }
    }
    fn clear(&mut self, who: &Addr) {
        self.admins.retain(|a| a != who);
        self.maintainers.retain(|a| a != who);
    }
    pub fn on_handoff(s: &mut dyn Storage, owner: &Addr) -> StdResult<()> {
        let mut policy = Self::read(s)?;
        policy.clear(owner);
        policy.save(s)
    }
    pub fn charge(&self, m: &Manifest, info: &MessageInfo, role: Role) -> StdResult<Response> {
        if let (Role::Publisher, Some(fee)) = (role, &self.submission_fee) {
            if info.funds.as_slice() != std::slice::from_ref(fee) {
                return Err(StdError::generic_err("expected exact submission fee"));
            }
            return Ok(Response::new().add_message(BankMsg::Send {
                to_address: m.owner.to_string(),
                amount: vec![fee.clone()],
            }));
        }
        nonpayable(info)?;
        Ok(Response::new())
    }
}
impl Role {
    pub fn label(self) -> &'static str {
        match self {
            Self::Publisher => "publisher",
            Self::Maintainer => "maintainer",
            Self::Admin => "admin",
            Self::Owner => "owner",
        }
    }
    pub fn require(self, admin: bool) -> StdResult<()> {
        if self == Self::Publisher || (admin && self == Self::Maintainer) {
            return Err(StdError::generic_err("unauthorized metadata operation"));
        }
        Ok(())
    }
}

pub fn set_role(
    deps: DepsMut,
    m: &Manifest,
    sender: Addr,
    address: String,
    role: Role,
) -> StdResult<Response> {
    let who = deps.api.addr_validate(&address)?;
    let mut p = Policy::read(deps.storage)?;
    let old = p.role(m, &who);
    p.role(m, &sender).require(true)?;
    if old == Role::Owner || role == Role::Owner {
        return Err(StdError::generic_err("use ownership transfer"));
    }
    if old == Role::Admin || role == Role::Admin {
        m.assert_owner(&sender)?;
    }
    if old == role {
        return Err(StdError::generic_err("unchanged role"));
    }
    p.clear(&who);
    match role {
        Role::Admin => p.admins.push(who.clone()),
        Role::Maintainer => p.maintainers.push(who.clone()),
        Role::Publisher => {}
        Role::Owner => unreachable!(),
    }
    if p.admins.len() + p.maintainers.len() > MAX_ROLES {
        return Err(StdError::generic_err("too many delegates"));
    }
    p.save(deps.storage)?;
    Ok(Response::new()
        .add_attribute("action", "set_role")
        .add_attribute("sender", sender)
        .add_attribute("address", who)
        .add_attribute("previous", old.label())
        .add_attribute("role", role.label()))
}

pub fn set_fee(
    s: &mut dyn Storage,
    m: &Manifest,
    sender: Addr,
    fee: Option<Coin>,
) -> StdResult<Response> {
    m.assert_owner(&sender)?;
    if let Some(f) = &fee {
        let denom = &f.denom;
        if f.amount.is_zero()
            || !(3..=128).contains(&denom.len())
            || !denom.as_bytes()[0].is_ascii_alphabetic()
            || !denom
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"/:._-".contains(&b))
        {
            return Err(StdError::generic_err("invalid submission fee"));
        }
    }
    let mut p = Policy::read(s)?;
    let amount = fee
        .as_ref()
        .map(ToString::to_string)
        .unwrap_or_else(|| "none".into());
    p.submission_fee = fee;
    p.save(s)?;
    Ok(Response::new()
        .add_attribute("action", "set_submission_fee")
        .add_attribute("sender", sender)
        .add_attribute("fee", amount))
}
