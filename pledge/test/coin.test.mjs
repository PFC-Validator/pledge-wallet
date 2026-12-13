import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import {
  addAccount,
  generatePhrase,
  lockAll,
  restoreAccount,
  restoreCollection,
  rootFromPhrase,
  saveCollection,
} from "../account.ts"
import { derivationPath, parsePath } from "../algorithms.ts"

test("custom Cosmos paths retain their address and index through all backup types", async () => {
  const password = randomUUID()
  const root = await rootFromPhrase(generatePhrase(12))
  const choice = { algo: "secp256k1", coin: 529 }
  const account = root.derive(3, choice)
  const next = root.derive(4, choice)
  const book = addAccount(addAccount(undefined, account, root), next, root)
  assert.match(account.address, /^cosmos1/)
  assert.equal(account.path, "m/44'/529'/0'/0/3")
  assert.equal(account.coinType, 529)
  assert.equal(account.custom, true)
  assert.equal(account.hub, false)
  assert.notEqual(account.address, next.address)
  const file = await account.backup(password)
  const imported = await restoreAccount(file, password)
  assert.equal(imported.path, account.path)
  assert.equal(imported.address, account.address)
  const single = addAccount(undefined, imported)
  for (const original of [book, single]) {
    const restored = await restoreCollection(
      await saveCollection(original, password),
      password,
    )
    assert.equal(restored.active.address, original.active.address)
    assert.equal(restored.active.coinType, 529)
    assert.equal(restored.active.custom, true)
    lockAll(restored)
    lockAll(original)
  }
})

test("custom coin paths require a canonical non-EVM coin number and secp256k1", async () => {
  const root = await rootFromPhrase(generatePhrase(12))
  try {
    for (const coin of [-1, 0.25, 60, 2 ** 31, NaN])
      assert.throws(() => root.derive(0, { algo: "secp256k1", coin }), /path/)
    assert.throws(() => root.derive(0, { algo: "ml_dsa_65", coin: 529 }), /secp256k1/)
    assert.throws(() => parsePath("m/44'/0529'/0'/0/0"), /path/)
    assert.deepEqual(parsePath(derivationPath(2147483647, 1000000)), {
      coin: 2147483647,
      index: 1000000,
    })
  } finally {
    root.lock()
  }
})
