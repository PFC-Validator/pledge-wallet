import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { runInNewContext } from "node:vm"
import { registry } from "../registry-pin.ts"
import manifest from "../extension/manifest.json" with { type: "json" }

const source = await readFile(
  new URL("../dist/test/provider.js", import.meta.url),
  "utf8",
)
const chain = "pledgeway-rehearsal-1"
const terra = "phoenix-1"
const dashboard = "https://validator.tools"

// No network, private keys or real extension here. Exercise the page-facing API with
// the same structured-clone boundary as a window.postMessage to the isolated world.
function page(existing = {}, origin = dashboard, script = source) {
  const requests = []
  const window = Object.assign(new EventTarget(), existing)
  function respond(data) {
    const event = Object.assign(new Event("message"), {
      source: window,
      origin,
      data: { channel: "pledge-response", ...data },
    })
    window.dispatchEvent(event)
  }
  window.postMessage = (request, target) => {
    assert.equal(target, origin)
    assert.ok(
      [chain, terra, "cosmoshub-4", "xion-mainnet-1", "sample-7"].includes(
        request.chainId,
      ),
    )
    assert.equal(request.channel, "pledge-request")
    requests.push(structuredClone(request))
    let result
    if (request.method === "key")
      result = {
        bech32Address: "terra1test",
        pubKey: "AwQ=",
        address: "AQI=",
        algo: "secp256k1",
      }
    if (request.method === "sign") result = { signature: "BQY=" }
    queueMicrotask(() => respond({ id: request.id, result }))
  }
  runInNewContext(script, {
    window,
    location: { origin },
    crypto,
    Event,
    Uint8Array,
    TextEncoder,
    setTimeout,
    clearTimeout,
    btoa,
    atob,
  })
  return { window, requests, respond }
}

test("both worlds load in top-level HTTPS documents and local demos only", () => {
  for (const world of ["MAIN", "ISOLATED"]) {
    const script = manifest.content_scripts.find((script) => script.world === world)
    assert.equal(script.run_at, "document_start")
    assert.equal(script.all_frames ?? false, false)
    assert.deepEqual(
      new Set(script.matches),
      new Set(["https://*/*", "http://localhost/*", "http://127.0.0.1/*"]),
    )
  }
})

test("Keplr discovery, chain information and single-chain connector lifecycle", async () => {
  const { window, requests, respond } = page()
  const wallet = window.keplr
  assert.equal(wallet, window.pledgeWallet)
  assert.equal(wallet.version, manifest.version)
  assert.equal(wallet.mode, "extension")
  await wallet.ping()
  wallet.defaultOptions = { sign: { preferNoSetFee: true } }
  wallet.defaultOptions.sign.preferNoSetMemo = true
  assert.equal(wallet.defaultOptions.sign.preferNoSetMemo, true)
  await wallet.experimentalSuggestChain({
    chainId: chain,
    rpc: "https://ignored.invalid",
  })
  const [info] = await wallet.getChainInfosWithoutEndpoints()
  assert.equal(info.chainId, chain)
  assert.equal(info.rpc, undefined)
  assert.equal(info.bech32Config.bech32PrefixAccAddr, "terra")
  assert.equal(info.stakeCurrency.coinMinimalDenom, "uluna")
  info.bip44.coinType = 1
  assert.equal((await wallet.getChainInfoWithoutEndpoints(chain)).bip44.coinType, 330)
  await wallet.enable([chain])
  const signer = Object.assign(await window.getOfflineSignerAuto(chain), {
    chainId: chain,
  })
  assert.equal(signer.chainId, chain)
  const [account] = await signer.getAccounts()
  const key = await wallet.getKey(chain)
  assert.equal(account.address, key.bech32Address)
  assert.deepEqual(account.pubkey, Uint8Array.of(3, 4))
  assert.deepEqual(key.address, Uint8Array.of(1, 2))
  assert.equal(typeof window.getOfflineSigner(chain).signDirect, "function")
  let changes = 0
  window.addEventListener("keplr_keystorechange", () => changes++)
  respond({ changed: true })
  assert.equal(changes, 1)
  await wallet.disable(chain)
  assert.deepEqual(
    requests.map((r) => r.method),
    ["ping", "enable", "key", "key", "disable"],
  )
})

