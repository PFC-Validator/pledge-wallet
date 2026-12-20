use super::*;
use cosmwasm_std::{
    coins,
    testing::{mock_dependencies, mock_env, mock_info},
    BankMsg, CosmosMsg,
};
use serde_json::{json, Value};

fn bin(v: Value) -> Binary {
    Binary::from(serde_json::to_vec(&v).unwrap())
}
fn send(d: DepsMut, who: &str, v: Value) -> StdResult<Response> {
    execute(d, mock_env(), mock_info(who, &[]), from_json(bin(v))?)
}
fn get(d: Deps, v: Value) -> StdResult<Value> {
    let bytes = query(d, mock_env(), from_json(bin(v))?)?;
    Ok(serde_json::from_slice(&bytes).unwrap())
}
fn role(who: &str, r: &str) -> Value {
    json!({"set_role":{"address":who,"role":r}})
}
fn start(mut d: DepsMut) {
    instantiate(
        d.branch(),
        mock_env(),
        mock_info("pfc", &[]),
        from_json(br#"{"owner":"pfc","lane":"pledge-2","tabs":[{"query":"bank.v1"}]}"#).unwrap(),
    )
    .unwrap();
    send(d.branch(), "pfc", role("admin", "admin")).unwrap();
    send(d.branch(), "admin", role("reviewer", "maintainer")).unwrap();
    send(d,"pfc",json!({"publish_metadata":{"expected_revision":0,"chain_name":"pledge-2","source":"cosmos.directory","chain":bin(json!({"chain_name":"pledge-2","chain_id":mock_env().block.chain_id,"chain_type":"cosmos","status":"live"}))}})).unwrap();
}
fn subject() -> Value {
    json!({"chain_name":"pledge-2","kind":"asset","id":"factory/abc/test"})
}
fn doc(name: &str) -> Binary {
    bin(
        json!({"base":"factory/abc/test","display":"test","symbol":"TEST","name":name,"denom_units":[{"denom":"factory/abc/test","exponent":0},{"denom":"test","exponent":6}],"type_asset":"sdk.coin"}),
    )
}
fn add(name: &str, revision: u32) -> Value {
    json!({"submit_listing":{"subject":subject(),"expected_revision":revision,"document":doc(name),"image":{"uri":"ipfs://bafytest/logo.png","sha256":"a".repeat(64)}}})
}
fn action(a: Value, decision: u32) -> Value {
    json!({"moderate_listing":{"subject":subject(),"expected_decision":decision,"action":a,"reason":"Updated issuer records"}})
}
fn approve(who: &str, revision: u32, decision: u32) -> Value {
    action(
        json!({"approve":{"publisher":who,"revision":revision}}),
        decision,
    )
}
fn items(d: Deps, all: bool) -> Vec<Value> {
    get(
        d,
        json!({"listings":{"kind":"asset","chain_name":"pledge-2","trust_all":all}}),
    )
    .unwrap()["listings"]
        .as_array()
        .unwrap()
        .clone()
}
fn raw(d: Deps) -> StdResult<Value> {
    get(d, json!({"asset":{"base":"factory/abc/test"}}))
}
#[test]
fn independent_publishers_and_revision_specific_approval() {
    let mut d = mock_dependencies();
    start(d.as_mut());
    send(d.as_mut(), "alice", add("First", 0)).unwrap();
    send(d.as_mut(), "bob", add("Alternate", 0)).unwrap();
    assert_eq!(items(d.as_ref(), true).len(), 2);
    assert!(items(d.as_ref(), false).is_empty() && raw(d.as_ref()).is_err());
    assert!(send(d.as_mut(), "alice", approve("alice", 1, 0)).is_err());
    assert!(send(d.as_mut(), "bob", add("Wrong publisher revision", 1)).is_err());
    send(d.as_mut(), "reviewer", approve("alice", 1, 0)).unwrap();
    assert_eq!(items(d.as_ref(), true).len(), 2);
    assert_eq!(raw(d.as_ref()).unwrap()["name"], "First");
    let v = get(d.as_ref(), json!({"listing":{"subject":subject()}})).unwrap();
    assert_eq!(v["approval"]["verified_by"], "reviewer");
    assert_eq!(v["entry"]["image"]["uri"], "ipfs://bafytest/logo.png");
    send(d.as_mut(), "alice", add("Changed", 1)).unwrap();
    assert_eq!(raw(d.as_ref()).unwrap()["name"], "First");
    assert_eq!(items(d.as_ref(), true).len(), 3);
    assert_eq!(items(d.as_ref(), false).len(), 1);
    assert!(send(d.as_mut(), "reviewer", approve("alice", 1, 3)).is_err());
    assert!(send(d.as_mut(), "reviewer", approve("alice", 4, 0)).is_err());
    assert!(send(d.as_mut(), "reviewer", approve("bob", 4, 3)).is_err());
    send(d.as_mut(), "reviewer", approve("alice", 4, 3)).unwrap();
    assert_eq!(raw(d.as_ref()).unwrap()["name"], "Changed");
    let original = get(
        d.as_ref(),
        json!({"listing_history":{"subject":subject(),"sequence":1}}),
    )
    .unwrap();
    assert_eq!(original["entry"]["document"], json!(doc("First")));
    send(d.as_mut(), "reviewer", action(json!({"revoke":{}}), 5)).unwrap();
    assert!(raw(d.as_ref()).is_err());
    assert_eq!(items(d.as_ref(), true).len(), 2);
    assert!(items(d.as_ref(), false).is_empty());
}
#[test]
fn blocking_and_removal_cover_legacy_and_community_views() {
    let mut d = mock_dependencies();
    start(d.as_mut());
    let mut trusted = add("Reviewed", 0);
    trusted["submit_listing"]["expected_decision"] = json!(0);
    send(d.as_mut(), "reviewer", trusted).unwrap();
    assert_eq!(raw(d.as_ref()).unwrap()["name"], "Reviewed");
    let block = action(json!({"block":{}}), 1);
    assert!(send(d.as_mut(), "reviewer", block.clone()).is_err());
    send(d.as_mut(), "admin", block).unwrap();
    assert!(items(d.as_ref(), true).is_empty() && raw(d.as_ref()).is_err());
    assert!(send(d.as_mut(), "alice", add("New", 0)).is_err());
    let batch = json!({"publish_metadata":{"chain_name":"pledge-2","expected_revision":3,"assets":[doc("New")]}});
    assert!(send(d.as_mut(), "pfc", batch.clone()).is_err());
    assert!(sudo(d.as_mut(), mock_env(), from_json(bin(batch)).unwrap()).is_err());
    assert_eq!(
        get(d.as_ref(), json!({"directory":{}})).unwrap()["revision"],
        3
    );
    send(d.as_mut(), "admin", action(json!({"reinstate":{}}), 2)).unwrap();
    assert!(items(d.as_ref(), false).is_empty());
    assert_eq!(items(d.as_ref(), true).len(), 1);
    send(
        d.as_mut(),
        "admin",
        action(json!({"remove":{"publisher":"reviewer","revision":1}}), 3),
    )
    .unwrap();
    assert!(items(d.as_ref(), true).is_empty());
    let event = get(
        d.as_ref(),
        json!({"listing_history":{"subject":subject(),"sequence":4}}),
    )
    .unwrap();
    assert_eq!(event["reason"], "Updated issuer records");
    send(d.as_mut(),"reviewer",json!({"publish_metadata":{"chain_name":"pledge-2","expected_revision":3,"assets":[doc("Updated")],"source":"cosmos.directory"}})).unwrap();
    let v = items(d.as_ref(), false);
    assert_eq!(v[0]["entry"]["source"], "cosmos.directory");
    let remove = json!({"publish_metadata":{"chain_name":"pledge-2","expected_revision":4,"remove_assets":["factory/abc/test"]}});
    assert!(send(d.as_mut(), "reviewer", remove.clone()).is_err());
    send(d.as_mut(), "admin", remove).unwrap();
    assert!(items(d.as_ref(), true).is_empty());
}
#[test]
fn optional_submission_fees_and_revocable_delegation() {
    let mut d = mock_dependencies();
    start(d.as_mut());
    assert!(send(d.as_mut(), "admin", role("alice", "admin")).is_err());
    assert!(send(d.as_mut(), "reviewer", role("alice", "maintainer")).is_err());
    assert!(send(
        d.as_mut(),
        "admin",
        json!({"publish":{"expected_revision":1,"tabs":[{"query":"gov.v1"}]}})
    )
    .is_err());
    let fee = json!({"set_submission_fee":{"fee":{"denom":"uluna","amount":"25"}}});
    assert!(send(d.as_mut(), "admin", fee.clone()).is_err());
    send(d.as_mut(), "pfc", fee).unwrap();
    assert!(send(d.as_mut(), "alice", add("Token", 0)).is_err());
    let pay = |d: DepsMut, n| {
        execute(
            d,
            mock_env(),
            mock_info("alice", &coins(n, "uluna")),
            from_json(bin(add("Token", 0))).unwrap(),
        )
    };
    assert!(pay(d.as_mut(), 24).is_err());
    assert_eq!(
        pay(d.as_mut(), 25).unwrap().messages[0].msg,
        CosmosMsg::Bank(BankMsg::Send {
            to_address: "pfc".into(),
            amount: coins(25, "uluna")
        })
    );
    send(d.as_mut(), "admin", role("reviewer", "publisher")).unwrap();
    assert!(send(d.as_mut(), "reviewer", approve("alice", 1, 0)).is_err());
    send(
        d.as_mut(),
        "pfc",
        json!({"transfer_ownership":{"new_owner":"admin"}}),
    )
    .unwrap();
    send(d.as_mut(), "admin", json!({"accept_ownership":{}})).unwrap();
    assert!(send(d.as_mut(), "pfc", approve("alice", 1, 0)).is_err());
    assert_eq!(
        get(d.as_ref(), json!({"policy":{}})).unwrap()["admins"],
        json!([])
    );
    send(d.as_mut(), "admin", approve("alice", 1, 0)).unwrap();
}
#[test]
fn pagination_and_document_validation() {
    let mut d = mock_dependencies();
    start(d.as_mut());
    let mut bad = add("Token", 0);
    bad["submit_listing"]["image"]["uri"] = json!("http://invalid.example");
    assert!(send(d.as_mut(), "alice", bad).is_err());
    let mut bad = add("Token", 0);
    bad["submit_listing"]["subject"]["id"] = json!("different");
    assert!(send(d.as_mut(), "alice", bad).is_err());
    for actor in ["alice", "bob", "carol"] {
        send(d.as_mut(), actor, add(actor, 0)).unwrap();
    }
    let mut q =
        json!({"listings":{"chain_name":"pledge-2","kind":"asset","limit":1,"trust_all":true}});
    let mut names = vec![];
    loop {
        let page = get(d.as_ref(), q.clone()).unwrap();
        names.push(page["listings"][0]["entry"]["publisher"].clone());
        if page["next"].is_null() {
            break;
        }
        q["listings"]["start_after"] = page["next"].clone();
    }
    names.sort_by_key(|v| v.as_str().unwrap().to_owned());
    assert_eq!(
        names,
        json!(["alice", "bob", "carol"]).as_array().unwrap().clone()
    );
    assert!(get(
        d.as_ref(),
        json!({"listing":{"subject":subject(),"publisher":"alice"}})
    )
    .is_err());
    assert_eq!(
        get(
            d.as_ref(),
            json!({"listing":{"subject":subject(),"publisher":"alice","trust_all":true}})
        )
        .unwrap()["trust"],
        "basic"
    );
}

#[test]
fn chain_moderation_hides_children_and_preserves_chain_identity() {
    let mut d = mock_dependencies();
    start(d.as_mut());
    send(d.as_mut(), "alice", add("Child", 0)).unwrap();
    send(d.as_mut(), "reviewer", approve("alice", 1, 0)).unwrap();
    let chain = json!({"kind":"chain","id":"pledge-2","chain_name":"pledge-2"});
    let decision = |a: Value, n: u32| json!({"moderate_listing":{"subject":chain,"action":a,"expected_decision":n,"reason":"Chain metadata review"}});
    send(d.as_mut(), "admin", decision(json!({"block":{}}), 1)).unwrap();
    assert!(items(d.as_ref(), true).is_empty());
    assert!(raw(d.as_ref()).is_err());
    assert!(get(d.as_ref(), json!({"chain":{}})).is_err());
    send(d.as_mut(), "pfc", decision(json!({"reinstate":{}}), 2)).unwrap();
    assert!(raw(d.as_ref()).is_err());
    send(
        d.as_mut(),
        "pfc",
        decision(json!({"approve":{"publisher":"pfc","revision":1}}), 3),
    )
    .unwrap();
    assert_eq!(raw(d.as_ref()).unwrap()["name"], "Child");
    assert_eq!(items(d.as_ref(), false).len(), 1);
}

#[test]
fn community_profiles_cannot_publish_menus() {
    let mut d = mock_dependencies();
    start(d.as_mut());
    for kind in ["collection", "contract", "validator", "dapp"] {
        let key = json!({"chain_name":"pledge-2","kind":kind,"id":"my-entry"});
        let draft = json!({"submit_listing":{"subject":key,"expected_revision":0,"document":bin(json!({"id":"my-entry","name":"Example"}))}});
        send(d.as_mut(), "alice", draft).unwrap();
        assert!(get(d.as_ref(), json!({"listing":{"subject":key}})).is_err());
        let ok = json!({"moderate_listing":{"subject":key,"action":{"approve":{"publisher":"alice","revision":1}},"expected_decision":0}});
        send(d.as_mut(), "reviewer", ok).unwrap();
        assert_eq!(
            get(d.as_ref(), json!({"listing":{"subject":key}})).unwrap()["trust"],
            "verified"
        );
    }
    assert_eq!(
        get(d.as_ref(), json!({"wallet":{}})).unwrap()["revision"],
        1
    );
    assert_eq!(
        get(d.as_ref(), json!({"explorer":{}})).unwrap()["revision"],
        1
    );
}

#[test]
fn cw721_collection_profile_obeys_approval_and_revocation_without_changing_the_menu() {
    let mut d = mock_dependencies();
    start(d.as_mut());
    let contract = "terra16ds898j530kn4nnlc7xlj6hcxzqpcxxk4mj8gkcl3vswksu6s3zszs8kp2";
    let key = json!({"chain_name":"pledge-2","kind":"collection","id":contract});
    let profile = bin(json!({"id":contract,"standard":"cw721","name":"Galactic Punks"}));
    let browse = json!({"listings":{"chain_name":"pledge-2","kind":"collection","trust_all":false,"limit":12}});
    let initial = get(d.as_ref(), json!({"wallet":{}})).unwrap();
    let draft = json!({"submit_listing":{"subject":key,"expected_revision":0,"expected_decision":0,"document":profile}});
    send(d.as_mut(), "pfc", draft.clone()).unwrap();
    assert!(send(d.as_mut(), "pfc", draft).is_err());
    let page = get(d.as_ref(), browse.clone()).unwrap();
    let row = &page["listings"][0];
    assert_eq!(row["entry"]["subject"], key);
    assert_eq!(row["entry"]["document"], json!(profile));
    assert_eq!(row["trust"], "verified");
    assert_eq!(row["approval"]["revision"], row["entry"]["revision"]);
    let revoke = json!({"moderate_listing":{"subject":key,"action":{"revoke":{}},"expected_decision":1,"reason":"Incorrect profile"}});
    send(d.as_mut(), "pfc", revoke).unwrap();
    assert_eq!(get(d.as_ref(), browse).unwrap()["listings"], json!([]));
    assert_eq!(initial, get(d.as_ref(), json!({"wallet":{}})).unwrap());
}
