use super::*;
use cosmwasm_std::coins;
use cosmwasm_std::testing::{mock_dependencies, mock_env, mock_info};
#[test]
fn publish_is_scoped_and_atomic() {
    let mut deps = mock_dependencies();
    let env = mock_env();
    let tab = Tab {
        query: "xluna.v1".into(),
        action: Some("deposit.v1".into()),
    };
    instantiate(
        deps.as_mut(),
        env.clone(),
        mock_info("creator", &[]),
        Init {
            owner: "dao".into(),
            explorer_pages: vec![],
            chain_name: None,
            lane: "pledge-2".into(),
            tabs: vec![tab.clone()],
        },
    )
    .unwrap();
    let publish = |tabs| Execute::Publish {
        expected_revision: 1,
        tabs,
    };
    let send =
        |d: DepsMut, sender, tabs| execute(d, env.clone(), mock_info(sender, &[]), publish(tabs));
    assert!(send(deps.as_mut(), "creator", vec![tab.clone()]).is_err());
    assert!(send(deps.as_mut(), "dao", vec![tab.clone(), tab.clone()]).is_err());
    assert!(send(
        deps.as_mut(),
        "dao",
        vec![Tab {
            query: "bank.v1".into(),
            action: tab.action.clone()
        }]
    )
    .is_err());
    assert!(execute(
        deps.as_mut(),
        env.clone(),
        mock_info("dao", &coins(1, "uluna")),
        publish(vec![tab.clone()])
    )
    .is_err());
    send(
        deps.as_mut(),
        "dao",
        vec![Tab {
            query: "gov.v1".into(),
            action: None,
        }],
    )
    .unwrap();
    assert!(send(deps.as_mut(), "dao", vec![tab]).is_err());
    let m: Manifest =
        from_json(query(deps.as_ref(), env.clone(), Query::Manifest {}).unwrap()).unwrap();
    assert_eq!(
        (m.revision, m.chain_id, m.tabs[0].query.as_str()),
        (2, env.block.chain_id, "gov.v1")
    );
}

