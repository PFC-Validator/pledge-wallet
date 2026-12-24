# Wallet, Explorer and chain metadata registry

This CosmWasm contract has one owner and three independently versioned sets of data. Use a smart query over CometBFT RPC to read them. The contract holds no wallet keys. The owner can enable a submission fee for basic listings. The [original Pledge-2 deployment record](deployments/pledge-2.json) contains the contract address, Wasm checksum, six confirmed transaction hashes, fees and verification block for v0.3.0. Code ID 4111 holds Pledge-2 and Terra records on the Pledge-2 rehearsal lane.

## Current registries

The r7 rebuild removed the earlier Pledge-2 contract. On 2026-12-24 both networks received a new registry at the same address, `terra1vxyya59h9les99rvqujvu0yhkl9qx7uf4lr32z5ylppe75ym5mrqyfevu2`. See the [Pledge-1](deployments/pledge-1.json) and [Pledge-2](deployments/pledge-2-r7.json) records. PFC created both with `instantiate2`, salt `pledge.registry.v1` and `fix_msg=false`. They use code 4122, which both networks inherited from Terra. PFC is the owner and admin.

[Terra](deployments/phoenix-1-instantiate2.json) received the same address at block 24,347,263 with every record from its earlier registry, `terra1zymz4ys6wnmhwa2939hfjd73qfsr8ccv9z50wrmpj8n2q02z397sjylq8f`. Released wallets up to 0.9.25 read the earlier contract. Publish Terra changes to both until those versions are retired.

The same creator, Wasm checksum and salt give the same address after another rebuild from a fork point before that block. A later fork already contains the Terra instance at this address. It cannot be instantiated again with this salt, and its lane and home name have no execute message to change them. Use another salt or migrate it. The governance deployment described below uses a different creator and therefore a different address. Pledge-1 has no liquid staking module, so its menu and assets omit xLUNA. The records were copied from the Terra registry at revision 16. The Pledge-2 notes that follow describe the earlier contract.

At block 24,202,577, the [Pledge-2 asset publication](deployments/pledge-2-assets.json) advanced the directory from revision 4 to 7 in one transaction. Pledge-2 kept its native LUNA record and gained copies of 62 verified Terra assets. Both networks then had 63 verified asset entries. Metadata alone does not establish a working IBC route, a deployed CW20 contract or available liquidity. Later changes to the two lists are independent.

At block 24,203,773, [STRD and axlUSDC](deployments/pledge-2-ibc.json) brought Pledge-2 to 65 verified assets at revision 8. The Terra directory on Pledge-2 still had 63. Both new tokens use six decimals. The IBC paths distinguish axlUSDC from USDC.n and USDC.inj.

At block 24,257,188, [xLUNA](deployments/pledge-2-xluna.json) became a verified Pledge-2 asset at directory revision 10. Its [asset document](assets/pledge-2/README.md) embeds the PNG in `logo_URIs.png`. The base denomination is `uxluna` with six decimals.

The [original Terra mainnet deployment](deployments/phoenix-1.json) uses code ID 4122 and the same v0.3.0 Wasm checksum. PFC is the owner and migration admin. At block 24,214,106 the contract started with Bank and Governance tabs, home name `terra2`, and an empty metadata directory at revision 0. At block 24,214,184, [one transaction](deployments/phoenix-1-assets.json) published the Terra chain record, 63 Cosmos Directory tokens, STRD, axlUSDC and 15 release records. These three batches advanced the mainnet directory to revision 3. Starting with 0.9.6 the extension uses the Terra contract for Terra tabs, token metadata and registry browsing.

Wallet menu revision 2 keeps Bank and Governance on both networks. [Terra mainnet](deployments/phoenix-1-menu.json) added Creda positions with unsigned PF Vault withdrawal reviews and TLA rewards at block 24,263,132. [Pledge-2](deployments/pledge-2-menu.json) added xLUNA with unsigned deposit reviews at block 24,258,148. Both updates changed only the wallet menu.

[Pledge-2 menu revision 3](deployments/pledge-2-menu-v3.json) added Creda and TLA at block 24,265,247. The wallet reads positions and rewards from Pledge-2 and allows unsigned PF Vault withdrawal reviews. Bank, xLUNA and Governance remain available. Terra stays at revision 2.

