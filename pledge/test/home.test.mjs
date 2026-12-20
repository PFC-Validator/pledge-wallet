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

import { countdown, forumTopic } from "../governance.ts"
import { estimate, outcome } from "../governanceDetails.ts"
import { QueryParamsResponse } from "cosmjs-types/cosmos/gov/v1/query"
import { QueryPoolResponse } from "cosmjs-types/cosmos/staking/v1beta1/query"

test("governance uses exact quorum, strict veto and non-abstaining Yes thresholds", async () => {
  const counts = (y, n, a, v) =>
    tallyRows({
      yesCount: String(y),
      noCount: String(n),
      abstainCount: String(a),
      noWithVetoCount: String(v),
    })
  const rules = { threshold: "0.5", quorum: "0.4", vetoThreshold: "0.33" }
  const result = (...values) => estimate(counts(...values), "100", rules).label
  assert.equal(result(39, 0, 0, 0), "Quorum not met")
  assert.equal(result(20, 20, 0, 0), "Not passing")
  assert.equal(result(19, 1, 20, 0), "Passing")
  assert.equal(result(0, 0, 50, 0), "No deciding votes")
  assert.equal(result(66, 0, 0, 34), "Veto threshold exceeded")
  assert.equal(result(67, 0, 0, 33), "Passing")
  assert.equal(
    estimate(
      counts("500000000000000001", "499999999999999999", 0, 0),
      "1000000000000000000",
      rules,
    ).label,
    "Passing",
  )
  assert.throws(() => estimate(counts(1, 0, 0, 0), "0", rules))
  assert.throws(() => estimate(counts(1, 0, 0, 0), "10", { ...rules, quorum: "0.2e0" }))
  const session = {
    transport: {
      request: async (_, method) =>
        method === "Pool"
          ? QueryPoolResponse.encode(
              QueryPoolResponse.fromPartial({ pool: { bondedTokens: "100" } }),
            ).finish()
          : QueryParamsResponse.encode(
              QueryParamsResponse.fromPartial({
                params: { ...rules, expeditedThreshold: "0.667" },
              }),
            ).finish(),
    },
  }
  const p = { tally: counts(60, 40, 0, 0), session }
  assert.equal((await outcome(p)).label, "Passing")
  assert.equal((await outcome({ ...p, expedited: true })).label, "Not passing")
})

test("countdown and forum topics handle expiry, metadata, markdown and untrusted links", () => {
  assert.equal(countdown(90000), "1d 1h left")
  assert.equal(countdown(3600), "1h 0m left")
  assert.equal(countdown(59), "59s left")
  assert.equal(countdown(0), "Voting ended")
  const url = "https://forum.phoenix.money/t/title/42"
  assert.equal(forumTopic(JSON.stringify({ forum: url }), ""), url)
  assert.equal(forumTopic("ipfs://example", "[Discussion](" + url + ")"), url)
  for (const link of [
    "https://forum.phoenix.money.evil.invalid/t/42",
    "http://forum.phoenix.money/t/42",
    "https://forum.phoenix.money@evil.invalid/t/42",
    url + "?redirect=x",
    "javascript:alert(1)",
  ])
    assert.equal(forumTopic(link, link), undefined)
})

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
    { revision: 0x100000000 },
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
    id: "juno-1",
    name: "Juno",
    slug: "juno",
    prefix: "juno",
    coin: 118,
    denom: "ujuno",
    symbol: "JUNO",
    decimals: 6,
  }
  assert.equal(profile(valid).network.prefix, "juno")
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

test("retry a malformed success response from a new head and discard previous pages", async () => {
  const signal = new AbortController().signal
  let head = 40,
    requests = 0
  const result = await spendable(defaults[1], "synthetic", signal, async (path) => {
    if (path === "/status")
      return {
        node_info: { network: "phoenix-1" },
        sync_info: {
          latest_block_height: String(++head),
          latest_block_time: new Date().toISOString(),
          catching_up: false,
        },
      }
    requests++
    const q = new URL(path, "https://example.org").searchParams
    assert.equal(q.get("height"), String(head))
    const req = QuerySpendableBalancesRequest.decode(
      Buffer.from(q.get("data").slice(2), "hex"),
    )
    assert.equal(req.pagination.key.length, requests === 2 ? 1 : 0)
    // The node returned this 32-byte value with ABCI code 0 for an empty account.
    const raw =
      requests === 2
        ? Buffer.from(
            "61e138b3f6ee80d8e46e3d669979bcedfead98dc46da8535308d0ac9b6a8659c",
            "hex",
          )
        : QuerySpendableBalancesResponse.encode({
            balances: [{ denom: "uluna", amount: head === 41 ? "10" : "2300000" }],
            pagination: {
              nextKey: head === 41 ? Uint8Array.of(1) : new Uint8Array(),
              total: 0n,
            },
          }).finish()
    return {
      response: {
        height: String(head),
        code: 0,
        value: Buffer.from(raw).toString("base64"),
      },
    }
  })
  assert.equal(requests, 3)
  assert.equal(result.height, "42")
  assert.equal(result.main, "2.3")
})

