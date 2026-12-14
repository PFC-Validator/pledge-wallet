#!/bin/sh
set -eu
cd "$(dirname "$0")"
image='cosmwasm/optimizer:0.16.1@sha256:b9c92b2900b7ebaab3499203615c1b8589592bc557355ed3432e48851ffde69e'
wasm=pledge_portfolio_registry.wasm

# Build only from the contract sources. Keep host target files out of Docker.
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp Cargo.toml Cargo.lock "$stage/"
cp -R src "$stage/"
mkdir "$stage/artifacts"
docker run --rm --platform linux/amd64 -v "$stage:/code" "$image"
cmp Cargo.lock "$stage/Cargo.lock"
(cd "$stage/artifacts" && shasum -a 256 -c checksums.txt)
cargo run --locked --quiet --example address -- "$stage/artifacts/$wasm" > "$stage/address.json"
mkdir -p artifacts
cp "$stage/artifacts/$wasm" "$stage/artifacts/checksums.txt" "$stage/address.json" artifacts/
cat artifacts/address.json
