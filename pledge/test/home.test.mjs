import assert from "node:assert/strict"
import { test } from "node:test"
import { registry } from "../registry-pin.ts"
import { parseTabs } from "../walletTabs.ts"
import { balances } from "../registry-relay.ts"
import { defaults, spendable, formatAmount, profile } from "../balances.ts"
import {
  QuerySpendableBalancesRequest,
  QuerySpendableBalancesResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"

test("Pledge-2 menu preserves contract order and validates module and action pairs", () => {
  const menu = {
    version: 1,
    chain_id: registry.id,
    lane: "pledge-2",
    revision: 4,
    tabs: [{ query: "gov.v1" }, { query: "bank.v1", action: null }],
  }
  assert.deepEqual(parseTabs(menu), { revision: 4, tabs: ["gov.v1", "bank.v1"] })
  for (const change of [
    { revision: 0 },
    { lane: "pledge-3" },
    { chain_id: "phoenix-1" },
    { tabs: [] },
    { tabs: [menu.tabs[0], menu.tabs[0]] },
    { tabs: [{ query: "unknown" }] },
    { tabs: [{ query: "gov.v1", action: "deposit.v1" }] },
  ])
    assert.throws(() => parseTabs({ ...menu, ...change }))
})

test("Cosmos Directory custom profiles have distinct non-EVM fields and no arbitrary endpoint", async () => {
  const valid = {
    id: "osmosis-1",
    name: "Osmosis",
    slug: "osmosis",
    prefix: "osmo",
    coin: 118,
    denom: "uosmo",
    symbol: "OSMO",
    decimals: 6,
  }
  assert.equal(profile(valid).network.prefix, "osmo")
  for (const change of [
    { slug: "terra2" },
    { id: registry.id },
    { slug: "https://example.org" },
    { slug: "../other" },
    { coin: 60 },
    { decimals: 31 },
  ])
    assert.throws(() => profile({ ...valid, ...change }))
  await assert.rejects(balances("terra2", "/"))
  await assert.rejects(balances("terra2", "/tx?hash=0x" + "A".repeat(64)))
})

test("spendable balances page at one height and preserve integer precision", async () => {
  const coin = "9007199254740993000001"
  assert.equal(formatAmount(coin, 6), "9007199254740993.000001")
  assert.equal(formatAmount("100000", 6), "0.1")
  assert.equal(formatAmount("0", 6), "0")
  assert.throws(() => formatAmount("2e3", 6))
  const chain = defaults[1]
  let pages = 0
  const status = {
    node_info: { network: chain.network.id },
    sync_info: {
      latest_block_time: new Date().toISOString(),
      latest_block_height: "42",
      catching_up: false,
    },
  }
  const read = async (path) => {
    if (path === "/status") return status
    const args = new URL(path, "https://example.org").searchParams
    assert.equal(args.get("height"), "42")
    const req = QuerySpendableBalancesRequest.decode(
      Buffer.from(args.get("data").slice(2), "hex"),
    )
    assert.equal(req.address, "synthetic")
    assert.equal(req.pagination.key.length, pages++)
    return {
      response: {
        height: "42",
        code: 0,
        value: Buffer.from(
          QuerySpendableBalancesResponse.encode({
            balances: [{ denom: pages === 1 ? "uluna" : "uabc", amount: coin }],
            pagination: {
              nextKey: pages === 1 ? Uint8Array.of(1) : new Uint8Array(),
              total: 0n,
            },
          }).finish(),
        ).toString("base64"),
      },
    }
  }
  const signal = new AbortController().signal
  const result = await spendable(chain, "synthetic", signal, read)
  assert.equal(result.main, "9007199254740993.000001")
  assert.equal(result.coins.get("uabc"), coin)
  await assert.rejects(spendable(defaults[0], "synthetic", signal, read), /chain ID/)
  await assert.rejects(
    spendable(chain, "synthetic", signal, async (path) =>
      path === "/status" ? status : { response: { code: 0, height: "43" } },
    ),
    /block/,
  )
})
