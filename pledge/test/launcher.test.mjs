import assert from "node:assert/strict"
import { test } from "node:test"

const sender = {
  id: "wallet",
  frameId: 0,
  tab: { id: 5 },
  origin: "https://example.org",
  url: "https://example.org/app",
}
const wallet = { tabId: 42, windowId: 7 }
const focus = [
  ["tab", wallet.tabId, { active: true }],
  ["window", wallet.windowId, { focused: true }],
]

async function launcher(t, contexts = [wallet]) {
  const events = {}
  const listener = (name) => ({
    addListener(handler) {
      events[name] = handler
    },
  })
  const calls = []
  globalThis.chrome = {
    action: { onClicked: listener("click") },
    runtime: {
      id: sender.id,
      onInstalled: listener("install"),
      onMessage: listener("message"),
      getURL: (path) => "chrome-extension://wallet/" + path,
      getContexts: async () => {
        calls.push(["lookup"])
        return contexts
      },
    },
    tabs: { update: async (...args) => calls.push(["tab", ...args]) },
    windows: {
      update: async (...args) => calls.push(["window", ...args]),
      getLastFocused: async () => null,
      create: async ({ type, focused }) => {
        calls.push(["create", type, focused])
        return { id: wallet.windowId, tabs: [{ id: wallet.tabId }] }
      },
    },
  }
  t.after(() => {
    delete globalThis.chrome
  })
  await import("../extension/launcher.js?" + encodeURIComponent(t.name))
  const connect = () =>
    new Promise((reply) => {
      assert.equal(events.message("open-pledge", sender, reply), true)
    })
  return { ...events, calls, connect }
}

test("site requests reuse an existing wallet without taking focus", async (t) => {
  const { calls, connect } = await launcher(t)
  assert.deepEqual(await connect(), { tabId: wallet.tabId })
  assert.deepEqual(calls, [["lookup"]])
})

test("toolbar clicks and first install bring the wallet forward", async (t) => {
  const { calls, click, install } = await launcher(t)
  await click()
  await install({ reason: "update" })
  await install({ reason: "install" })
  assert.deepEqual(calls, [["lookup"], ...focus, ["lookup"], ...focus])
})

test("a toolbar click keeps its focus request during a site lookup", async (t) => {
  const { calls, connect, click } = await launcher(t)
  const [reply] = await Promise.all([connect(), click()])
  assert.deepEqual(reply, { tabId: wallet.tabId })
  assert.deepEqual(calls, [["lookup"], ...focus])
})

test("simultaneous launches create a single focused popup", async (t) => {
  const { calls, connect, click } = await launcher(t, [])
  const [first, second] = await Promise.all([connect(), connect(), click()])
  assert.deepEqual(first, { tabId: wallet.tabId })
  assert.deepEqual(second, first)
  assert.deepEqual(calls, [["lookup"], ["create", "popup", true]])
})

test("registry messages only come from the top-level extension wallet", async (t) => {
  const { message } = await launcher(t)
  const internal = { ...sender, url: "chrome-extension://wallet/wallet.html" }
  const query = { kind: "registry", path: "/invalid" }
  for (const from of [
    sender,
    { ...internal, frameId: 1 },
    { ...internal, id: "another" },
  ])
    assert.equal(message(query, from, assert.fail), undefined)
  const reply = await new Promise((resolve) =>
    assert.equal(message(query, internal, resolve), true),
  )
  assert.deepEqual(reply, { error: true })
})

test("swap requests require the top-level wallet and a supported network", async (t) => {
  const { message } = await launcher(t)
  const wallet = { ...sender, url: "chrome-extension://wallet/wallet.html" }
  const q = { kind: "swap", slug: "other", path: "/status" }
  for (const from of [sender, { ...wallet, frameId: 1 }, { ...wallet, id: "other" }])
    assert.equal(message(q, from, assert.fail), undefined)
  const result = await new Promise((resolve) =>
    assert.equal(message(q, wallet, resolve), true),
  )
  assert.deepEqual(result, { error: true })
})

