import { ipfsImage, pixelArt } from "../portfolio/artwork.ts"
import { test } from "node:test"
import { portfolioRelay } from "../registry-relay.ts"
import assert from "node:assert/strict"
import { bech32 } from "bech32"
import { png, nftReader } from "../portfolio/nfts.ts"
import {
  moduleResponses,
  portfolioFixture,
  collectionListing,
} from "./portfolio-fixture.mjs"
import { snapshot, profiles, sample } from "../portfolio/data.ts"
import {
  deposit,
  limit,
  quote,
  withdrawal,
  units,
  decimal,
  vault,
  creda,
} from "../portfolio/model.ts"
import { liquidState } from "../portfolio/rpc.ts"
const [phoenix, lane] = profiles
const moduleState = {
  backing: "0",
  supply: "0",
  bond_denom: "uluna",
  receipt_denom: "uxluna",
  pause: { paused: false, reason: "" },
}
const params = {
  deposits_disabled: false,
  min_locked_shares: "1000",
  min_initial_deposit: "1000000",
}
test("xLUNA bootstrap, integer rates, governance and pause gates", () => {
  assert.deepEqual(quote(moduleState, params, units("10")), {
    estimate: 9999000n,
    minimum: 9949005n,
  })
  assert.throws(() => quote(moduleState, params, 999999n))
  assert.equal(
    quote({ ...moduleState, supply: "3", backing: "5" }, params, 21n).estimate,
    12n,
  )
  const result = liquidState(...moduleResponses())
  assert.equal(result.pool.pause.paused, true)
  assert.equal(result.params.deposits_disabled, true)
  assert.throws(() => quote(result.pool, params, 10000000n))
  assert.throws(() => quote(moduleState, result.params, 10000000n))
  assert.throws(() =>
    quote({ ...moduleState, receipt_denom: "other" }, params, 10000000n),
  )
})
test("PF Vault walkthrough exports one exact withdrawal in both DAO formats", async () => {
  const p = await (await snapshot(sample, new AbortController().signal)).position(vault)
  const n = limit(p)
  assert.equal(decimal(n), "1,930,358.319395")
  assert.throws(() => units("0.0000001"))
  for (const amount of [0n, n + 1n, p.supplied])
    assert.throws(() => withdrawal(p, amount))
  assert.throws(() => withdrawal({ ...p, blocked: "debt" }, 1n))
  const { raw, custom } = withdrawal(p, n)
  const msg = custom.wasm.execute.msg
  assert.equal(raw.wasm.execute.contract_addr, creda)
  assert.deepEqual(JSON.parse(atob(raw.wasm.execute.msg)), msg)
  assert.equal(msg.withdraw.asset.amount, "1930358319395")
  assert.deepEqual(raw.wasm.execute.funds, [])
})

test("unsigned xLUNA review binds the recipient, floor, deadline and operation", () => {
  const a = bech32.encode("terra", bech32.toWords(new Uint8Array(20).fill(5)))
  assert.deepEqual(deposit(a, 10000000n, 9949005n, 323n, "op-01"), {
    "@type": "/phoenix.liquidstaking.v1.MsgDeposit",
    signer: a,
    recipient: a,
    amount: { denom: "uluna", amount: "10000000" },
    min_shares: "9949005",
    deadline_height: "343",
    operation_id: "op-01",
  })
  assert.throws(() => deposit("terra1bad", 1n, 1n, 3n, "op"))
  assert.throws(() => deposit(a, 1n, 0n, 3n, "op"))
  assert.throws(() => deposit(a, 1n, 1n, 2n ** 63n, "op"))
  assert.throws(() => deposit(a, 1n, 1n, 3n, ""))
})

function mockRpc(t, c) {
  const state = portfolioFixture(c)
  t.mock.method(globalThis, "fetch", state.fetch)
  return state
}
test("Pledge-2 checks the chain ID and registry code before querying a compatible pool", async (t) => {
  const state = mockRpc(t, lane)
  const open = () => snapshot(lane, new AbortController().signal)
  state.network = "wrong"
  await assert.rejects(open(), /Unexpected chain ID/)
  state.network = lane.id
  state.checksum = "ffff"
  await assert.rejects(open(), /contract code checksum/)
  assert.ok(!state.calls.some((path) => path.endsWith("/Pool")))
  state.checksum = lane.checksum
  assert.deepEqual((await open()).tabs, ["bank.v1", "gov.v1"])
  state.hasPool = true
  const view = await open()
  assert.deepEqual(view.tabs, ["bank.v1", "xluna.v1", "gov.v1"])
  assert.equal(view.liquid.pool.pause.paused, true)
  await assert.rejects(view.position(vault), /not on this menu/)
  await assert.rejects(view.rewards(vault), /not on this menu/)
  assert.deepEqual(await view.balances(vault, true), {
    luna: 12000000n,
    xluna: 3000000n,
  })
  state.wrongHeight = true
  await assert.rejects(view.balances(vault, true), /Could not read Balance/)
})
test("Terra positions, TLA, governance and tallies use one pinned reader", async (t) => {
  const state = mockRpc(t, phoenix)
  const ctl = new AbortController()
  const view = await snapshot(phoenix, ctl.signal)
  assert.deepEqual(view.tabs, ["bank.v1", "creda.v1", "tla.v1", "gov.v1"])
  assert.equal(limit(await view.position(vault)), 1000000n)
  assert.deepEqual((await view.rewards(vault))[0].pending, [{ amount: "7" }])
  assert.equal((await view.gov())[0].title, "Test proposal")
  assert.equal((await view.tally("5"))[0].share, "75.00%")
  state.receipt = vault
  await assert.rejects(view.position(vault), /receipt contract mismatch/)
  ctl.abort()
  await assert.rejects(view.gov(), { name: "AbortError" })
})