test("missing or unrecognized bytes never mean zero and retries are bounded", async () => {
  let queries = 0
  const call = async (path) => {
    if (path === "/status")
      return {
        node_info: { network: "phoenix-1" },
        sync_info: {
          latest_block_height: "47",
          latest_block_time: new Date().toISOString(),
          catching_up: false,
        },
      }
    queries++
    return { response: { height: "47", code: 0, value: queries === 1 ? null : "GAE=" } }
  }
  await assert.rejects(
    spendable(defaults[1], "synthetic", new AbortController().signal, call),
    /invalid balance page/,
  )
  assert.equal(queries, 3)
})

test("abort prevents a retry and rate limits do not trigger extra requests", async () => {
  const abort = new AbortController()
  const { relayFailure } = await import("../balances.ts")
  let calls = 0
  await assert.rejects(
    spendable(defaults[0], "synthetic", abort.signal, async () => {
      calls++
      throw relayFailure("limited")
    }),
    /rate limit/,
  )
  assert.equal(calls, 1)
  await assert.rejects(
    spendable(defaults[0], "synthetic", abort.signal, async () => {
      calls++
      abort.abort()
      throw relayFailure("network")
    }),
    { name: "AbortError" },
  )
  assert.equal(calls, 2)
})

import {
  savedPools,
  defaultPair,
  defaultTarget,
  isDeprecated,
  routes,
  readMarket,
  minimum,
  route,
  units,
  unavailable,
  quoteSwap,
} from "../astroport.ts"
import { swapRelay } from "../registry-relay.ts"
test("Astroport amounts preserve six decimal places and a positive, rounded-up minimum", () => {
  assert.equal(units("9007199254740993.000001"), 9007199254740993000001n)
  assert.equal(units("0.000001"), 1n)
  for (const invalid of [
    "0",
    "-1",
    "+1",
    ".",
    "0.0000009",
    "1e8",
    "1.01 ",
    "9".repeat(33),
  ])
    assert.throws(() => units(invalid))
  assert.equal(minimum(1n, 100), 1n)
  assert.equal(minimum(10000n, 10), 9990n)
  assert.equal(minimum(40001n, 50), 39801n)
  for (const bps of [0, 150, 10000, NaN]) assert.throws(() => minimum(40000n, bps))
  assert.throws(() => minimum(0n, 50))
})
test("Astroport follows factory pages and exact bank denominations", async () => {
  const inj = "ibc/E8481AD838C31D4FC12A504B10F9B4E2F830F8818D2735C2FFC707579B5FA60B"
  const known = new Map([
    [inj, { symbol: "USDC.inj", decimals: 6 }],
    ["utest", { symbol: "TEST", decimals: 18 }],
  ])
  const signal = new AbortController().signal
  const pair = (a, b) => ({
    asset_infos: [a, b].map((denom) => ({ native_token: { denom } })),
  })
  const pages = [
    [pair("uluna", inj)],
    [
      pair("uluna", "utest"),
      pair("uluna", "unlisted"),
      {
        asset_infos: [
          { token: { contract_addr: "cw20" } },
          { native_token: { denom: inj } },
        ],
      },
    ],
    [],
  ]
  let last,
    retried = false
  const market = await readMarket(
    "terra2",
    1n,
    async ({ pairs }) => {
      assert.deepEqual(pairs.start_after, last)
      if (last && pages.length === 2 && !retried) {
        retried = true
        throw Error("Unreadable response")
      }
      if (pages.length === 2) assert.equal(pairs.limit, 20)
      const rows = pages.shift()
      last = rows.at(-1)?.asset_infos
      return JSON.stringify({ pairs: rows })
    },
    known,
    signal,
  )
  assert.equal(market.assets.size, 3)
  assert.equal(
    route(market, "uluna", inj).operations[0].astro_swap.ask_asset_info.native_token
      .denom,
    inj,
  )
  assert.deepEqual(
    route(market, "utest", inj).path.map((a) => a.symbol),
    ["TEST", "LUNA", "USDC.inj"],
  )
  assert.equal(units("0.000000000000000001", 18), 1n)
  assert.throws(() => units("1.1", 0))
  for (const target of ["unlisted", "uluna", "USDC.inj"])
    assert.throws(() => route(market, "uluna", target))
  await assert.rejects(
    readMarket(
      "terra2",
      1n,
      async () => JSON.stringify({ pairs: [pair("uluna", inj)] }),
      known,
      signal,
    ),
    /cursor/,
  )
  assert.ok(unavailable("terra2", { address: "terra1", algo: "ml_dsa_65" }))
  assert.ok(unavailable("terra2", { address: "cosmos1", hub: true, algo: "secp256k1" }))
  await assert.rejects(quoteSwap(market, inj, "uluna", "1", 50, AbortSignal.abort()))
  await assert.rejects(swapRelay("other", "/status"))
  await assert.rejects(swapRelay("terra2", "/status", "payload"))
  await assert.rejects(swapRelay("terra2", "/broadcast_tx_commit"))
  await assert.rejects(swapRelay("pledge-2", "/", ""))
})