fn setup(deps: DepsMut) {
    let init =
        from_json(br#"{"owner":"dao","lane":"pledge-2","tabs":[{"query":"bank.v1"}]}"#).unwrap();
    instantiate(deps, mock_env(), mock_info("creator", &[]), init).unwrap();
}

fn send(deps: DepsMut, sender: &str, json: &str) -> StdResult<Response> {
    execute(deps, mock_env(), mock_info(sender, &[]), from_json(json)?)
}

fn config(deps: Deps, owner: &str, nominee: Option<&str>, revision: u32) {
    let result: Config = from_json(query(deps, mock_env(), Query::Config {}).unwrap()).unwrap();
    assert_eq!(result.owner.as_str(), owner);
    assert_eq!(result.new_owner.as_ref().map(Addr::as_str), nominee);
    let m: Manifest = from_json(query(deps, mock_env(), Query::Manifest {}).unwrap()).unwrap();
    assert_eq!(m.owner, result.owner);
    assert_eq!(m.revision, revision);
    assert_eq!(m.lane, "pledge-2");
    assert_eq!(m.chain_id, mock_env().block.chain_id);
}

const OFFER: &str = r#"{"transfer_ownership":{"new_owner":"next"}}"#;
const ACCEPT: &str = r#"{"accept_ownership":{}}"#;
const CANCEL: &str = r#"{"cancel_ownership_transfer":{}}"#;
const PUBLISH: &str = r#"{"publish":{"expected_revision":1,"tabs":[{"query":"gov.v1"}]}}"#;

#[test]
fn only_nominee_can_complete_handoff_and_owner_remains_active_until_acceptance() {
    let mut d = mock_dependencies();
    setup(d.as_mut());
    assert!(send(d.as_mut(), "next", ACCEPT).is_err());
    assert!(send(d.as_mut(), "creator", OFFER).is_err());
    send(d.as_mut(), "dao", OFFER).unwrap();
    config(d.as_ref(), "dao", Some("next"), 1);
    for (actor, msg) in [
        ("dao", ACCEPT),
        ("other", ACCEPT),
        ("next", PUBLISH),
        ("next", CANCEL),
        ("next", OFFER),
        ("creator", PUBLISH),
    ] {
        assert!(send(d.as_mut(), actor, msg).is_err());
    }
    send(d.as_mut(), "dao", PUBLISH).unwrap();
    config(d.as_ref(), "dao", Some("next"), 2);
    let response = send(d.as_mut(), "next", ACCEPT).unwrap();
    assert_eq!(response.events[0].ty, "registry/ownership_transferred");
    assert_eq!(
        response.events[0].attributes,
        vec![
            cosmwasm_std::attr("previous_owner", "dao"),
            cosmwasm_std::attr("new_owner", "next")
        ]
    );
    config(d.as_ref(), "next", None, 3);
    assert!(send(d.as_mut(), "next", ACCEPT).is_err());
    assert!(send(d.as_mut(), "dao", OFFER).is_err());
    assert!(send(d.as_mut(), "next", &PUBLISH.replace(":1,", ":2,")).is_err());
    let current = PUBLISH.replace(":1,", ":3,");
    assert!(send(d.as_mut(), "dao", &current).is_err());
    send(d.as_mut(), "next", &current).unwrap();
    config(d.as_ref(), "next", None, 4);
}

#[test]
fn owner_can_replace_or_cancel_a_pending_transfer() {
    let mut d = mock_dependencies();
    setup(d.as_mut());
    send(d.as_mut(), "dao", OFFER).unwrap();
    for addr in ["x", "dao", "NOTNORMALIZED"] {
        assert!(send(d.as_mut(), "dao", &OFFER.replace("next", addr)).is_err());
    }
    config(d.as_ref(), "dao", Some("next"), 1);
    send(d.as_mut(), "dao", &OFFER.replace("next", "second")).unwrap();
    assert!(send(d.as_mut(), "next", ACCEPT).is_err());
    config(d.as_ref(), "dao", Some("second"), 1);
    send(d.as_mut(), "dao", CANCEL).unwrap();
    assert!(send(d.as_mut(), "second", ACCEPT).is_err());
    assert!(send(d.as_mut(), "dao", CANCEL).is_err());
    config(d.as_ref(), "dao", None, 1);
}

#[test]
fn sudo_can_only_publish_and_preserves_both_owner_roles() {
    let mut d = mock_dependencies();
    setup(d.as_mut());
    send(d.as_mut(), "dao", OFFER).unwrap();
    for json in [
        OFFER,
        ACCEPT,
        CANCEL,
        r#"{"publish":{"expected_revision":1,"tabs":[],"owner":"other"}}"#,
    ] {
        assert!(from_json::<SudoMsg>(json).is_err());
    }
    assert!(
        from_json::<Execute>(r#"{"sudo":{"publish":{"expected_revision":1,"tabs":[]}}}"#).is_err()
    );
    let run = |deps: DepsMut, json: &str| sudo(deps, mock_env(), from_json(json).unwrap());
    for bad in [
        r#"[]"#,
        r#"[{"query":"bad.v1"}]"#,
        r#"[{"query":"bank.v1"},{"query":"bank.v1"}]"#,
        r#"[{"query":"gov.v1","action":"deposit.v1"}]"#,
    ] {
        assert!(run(d.as_mut(), &PUBLISH.replace(r#"[{"query":"gov.v1"}]"#, bad)).is_err());
        config(d.as_ref(), "dao", Some("next"), 1);
    }
    let response = run(d.as_mut(), PUBLISH).unwrap();
    assert!(response
        .attributes
        .contains(&cosmwasm_std::attr("authority", "sudo")));
    assert!(response.messages.is_empty());
    config(d.as_ref(), "dao", Some("next"), 2);
    assert_eq!(read(d.as_ref().storage).unwrap().tabs[0].query, "gov.v1");
    assert!(run(d.as_mut(), PUBLISH).is_err());
    assert!(send(d.as_mut(), "dao", PUBLISH).is_err());
    send(d.as_mut(), "next", ACCEPT).unwrap();
    config(d.as_ref(), "next", None, 3);
}

#[test]
fn all_execute_paths_and_instantiate_reject_funds() {
    let mut d = mock_dependencies();
    let old = br#"{"controller":"dao","lane":"pledge-2","tabs":[{"query":"bank.v1"}]}"#;
    let paid = |sender| mock_info(sender, &coins(1, "uluna"));
    assert!(instantiate(
        d.as_mut(),
        mock_env(),
        paid("creator"),
        from_json(old).unwrap()
    )
    .is_err());
    assert!(read(d.as_ref().storage).is_err());
    instantiate(
        d.as_mut(),
        mock_env(),
        mock_info("creator", &[]),
        from_json(old).unwrap(),
    )
    .unwrap();
    send(d.as_mut(), "dao", OFFER).unwrap();
    for (actor, msg) in [
        ("dao", PUBLISH),
        ("dao", OFFER),
        ("dao", CANCEL),
        ("next", ACCEPT),
    ] {
        assert!(execute(d.as_mut(), mock_env(), paid(actor), from_json(msg).unwrap()).is_err());
        config(d.as_ref(), "dao", Some("next"), 1);
    }
}

#[test]
fn v1_storage_and_manifest_wire_format_remain_compatible() {
    let mut d = mock_dependencies();
    let original=br#"{"version":1,"revision":2,"chain_id":"test-chain","lane":"pledge-2","tabs":[{"query":"gov.v1","action":null}],"controller":"dao"}"#;
    d.as_mut().storage.set(KEY, original);
    send(d.as_mut(), "dao", OFFER).unwrap();
    let result = query(
        d.as_ref(),
        mock_env(),
        from_json(br#"{"manifest":{}}"#).unwrap(),
    )
    .unwrap();
    assert_eq!(result.as_slice(), original);
    let result = query(
        d.as_ref(),
        mock_env(),
        from_json(br#"{"config":{}}"#).unwrap(),
    )
    .unwrap();
    assert_eq!(result.as_slice(), br#"{"owner":"dao","new_owner":"next"}"#);
}

#[test]
fn exhausted_revision_leaves_authority_and_manifest_intact() {
    let mut d = mock_dependencies();
    setup(d.as_mut());
    send(d.as_mut(), "dao", OFFER).unwrap();
    let mut m = read(d.as_ref().storage).unwrap();
    m.revision = u32::MAX;
    m.save(d.as_mut().storage).unwrap();
    let max = PUBLISH.replace(":1,", ":4294967295,");
    assert!(send(d.as_mut(), "next", ACCEPT).is_err());
    assert!(send(d.as_mut(), "dao", &max).is_err());
    assert!(sudo(d.as_mut(), mock_env(), from_json(max).unwrap()).is_err());
    config(d.as_ref(), "dao", Some("next"), u32::MAX);
}

fn explorer(deps: Deps) -> Explorer {
    from_json(query(deps, mock_env(), from_json(br#"{"explorer":{}}"#).unwrap()).unwrap()).unwrap()
}

#[test]
fn independent_wallet_and_explorer_edits_share_the_same_owner() {
    let mut d = mock_dependencies();
    let init=from_json(br#"{"owner":"dao","lane":"pledge-2","tabs":[{"query":"bank.v1"}],"explorer_pages":["dashboard","community-pool"]}"#).unwrap();
    instantiate(d.as_mut(), mock_env(), mock_info("deployer", &[]), init).unwrap();
    let before = query(
        d.as_ref(),
        mock_env(),
        from_json(br#"{"wallet":{}}"#).unwrap(),
    )
    .unwrap();
    assert_eq!(
        before,
        query(d.as_ref(), mock_env(), Query::Manifest {}).unwrap()
    );
    let first = explorer(d.as_ref());
    assert_eq!(first.lane, "pledge-2");
    assert_eq!(first.chain_id, mock_env().block.chain_id);
    assert_eq!(first.pages, [Page::Dashboard, Page::CommunityPool]);

    let update = r#"{"publish_explorer":{"expected_revision":1,"pages":["staking","dao-dao"]}}"#;
    assert!(send(d.as_mut(), "deployer", update).is_err());
    assert!(execute(
        d.as_mut(),
        mock_env(),
        mock_info("dao", &coins(1, "uluna")),
        from_json(update).unwrap()
    )
    .is_err());
    send(d.as_mut(), "dao", update).unwrap();
    assert_eq!(
        before,
        query(d.as_ref(), mock_env(), Query::Wallet {}).unwrap()
    );
    assert!(sudo(d.as_mut(), mock_env(), from_json(update).unwrap()).is_err());
    send(d.as_mut(), "dao", PUBLISH).unwrap();
    let current = explorer(d.as_ref());
    assert_eq!(current.pages, [Page::Staking, Page::DaoDao]);
    assert_eq!(current.revision, 2);

    send(d.as_mut(), "dao", OFFER).unwrap();
    let reset = r#"{"publish_explorer":{"expected_revision":2,"pages":[]}}"#;
    assert!(send(d.as_mut(), "next", reset).is_err());
    sudo(d.as_mut(), mock_env(), from_json(reset).unwrap()).unwrap();
    config(d.as_ref(), "dao", Some("next"), 2);
    assert!(explorer(d.as_ref()).pages.is_empty());
    send(d.as_mut(), "next", ACCEPT).unwrap();
    config(d.as_ref(), "next", None, 3);
    assert_eq!(explorer(d.as_ref()).revision, 4);
    let update = update.replace(":1,", ":4,");
    assert!(send(d.as_mut(), "dao", &update).is_err());
    send(d.as_mut(), "next", &update).unwrap();
    assert_eq!(explorer(d.as_ref()).revision, 5);
}

#[test]
fn explorer_uses_only_distinct_local_module_keys() {
    let mut d = mock_dependencies();
    setup(d.as_mut());
    assert!(explorer(d.as_ref()).pages.is_empty());
    let invalid = r#"{"publish_explorer":{"expected_revision":1,"pages":["blocks","blocks"]}}"#;
    assert!(send(d.as_mut(), "dao", invalid).is_err());
    assert!(sudo(d.as_mut(), mock_env(), from_json(invalid).unwrap()).is_err());
    for unknown in ["deposit.v1", "https://example.org", "custom"] {
        assert!(from_json::<Execute>(invalid.replace("blocks", unknown)).is_err());
        assert!(from_json::<SudoMsg>(invalid.replace("blocks", unknown)).is_err());
    }
    assert_eq!(explorer(d.as_ref()).revision, 1);
}

mod records {
    use super::*;
    use serde_json::{json, Value};

    fn encode(v: Value) -> Binary {
        Binary::from(serde_json::to_vec(&v).unwrap())
    }
    fn get(d: Deps, q: Value) -> Value {
        let bytes = query(d, mock_env(), from_json(encode(q)).unwrap()).unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }
    fn chain() -> Binary {
        encode(
            json!({"chain_name":"pledge-2","chain_id":mock_env().block.chain_id,"chain_type":"cosmos","status":"live",
            "fees":{"fee_tokens":[{"denom":"uluna","fixed_min_gas_price":0.015}]},"extra":{"opaque":true}}),
        )
    }
    fn asset(base: &str) -> Binary {
        encode(
            json!({"base":base,"name":"Example","symbol":"TEST","display":"test","type_asset":"sdk.coin",
            "denom_units":[{"denom":base,"exponent":0},{"denom":"test","exponent":6}],"images":[{"png":"ipfs://example"}]}),
        )
    }
    fn publish(d: DepsMut, actor: &str, update: Value) -> StdResult<Response> {
        let msg = encode(json!({"publish_metadata":update}));
        if actor == "sudo" {
            sudo(d, mock_env(), from_json(msg)?)
        } else {
            execute(d, mock_env(), mock_info(actor, &[]), from_json(msg)?)
        }
    }
    #[test]
    fn ordered_upserts_paginated_reads_and_removal() {
        let mut d = mock_dependencies();
        setup(d.as_mut());
        let update = json!({"expected_revision":0,"chain_name":"pledge-2","chain":chain(),
            "assets":[asset("uluna"),asset("uxluna")],"versions":[encode(json!({"name":"v2.23","height":123}))],
            "ibc":[encode(json!({"chain_1":{"chain_name":"other"},"chain_2":{"chain_name":"pledge-2"},"channels":[]}))],
            "memo_keys":encode(json!({"memo_keys":[{"key":"wasm"}]}))});
        assert!(publish(d.as_mut(), "other", update.clone()).is_err());
        publish(d.as_mut(), "dao", update.clone()).unwrap();
        assert!(publish(d.as_mut(), "sudo", update).is_err());
        assert_eq!(
            get(d.as_ref(), json!({"chain":{}}))["fees"]["fee_tokens"][0]["fixed_min_gas_price"],
            0.015
        );
        assert_eq!(
            get(d.as_ref(), json!({"assetlist":{"offset":1,"limit":1}}))["assets"][0]["base"],
            "uxluna"
        );
        assert_eq!(
            get(d.as_ref(), json!({"asset":{"base":"uluna"}}))["images"][0]["png"],
            "ipfs://example"
        );
        assert_eq!(
            get(d.as_ref(), json!({"version":{"name":"v2.23"}}))["height"],
            123
        );
        assert_eq!(
            get(d.as_ref(), json!({"ibc":{"counterparty":"other"}}))["chain_1"]["chain_name"],
            "other"
        );
        assert_eq!(
            get(d.as_ref(), json!({"memo_keys":{}}))["memo_keys"][0]["key"],
            "wasm"
        );
        publish(
            d.as_mut(),
            "sudo",
            json!({"expected_revision":1,"chain_name":"pledge-2","remove_assets":["uxluna"],
            "versions":[encode(json!({"name":"v2.23","height":124}))],"remove_ibc":["other"]}),
        )
        .unwrap();
        let summary = get(d.as_ref(), json!({"metadata":{}}));
        assert_eq!(
            summary,
            json!({"chain_name":"pledge-2","revision":2,"assets":1,"versions":1,"ibc":[]})
        );
        assert_eq!(
            get(d.as_ref(), json!({"versions":{}}))["versions"][0]["height"],
            124
        );
        assert!(query(
            d.as_ref(),
            mock_env(),
            Query::Asset {
                base: "uxluna".into(),
                chain_name: None
            }
        )
        .is_err());
        config(d.as_ref(), "dao", None, 1);
        assert_eq!(explorer(d.as_ref()).revision, 1);
    }

    #[test]
    fn invalid_batch_has_no_partial_writes_and_handoff_retires_drafts() {
        let mut d = mock_dependencies();
        setup(d.as_mut());
        for records in [
            vec![asset("uluna"), asset("uluna")],
            vec![asset("uluna"), encode(json!({"base":"missing-units"}))],
            vec![asset("u"); 33],
            vec![Binary::from(vec![0u8; 24577])],
        ] {
            let value = json!({"chain_name":"pledge-2","expected_revision":0,"chain":chain(),"assets":records});
            assert!(publish(d.as_mut(), "sudo", value).is_err());
            assert_eq!(get(d.as_ref(), json!({"directory":{}}))["revision"], 0);
            assert!(query(d.as_ref(), mock_env(), Query::Chain { chain_name: None }).is_err());
        }
        let bad = encode(
            json!({"chain_name":"pledge-2","chain_id":"other","chain_type":"cosmos","status":"live"}),
        );
        assert!(publish(
            d.as_mut(),
            "dao",
            json!({"chain_name":"pledge-2","expected_revision":0,"chain":bad})
        )
        .is_err());
        send(d.as_mut(), "dao", OFFER).unwrap();
        send(d.as_mut(), "next", ACCEPT).unwrap();
        let update = json!({"chain_name":"pledge-2","expected_revision":1,"chain":chain()});
        assert!(publish(d.as_mut(), "dao", update.clone()).is_err());
        assert!(publish(
            d.as_mut(),
            "next",
            json!({"chain_name":"pledge-2","expected_revision":0,"chain":chain()})
        )
        .is_err());
        publish(d.as_mut(), "next", update).unwrap();
    }

    #[test]
    fn remote_chains_have_distinct_namespaces() {
        let mut d = mock_dependencies();
        setup(d.as_mut());
        publish(d.as_mut(),"dao",json!({"chain_name":"pledge-2","expected_revision":0,"chain":chain(),"assets":[asset("uluna")]})).unwrap();
        let foreign = encode(
            json!({"chain_name":"terra2","chain_id":"phoenix-1","chain_type":"cosmos","status":"live"}),
        );
        publish(
            d.as_mut(),
            "dao",
            json!({"chain_name":"terra2","expected_revision":1,"chain":foreign}),
        )
        .unwrap();
        assert_eq!(
            get(d.as_ref(), json!({"directory":{}}))["chains"],
            json!(["pledge-2", "terra2"])
        );
        assert_eq!(
            get(d.as_ref(), json!({"chain":{"chain_name":"terra2"}}))["chain_id"],
            "phoenix-1"
        );
        assert_eq!(
            get(d.as_ref(), json!({"metadata":{"chain_name":"terra2"}}))["assets"],
            0
        );
        assert_eq!(get(d.as_ref(), json!({"metadata":{}}))["assets"], 1);
    }
}

/// Opt-in replay from the official registry checkout, without network access.
/// See README.md for the exact inputs and pack command.
#[test]
#[ignore = "requires a chain-registry checkout and packed Terra messages"]
fn terra2_files_round_trip() {
    use serde_json::{json, Value};
    use std::{env, fs, path::PathBuf};
    let root = PathBuf::from(env::var("REGISTRY_CHECKOUT").unwrap());
    let mut d = mock_dependencies();
    let mut env = mock_env();
    env.block.chain_id = "phoenix-1".into();
    let init = from_json(
        br#"{"owner":"dao","lane":"phoenix","chain_name":"terra2","tabs":[{"query":"bank.v1"}]}"#,
    )
    .unwrap();
    instantiate(d.as_mut(), env.clone(), mock_info("creator", &[]), init).unwrap();
    for batch in fs::read_to_string(env::var("REGISTRY_MESSAGES").unwrap())
        .unwrap()
        .lines()
    {
        execute(
            d.as_mut(),
            env.clone(),
            mock_info("dao", &[]),
            from_json(batch).unwrap(),
        )
        .unwrap();
    }
    for (q, path) in [
        (json!({"chain":{}}), "terra2/chain.json"),
        (json!({"assetlist":{}}), "terra2/assetlist.json"),
        (json!({"versions":{}}), "terra2/versions.json"),
        (
            json!({"ibc":{"counterparty":"axelar"}}),
            "_IBC/axelar-terra2.json",
        ),
        (json!({"memo_keys":{}}), "_memo_keys/ICS20_memo_keys.json"),
    ] {
        let actual = query(d.as_ref(), env.clone(), from_json(q.to_string()).unwrap()).unwrap();
        let expected = fs::read(root.join(path)).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&actual).unwrap(),
            serde_json::from_slice::<Value>(&expected).unwrap(),
            "{path}"
        );
    }
}