test("per-chain approvals, keys and signatures remain scoped to explicit networks", async () => {
  const { window, requests } = page()
  const wallet = window.keplr
  const terraInfo = await wallet.getChainInfoWithoutEndpoints(terra)
  assert.equal(terraInfo.chainName, "Terra")
  assert.equal(terraInfo.isTestnet, false)
  await wallet.experimentalSuggestChain({ chainId: terra })
  await wallet.enable([terra, chain, terra])
  await wallet.getOfflineSigner(chain).getAccounts()
  const signer = await window.getOfflineSignerAuto(terra)
  await signer.getAccounts()
  const doc = {
    chainId: terra,
    accountNumber: 1n,
    bodyBytes: Uint8Array.of(1),
    authInfoBytes: Uint8Array.of(2),
  }
  await assert.rejects(
    signer.signDirect("terra1test", { ...doc, chainId: chain }),
    /chains differ/,
  )
  const { signed } = await signer.signDirect("terra1test", doc)
  assert.equal(signed.chainId, terra)
  await wallet.disable()
  assert.deepEqual(
    requests.map(({ method, chainId }) => [method, chainId]),
    [
      ["enable", terra],
      ["enable", chain],
      ["key", chain],
      ["key", terra],
      ["sign", terra],
      ["disable", chain],
      ["disable", terra],
      ["disable", "cosmoshub-4"],
      ["disable", "xion-mainnet-1"],
    ],
  )
})

test("direct signer preserves exact typed account numbers and original bytes", async () => {
  const { window, requests } = page()
  const signer = window.getOfflineSigner(chain)
  for (const number of [
    "9007199254740993",
    9007199254740993n,
    { toString: () => "9007199254740993" },
  ]) {
    const body = Uint8Array.of(3, 4)
    const result = signer.signDirect("terra1test", {
      chainId: chain,
      bodyBytes: body,
      authInfoBytes: Uint8Array.of(1, 2),
      accountNumber: number,
    })
    body.fill(0)
    const { signed, signature } = await result
    assert.deepEqual(signed.bodyBytes, Uint8Array.of(3, 4))
    assert.equal(signed.accountNumber, number)
    assert.equal(requests.at(-1).accountNumber, "9007199254740993")
    assert.equal(signature.signature, "BQY=")
  }
})

test("unsupported chains and invalid account numbers never reach the bridge", async () => {
  const { window, requests } = page()
  const wallet = window.keplr
  await assert.rejects(wallet.enable([chain, "other"]), /only/)
  await assert.rejects(wallet.enable([]), /Specify/)
  await assert.rejects(wallet.experimentalSuggestChain({ chainId: "other" }), /only/)
  await assert.rejects(wallet.getOfflineSignerAuto("other"), /only/)
  assert.throws(() => window.getOfflineSigner("other"), /only/)
  await assert.rejects(
    wallet.signDirect(chain, "terra1test", { chainId: "other" }),
    /only/,
  )
  for (const accountNumber of [-1n, 0.5, Number.MAX_SAFE_INTEGER + 1, 2n ** 64n])
    await assert.rejects(
      wallet.signDirect(chain, "terra1test", { chainId: chain, accountNumber }),
      /exact/,
    )
  assert.equal(requests.length, 0)
})

test("existing wallets retain their globals and later wallet selection keeps aliases paired", async () => {
  const other = {
    getOfflineSigner: () => "another",
    getOfflineSignerAuto: async () => "another",
  }
  const { window } = page({ keplr: other, ...other })
  assert.equal(window.keplr, other)
  assert.equal(window.getOfflineSigner, other.getOfflineSigner)
  assert.equal(window.getOfflineSignerAuto, other.getOfflineSignerAuto)
  assert.notEqual(window.pledgeWallet, other)
  const late = page()
  late.window.keplr = other
  assert.equal(late.window.getOfflineSigner(chain), "another")
  assert.equal(await late.window.getOfflineSignerAuto(chain), "another")
  let changes = 0
  late.window.addEventListener("keplr_keystorechange", () => changes++)
  late.respond({ changed: true })
  assert.equal(changes, 0)
})

test("parallel requests from a dashboard share the pending connection prompt", async () => {
  const { window, requests } = page()
  await Promise.all([
    window.keplr.enable(terra),
    window.keplr.enable([terra]),
    window.keplr.enable(terra),
  ])
  assert.deepEqual(
    requests.map((r) => r.method),
    ["enable"],
  )
  await window.keplr.enable(terra)
  assert.equal(requests.length, 2)
})

