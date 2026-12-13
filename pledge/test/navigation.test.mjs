import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { setImmediate as tick } from "node:timers/promises"
import { runInNewContext } from "node:vm"

const script = (file) =>
  readFile(new URL("../dist/test/" + file, import.meta.url), "utf8")
const [bridge, provider] = await Promise.all([
  script("bridge.js"),
  script("provider.js"),
])
const chain = "phoenix-1"

function page() {
  const window = new EventTarget()
  const location = { origin: "https://validator.tools" }
  window.postMessage = (data, origin) => {
    const event = Object.assign(new Event("message"), { source: window, data, origin })
    queueMicrotask(() => window.dispatchEvent(event))
  }
  const popups = []
  const ports = []
  const replies = []
  window.addEventListener("message", ({ data }) => {
    if (data.channel === "pledge-response") replies.push(data)
  })
  const runtime = {
    sendMessage() {
      return new Promise((resolve) => popups.push(() => resolve({ tabId: 42 })))
    },
    connect() {
      const messages = []
      const port = {
        closed: false,
        requests: [],
        forwarded: [],
        onMessage: { addListener: (handler) => messages.push(handler) },
        onDisconnect: { addListener() {} },
        disconnect() {
          this.closed = true
        },
        ready() {
          for (const handler of messages) handler({ ready: true })
        },
        postMessage(request) {
          this.requests.push(request.method)
          this.forwarded.push(structuredClone(request))
          for (const handler of messages) handler({ id: request.id })
        },
      }
      ports.push(port)
      return port
    },
  }
  const context = { window, location, setTimeout, clearTimeout, Event, crypto }
  runInNewContext(bridge, { ...context, chrome: { runtime } })
  runInNewContext(provider, context)
  return {
    wallet: window.pledgeWallet,
    post: (request) =>
      window.postMessage(
        { channel: "pledge-request", chainId: chain, ...request },
        location.origin,
      ),
    replies,
    popups,
    ports,
    hide: () => window.dispatchEvent(new Event("pagehide")),
    restore: () => window.dispatchEvent(new Event("pageshow")),
  }
}

test("navigation cancels popup startup and restoration permits a new connection", async () => {
  const { wallet, hide, restore, popups, ports } = page()
  const canceled = assert.rejects(wallet.enable(chain), /disconnected/)
  await tick()
  hide()
  await canceled
  await assert.rejects(wallet.enable(chain), /disconnected/)
  restore()
  const fresh = wallet.enable(chain)
  await tick()
  popups[0]()
  await tick()
  assert.equal(ports.length, 0)
  popups[1]()
  await tick()
  assert.equal(ports.length, 1)
  ports[0].ready()
  await fresh
  assert.deepEqual(ports[0].requests, ["enable"])
  hide()
  assert.ok(ports[0].closed)
})

test("the bridge validates transport fields before opening the popup", async () => {
  const { post, replies, popups } = page()
  post({ id: "empty", method: "suggest", info: {} })
  post({
    id: "type",
    method: "suggest",
    info: { chainId: chain, bip44: { coinType: "118" } },
  })
  post({ id: "size", method: "amino", signer: "sample", amino: "a".repeat(16385) })
  await tick()
  assert.equal(popups.length, 0)
  assert.equal(replies.length, 3)
  for (const reply of replies) assert.ok(reply.error)
})

test("requests share a bounded startup queue and forward only method fields", async () => {
  const { post, replies, popups, ports } = page()
  const enable = { id: "0", method: "enable", info: {}, signer: "unused" }
  post(enable)
  post(enable)
  for (let i = 1; i <= 32; i++) post({ id: String(i), method: "enable" })
  await tick()
  assert.equal(popups.length, 1)
  assert.equal(replies.length, 1)
  assert.equal(replies[0].id, "32")
  assert.match(replies[0].error, /Too many/)
  popups[0]()
  await tick()
  ports[0].ready()
  await tick()
  assert.equal(ports[0].forwarded.length, 32)
  assert.deepEqual(ports[0].forwarded[0], { id: "0", method: "enable", chainId: chain })
  post({ id: "32", method: "key" })
  await tick()
  assert.equal(ports[0].requests.at(-1), "key")
})

test("pagehide disconnects a port still waiting for the wallet window", async () => {
  const { wallet, hide, restore, popups, ports } = page()
  const canceled = assert.rejects(wallet.enable(chain), /disconnected/)
  await tick()
  popups[0]()
  await tick()
  hide()
  assert.ok(ports[0].closed)
  restore()
  await canceled
  assert.deepEqual(ports[0].requests, [])
  assert.equal(ports.length, 1)
})

test("a failed port write clears the connection and permits a fresh enable", async () => {
  const { wallet, popups, ports } = page()
  async function connect(index) {
    const ready = wallet.enable(chain)
    await tick()
    popups[index]()
    await tick()
    ports[index].ready()
    await ready
  }
  await connect(0)
  ports[0].postMessage = () => {
    throw Error("Port closed")
  }
  await assert.rejects(wallet.getKey(chain), /Wallet closed/)
  assert.ok(ports[0].closed)
  await connect(1)
  assert.deepEqual(ports[1].requests, ["enable"])
})
