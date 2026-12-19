import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { createHmac, generateKeyPairSync, randomUUID, sign } from "node:crypto"
import { sha256 } from "@noble/hashes/sha2.js"
import {
  addAccount,
  generatePhrase,
  lockAll,
  restoreCollection,
  rootFromPhrase,
  saveCollection,
} from "../account.ts"
import {
  disableQuickUnlock,
  enableQuickUnlock,
  protection,
  unlockDevice,
  unlockQuick,
  updateQuick,
} from "../deviceVault.ts"
import { encode, fresh, PrfUnavailable } from "../passkeys.ts"
import {
  disableAndSaveQuick,
  readSavedCopy,
  savedWalletsKey,
  updateSavedCopy,
} from "../savedCopy.ts"

// Simulate the browser boundary only. The wallet still verifies the origin,
// challenge, signature and user verification and performs all key wrapping.
const origin = "chrome-extension://example"
const text = new TextEncoder()
class PublicKeyCredential {}
class AuthenticatorAttestationResponse {}
class AuthenticatorAssertionResponse {}

function platformCredential() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  })
  const id = fresh(),
    secret = fresh()
  function credential(challenge, create) {
    const data = new Uint8Array(create ? 56 + id.length : 37)
    data.set(sha256(text.encode(origin)))
    data[32] = create ? 0x45 : 0x05 // User present and verified, plus attested data on create.
    const client = text.encode(
      JSON.stringify({
        origin,
        challenge: encode(challenge),
        type: create ? "webauthn.create" : "webauthn.get",
        crossOrigin: false,
      }),
    )
    const response = create
      ? new AuthenticatorAttestationResponse()
      : new AuthenticatorAssertionResponse()
    response.clientDataJSON = client.buffer
    if (create) {
      data[54] = id.length
      data.set(id, 55)
      response.getAuthenticatorData = () => data.buffer
      response.getPublicKeyAlgorithm = () => -7
      response.getPublicKey = () =>
        Uint8Array.from(publicKey.export({ format: "der", type: "spki" })).buffer
    } else {
      response.authenticatorData = data.buffer
      response.userHandle = null
      response.signature = Uint8Array.from(
        sign("sha256", Buffer.concat([data, sha256(client)]), privateKey),
      ).buffer
    }
    return Object.assign(new PublicKeyCredential(), {
      rawId: id.buffer,
      id: encode(id),
      authenticatorAttachment: "platform",
      response,
    })
  }
  return {
    async create({ publicKey: options }) {
      assert.equal(options.authenticatorSelection.authenticatorAttachment, "platform")
      assert.equal(options.authenticatorSelection.userVerification, "required")
      const c = credential(options.challenge, true)
      c.getClientExtensionResults = () => ({ prf: { enabled: true } })
      return c
    },
    async get({ publicKey: options }) {
      assert.equal(options.userVerification, "required")
      assert.deepEqual(options.allowCredentials, [
        { type: "public-key", id, transports: ["internal"] },
      ])
      const c = credential(options.challenge, false)
      const output = createHmac("sha256", secret)
        .update(options.extensions.prf.eval.first)
        .digest()
      c.getClientExtensionResults = () => ({
        prf: { results: { first: Uint8Array.from(output).buffer } },
      })
      return c
    },
  }
}

function install(name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { value, configurable: true })
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous)
    else delete globalThis[name]
  })
}
const storage = new Map()
install("__EXTENSION_PROTOCOL__", "chrome-extension:")
install("location", { origin, protocol: "chrome-extension:" })
install("chrome", { runtime: { getURL: () => origin + "/" } })
install("PublicKeyCredential", PublicKeyCredential)
install("AuthenticatorAttestationResponse", AuthenticatorAttestationResponse)
install("AuthenticatorAssertionResponse", AuthenticatorAssertionResponse)
install("window", { PublicKeyCredential })
window.top = window
install("localStorage", {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
})
install("navigator", {
  credentials: platformCredential(),
  locks: { request: async (key, run) => run() },
})

const password = randomUUID()
const signal = new AbortController().signal
const terra = { algo: "secp256k1", coin: 330 }
let standard, quick, expected

function summary(book) {
  return {
    active: book.active.address,
    groups: book.groups.map(({ name, root, accounts }) => ({
      name,
      root: root.id,
      addresses: accounts.map((a) => a.address),
    })),
  }
}
function checkAndLock(book, original = expected) {
  try {
    assert.deepEqual(summary(book), original)
  } finally {
    lockAll(book)
  }
}
before(async () => {
  const root = await rootFromPhrase(generatePhrase(12))
  const first = addAccount(undefined, root.derive(0, terra), root, "Test collection")
  const book = addAccount(
    first,
    root.derive(3, { algo: "secp256k1", coin: 118, hub: true }),
    root,
  )
  try {
    expected = summary(book)
    standard = await saveCollection(book, password)
  } finally {
    lockAll(book)
  }
  quick = await enableQuickUnlock(standard, password, signal)
})