// validator.tools requests all of an operator's chains at once, then reads
// accounts for every requested chain. Any thrown error drops its entire map.
test("governance retains Terra when a dashboard requests unsupported networks", async () => {
  const { window, requests } = page()
  const wallet = window.keplr
  const ids = [terra, "Oraichain", "pio-mainnet-1"]
  const accounts = new Map()
  await wallet.enable(ids)
  for (const id of ids) {
    const [account] = await wallet.getOfflineSigner(id).getAccounts()
    if (account) accounts.set(id, account.address)
  }
  assert.deepEqual([...accounts], [[terra, "terra1test"]])
  for (const id of ids.slice(1)) {
    await assert.rejects(wallet.getKey(id), /only/)
    await assert.rejects(wallet.enable(id), /only/)
    await assert.rejects(
      wallet.getOfflineSigner(id).signDirect("terra1test", { chainId: id }),
      /only/,
    )
  }
  await assert.rejects(wallet.enable(ids.slice(1)), /only/)
  await wallet.disable(ids)
  assert.deepEqual(
    requests.map((r) => [r.method, r.chainId]),
    [
      ["enable", terra],
      ["key", terra],
      ["disable", terra],
    ],
  )
  assert.throws(() => wallet.getOfflineSigner("Oraichain"), /only/)
})
test("other origins and invalid requests still reject a mixed list before opening a prompt", async () => {
  const { window, requests } = page({}, "http://localhost")
  await assert.rejects(window.keplr.enable([terra, "Oraichain"]), /only/)
  assert.equal(requests.length, 0)
  const site = page()
  await assert.rejects(site.window.keplr.enable([terra, null]), /only/)
  assert.equal(site.requests.length, 0)
})

const currency = { coinDenom: "SAMPLE", coinMinimalDenom: "usample", coinDecimals: 6 }
const info = {
  chainId: "sample-7",
  chainName: "Sample",
  stakeCurrency: currency,
  feeCurrencies: [currency],
  bip44: { coinType: 118 },
  bech32Config: { bech32PrefixAccAddr: "sample", bech32PrefixValAddr: "samplevaloper" },
}
test("the explorer can read the pinned lane before connecting without registering it", async () => {
  const release = await readFile(
    new URL("../dist/test/release.js", import.meta.url),
    "utf8",
  )
  for (const script of [release, source]) {
    const { window, requests } = page({}, "https://ping.pledge.pfc.zone", script)
    const lane = await window.keplr.getChainInfoWithoutEndpoints(chain)
    assert.equal(lane.chainId, registry.id)
    assert.equal(lane.chainName, "Pledge v2 · Core upgrade")
    assert.equal(registry.lane, "pledge-2")
    assert.equal(lane.isTestnet, true)
    assert.equal(lane.bech32Config.bech32PrefixAccAddr, "terra")
    assert.equal(lane.bip44.coinType, 330)
    assert.ok(!("rpc" in lane) && !("rest" in lane))
    if (script === release) {
      const listed = await window.pledgeWallet.getChainInfosWithoutEndpoints()
      assert.ok(!listed.some((entry) => entry.chainId === chain))
      assert.throws(() => window.pledgeWallet.getOfflineSigner(chain))
    }
    assert.equal(requests.length, 0)
  }
})