| Query | Initial revision | Write message | Purpose |
| --- | --- | --- | --- |
| `{"wallet":{}}` | 1 | `publish` | Ordered wallet tabs and optional actions |
| `{"explorer":{}}` | 1 | `publish_explorer` | Ordered local Explorer modules |
| `{"directory":{}}` | 0 | `publish_metadata` | Home chain, registered names, shared metadata revision and memo-key availability |
| `{"config":{}}` | — | Ownership operations below | Current `owner` and pending `new_owner` |

Each publication must include its own current `expected_revision`. The owner and the chain's privileged sudo entry point can publish all three sets. Delegates can update metadata as described below. Each change increments only the corresponding revision. Acceptance of a new owner advances all three revisions to invalidate outstanding drafts.

## Community listings in 0.3.0

The public registry has two trust levels. **Verified** is the default. **Basic** is visible to clients that opt in with `trust_all: true`. A basic entry can coexist with an approved one for the same token. Preserve the trust label, publisher and exact identity in the UI. Never merge by symbol. A registry decision describes metadata review only. Local wallet preferences stay outside this contract.

| Role | Metadata operations |
| --- | --- |
| Publisher (any address) | Submit or update its own basic entry |
| Maintainer | Publish verified entries, approve a publisher revision, revoke approval and upsert batches |
| Admin | All maintainer operations plus removal, blocking, reinstatement, global memo keys and maintainer appointments |
| Owner | All admin operations plus admin appointments, fee policy, menus and ownership transfer |

Query `{"policy":{}}` for admins, maintainers and the optional fee. Use `config` for the owner. Assign a delegate with `{"set_role":{"address":"<address>","role":"maintainer"}}`. The other role values are `admin` and `publisher` (remove delegation). Only the owner can change an admin's role. There are up to 64 delegates. Ownership acceptance clears the incoming owner's delegated role and leaves other delegates and existing approvals intact.

Publishers pay no contract fee by default. Only the owner can configure one, for example with `{"set_submission_fee":{"fee":{"denom":"uluna","amount":"1000"}}}`. If enabled, a publisher must attach exactly that coin to each submission. The contract forwards it to the current owner. Set `fee` to `null` to disable it. Delegate and owner submissions, other operations and instantiation reject funds. Chain transaction fees are separate.

### Submit and review a token

1. Identify the entry by a registry name, kind and ID. For an asset, use its exact base denomination. The parent chain must already be verified. Query the current state for the submitting address.

   ```json
   {"listing_status":{"subject":{"chain_name":"pledge-2","kind":"asset","id":"uexample"},"publisher":"<address>"}}
   ```

2. Start with [the example submission](examples/submit-asset.json). Replace the sample document, image URI and placeholder digest. Use `publisher_revision` as `expected_revision` (zero for a new entry). Delegates and the owner also supply the current `state.decision` as `expected_decision` because their writes are immediately verified. Public edits preserve the prior approved revision until the new one is reviewed.

   The document is base64 of a UTF-8 JSON object, up to 24 KiB before encoding. The optional `image` contains an HTTPS or IPFS URI and the SHA-256 of the referenced bytes as 64 hexadecimal characters. The contract records the claim without retrieving the file. Verify the bytes before displaying an image. Optional `source` text is limited to 256 bytes. Submitted data and history are public and persistent.

3. Read `listing` with the same subject, publisher and `trust_all: true`. Review the exact returned revision. A maintainer can approve the first submission for a previously undecided subject as follows.

   ```json
   {"moderate_listing":{"subject":{"chain_name":"pledge-2","kind":"asset","id":"uexample"},"expected_decision":0,"action":{"approve":{"publisher":"<address>","revision":1}}}}
   ```

   Use the latest decision and publisher revision from the chain for every action. Decisions use the subject's event sequence, so the approval in this example sets the decision to 2. A stale approval fails. Re-read and review before retrying.

4. Query the default view or opt into community entries.

   ```json
   {"listings":{"chain_name":"pledge-2","kind":"asset","limit":10}}
   ```

   ```json
   {"listings":{"chain_name":"pledge-2","kind":"asset","trust_all":true,"limit":10}}
   ```

   Responses contain `listings` and `next`. Pass the opaque cursor as `start_after` with the same filters until `next` is null, even after an empty page. Limits range from 1 to 30. The opt-in view includes the approved entry plus each publisher's latest distinct contribution. Use `listing` with only the subject for a single verified result. Verified changes to chain, asset, version and IBC records also update the existing directory queries. Basic submissions leave the directory revision unchanged.

### Other records and moderation

For `chain`, use the registry name as ID. For `version`, use the release name. For `ibc`, use the counterparty name. A `collection`, `contract`, `validator` or `dapp` profile includes a matching `id` and a nonempty `name`.

