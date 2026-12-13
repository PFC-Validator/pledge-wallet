import { test } from "node:test"
import assert from "node:assert/strict"
import { postToPort, revokeAll, revokeSite, listGrants } from "../revocation.ts"

test("disconnect clears all site grants before notifying either site", () => {
  const events = []
  const closed = {
    postMessage() {
      throw new Error("Port closed")
    },
  }
  const live = {
    postMessage(message) {
      events.push([grants.size, message])
    },
  }
  const grants = new Map([
    [closed, new Set(["one"])],
    [live, new Set(["one", "two"])],
  ])
  revokeAll(grants, {
    decide(accepted) {
      events.push([grants.size, accepted])
      postToPort(closed, { accepted })
    },
  })
  assert.equal(grants.size, 0)
  assert.deepEqual(events, [
    [0, false],
    [0, { changed: true }],
  ])
})

test("disconnect cancels an outstanding connection without any grants", () => {
  const decisions = []
  revokeAll(new Map(), { decide: (accepted) => decisions.push(accepted) })
  assert.deepEqual(decisions, [false])
})

test("site revocation covers every matching tab and preserves other grants", () => {
  const notices = []
  const origin = "https://test.example"
  const port = (name, site = origin) => ({
    sender: { origin: site },
    postMessage() {
      notices.push(name)
    },
  })
  const a = port("first")
  const b = port("second")
  const c = port("other port", origin + ":8443")
  const grants = new Map([
    [a, new Set(["phoenix-1", "cosmoshub-4"])],
    [b, new Set(["phoenix-1"])],
    [c, new Set(["phoenix-1"])],
  ])
  const [site] = listGrants(grants)
  assert.deepEqual(site, { origin, chainId: "phoenix-1", pages: 2 })
  revokeSite(grants, site, {
    ...site,
    decide(accepted) {
      assert.equal(accepted, false)
      notices.push("canceled")
    },
  })
  assert.deepEqual(notices, ["canceled", "first", "second"])
  assert.deepEqual(listGrants(grants), [
    { origin, chainId: "cosmoshub-4", pages: 1 },
    { origin: origin + ":8443", chainId: "phoenix-1", pages: 1 },
  ])
  assert.equal(grants.has(b), false)
})