test("Phoenix swap reads use PublicNode and submission and receipts stay on Cosmos Directory", async (t) => {
  const { message } = await launcher(t)
  const internal = { ...sender, url: "chrome-extension://wallet/wallet.html" }
  const seen = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    seen.push([url, options.method ?? "GET"])
    return Response.json({ result: { ok: true } })
  })
  const query =
    "/abci_query?" +
    new URLSearchParams({
      path: '"/cosmwasm.wasm.v1.Query/SmartContractState"',
      data: "0x01",
      height: "24230489",
    })
  const receipt = "/tx?hash=0x" + "A".repeat(64)
  for (const path of ["/status", query, "/", receipt]) {
    const request = {
      kind: "swap",
      slug: "terra2",
      path,
      tx: path === "/" ? "AQID" : undefined,
    }
    const reply = await new Promise((resolve) =>
      assert.equal(message(request, internal, resolve), true),
    )
    assert.deepEqual(reply, { result: { ok: true } })
  }
  assert.deepEqual(seen, [
    ["https://terra-rpc.publicnode.com/status", "GET"],
    ["https://terra-rpc.publicnode.com" + query, "GET"],
    ["https://rpc.cosmos.directory/terra2/", "POST"],
    ["https://rpc.cosmos.directory/terra2" + receipt, "GET"],
  ])
})

test("release worker sends approved Pledge-2 swaps only to the pinned RPC and keeps registry publication disabled", async (t) => {
  const { message } = await launcher(t)
  const internal = { ...sender, url: "chrome-extension://wallet/wallet.html" }
  const sent = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    sent.push({ url, method: options.method, body: JSON.parse(options.body) })
    return Response.json({ result: { code: 0 } })
  })
  const dispatch = (kind, slug) =>
    new Promise((resolve) => {
      assert.equal(
        message({ kind, slug, path: "/", tx: "AQID" }, internal, resolve),
        true,
      )
    })
  assert.deepEqual(await dispatch("registry", "pledge-2"), { error: true })
  assert.deepEqual(await dispatch("swap", "pledge-3"), { error: true })
  assert.deepEqual(await dispatch("swap", "pledge-2"), { result: { code: 0 } })
  assert.deepEqual(sent, [
    {
      url: "https://rpc.pledge-v2.pfc.zone/",
      method: "POST",
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "broadcast_tx_sync",
        params: { tx: "AQID" },
      },
    },
  ])
})

test("Terra governance pins status and all review reads to PublicNode", async (t) => {
  const { message } = await launcher(t)
  const internal = { ...sender, url: "chrome-extension://wallet/wallet.html" }
  const seen = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    seen.push([url, options.method ?? "GET"])
    return Response.json({ result: { ok: true } })
  })
  const dispatch = (path) =>
    new Promise((resolve) =>
      assert.equal(
        message({ kind: "terra-governance", path }, internal, resolve),
        true,
      ),
    )
  const query = (method) =>
    "/abci_query?" +
    new URLSearchParams({
      path: JSON.stringify(method),
      data: "0x01",
      height: "24261696",
    })
  for (const path of [
    "/",
    "/tx?hash=0x" + "A".repeat(64),
    query("/cosmwasm.wasm.v1.Query/ContractInfo"),
  ])
    assert.deepEqual(await dispatch(path), { error: true })
  const paths = [
    "/status",
    query("/cosmos.gov.v1.Query/Proposal"),
    query("/cosmos.gov.v1.Query/TallyResult"),
    query("/cosmos.gov.v1.Query/Vote"),
    query("/cosmos.auth.v1beta1.Query/AccountInfo"),
    query("/cosmos.bank.v1beta1.Query/SpendableBalanceByDenom"),
  ]
  for (const path of paths)
    assert.deepEqual(await dispatch(path), { result: { ok: true } })
  assert.deepEqual(
    seen,
    paths.map((path) => ["https://terra-rpc.publicnode.com" + path, "GET"]),
  )
})

