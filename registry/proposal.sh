#!/bin/sh
# Generate an unsigned governance proposal after independently checking the code ID.
set -eu
if [ "$#" -ne 6 ]; then
  echo "Usage: $0 ARTIFACT_DIR CODE_ID INIT_JSON CHAIN_ID PROPOSER DEPOSIT" >&2
  exit 2
fi
dir=$1
code_id=$2
init=$(jq -ce 'select(type == "object" and (.owner | type == "string") and (.tabs | type == "array"))' "$3")
chain_id=$4
proposer=$5
deposit=$6

plan="$dir/address.json"
gov=terra10d07y265gmmuvt4z0w9aw880jnsr700juxf95n
salt=$(printf %s pledge.registry.v1 | od -An -tx1 | tr -d ' \n')
checksum=$(shasum -a 256 "$dir/pledge_portfolio_registry.wasm" | awk '{print $1}')
address=$(terrad query wasm build-address "$checksum" "$gov" "$salt")
jq -e --arg gov "$gov" --arg salt "$salt" --arg hash "$checksum" --arg address "$address" '
  .creator == $gov and .salt_hex == $salt and .fix_msg == false and
  .wasm_sha256 == $hash and .predicted_address == $address
' "$plan" >/dev/null || { echo "Deployment plan mismatch" >&2; exit 1; }

terrad tx wasm submit-proposal instantiate-contract-2 "$code_id" "$init" "$salt" \
  --authority "$gov" --admin "$gov" --fix-msg=false --label pledge.registry.v1 \
  --title "Instantiate the Pledge registry on $chain_id" \
  --summary "Create the registry at $address using code $code_id (SHA-256 $checksum)." \
  --chain-id "$chain_id" --from "$proposer" --deposit "$deposit" \
  --generate-only --output json