import { ballot, tallyRows, historicalVote, validId } from "../governance.ts"
test("Governance uses voting power including abstain, even beyond safe integers", () => {
  const power = "9007199254740993123456"
  assert.deepEqual(
    tallyRows({
      yesCount: power,
      noCount: power,
      abstainCount: power,
      noWithVetoCount: power,
    }).map((r) => [r.choice, r.power, r.percent]),
    ["Yes", "No", "Abstain", "No with veto"].map((c) => [
      c,
      "9007199254740993.123456",
      25,
    ]),
  )
  assert.deepEqual(
    tallyRows({
      yesCount: "0",
      noCount: "0",
      abstainCount: "0",
      noWithVetoCount: "0",
    }).map((r) => r.percent),
    [0, 0, 0, 0],
  )
  assert.throws(() =>
    tallyRows({
      yesCount: "-1",
      noCount: "0",
      abstainCount: "0",
      noWithVetoCount: "0",
    }),
  )
  assert.ok(validId("18446744073709551615"))
  for (const id of ["0", "01", "-1", "18446744073709551616", "1.0"])
    assert.equal(validId(id), false)
})
test("Personal votes require complete weights and matching indexed events", () => {
  const v = (option, weight = "1.000000000000000000") => ({ option, weight })
  assert.equal(ballot([v(3)]), "No")
  assert.equal(ballot([v(1, "0.875"), v(4, "0.125")]), "Yes 87.5% · No with veto 12.5%")
  for (const options of [
    [],
    [v(0)],
    [v(1, "0.3")],
    [v(2, "0.5"), v(2, "0.5")],
    [v(2, "0"), v(4)],
  ])
    assert.throws(() => ballot(options))
  const event = (id, voter, option) => ({
    type: "proposal_vote",
    attributes: [
      { key: "voter", value: voter },
      { key: "proposal_id", value: id },
      { key: "option", value: JSON.stringify([v(option)]) },
    ],
  })
  const events = [
    event("5", "a", 1),
    event("5", "a", 2),
    event("5", "b", 4),
    event("6", "a", 3),
  ]
  const txs = [
    { height: "7", tx_result: { code: 0, events: [event("5", "a", 3)] } },
    { height: "6", tx_result: { code: 1, events: [event("5", "a", 4)] } },
    { height: "5", tx_result: { code: 0, events } },
  ]
  assert.equal(historicalVote({ txs }, "5", "a", 6n), "Abstain")
  assert.equal(historicalVote({ txs }, "5", "c", 6n), undefined)
})

import { bankDirectory, bankMetadata } from "../bankMetadata.ts"
import { logos } from "../bankLogos.ts"

