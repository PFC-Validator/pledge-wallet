import { test } from "node:test"
import assert from "node:assert/strict"
import { generateKeyPairSync, sign } from "node:crypto"
import { sha256 } from "@noble/hashes/sha2.js"
import {
  verifyContext,
  encode,
  fresh,
  registrationKey,
  verifyAssertion,
  credentialKey,
} from "../passkeys.ts"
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
function deviceRecord(publicKey) {
  const slot = {
    id: encode(fresh()),
    publicKey,
    input: encode(fresh()),
    user: encode(fresh()),
    wrapped: encode(new Uint8Array(40)),
  }
  return {
    format: "pledge-wallet/device/v3",
    method: "passkey",
    salt: encode(fresh()),
    slots: [slot],
    dataKey: slot.wrapped,
    iv: "",
    encrypted: "",
  }
}
test("malformed credential policies cannot become an ordinary password unlock", async () => {
  const record = deviceRecord(encode(Uint8Array.of(4, ...fresh(), ...fresh())))
  const [slot] = record.slots
  for (const change of [
    { slots: [{ ...slot, publicKey: "rs256:" + slot.publicKey }] },
    { slots: [{ ...slot, publicKey: "other:" + slot.publicKey }] },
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

for (const alg of [-7, -257]) {
  test(
    (alg === -7 ? "ES256" : "RS256") +
      " enrollment binds the key and assertion to the ceremony",
    async () => {
      const { publicKey, privateKey } =
        alg === -7
          ? generateKeyPairSync("ec", { namedCurve: "prime256v1" })
          : generateKeyPairSync("rsa", { modulusLength: 2048 })
      const spki = Uint8Array.from(
        publicKey.export({ format: "der", type: "spki" }),
      ).buffer
      const stored = await registrationKey(alg, spki)
      assert.equal(credentialKey(stored).algorithm, alg)
      assert.equal(protection(JSON.stringify(deviceRecord(stored))).method, "passkey")
      if (alg === -7) {
        const { x, y } = publicKey.export({ format: "jwk" })
        const raw = Buffer.concat([
          Buffer.of(4),
          Buffer.from(x, "base64url"),
          Buffer.from(y, "base64url"),
        ])
        assert.equal(stored, encode(raw))
      } else {
        assert.equal(stored, "rs256:" + encode(new Uint8Array(spki)))
        assert.throws(() => credentialKey(stored.slice("rs256:".length)))
      }
      await assert.rejects(registrationKey(alg === -7 ? -257 : -7, spki))
      await assert.rejects(registrationKey(-8, spki))
      const data = new Uint8Array(37)
      data.set(sha256(text.encode(origin)))
      data[32] = 5
      const json = text.encode(JSON.stringify(client))
      const signed = Buffer.concat([data, sha256(json)])
      const signature = Uint8Array.from(sign("sha256", signed, privateKey))
      assert.equal(
        await verifyAssertion(stored, signature.buffer, data, json.buffer),
        true,
      )
      assert.equal(
        await verifyAssertion(stored, signature.buffer, data, fresh().buffer),
        false,
      )
      const altered = data.slice()
      altered[36] ^= 1
      assert.equal(
        await verifyAssertion(stored, signature.buffer, altered, json.buffer),
        false,
      )
      signature[signature.length - 1] ^= 1
      assert.equal(
        await verifyAssertion(stored, signature.buffer, data, json.buffer),
        false,
      )
    },
  )
}

test("RS256 enrollment rejects unsupported key sizes", async () => {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 1024 })
  const spki = Uint8Array.from(publicKey.export({ format: "der", type: "spki" })).buffer
  await assert.rejects(registrationKey(-257, spki), /Unsupported RSA credential size/)
})