Other moderation actions require a top-level `reason` inside `moderate_listing` (1–256 bytes). Use `{"revoke":{}}` to withdraw verification, `{"remove":{"publisher":"<address>","revision":1}}` to remove a particular live revision, or `{"block":{}}` to hide the entire subject and prevent new submissions and imports. Blocking a chain also hides its child records. `{"reinstate":{}}` lifts the block. Eligible basic entries become visible again and verification requires a new decision. Use `listing_history` with the subject and a one-based `sequence` for the original action, actor, height and state. Removal cannot erase past transactions or history.

## Predictable deployment on Terra and Pledge

Run the **Registry Wasm** workflow on the reviewed main commit or run `./optimize.sh` here with Docker, Rust and shasum. Both use the pinned Linux amd64 [CosmWasm optimizer](https://github.com/CosmWasm/optimizer) 0.16.1 image. The artifact contains `pledge_portfolio_registry.wasm`, `checksums.txt` and `address.json`. CI builds and predicts only. Use `./build.sh` for a separate local compiler check. Its output can have a different address.

The proposed v1 deployment uses `MsgInstantiateContract2` with the standard Terra governance account as creator and migration admin, the UTF-8 salt `pledge.registry.v1`, and `fix_msg=false`. The proposer and code uploader can differ. Set the publication owner independently in the initialization JSON.

The address depends on the exact optimized bytes, creator bytes and salt. Reuse the original artifact on every compatible lane. Code IDs, chain IDs and initialization JSON may differ. Confirm the target's governance account and Instantiate2 support first. An ordinary wallet executing instantiate2 creates a different address, even if it sets governance as admin.

### Prepare a governance proposal

1. Unpack the reviewed CI artifact into `artifacts/`. Run `(cd artifacts && shasum -a 256 -c checksums.txt)` and compare the hash and predicted address with the approved release. Preserve the original bundle for future lanes.
2. Upload the Wasm through the target's approved code upload process with permission for governance to instantiate, or reuse an existing matching code ID. Set `NODE` to the lane's trusted CometBFT RPC and `CODE_ID` to that chain's numeric ID. Verify the uploaded bytes before preparing the proposal.

   ```sh
   terrad query wasm code "$CODE_ID" uploaded.wasm --node "$NODE"
   cmp artifacts/pledge_portfolio_registry.wasm uploaded.wasm
   ```

3. Save the initialization example below as `init.json` with the intended owner, lane, home name and menu. Set `CHAIN_ID`, `PROPOSER` (a public address) and `DEPOSIT` (including denom) for the target. Run the helper with Pledge's `terrad` and `jq`.

   ```sh
   ./proposal.sh artifacts "$CODE_ID" init.json "$CHAIN_ID" "$PROPOSER" "$DEPOSIT" > proposal.unsigned.json
   ```

   The helper recalculates the address with `terrad query wasm build-address` and checks it against the bundle. It generates an unsigned transaction. Verify the lane, owner, permissions, fees, gas and deposit before signing and submitting through governance. The helper does not query the supplied code ID.

4. After execution, check the contract at the predicted address and query its configuration and menus.

   ```sh
   address=$(jq -r .predicted_address artifacts/address.json)
   terrad query wasm contract "$address" --node "$NODE"
   terrad query wasm contract-state smart "$address" '{"config":{}}' --node "$NODE"
   terrad query wasm contract-state smart "$address" '{"wallet":{}}' --node "$NODE"
   terrad query wasm contract-state smart "$address" '{"explorer":{}}' --node "$NODE"
   ```

   Verify the code ID, creator, admin, owner, chain ID and lane. Pin the address and verified code ID per lane. A shared address does not identify a network.

To preserve an existing address after a code change, governance can migrate the instance to a compatible new build with a migration entry point. Update client code ID pins after verification. A fresh instantiation of different Wasm yields a different address.

## Initialization example

For a Phoenix deployment, use an actual DAO address in place of the placeholder.

```json
{
  "owner": "<DAO address>",
  "chain_name": "terra2",
  "lane": "phoenix",
  "tabs": [
    {"query":"bank.v1"},
    {"query":"creda.v1","action":"withdraw-dao.v1"},
    {"query":"tla.v1"},
    {"query":"gov.v1"}
  ],
  "explorer_pages": ["governance","alliances","dao-dao","blocks"]
}
```

The chain supplies the chain ID. The deployer chooses the lane and home registry name at instantiation. If omitted, the home name defaults to the lane. Pin the RPC origin, chain ID, lane, contract address, and code ID outside the contract. Clients should check the contract code ID and read the menu at the same block height. Compare the returned chain ID and lane with the local configuration before using a menu.

The contract still accepts the v1 `manifest` query and `controller` remains the active owner in that response. Older initialization messages can use `controller` instead of `owner`. The contract preserves the prior manifest storage format. There is no migration entry point in this build. A new deployment needs fresh pins.

## Permission review

| Operation | Who can perform it | Result |
| --- | --- | --- |
| Publish a menu | Current owner through execute, or chain authority through sudo | Same revision checks and record validation on both paths |
| Nominate or replace a nominee | Current owner | The owner retains authority until acceptance |
| Cancel a transfer | Current owner | Clears the pending nominee |
| Accept ownership | Latest nominee only | Emits previous and new owner, clears nomination, advances revisions |
| Read configuration | Anyone | No state change |

The transfer messages follow STEAK Hub's two-step ownership model. Nominations have no automatic expiry. The current owner can replace or cancel a nomination. Self-nomination is rejected. Sudo cannot bypass the handoff. Losing access to the owner before nominating a successor leaves publication through the chain authority available, but does not give that authority an owner-reset operation. The Wasm migration admin is a separate chain-level role.

1. The owner executes `{"transfer_ownership":{"new_owner":"<successor address>"}}`.
2. Confirm the pending address with `{"config":{}}`. The owner can cancel with `{"cancel_ownership_transfer":{}}`.
3. The successor executes `{"accept_ownership":{}}`. Re-read the configuration and revisions.

Pledge's Wasm message server delegates `MsgSudoContract` to wasmd. That handler checks the module authority before invoking the contract. Supply the same publication JSON as the inner sudo message. For example, a chain authority or the current owner can change just the Explorer pages with this payload.

```json
{"publish_explorer":{"expected_revision":1,"pages":["staking","governance","blocks"]}}
```

Explorer clients should treat an empty list as a request for local defaults, keep Overview reachable and use only enabled routes and local translations. Navigation does not control direct URL access. The contract recognizes the [module keys](src/explorer.rs). A wallet menu contains one to five supported adapters. No menu installs code or chooses RPC servers or signing keys.

## Chain Registry compatibility

The metadata interface stores multiple named chains. Use `chain_name` in any per-chain query, or omit it for the home chain. The home record must match the hosting chain ID. Chain names are local registry identifiers, distinct from consensus IDs. Metadata publications share one revision across all names.

| Query example | Output |
| --- | --- |
| `{"metadata":{"chain_name":"terra2"}}` | Asset and version counts, counterparties and revision |
| `{"chain":{}}` | Published chain.json including codebase, address formats, peers, fees, endpoints and explorer links |
| `{"assetlist":{"offset":0,"limit":20}}` | assetlist.json envelope with a page of assets |
| `{"asset":{"base":"uluna"}}` | One asset, including units, labels, logo references and optional fields |
| `{"versions":{"offset":0,"limit":20}}` | versions.json envelope with a page of releases |
| `{"version":{"name":"v2.16"}}` | One release by its name |
| `{"ibc":{"counterparty":"axelar"}}` | An IBC path document for the chosen chain and counterparty |
| `{"memo_keys":{}}` | Shared ICS-20 memo key document |

Use published metadata for human-readable names, decimal units, image URLs, repository information, software compatibility, release history and discovery hints. Query RPC directly for current height, node version, balances, active module state, staking parameters, proposals, rewards and channel state. An RPC URL in metadata is a candidate for independent review. Keep trusted endpoints, key algorithms, signing denominations and transaction permissions in local client configuration.

The registry preserves the JSON fields in each record, including decimal numbers and extensions. It checks identity, record shape, asset units, duplicates and size limits. It does not enforce the entire upstream JSON Schema, verify downloads, host images, or prove the correctness of a publisher's statements. Validate incoming documents against the intended upstream schema before publication. Data already pointing to GitHub-hosted images still needs that hosting unless the publisher supplies independent image URLs.

### Import and export

Run these commands in `pledge/` with Node 24 or newer and the wallet dependencies installed. Set `REGISTRY_CHECKOUT` to an existing Cosmos chain-registry checkout. The example starts at metadata revision 0. Read `directory` first for an existing deployment.

```sh
node registry.mjs pack "$REGISTRY_CHECKOUT/terra2" 0 \
  "$REGISTRY_CHECKOUT/_IBC/axelar-terra2.json" \
  "$REGISTRY_CHECKOUT/_memo_keys/ICS20_memo_keys.json" > terra2.jsonl
```

The offline command writes one unsigned publication per line. It never sends a transaction. Each message uses a chain name and expected revision, with optional `chain` and `memo_keys` objects and arrays of `assets`, `versions` and `ibc`. Each object travels as base64-encoded UTF-8 JSON. The contract returns ordinary JSON on reads. The CLI preserves numeric tokens without conversion through a floating-point amount.

Records are upserted by base denomination, release name or IBC counterparty. Replacements retain their position. New records append. Omitting a record leaves it in place. Use `remove_assets`, `remove_versions` or `remove_ibc` arrays of keys in a metadata publication to remove records. The first batch for a name must include chain.json. Update the chain's status to represent retirement. A batch is atomic, while separate transactions may leave a partially updated directory until all batches land. Check the returned revision after each batch. Repack against the latest state if another change intervenes.

Each publication accepts at most 32 records and 24 KiB of decoded JSON. Each chain index is limited to 128 KiB and the directory holds up to 1,024 names. Paginated reads accept 1–100 records and up to 96 KiB per page. Use smaller pages for large records or nodes with stricter response limits. Query all pages at a fixed height. This exporter pins the height and code ID and writes to a new directory.

```sh
node registry.mjs export "$RPC_ORIGIN" "$CHAIN_ID" "$CONTRACT" "$CODE_ID" terra2 ./terra2-export
```

### Local verification

Run `node --test test/registry-cli.test.mjs` from `pledge/` to check packing and paginated export against local fixtures.

The compatibility check used [Cosmos chain-registry revision e9e9013](https://github.com/cosmos/chain-registry/tree/e9e9013ad0a1cc7cd9f1d2c85da9079324c9f4cf). The Terra inputs contained 63 assets and 15 versions. The packer produced three batches. Replaying those messages in wasmvm 3.0.10 with a local mock host reproduced all five input files by JSON equality. A second exercise checked ownership acceptance, wallet publication, Explorer publication via sudo, and the legacy manifest alias. No live chain was modified.

To repeat the Rust compatibility check after packing the files above, run this command from `pledge/` with an absolute checkout path.

```sh
REGISTRY_CHECKOUT="$REGISTRY_CHECKOUT" REGISTRY_MESSAGES="$PWD/terra2.jsonl" \
  cargo test --manifest-path ../registry/Cargo.toml --locked terra2_files_round_trip -- --ignored
```

The regular Rust suite checks permissions, nonpayable operations, revision boundaries, update isolation, pagination and record handling. These are functional checks. The deployment's governance configuration, RPC trust and behavior under production load require review on the intended chain.

## CW721 collection profiles

The deployed 0.3.0 contracts support the existing `collection` kind. Use the network’s home name (`terra2` or `pledge-2`) and the CW721 contract address as the subject ID. The same address on two networks represents independent listings. Store a base64 UTF-8 JSON document with these fields.

```json
{
  "id": "terra16ds898j530kn4nnlc7xlj6hcxzqpcxxk4mj8gkcl3vswksu6s3zszs8kp2",
  "standard": "cw721",
  "name": "Galactic Punks"
}
```

An optional `cover` field can hold a PNG data URL within the existing 24 KiB document limit. The contract checks identity, name and document size. The client checks the standard, addresses, approval and PNG dimensions. The registry never executes the collection or verifies its provenance. Review the exact contract and issuer independently.

From the repository root, generate unsigned initial submissions for the current registry owner. Replace `--station` with one or more collection addresses to check individual collections.

```sh
node pledge/registry-collections.mjs terra2 --station > terra-collections.json
node pledge/registry-collections.mjs pledge-2 --station > pledge-collections.json
```

The command pins the chain and registry, checks listing history, then reads contract info, supply and a token page. It skips existing subjects. Each draft includes the readable profile and a single `msg` for the selected registry. Counts are a snapshot for review and are never stored in the listing. No transaction is signed or broadcast. Regenerate before publication. Follow the normal submission and moderation process for updates.

The [Station directory](https://assets.terra.money/cw721/contracts.json) provided the candidate addresses. On Terra block 24,277,153 and Pledge-2 block 24,273,701, 12 of the 14 mainnet candidates answered the collection and sample token queries on both networks. This checks compatibility only.

Wallet clients derive the NFT view from `bank.v1` after validating the live menu. Publishing a sixth tab would require a new manifest contract and compatible clients. No new query opcode, registry migration, signing permission or change to asset listings is required for this view.