const assetBase = "ibc/" + "D".repeat(64)
const fixture = {
  trust: "verified",
  approval: { publisher: "publisher", revision: 3, verified_by: "maintainer" },
  entry: {
    subject: { chain_name: "terra2", kind: "asset", id: assetBase },
    publisher: "publisher",
    revision: 3,
    document: Buffer.from(
      JSON.stringify({
        name: "Test dollar",
        symbol: "DOLLAR",
        base: assetBase,
        display: "display",
        denom_units: [
          { denom: assetBase, exponent: 0 },
          { denom: "display", exponent: 18 },
        ],
        logo_URIs: {
          png: "https://raw.githubusercontent.com/cosmos/chain-registry/master/_non-cosmos/ethereum/images/usdc.png",
        },
      }),
    ).toString("base64"),
  },
}
test("Bank resolves verified metadata across empty pages without querying personal holdings", async () => {
  const calls = []
  const query = async (q) => {
    calls.push(q)
    return JSON.stringify(
      calls.length === 1
        ? { listings: [], next: "YQ==" }
        : { listings: [fixture], next: null },
    )
  }
  const directory = await bankDirectory(
    { query },
    "terra2",
    new AbortController().signal,
  )
  assert.equal(calls.length, 2)
  for (const [index, request] of calls.entries())
    assert.deepEqual(request, {
      listings: {
        chain_name: "terra2",
        kind: "asset",
        limit: 30,
        trust_all: false,
        start_after: index ? "YQ==" : undefined,
      },
    })
  const coin = bankMetadata(defaults[1], assetBase, [], directory)
  assert.equal(coin.name, "Test dollar")
  assert.equal(coin.symbol, "DOLLAR")
  assert.equal(coin.source, "Registry")
  assert.equal(
    formatAmount("1000000000000000001", coin.decimals),
    "1.000000000000000001",
  )
  assert.equal(logos[coin.icon][0], "_non-cosmos/ethereum/images/usdc.png")
  const local = {
    chain: "phoenix-1",
    denom: assetBase,
    name: "My dollar",
    symbol: "MINE",
    decimals: 4,
  }
  const override = bankMetadata(defaults[1], assetBase, [local], directory)
  assert.equal(override.symbol, "MINE")
  assert.equal(override.decimals, 4)
  assert.equal(override.icon, coin.icon)
  assert.equal(bankMetadata(defaults[0], assetBase, [local]), undefined)
  assert.equal(bankMetadata(defaults[1], "uother", [local], directory), undefined)
})
test("Bank drops basic, stale and wrong-chain rows, and rejects repeated cursors", async () => {
  const load = async (listings, next = null) =>
    bankDirectory(
      { query: async () => JSON.stringify({ listings, next }) },
      "terra2",
      new AbortController().signal,
    )
  const basic = { ...fixture, trust: "basic", approval: null }
  const stale = { ...fixture, approval: { ...fixture.approval, revision: 2 } }
  const other = {
    ...fixture,
    entry: {
      ...fixture.entry,
      subject: { ...fixture.entry.subject, chain_name: "pledge-2" },
    },
  }
  assert.equal((await load([basic, stale, other, null])).size, 0)
  await assert.rejects(load([fixture, fixture]), /Duplicate/)
  await assert.rejects(load([], "YQ=="), /Repeated/)
  const withImage = async (sha256) => {
    const image = { uri: "ipfs://example", sha256 }
    const rows = await load([{ ...fixture, entry: { ...fixture.entry, image } }])
    return bankMetadata(defaults[1], assetBase, [], rows)
  }
  assert.equal((await withImage(logos[0][1])).icon, 0)
  assert.equal((await withImage("0".repeat(64))).icon, -1)
})

import { directoryProfiles, directorySlug } from "../chainDirectory.ts"
test("Directory prefills only supported live networks, ignoring RPC URLs and duplicate profiles", () => {
  const row = {
    chain_name: "juno",
    chain_id: "juno-1",
    pretty_name: "Juno",
    bech32_prefix: "juno",
    slip44: 118,
    denom: "ujuno",
    decimals: 6,
    symbol: "JUNO",
    network_type: "mainnet",
    status: "live",
    proxy_status: { rpc: true },
    rpc: "https://example.org",
  }
  const [profile] = directoryProfiles([null, row])
  assert.deepEqual(profile, {
    name: "Juno",
    id: "juno-1",
    slug: "juno",
    prefix: "juno",
    coin: 118,
    denom: "ujuno",
    symbol: "JUNO",
    decimals: 6,
  })
  assert.deepEqual(
    directoryProfiles([
      row,
      row,
      { ...row, chain_name: "alternate" },
      { ...row, chain_id: "other-1" },
    ]),
    [profile],
  )
  for (const change of [
    { evm: true },
    { slip44: 60 },
    { network_type: "testnet" },
    { status: "killed" },
    { proxy_status: { rpc: false } },
    { chain_id: "phoenix-1" },
    { decimals: 99 },
  ])
    assert.deepEqual(directoryProfiles([{ ...row, ...change }]), [])
})

test("Automatic directory lookup uses only unambiguous live chain IDs", async (t) => {
  const original = globalThis.chrome
  t.after(() => {
    if (original) globalThis.chrome = original
    else delete globalThis.chrome
  })
  const row = {
    chain_name: "sample-directory",
    chain_id: "sample-7",
    pretty_name: "Sample",
    bech32_prefix: "sample",
    slip44: 118,
    denom: "usample",
    decimals: 6,
    symbol: "SAMPLE",
    network_type: "mainnet",
    status: "live",
    proxy_status: { rpc: true },
  }
  let result = [row]
  globalThis.chrome = { runtime: { sendMessage: async () => ({ result }) } }
  assert.equal(await directorySlug("sample-7"), "sample-directory")
  assert.equal(await directorySlug("sample-8"), "")
  for (const rows of [
    null,
    [],
    [{ ...row, status: "killed" }],
    [{ ...row, chain_name: "https://untrusted.invalid" }],
    [row, { ...row, chain_name: "other" }],
    [row, { ...row, chain_id: "other-1" }],
  ]) {
    result = rows
    assert.equal(await directorySlug("sample-7"), "")
  }
  globalThis.chrome.runtime.sendMessage = async () => {
    throw Error("offline")
  }
  assert.equal(await directorySlug("sample-7"), "")
})

