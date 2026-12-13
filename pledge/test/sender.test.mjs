import assert from "node:assert/strict"
import { test } from "node:test"
import { senderOrigin } from "../sender.ts"

const extension = "test-wallet"
function page(origin) {
  return { id: extension, frameId: 0, tab: { id: 37 }, origin, url: origin + "/app" }
}

test("only the extension's top-level tab can supply the requesting origin", () => {
  const sender = page("https://cosmos.example:8443")
  assert.equal(senderOrigin(sender, extension), sender.origin)
  for (const change of [
    { id: "another-extension" },
    { frameId: 1 },
    { tab: undefined },
    { tab: { id: -1 } },
    { origin: "https://cosmos.example" },
    { origin: "null" },
    { url: "invalid" },
    { url: undefined },
  ])
    assert.equal(senderOrigin({ ...sender, ...change }, extension), undefined)
})

test("only rehearsal builds allow HTTP on the two local demo hosts", () => {
  for (const rehearsal of [false, true]) {
    const read = (origin) => senderOrigin(page(origin), extension, rehearsal)
    assert.equal(read("https://cosmos.example"), "https://cosmos.example")
    assert.equal(read("http://cosmos.example"), undefined)
    for (const origin of ["http://localhost:4174", "http://127.0.0.1:4174"])
      assert.equal(read(origin), rehearsal ? origin : undefined)
  }
})
