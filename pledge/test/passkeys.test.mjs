import { test } from "node:test"
import assert from "node:assert/strict"
import { sha256 } from "@noble/hashes/sha2.js"
import { verifyContext, encode, fresh } from "../passkeys.ts"
import { protection } from "../deviceVault.ts"
import { restoreCollection } from "../account.ts"

const origin = "chrome-extension://example"
const text = new TextEncoder()
const challenge = fresh()
const client = {
  origin,
  challenge: encode(challenge),
  type: "webauthn.get",
  crossOrigin: false,
}
function check(
  overrides = {},
  flags = 5,
  mode = "security-key",
  rp = origin,
  dataLength = 37,
) {
  const bytes = new Uint8Array(37)
  bytes.set(sha256(text.encode(rp)))
  bytes[32] = flags
  verifyContext(
    origin,
    challenge,
    "webauthn.get",
    mode,
    text.encode(JSON.stringify({ ...client, ...overrides })).buffer,
    bytes.slice(0, dataLength),
  )
}
test("assertions require the precise origin, RP, ceremony and one-time challenge", () => {
  check()
  for (const change of [
    { origin: "https://example.com" },
    { type: "webauthn.create" },
    { challenge: encode(fresh()) },
    { crossOrigin: true },
    { topOrigin: origin },
  ])
    assert.throws(() => check(change))
  assert.throws(() => check({}, 5, "passkey", "example"))
  assert.throws(() => check({}, 5, "passkey", origin, 36))
})
test("both unlock methods require presence and verification, only platform passkeys may sync", () => {
  for (const method of ["passkey", "security-key"]) {
    for (const flags of [0, 1, 4, 69, 21]) assert.throws(() => check({}, flags, method))
  }
  for (const flags of [13, 29]) {
    check({}, flags, "passkey")
    assert.throws(() => check({}, flags, "security-key"))
  }
})
test("malformed credential policies cannot become an ordinary password unlock", async () => {
  const slot = {
    id: encode(fresh()),
    publicKey: encode(new Uint8Array(65)),
    input: encode(fresh()),
    user: encode(fresh()),
    wrapped: encode(new Uint8Array(40)),
  }
  const record = {
    format: "pledge-wallet/device/v3",
    method: "passkey",
    salt: encode(fresh()),
    slots: [slot],
    dataKey: slot.wrapped,
    iv: "",
    encrypted: "",
  }
  for (const change of [
    { slots: [] },
    { slots: [slot, slot] },
    { method: "password" },
    { method: "security-key", slots: [slot, slot] },
    { salt: "invalid" },
    { slots: [{ ...slot, id: "" }] },
  ]) {
    const file = JSON.stringify({ ...record, ...change })
    assert.equal(protection(file).method, "invalid")
    await assert.rejects(restoreCollection(file, "test-only-password"))
  }
})
