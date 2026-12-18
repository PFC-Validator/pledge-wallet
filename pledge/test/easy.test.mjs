import { test } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { mnemonicToEntropy } from "@scure/bip39"
import { wordlist } from "@scure/bip39/wordlists/english.js"
import { lockAll, recoverAccounts, restoreCollection } from "../account.ts"
import {
  createRecovery,
  generateRecoveryPassword,
  checkRecoveryPassword,
  readRecovery,
  words,
  easyBook,
  openWords,
  sealWords,
  presets,
} from "../easyRecovery.ts"
import { passwordKey } from "../vault.ts"
import { protection } from "../deviceVault.ts"
import { encode, decode } from "../passkeys.ts"

test("24-word migration reproduces each supported Easy Wallet account and path without a BIP39 passphrase", async () => {
  for (const [index, preset] of presets.entries()) {
    const bytes = crypto.getRandomValues(new Uint8Array(33))
    bytes[32] = index
    const phrase = words(bytes)
    assert.equal(phrase.split(" ").length, 24)
    assert.ok(mnemonicToEntropy(phrase, wordlist).every((b, i) => b === bytes[i]))
    const book = await easyBook(bytes)
    const accounts = await recoverAccounts(phrase, 0)
    try {
      assert.equal(book.active.algo, preset.algo)
      assert.equal(book.active.path, "m/44'/" + preset.coin + "'/0'/0/0")
      assert.ok(
        accounts.some(
          (a) => a.address === book.active.address && a.algo === preset.algo,
        ),
      )
      assert.ok(!JSON.stringify(book).includes(phrase))
    } finally {
      lockAll(book)
      accounts.forEach((a) => a.lock())
      bytes.fill(0)
    }
  }
  assert.throws(() => words(new Uint8Array(32)))
  assert.throws(() => words(new Uint8Array(33).fill(255)))
})
test("generated recovery passwords use ten independent words from the bundled list", () => {
  assert.equal(new Set(wordlist).size, 2048)
  const first = generateRecoveryPassword()
  assert.ok(first !== generateRecoveryPassword())
  const parts = first.split("-")
  assert.ok(parts.length === 10 && parts.every((word) => wordlist.includes(word)))
  checkRecoveryPassword(first)
})

test("new recovery files reject short or predictable passwords, older files still open", async () => {
  for (const password of [
    "abcdefghijk",
    "   too short    ",
    "1".repeat(25),
    "-".repeat(24),
    "passwordpasswordpassword",
    "correct horse battery staple",
    "password123456789012345",
  ])
    await assert.rejects(createRecovery(password, 0), /unique|easy to guess/)
  const password = "password1234"
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const bytes = crypto.getRandomValues(new Uint8Array(33))
  bytes[32] = 0
  const file = JSON.stringify({
    format: "pledge-wallet/easy-recovery/v1",
    salt: encode(salt),
    seal: await sealWords(bytes, await passwordKey(password, salt), false),
  })
  const restored = await readRecovery(file, password)
  try {
    assert.ok(bytes.every((value, i) => restored[i] === value))
  } finally {
    restored.fill(0)
    bytes.fill(0)
  }
})

test("a new file accepts 12 characters, authenticates the preset and keeps raw material out of JSON", async () => {
  const password = randomUUID().slice(0, 12)
  const { file, name } = await createRecovery(password, 1)
  const bytes = await readRecovery(file, password)
  try {
    assert.equal(bytes[32], 1)
    const book = await easyBook(bytes)
    try {
      assert.equal(
        name,
        "pledge-easy-recovery-" + book.active.address.slice(-8) + ".json",
      )
    } finally {
      lockAll(book)
    }
    for (const value of [
      password,
      words(bytes),
      encode(bytes),
      encode(bytes.subarray(0, 32)),
    ])
      assert.ok(!file.includes(value))
    assert.equal(protection(file), undefined)
    await assert.rejects(restoreCollection(file, password))
    await assert.rejects(readRecovery(file, randomUUID()))
    const modified = JSON.parse(file)
    const data = decode(modified.seal.data)
    data[32] ^= 1
    modified.seal.data = encode(data)
    await assert.rejects(readRecovery(JSON.stringify(modified), password))
    await assert.rejects(readRecovery(" ".repeat(1025), password))
    await assert.rejects(createRecovery("short", 0))
    await assert.rejects(createRecovery(password, 3))
  } finally {
    bytes.fill(0)
  }
})
test("device and portable entropy seals cannot be exchanged, even with the same wrapping key", async () => {
  const key = await crypto.subtle.generateKey({ name: "AES-KW", length: 256 }, false, [
    "wrapKey",
    "unwrapKey",
  ])
  const bytes = new Uint8Array(33)
  const seal = await sealWords(bytes, key)
  await assert.rejects(openWords(seal, key, false))
  const file = await sealWords(bytes, key, false)
  await assert.rejects(openWords(file, key, true))
  assert.ok((await openWords(seal, key)).every((b) => b === 0))
})

test("Easy Wallet accepts existing native policies and bounds both YubiKey modes", async () => {
  const root = await crypto.subtle.generateKey({ name: "AES-KW", length: 256 }, true, [
    "wrapKey",
    "unwrapKey",
  ])
  const random = () => crypto.getRandomValues(new Uint8Array(32))
  const slot = () => ({
    id: encode(random()),
    publicKey: encode(Uint8Array.of(4, ...random(), ...random())),
    input: encode(random()),
    user: encode(random()),
    wrapped: encode(new Uint8Array(40)),
  })
  const original = {
    format: "pledge-wallet/device/v3",
    method: "easy",
    salt: encode(random()),
    slots: [slot(), slot(), slot()],
    recovery: await sealWords(new Uint8Array(33), root),
  }
  const read = (access, slots) =>
    protection(
      JSON.stringify({
        ...original,
        slots,
        access,
        dataKey: encode(new Uint8Array(40)),
        iv: "",
        encrypted: "",
      }),
    )
  const { slots } = original
  assert.equal(read(undefined, slots).count, 3)
  for (const access of ["key", "password-key"]) {
    for (const count of [1, 2]) {
      const policy = read(access, slots.slice(0, count))
      assert.equal(policy.method, "easy")
      assert.equal(policy.access, access)
      assert.equal(policy.count, count)
    }
    for (const invalid of [[], slots, [slots[0], slots[0]]])
      assert.equal(read(access, invalid).method, "invalid")
  }
  for (const bad of [null, false, "passkey", "password", "", "unknown"])
    assert.equal(read(bad, [slots[0]]).method, "invalid")
})