test("Vote and history messages only use the wallet window and the selected Pledge or Terra RPC", async (t) => {
  const { message } = await launcher(t)
  const internal = { ...sender, url: "chrome-extension://wallet/wallet.html" }
  const sent = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    sent.push({ url: new URL(url), method: options.method })
    return Response.json({ result: { code: 0 } })
  })
  const dispatch = (q) =>
    new Promise((resolve) => assert.equal(message(q, internal, resolve), true))
  const voter = "terra1" + "a".repeat(38)
  const history = { kind: "vote-history", slug: "pledge-2", voter, proposal: "42" }
  const vote = { kind: "vote", slug: "pledge-2", path: "/", tx: "AQID" }
  for (const q of [
    history,
    vote,
    { kind: "skip", path: "tx/submit" },
    { kind: "bridge-rpc", path: "/status" },
    { kind: "send", slug: "terra2", path: "/", tx: "AQID" },
    { kind: "portfolio", slug: "terra2", path: "/status" },
    {
      kind: "nft-art",
      reference: "ipfs://QmbMPJVEoRqbtAoSz3Ldg5PZrse7KTZ7ZtDNZLyCCcUEeN",
    },
    { kind: "directory" },
    { kind: "terra-governance", path: "/status" },
  ]) {
    for (const from of [
      sender,
      { ...internal, frameId: 1 },
      { ...internal, id: "other" },
    ])
      assert.equal(message(q, from, assert.fail), undefined)
  }
  for (const q of [
    { ...vote, slug: undefined },
    { ...history, slug: "osmosis" },
    { ...history, proposal: "1.5" },
    { ...history, voter: "invalid" },
    { ...vote, path: "/status" },
  ])
    assert.deepEqual(await dispatch(q), { error: true })
  assert.equal(sent.length, 0)
  for (const q of [history, vote])
    assert.deepEqual(await dispatch(q), { result: { code: 0 } })
  assert.equal(
    sent[0].url.origin + sent[0].url.pathname,
    "https://rpc.pledge-v2.pfc.zone/tx_search",
  )
  assert.equal(
    JSON.parse(sent[0].url.searchParams.get("query")),
    "proposal_vote.proposal_id='42' AND proposal_vote.voter='" + voter + "'",
  )
  assert.equal(sent[1].url.href, "https://rpc.pledge-v2.pfc.zone/")
  assert.equal(sent[1].method, "POST")
  for (const q of [history, vote]) await dispatch({ ...q, slug: "terra2" })
  assert.equal(sent[2].url.pathname, "/terra2/tx_search")
  assert.equal(sent[3].url.href, "https://rpc.cosmos.directory/terra2/")
  const receipt = "/tx?hash=0x" + "B".repeat(64)
  await dispatch({ kind: "vote", slug: "terra2", path: receipt })
  assert.equal(sent[4].url.href, "https://rpc.cosmos.directory/terra2" + receipt)
  assert.equal(sent[4].method, undefined)
})

test("Terra registry reads use the Terra RPC and reject writes and other hosts", async (t) => {
  const { message } = await launcher(t)
  const internal = { ...sender, url: "chrome-extension://wallet/wallet.html" }
  const seen = []
  t.mock.method(globalThis, "fetch", async (url) => {
    seen.push(String(url))
    return Response.json({ result: { ok: true } })
  })
  const dispatch = (slug, path, tx) =>
    new Promise((resolve) =>
      assert.equal(
        message({ kind: "registry", slug, path, tx }, internal, resolve),
        true,
      ),
    )
  assert.deepEqual(await dispatch("terra2", "/status"), { result: { ok: true } })
  assert.deepEqual(await dispatch("terra2", "/", "AQID"), { error: true })
  assert.deepEqual(await dispatch("terra2", "/block?height=24197925"), { error: true })
  assert.deepEqual(await dispatch("other", "/status"), { error: true })
  assert.deepEqual(seen, ["https://terra-rpc.publicnode.com/status"])
})

