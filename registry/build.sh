#!/bin/sh
set -eu
cd "$(dirname "$0")"
export RUSTFLAGS="-C target-feature=-reference-types,-multivalue,-bulk-memory -C link-arg=--compress-relocations"
cargo +1.85.0 build --release --locked --target wasm32-unknown-unknown
cosmwasm-check target/wasm32-unknown-unknown/release/pledge_portfolio_registry.wasm