test("Astroport pool cache is bounded by chain, factory, age and valid public pairs", () => {
  const at = Date.now()
  const row = {
    chain: "terra2",
    factory: "terra14x9fr055x5hvr48hzy2t4q7kvjvfttsvxusa4xsdcy702mnzsvuqprer8r",
    height: "100",
    at,
    edges: [["uluna", "utest"]],
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  try {
    let raw = JSON.stringify(row)
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: () => raw },
    })
    assert.deepEqual(savedPools("terra2", at + 604799999), row)
    assert.equal(savedPools("terra2", at + 604800000), undefined)
    assert.equal(savedPools("pledge-2", at), undefined)
    assert.equal(savedPools("terra2", at - 1), undefined)
    for (const change of [
      { factory: "other" },
      { edges: [] },
      { edges: [["foo", "foo"]] },
      { edges: [["a b", "uluna"]] },
      { height: "0" },
      { at: "yesterday" },
    ]) {
      raw = JSON.stringify({ ...row, ...change })
      assert.equal(savedPools("terra2", at), undefined)
    }
    raw = "broken"
    assert.equal(savedPools("terra2"), undefined)
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous)
    else delete globalThis.localStorage
  }
})

import { directoryReader } from "../publicRegistry.ts"
test("The directory binds the selected name to its chain ID and never defaults to home", async () => {
  const sent = []
  const read = directoryReader(async (query) => {
    sent.push(query)
    return JSON.stringify(
      query.directory
        ? { home: "pledge-2", chains: ["pledge-2", "terra2"], revision: 7 }
        : query.chain
          ? { chain_name: "terra2", chain_id: "phoenix-1" }
          : { chain_name: "terra2", revision: 7, assets: 63 },
    )
  })
  assert.equal(await read("osmosis", "osmosis-1"), null)
  assert.equal(sent.length, 1)
  const [a, b] = await Promise.all([
    read("terra2", "phoenix-1"),
    read("terra2", "phoenix-1"),
  ])
  assert.equal(a.assets, 63)
  assert.equal(a, b)
  await assert.rejects(read("terra2", registry.id))
  assert.deepEqual(sent, [
    { directory: {} },
    { chain: { chain_name: "terra2" } },
    { metadata: { chain_name: "terra2" } },
  ])
})

test("Terra accepts only its own menu and directory", async () => {
  const data = {
    version: 1,
    revision: 2,
    lane: "phoenix-1",
    chain_id: "phoenix-1",
    tabs: [{ query: "gov.v1" }],
  }
  assert.deepEqual(parseTabs(data, "terra2").tabs, ["gov.v1"])
  assert.throws(() => parseTabs(data, "pledge-2"))
  assert.throws(() =>
    parseTabs({ ...data, lane: "pledge-2", chain_id: registry.id }, "terra2"),
  )
  const wrong = directoryReader(
    async () =>
      JSON.stringify({ home: "pledge-2", chains: ["pledge-2", "terra2"], revision: 8 }),
    "terra2",
  )
  await assert.rejects(wrong("terra2", "phoenix-1"))
})

import { denoms } from "../bankAssets.ts"

import { checkedContacts } from "../savedAddresses.ts"
import { breakdown } from "../balances.ts"
import { bech32 } from "bech32"

test("watched wallets use one block, exact amounts and asset-specific shares", async () => {
  const calls = []
  const read = async (path) => {
    if (path === "/status")
      return {
        node_info: { network: "phoenix-1" },
        sync_info: {
          latest_block_time: new Date().toISOString(),
          latest_block_height: "54",
          catching_up: false,
        },
      }
    const q = new URL(path, "https://test.invalid").searchParams
    assert.equal(q.get("height"), "54")
    const { address } = QuerySpendableBalancesRequest.decode(
      Buffer.from(q.get("data").slice(2), "hex"),
    )
    calls.push(address)
    const balances =
      address === "a"
        ? [{ denom: "uluna", amount: "3000000" }]
        : [
            { denom: "uluna", amount: "1000000" },
            { denom: "uabc", amount: "9007199254740993" },
          ]
    return {
      response: {
        height: "54",
        code: 0,
        value: Buffer.from(
          QuerySpendableBalancesResponse.encode({ balances }).finish(),
        ).toString("base64"),
      },
    }
  }
  const view = await spendable(defaults[1], "a", new AbortController().signal, read, [
    "b",
  ])
  assert.deepEqual(calls, ["a", "b"])
  assert.equal(view.main, "3")
  assert.deepEqual(breakdown(view.holdings, "uluna", 6), {
    total: "4",
    rows: [
      { amount: "3", share: "75%" },
      { amount: "1", share: "25%" },
    ],
  })
  assert.equal(breakdown(view.holdings, "uabc", 0).total, "9007199254740993")
  assert.equal(breakdown(view.holdings, "uabc", 0).rows[1].share, "100%")
  assert.equal(breakdown(view.holdings, "unil", 0).rows[0].share, "—")
  await assert.rejects(
    spendable(defaults[1], "a", new AbortController().signal, read, ["a"]),
  )
})