test("published pages keep their order and explicit review actions", async (t) => {
  const state = mockRpc(t, lane)
  const open = () => snapshot(lane, new AbortController().signal)
  state.hasPool = true
  state.menu.tabs = [{ query: "gov.v1" }, { query: "tla.v1" }, { query: "bank.v1" }]
  const first = await open()
  assert.deepEqual(first.tabs, ["gov.v1", "tla.v1", "bank.v1"])
  assert.equal(first.revision, 2)
  assert.ok(!state.calls.some((path) => path.endsWith("/Pool")))
  state.menu.tabs = [{ query: "xluna.v1" }]
  const passive = await open()
  assert.deepEqual(passive.tabs, ["xluna.v1"])
  assert.equal(passive.canReview("xluna.v1"), false)
  state.menu.tabs[0].action = "deposit.v1"
  assert.equal((await open()).canReview("xluna.v1"), true)
  state.hasPool = false // mock module is now unavailable
  await assert.rejects(open(), /No published portfolio pages/)
  state.menu.tabs = [{ query: "creda.v1", action: "withdraw-dao.v1" }]
  assert.equal((await open()).canReview("creda.v1"), true)
})
test("a missing, invalid or wrong-lane menu never enables a default portfolio", async (t) => {
  const state = mockRpc(t, phoenix)
  const open = () => snapshot(phoenix, new AbortController().signal)
  const valid = state.menu
  assert.equal((await open()).canReview("creda.v1"), true)
  state.menu = { ...valid, tabs: [{ query: "creda.v1", action: null }] }
  assert.equal((await open()).canReview("creda.v1"), false)
  for (const replacement of [
    null,
    { ...valid, lane: lane.lane },
    { ...valid, tabs: [{ query: "bank.v1", action: "deposit.v1" }] },
    { ...valid, tabs: [{ query: "untrusted.v1" }] },
    { ...valid, tabs: [] },
  ]) {
    state.menu = replacement
    await assert.rejects(open(), /Unsupported wallet menu/)
  }
})

test("Pledge-2 reads Creda and TLA locally and can show empty gauges", async (t) => {
  const state = mockRpc(t, lane)
  state.menu.tabs = [{ query: "creda.v1" }, { query: "tla.v1" }]
  state.emptyGauge = true
  const view = await snapshot(lane, new AbortController().signal, (path) =>
    portfolioRelay(lane.home, path),
  )
  assert.deepEqual(view.tabs, ["creda.v1", "tla.v1"])
  assert.equal(view.canReview("creda.v1"), false)
  assert.equal((await view.position(vault)).supplied, 1000000n)
  const [gauge] = await view.rewards(vault)
  assert.deepEqual(gauge.assets, [])
  assert.deepEqual(gauge.pending, [{ amount: "7" }])
  state.receipt = vault
  await assert.rejects(view.position(vault), /receipt contract mismatch/)
})

for (const c of profiles) {
  test(
    c.name + " portfolio requests pass through the extension read relay",
    async (t) => {
      const fixture = mockRpc(t, c)
      fixture.hasPool = c === lane
      const view = await snapshot(c, new AbortController().signal, (path) =>
        portfolioRelay(c.home, path),
      )
      assert.equal(view.revision, fixture.menu.revision)
      assert.equal((await view.balances(vault, c === lane)).luna, 12000000n)
      assert.equal((await view.gov())[0].id, "5")
      assert.equal((await view.tally("5"))[0].share, "75.00%")
      if (c === lane) assert.ok(view.liquid)
      else {
        assert.equal((await view.position(vault)).supplied, 1000000n)
        assert.equal((await view.rewards(vault))[0].period, 1)
      }
    },
  )
}

