# Wallet, Explorer and chain metadata registry

This CosmWasm contract has one owner and three independently versioned sets of data. Use a smart query over CometBFT RPC to read them. The contract accepts no funds, sends no messages and holds no wallet keys. Client integration and deployment are separate steps.

| Query | Initial revision | Write message | Purpose |
| --- | --- | --- | --- |
| `{"wallet":{}}` | 1 | `publish` | Ordered wallet tabs and optional actions |
| `{"explorer":{}}` | 1 | `publish_explorer` | Ordered local Explorer modules |
| `{"directory":{}}` | 0 | `publish_metadata` | Home chain, registered names, shared metadata revision and memo-key availability |
| `{"config":{}}` | — | Ownership operations below | Current `owner` and pending `new_owner` |

Each publication must include its own current `expected_revision`. The owner or the chain's privileged sudo entry point can publish. Each change increments only the corresponding revision. Acceptance of a new owner advances all three revisions to invalidate outstanding drafts.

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
| Publish a menu or metadata | Current owner through execute, or chain authority through sudo | Same revision checks and record validation on both paths |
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
