import { test } from "node:test"
import assert from "node:assert/strict"
import { postToPort, revokeAll } from "../revocation.ts"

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
