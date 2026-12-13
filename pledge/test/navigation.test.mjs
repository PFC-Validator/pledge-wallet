import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { setImmediate as tick } from "node:timers/promises"
import { runInNewContext } from "node:vm"

const script = (file) =>
  readFile(new URL("../extension/" + file, import.meta.url), "utf8")
const [bridge, provider] = await Promise.all([
  script("bridge.js"),
  script("../dist/test/provider.js"),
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
  const runtime = {
    sendMessage() {
      return new Promise((resolve) => popups.push(() => resolve({ tabId: 42 })))
    },
    connect() {
      const messages = []
      const port = {
        closed: false,
        requests: [],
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