test("contact permissions are separate and bound to the network and owner", () => {
  const address = (prefix, n) =>
    bech32.encode(prefix, bech32.toWords(new Uint8Array(20).fill(n)))
  const signer = { address: address("terra", 1), algo: "secp256k1" }
  const a = {
    name: "Read",
    address: address("terra", 2),
    slug: "terra2",
    watch: true,
    receive: false,
  }
  const b = { ...a, slug: "pledge-2", watch: false, receive: true }
  assert.deepEqual(checkedContacts(signer, [a, b]), [a, b])
  for (const change of [
    { watch: false },
    { address: signer.address },
    { address: address("cosmos", 3) },
    { receive: "true" },
    { slug: "unknown" },
    { name: "a\u202eb" },
  ])
    assert.throws(() => checkedContacts(signer, [{ ...a, ...change }]))
  assert.throws(() => checkedContacts(signer, [a, a]))
})

test("Astroport features direct pairs only, keeps explicit exits and avoids deprecated hops", async () => {
  const { LUNA: luna, WBTC: btc, "USDC.inj": inj, "USDC.n": old, ASTRO: astro } = denoms
  const signal = new AbortController().signal
  const edges = [
    [old, luna],
    [old, astro],
    [btc, luna],
    [luna, inj],
    [inj, astro],
  ]
  const market = (pairs = edges, directory = new Map()) =>
    readMarket(
      "terra2",
      1n,
      async ({ pairs: q }) =>
        JSON.stringify({
          pairs: q.start_after
            ? []
            : pairs.map((p) => ({
                asset_infos: p.map((denom) => ({ native_token: { denom } })),
              })),
        }),
      directory,
      signal,
    )
  const m = await market()
  assert.deepEqual(m.featured, [
    [luna, inj],
    [luna, btc],
  ])
  assert.deepEqual(defaultPair(m), [luna, inj])
  assert.equal(defaultTarget(m, btc), luna)
  assert.equal(m.assets.get(btc).decimals, 8)
  assert.equal(bankMetadata(defaults[1], btc, []).decimals, 8)
  assert.equal(units("0.00000001", m.assets.get(btc).decimals), 1n)
  assert.deepEqual(routes(m, old).get(luna), [old, luna])
  assert.deepEqual(routes(m, luna).get(astro), [luna, inj, astro])
  assert.equal(routes(m, btc).has(old), false)
  assert.deepEqual(defaultPair(await market([[old, luna]])), [luna, ""])
  assert.deepEqual(
    defaultPair(
      await market([
        [luna, btc],
        [old, luna],
      ]),
    ),
    [luna, btc],
  )

  const curated = async (policy, trust = "verified", chain = "terra2") => {
    const listing = structuredClone(fixture)
    listing.entry.subject.id = luna
    listing.entry.document = Buffer.from(
      JSON.stringify({
        base: luna,
        display: "luna",
        symbol: "LUNA",
        name: "Luna",
        denom_units: [
          { denom: luna, exponent: 0 },
          { denom: "luna", exponent: 6 },
        ],
        pledge_wallet: { astroport_v1: policy },
      }),
    ).toString("base64")
    listing.trust = trust
    if (trust === "basic") listing.approval = null
    const directory = await bankDirectory(
      { query: async () => JSON.stringify({ listings: [listing], next: null }) },
      chain,
      signal,
    )
    return market(edges, directory)
  }
  const policy = {
    featured: [
      [luna, old],
      [luna, astro],
      [luna, inj],
      [luna, btc],
      [btc, luna],
    ],
    deprecated: [[inj, luna]],
  }
  const revised = await curated(policy)
  assert.deepEqual(revised.featured, [[luna, btc]])
  assert.equal(isDeprecated(revised, luna, inj), true)
  assert.equal(isDeprecated(revised, inj, luna), true)
  assert.equal(routes(revised, luna).has(astro), false)
  assert.equal(routes(revised, astro).has(luna), false)
  assert.deepEqual(routes(revised, luna).get(inj), [luna, inj])
  assert.deepEqual((await curated(policy, "basic")).featured, m.featured)
  assert.deepEqual((await curated(policy, "verified", "pledge-2")).featured, m.featured)
  assert.deepEqual(
    (await curated({ ...policy, featured: [[luna, {}]] })).featured,
    m.featured,
  )
  assert.deepEqual(
    (await curated({ ...policy, featured: Array(9).fill([luna, btc]) })).featured,
    m.featured,
  )
  assert.deepEqual((await curated({ featured: [], deprecated: [] })).featured, [])
})