test("release discovery excludes the shared rehearsal ID", async () => {
  const release = await readFile(
    new URL("../dist/test/release.js", import.meta.url),
    "utf8",
  )
  const { window, requests } = page({}, "https://example.org", release)
  assert.deepEqual(
    Array.from(await window.keplr.getChainInfosWithoutEndpoints(), (x) => x.chainId),
    [terra, "cosmoshub-4", "xion-mainnet-1"],
  )
  await window.keplr.experimentalSuggestChain({ chainId: "xion-mainnet-1" })
  const verona = await window.keplr.getChainInfoWithoutEndpoints("xion-mainnet-1")
  assert.equal(verona.chainName, "Verona")
  assert.equal(verona.bip44.coinType, 118)
  assert.equal(verona.bech32Config.bech32PrefixAccAddr, "xion")
  assert.equal(verona.stakeCurrency.coinMinimalDenom, "uxion")
  await assert.rejects(window.keplr.getOfflineSignerAuto(chain))
  await assert.rejects(
    window.keplr.experimentalSuggestChain({ ...info, chainId: chain }),
  )
  await assert.rejects(
    window.keplr.experimentalSuggestChain({ ...info, chainId: "pledge-rehersal-1" }),
  )
  assert.equal(requests.length, 0)
})
test("suggestion, grant and Amino signing are separate requests", async () => {
  const { window, requests } = page({}, "https://example.org")
  const wallet = window.keplr
  const id = info.chainId
  await wallet.experimentalSuggestChain(info)
  await wallet.enable(id)
  const signer = window.getOfflineSignerOnlyAmino(id)
  assert.equal(signer.signDirect, undefined)
  const doc = { chain_id: id, memo: "original" }
  const result = signer.signAmino("sample1test", doc)
  doc.memo = "edited"
  assert.equal((await result).signed.memo, "original")
  assert.deepEqual(
    requests.map((r) => r.method),
    ["suggest", "enable", "amino"],
  )
  assert.equal(JSON.parse(requests.at(-1).amino).memo, "original")
  await assert.rejects(signer.signAmino("sample1test", { ...doc, chain_id: terra }))
  assert.equal(
    (await wallet.getChainInfoWithoutEndpoints(id)).bech32Config.bech32PrefixAccAddr,
    "sample",
  )
})

test("ADR-36 provider takes a snapshot of bounded text or bytes before sending", async () => {
  const { window, requests } = page()
  const api = window.keplr
  const signer = "terra1test"
  const bytes = Uint8Array.of(1, 2)
  const pending = api.signArbitrary(terra, signer, bytes)
  bytes.fill(3)
  await pending
  assert.equal(requests[0].method, "message")
  const doc = JSON.parse(requests[0].amino)
  assert.equal(doc.msgs[0].value.data, "AQI=")
  assert.equal(doc.chain_id, "")
  await api.signAmino(terra, signer, doc)
  assert.equal(requests[1].method, "message")
  await api.signArbitrary(terra, signer, "hello 👋")
  assert.equal(
    JSON.parse(requests[2].amino).msgs[0].value.data,
    Buffer.from("hello 👋").toString("base64"),
  )
  for (const data of [null, {}, "", "\ud800", new Uint8Array(8193), "é".repeat(4097)]) {
    await assert.rejects(api.signArbitrary(terra, signer, data))
  }
  await assert.rejects(api.signArbitrary("unknown", signer, "hi"))
  assert.equal(await api.verifyArbitrary(terra, signer, "hi", {}), false)
  assert.equal(requests.length, 3)
})

test("release routes public account reads for HTTPS sites without adding signers", async () => {
  const release = await readFile(
    new URL("../dist/test/release.js", import.meta.url),
    "utf8",
  )
  for (const origin of ["http://ping.pledge.pfc.zone"]) {
    const other = page({}, origin, release)
    await assert.rejects(other.window.pledgeWallet.getChainInfoWithoutEndpoints(chain))
    await assert.rejects(other.window.pledgeWallet.enable(chain))
    await assert.rejects(other.window.pledgeWallet.getKey(chain))
    assert.equal(other.requests.length, 0)
  }
  const { window, requests } = page({}, "https://another.invalid:8443", release)
  const wallet = window.pledgeWallet
  await wallet.enable(terra)
  assert.equal((await wallet.getKey(chain)).bech32Address, "terra1test")
  await wallet.getKey("sample-7")
  await assert.rejects(wallet.getKey("not an ID"))
  await assert.rejects(wallet.getOfflineSignerAuto("sample-7"))
  await assert.rejects(wallet.getOfflineSignerAuto(chain))
  assert.throws(() => wallet.getOfflineSignerOnlyAmino(chain))
  await assert.rejects(wallet.signAmino(chain, "terra1test", { chain_id: chain }))
  await assert.rejects(wallet.experimentalSuggestChain({ ...info, chainId: chain }))
  await assert.rejects(wallet.getChainInfoWithoutEndpoints("sample-7"))
  await assert.rejects(wallet.signDirect(chain, "terra1test", { chainId: chain }))
  await assert.rejects(wallet.signArbitrary(chain, "terra1test", "test"))
  await wallet.disable(chain)
  assert.deepEqual(
    requests.map((r) => r.method),
    ["enable", "key", "key", "disable"],
  )
})