test("portfolio accepts only pinned public reads from the top-level wallet", async (t) => {
  const { message } = await launcher(t)
  const internal = { ...sender, url: "chrome-extension://wallet/wallet.html" }
  const seen = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    seen.push([new URL(url).origin, options.method ?? "GET"])
    return Response.json({ result: { ok: true } })
  })
  const dispatch = (path, slug = "pledge-2") =>
    new Promise((resolve) =>
      assert.equal(message({ kind: "portfolio", slug, path }, internal, resolve), true),
    )
  const query = (path, data = "0x01") =>
    "/abci_query?" +
    new URLSearchParams({ path: JSON.stringify(path), height: "1", data })
  for (const path of [
    "/",
    "/tx?hash=0x" + "A".repeat(64),
    "/block?height=24214106",
    query("/cosmos.auth.v1beta1.Query/AccountInfo"),
    query("/phoenix.liquidstaking.v1.Query/Allocation", "0x"),
    query("/cosmos.tx.v1beta1.Service/BroadcastTx"),
  ])
    assert.deepEqual(await dispatch(path), { error: true })
  assert.deepEqual(await dispatch("/status", "unknown"), { error: true })
  assert.deepEqual(seen, [])
  for (const [slug, path] of [
    ["terra2", query("/cosmwasm.wasm.v1.Query/SmartContractState")],
    ["pledge-2", query("/phoenix.liquidstaking.v1.Query/Pool", "0x")],
    ["pledge-2", query("/cosmos.bank.v1beta1.Query/Balance")],
  ])
    assert.deepEqual(await dispatch(path, slug), { result: { ok: true } })
  assert.deepEqual(seen, [
    ["https://terra-rpc.publicnode.com", "GET"],
    ["https://rpc.pledge-v2.pfc.zone", "GET"],
    ["https://rpc.pledge-v2.pfc.zone", "GET"],
  ])
})

test("Art relay restricts the destination, credentials, payload and media", async (t) => {
  const { message } = await launcher(t)
  const internal = { ...sender, url: "chrome-extension://wallet/wallet.html" }
  const dispatch = (reference) =>
    new Promise((resolve) =>
      assert.equal(message({ kind: "nft-art", reference }, internal, resolve), true),
    )
  const cid = "QmbMPJVEoRqbtAoSz3Ldg5PZrse7KTZ7ZtDNZLyCCcUEeN"
  const ref = "ipfs://" + cid
  const { readFileSync } = await import("node:fs")
  const png = readFileSync(new URL("../extension/icon128.png", import.meta.url))
  let response = () => new Response(png, { headers: { "content-type": "image/png" } })
  const mock = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://ipfs.filebase.io/ipfs/" + cid)
    assert.equal(opts.credentials, "omit")
    assert.equal(opts.referrerPolicy, "no-referrer")
    assert.equal(opts.redirect, "error")
    assert.equal(opts.cache, "no-store")
    return response()
  })
  for (const invalid of [
    "https://example.org/a.png",
    "data:image/png;base64,AA==",
    "ipfs://bad",
    ref + "/../x",
    ref + "?x",
    ref + "/%2f",
    ref + "#x",
    ref + "//x",
    {},
    null,
  ]) {
    assert.deepEqual(await dispatch(invalid), { error: true })
  }
  assert.equal(mock.mock.callCount(), 0)
  assert.deepEqual(await dispatch(ref), {
    result: "data:image/png;base64," + png.toString("base64"),
  })
  for (const bytes of [
    Buffer.from("<svg></svg>"),
    Buffer.alloc(3 * 1024 * 1024 + 1),
    Buffer.concat([png.subarray(0, 16), Buffer.alloc(32, 255)]),
  ]) {
    response = () => new Response(bytes, { headers: { "content-type": "image/png" } })
    assert.deepEqual(await dispatch(ref), { error: true })
  }
  response = () => new Response(png, { headers: { "content-type": "text/html" } })
  assert.deepEqual(await dispatch(ref), { error: true })
})