import {
  policyFor,
  policyKey,
  remembers,
  savePolicy,
  sessionOnly,
} from "../accountPreferences.ts"
import { networkFor, suggestion, suggestionInfo } from "../networks.ts"

test("remembered permissions match account, HTTPS origin and network details", () => {
  const saved = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
    },
  })
  try {
    const account = { address: "first" }
    const origin = "https://site.invalid"
    const terra = networkFor("phoenix-1")
    const row = { origin, chainId: terra.id }
    assert.deepEqual(policyFor(account), { mode: "hot", remembered: [] })
    for (const mode of ["session", "cold"]) {
      savePolicy(account, { mode, remembered: [row] })
      assert.deepEqual(policyFor(account), { mode, remembered: [] })
    }
    const network = suggestion("sample-7", {
      ...suggestionInfo(networkFor("cosmoshub-4")),
      chainId: "sample-7",
      chainName: "Example",
    })
    const custom = { origin, chainId: network.id, network }
    savePolicy(account, { mode: "hot", remembered: [row, custom] })
    const policy = policyFor(account)
    assert.ok(remembers(policy, origin, terra))
    assert.ok(remembers(policy, origin, network))
    assert.ok(!remembers(policyFor({ address: "other" }), origin, terra))
    assert.ok(!remembers(policy, origin, networkFor("cosmoshub-4")))
    for (const site of [
      "https://sub.site.invalid",
      origin + ":8443",
      "http://site.invalid",
    ])
      assert.ok(!remembers(policy, site, terra))
    for (const change of [{ coin: 330 }, { prefix: "other" }, { denom: "other" }])
      assert.ok(!remembers(policy, origin, { ...network, ...change }))
    const verona = networkFor("xion-mainnet-1")
    for (const old of [{ readOnly: true }, { network: { ...verona, custom: true } }]) {
      savePolicy(account, {
        mode: "hot",
        remembered: [row, { origin, chainId: verona.id, ...old }],
      })
      assert.deepEqual(policyFor(account), { mode: "hot", remembered: [row] })
    }
    for (const invalid of [
      row,
      { ...row, origin: "http://site.invalid" },
      { ...row, origin: origin + "/path" },
      { ...row, chainId: "unknown" },
      { ...custom, network: { ...network, id: "other" } },
    ]) {
      savePolicy(account, { mode: "hot", remembered: [row, invalid] })
      assert.deepEqual(policyFor(account), sessionOnly)
    }
    saved.set(policyKey(account), "{")
    assert.deepEqual(policyFor(account), sessionOnly)
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original)
    else delete globalThis.localStorage
  }
})

import { readFileSync as readAsset } from "node:fs"
import { parsePage as parseAssets } from "../publicRegistry.ts"

test("Only the verified Pledge-2 xLUNA record can supply the pinned inline PNG", () => {
  const doc = JSON.parse(readAsset("../registry/assets/pledge-2/uxluna.json", "utf8"))
  const png = doc.logo_URIs.png
  function record(chain = "pledge-2", trust = "verified", data = doc) {
    const row = {
      trust,
      approval: trust === "verified" ? fixture.approval : null,
      entry: {
        ...fixture.entry,
        subject: { kind: "asset", chain_name: chain, id: data.base },
        document: Buffer.from(JSON.stringify(data)).toString("base64"),
      },
    }
    const parsed = parseAssets(
      JSON.stringify({ listings: [row], next: null }),
      chain,
      true,
    )
    assert.equal(parsed.rows.length, 1)
    return parsed.rows[0]
  }
  const icon = record().inlineIcon
  assert.equal(icon.length, 4624)
  assert.deepEqual(Buffer.from(icon), readAsset("extension/xluna.png"))
  assert.equal(bankMetadata(defaults[0], "uxluna", [])?.xluna, true)
  assert.equal(bankMetadata(defaults[1], "uxluna", []), undefined)
  assert.equal(Buffer.from(icon).toString("base64"), png.split(",")[1])
  assert.equal(record("terra2").inlineIcon, undefined)
  assert.equal(record("pledge-2", "basic").inlineIcon, undefined)
  assert.equal(
    record("pledge-2", "verified", {
      ...doc,
      base: "uother",
      denom_units: [{ denom: "uother", exponent: 0 }, doc.denom_units[1]],
    }).inlineIcon,
    undefined,
  )
  for (const value of [
    png.replace("iVBOR", "iVBOA"),
    png.replace("iVBOR", "?????"),
    png.replace("image/png", "image/svg+xml"),
    png.repeat(2),
  ]) {
    const row = record("pledge-2", "verified", { ...doc, logo_URIs: { png: value } })
    assert.equal(row.inlineIcon, undefined)
    assert.equal(row.symbol, "xLUNA")
  }
})