for (const chain of profiles) {
  test(
    chain.home +
      " NFT reads require Bank and use only the pinned registry and CW721 queries",
    async (t) => {
      const state = mockRpc(t, chain)
      const listing = collectionListing(chain)
      state.collections = [listing]
      const open = () => snapshot(chain, new AbortController().signal)
      const { nfts } = await open()
      assert.equal(state.nftReads.length, 0)
      const { rows, next } = await nfts.collections()
      assert.equal(next, null)
      assert.equal(rows.length, 1)
      const [{ id, verified }] = rows
      assert.equal(verified, true)
      assert.equal(await nfts.supply(id), 7)
      assert.deepEqual(await nfts.tokens(id, "", "6"), ["7"])
      assert.deepEqual(state.nftReads.at(-1), {
        address: id,
        q: { all_tokens: { start_after: "6", limit: 6 } },
      })
      assert.deepEqual(await nfts.tokens(id, vault), [])
      assert.deepEqual(state.nftReads.at(-1), {
        address: id,
        q: { tokens: { owner: vault, limit: 6 } },
      })
      const info = await nfts.info(id, "7")
      assert.equal(info.image, undefined)
      assert.deepEqual(info.attributes, [{ trait_type: "Orbit", value: "Polar" }])
      state.wrongHeight = true
      await assert.rejects(nfts.supply(id), /Could not read/)
      state.wrongHeight = false
      state.menu.tabs = [{ query: "gov.v1" }]
      assert.equal((await open()).nfts, undefined)
    },
  )
}
test("Collection approval binds the document, publisher, chain and revision", async (t) => {
  const state = mockRpc(t, lane)
  const good = collectionListing(lane)
  state.collections = [
    good,
    ...[
      (x) => (x.trust = "basic"),
      (x) => (x.entry.subject.chain_name = "terra2"),
      (x) => (x.entry.subject.kind = "asset"),
      (x) => (x.approval.revision = 1),
      (x) => (x.approval.publisher = creda),
      (x) => (x.entry.subject.id = creda),
      (x) => (x.entry.document = "invalid"),
      (x) =>
        (x.entry.document = btoa(
          JSON.stringify({ id: x.entry.subject.id, name: "wrong", standard: "cw20" }),
        )),
    ].map((change) => {
      const other = structuredClone(good)
      change(other)
      return other
    }),
  ]
  const { nfts } = await snapshot(lane, new AbortController().signal)
  for (const bad of state.collections.slice(1)) {
    state.collections = [bad]
    const page = await nfts.collections()
    assert.equal(page.skipped, 1)
    assert.deepEqual(page.rows, [])
  }
  assert.deepEqual(state.nftReads, [])
})
test("Unverified suggestions exclude registry history, blocked subjects and failed checks", async () => {
  let i = 0
  const api = nftReader(lane, async (contract, { listing_status }) => {
    assert.equal(contract, lane.address)
    assert.equal(listing_status.subject.chain_name, lane.home)
    const index = i++
    if (index === 2) throw Error("unavailable")
    return { state: { blocked: index === 0, sequence: index === 1 ? 5 : 0 } }
  })
  const result = await api.candidates(new AbortController().signal)
  assert.equal(result.skipped, 1)
  assert.equal(result.rows.length, i - 3)
  assert(result.rows.every((item) => !item.verified))
})
test("Invalid cursors, token pages, supply and unsafe artwork are never displayed", async () => {
  let response
  const reader = nftReader(lane, async () => response)
  response = { listings: [], next: "AA==" }
  await assert.rejects(reader.collections("AA=="))
  response = { tokens: ["x", "x"] }
  await assert.rejects(reader.tokens(creda, ""))
  response = { tokens: ["bad\u202e"] }
  await assert.rejects(reader.tokens(creda, ""))
  response = { count: -1 }
  await assert.rejects(reader.supply(creda))
  for (const image of [
    "ipfs://foo",
    "data:image/svg+xml,<svg/>",
    "data:image/png;base64,bm90IHBuZw==",
  ])
    assert.equal(png(image), undefined)
})

test("NFT artwork accepts only bounded IPFS references or inert pixel rectangles", () => {
  const cid = "bafybeigadlgz6pc4powb7mlxnjgpoyimudw4xfkwb6vi4puazw7puajhvm/toad_1.png"
  assert.equal(ipfsImage("https://ipfs.filebase.io/ipfs/" + cid), "ipfs://" + cid)
  for (const ref of [
    "https://other.invalid/ipfs/" + cid,
    "ipfs://" + cid + "/%2e",
    "ipfs://" + cid + "/../bad",
    "ipfs://" + cid + "?a=1",
  ])
    assert.equal(ipfsImage(ref), undefined)
  const rect =
    "<rect width='1' height='1' x='13' y='18' fill='rgb(0, 0, 0)' fill-opacity='1' />"
  const svg = (x) =>
    "data:image/svg+xml;base64," +
    btoa("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'>" + x + "</svg>")
  assert.deepEqual(pixelArt(svg(rect)), [
    { x: 13, y: 18, w: 1, h: 1, color: "rgba(0,0,0,1)" },
  ])
  for (const invalid of [
    rect + "<image/>",
    rect.replace("13", "24"),
    rect.replace("rgb", "url"),
    rect + "<script/>",
    rect.repeat(1025),
  ])
    assert.equal(pixelArt(svg(invalid)), undefined)
})