test("either method opens the original accounts and password attempts never prompt", async (t) => {
  assert.equal(protection(quick).method, "quick")
  for (const value of [
    password,
    expected.active,
    expected.groups[0].name,
    expected.groups[0].root,
  ])
    assert.ok(!quick.includes(value))
  checkAndLock(await unlockQuick(quick, undefined, signal))
  const original = navigator.credentials.get
  const get = t.mock.method(navigator.credentials, "get", async (request) => {
    const credential = await original(request)
    credential.getClientExtensionResults = () => ({})
    return credential
  })
  await assert.rejects(unlockQuick(quick, undefined, signal), PrfUnavailable)
  get.mock.resetCalls()
  const create = t.mock.method(navigator.credentials, "create")
  checkAndLock(await unlockQuick(quick, password, signal))
  await assert.rejects(unlockQuick(quick, randomUUID(), signal))
  await assert.rejects(unlockQuick(quick, "", signal))
  await assert.rejects(enableQuickUnlock(standard, randomUUID(), signal))
  await assert.rejects(enableQuickUnlock(quick, password, signal))
  await assert.rejects(unlockDevice(quick, password, 0, signal))
  assert.equal(get.mock.callCount(), 0)
  assert.equal(create.mock.callCount(), 0)
})

test("both unlock methods authenticate the other method's wrapped key", async () => {
  const record = JSON.parse(quick)
  const slot = record.slots[0]
  const changed = (changes) => JSON.stringify({ ...record, ...changes })
  assert.equal(protection(changed({ passwordWrapped: undefined })).method, "invalid")
  assert.equal(protection(changed({ slots: [slot, slot] })).method, "invalid")
  await assert.rejects(
    unlockQuick(changed({ passwordWrapped: slot.wrapped }), undefined, signal),
  )
  await assert.rejects(
    unlockQuick(
      changed({ slots: [{ ...slot, wrapped: record.passwordWrapped }] }),
      password,
      signal,
    ),
  )
  await assert.rejects(restoreCollection(quick, password))
})

test("saving another account refreshes the data key and keeps both methods usable", async (t) => {
  const book = await unlockQuick(quick, undefined, signal)
  const root = book.groups[0].root
  const next = addAccount(book, root.derive(7, terra), root)
  try {
    const get = t.mock.method(navigator.credentials, "get")
    await assert.rejects(updateQuick(next, quick, randomUUID(), signal))
    const updated = await updateQuick(next, quick, password, signal)
    assert.equal(get.mock.callCount(), 0)
    assert.equal(protection(updated).method, "quick")
    assert.notEqual(JSON.parse(updated).dataKey, JSON.parse(quick).dataKey)
    for (const method of [undefined, password])
      checkAndLock(await unlockQuick(updated, method, signal), summary(next))
  } finally {
    lockAll(next)
  }
})

test("only explicit removal with the current password can drop quick unlock", async () => {
  storage.set(savedWalletsKey, quick)
  const passkey = JSON.parse(quick)
  passkey.method = "passkey"
  delete passkey.passwordWrapped
  assert.equal(protection(JSON.stringify(passkey)).method, "passkey")
  await assert.rejects(updateSavedCopy(quick, JSON.stringify(passkey), () => true))
  await assert.rejects(updateSavedCopy(quick, standard, () => true))
  await assert.rejects(
    disableAndSaveQuick(quick, randomUUID(), undefined, signal, () => true),
  )
  assert.equal(readSavedCopy(), quick)
  const disabled = await disableQuickUnlock(quick, password, undefined, signal)
  assert.equal(protection(disabled), undefined)
  checkAndLock(await restoreCollection(disabled, password))
})

test("locking the wallet while removal waits to write preserves the saved copy", async (t) => {
  storage.set(savedWalletsKey, quick)
  const controller = new AbortController()
  t.mock.method(navigator.locks, "request", async (key, run) => {
    controller.abort()
    return run()
  })
  assert.equal(
    await disableAndSaveQuick(
      quick,
      password,
      undefined,
      controller.signal,
      () => true,
    ),
    false,
  )
  assert.equal(readSavedCopy(), quick)
})

test("a competing save during removal wins even after successful verification", async (t) => {
  storage.set(savedWalletsKey, quick)
  t.mock.method(navigator.locks, "request", async (key, run) => {
    assert.equal(key, savedWalletsKey)
    storage.set(key, standard)
    return run()
  })
  await assert.rejects(
    disableAndSaveQuick(quick, password, undefined, signal, () => true),
    /saved copy changed/i,
  )
  assert.equal(readSavedCopy(), standard)
})

test("explicit password rotation removes the platform option and keeps the saved accounts", async () => {
  storage.set(savedWalletsKey, quick)
  const next = randomUUID()
  const changed = await disableAndSaveQuick(quick, password, next, signal, () => true)
  assert.equal(readSavedCopy(), changed)
  assert.equal(protection(changed), undefined)
  await assert.rejects(restoreCollection(changed, password))
  checkAndLock(await restoreCollection(changed, next))
})