import {
  chains,
  chainStore,
  saveSuggestedChain,
  repairSavedRoutes,
} from "../chainPreferences.ts"

test("Approved profiles persist once without changing existing balance opt-ins", (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  let saved
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => (key === chainStore ? saved : null),
      setItem: (key, data) => {
        assert.equal(key, chainStore)
        saved = data
      },
    },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original)
    else delete globalThis.localStorage
  })
  const old = {
    slug: "xion",
    id: "xion-mainnet-1",
    prefix: "xion",
    coin: 118,
    denom: "uxion",
    symbol: "XION",
    decimals: 6,
    name: "Xion",
  }
  for (const prefix of ["xion", "other"]) {
    saved = JSON.stringify({
      enabled: ["terra2", "xion"],
      custom: [{ ...old, prefix }],
    })
    const sample = suggestion("sample-7", {
      ...suggestionInfo(networkFor(old.id)),
      chainName: "Sample",
      chainId: "sample-7",
    })
    saveSuggestedChain(sample, "xion")
    assert.equal(chains().profiles.at(-1).unlisted, true)
    saveSuggestedChain(sample, "sample-directory")
    saveSuggestedChain({ ...sample, name: "Replacement" }, "other")
    const { custom, enabled } = JSON.parse(saved)
    assert.deepEqual(enabled, prefix === "xion" ? ["terra2", "xion"] : ["terra2"])
    assert.equal(custom.length, 1)
    assert.equal(custom[0].name, "Sample")
    assert.equal(custom[0].slug, "sample-directory")
    assert.equal(chains().profiles.filter((p) => p.network.id === old.id).length, 1)
    assert.equal(chains().profiles.at(-1).network.id, sample.id)
  }
  saved = "broken"
  assert.throws(() => saveSuggestedChain(networkFor(old.id), "xion"), /Cannot read/)
  assert.equal(saved, "broken")
})

test("One directory read repairs swapped and missing routes without moving consent or overwriting edits", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  const chromeBefore = globalThis.chrome
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original)
    else delete globalThis.localStorage
    if (chromeBefore) globalThis.chrome = chromeBefore
    else delete globalThis.chrome
  })
  const custom = ["two", "one", "", "four", "held", "wrong", "edited"].map(
    (slug, i) => ({
      id: "chain-" + i,
      name: "My chain " + i,
      slug,
      prefix: "test",
      coin: 118,
      denom: "utest",
      symbol: "TEST",
      decimals: 6,
    }),
  )
  let saved = JSON.stringify({ custom, enabled: ["two", "four", "terra2", "held"] })
  let writes = 0,
    reads = 0
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => saved,
      setItem: (key, value) => {
        assert.equal(key, chainStore)
        writes++
        saved = value
      },
    },
  })
  const result = ["one", "two", "three", "four", null, "held", "seven"].map(
    (slug, i) => ({
      chain_id: "chain-" + i,
      chain_name: slug,
      pretty_name: "Test",
      bech32_prefix: "test",
      slip44: 118,
      denom: "utest",
      symbol: "TEST",
      decimals: 6,
      network_type: "mainnet",
      status: "live",
      proxy_status: { rpc: true },
    }),
  )
  globalThis.chrome = {
    runtime: {
      sendMessage: async (msg) => {
        assert.deepEqual(msg, { kind: "directory" })
        reads++
        return { result }
      },
    },
  }
  const pending = repairSavedRoutes()
  saved = saved.replace('"edited"', '"manual"')
  const change = await pending
  assert.equal(reads, 1)
  assert.equal(writes, 1)
  assert.equal(change.get("two"), "one")
  assert.deepEqual(
    JSON.parse(saved).custom.map((c) => c.slug),
    ["one", "two", "three", "four", "held", "wrong", "manual"],
  )
  assert.deepEqual(JSON.parse(saved).enabled, ["four", "terra2", "held"])
  result.pop()
  await repairSavedRoutes()
  assert.equal(writes, 1)
})
