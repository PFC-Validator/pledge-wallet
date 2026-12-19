import assert from "node:assert/strict"
import { test } from "node:test"
import { encode, Tagged } from "cborg"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { SignDoc, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { chainAccount } from "../chainAccount.ts"
import { networkFor } from "../networks.ts"
import { prepare, buildSignDoc } from "../transaction.ts"
import { reviewDirect } from "../direct.ts"
import { reviewAmino } from "../amino.ts"
import { bech32 } from "bech32"
import {
  receiveAddress,
  pairAccounts,
  deviceReview,
  UnsupportedKeystonePath,
} from "../keystone.ts"
import { reader, frames, readCBOR, DamagedFrame, MixedCodes } from "../ur.ts"
// Generated independently using @keystonehq/bc-ur-registry 0.8.1,
// @keystonehq/bc-ur-registry-cosmos 0.5.3 and @ngraveio/bc-ur 1.1.13.
import fixture from "./keystone-fixtures.json" with { type: "json" }

const pair = "crypto-multi-accounts",
  type = "cosmos-sign-request"
const pub = reader(pair)(fixture.single).data
const [account] = pairAccounts(pub)
const chain = "cosmoshub-4"
const secret = new Uint8Array(32).fill(7) // synthetic test data only
const draft = {
  action: "Vote",
  target: "11",
  vote: "Yes",
  amount: "",
  fee: "100",
  gas: "200000",
  accountNumber: "3",
  sequence: "4",
  memo: "",
}
function decodeRequest({ codes }) {
  const read = reader(type)
  return readCBOR(codes.map(read).at(-1).data)
}
function respond(request) {
  return encode(
    new Map([
      [1, request.get(1)],
      [2, secp256k1.sign(request.get(2), secret)],
      [3, account.publicKey],
    ]),
  )
}

test("receive QRs are only watchable wallet addresses with matching schemes", () => {
  const terra = bech32.encode("terra", bech32.toWords(new Uint8Array(20)))
  for (const text of [
    terra,
    terra.toUpperCase(),
    "terra:" + terra,
    "terra://" + terra,
  ]) {
    assert.deepEqual(receiveAddress(text), { address: terra, chainId: "phoenix-1" })
  }
  assert.deepEqual(receiveAddress(fixture.address), {
    address: fixture.address,
    chainId: chain,
  })
  for (const invalid of [
    fixture.single,
    fixture.signature,
    fixture.keplr,
    "cosmos:" + terra,
    "terra:" + fixture.address,
    terra + "?amount=4",
    terra + "#memo",
    terra.slice(0, -1),
    "T" + terra.slice(1),
    bech32.encode("terra", bech32.toWords(new Uint8Array(32))),
    bech32.encode("osmo", bech32.toWords(new Uint8Array(20))),
  ])
    assert.equal(receiveAddress(invalid), undefined)
})

test("Keystone public export and mixed fountain frames match registry vectors", () => {
  const read = reader(pair)
  assert.deepEqual(fixture.mixed.map(read).at(-1).data, pub)
  assert.equal(account.address, fixture.address)
  assert.equal(account.sign, undefined)
  assert.equal(account.path, "m/44'/118'/0'/0/0")
  assert.equal(chainAccount(account, networkFor(chain)), account)
  assert.equal(chainAccount(account, networkFor("phoenix-1")), undefined)
  assert.equal(chainAccount(account, { ...networkFor(chain), custom: true }), undefined)
})
// The static fixture uses the eight Keplr coin types and synthetic keys
// from repeated bytes 7 through 14, encoded by the registry above.
test("a static Keplr export offers only the two supported public accounts", () => {
  const data = reader(pair)(fixture.keplr).data
  const accounts = pairAccounts(data)
  assert.deepEqual(
    accounts.map((a) => a.path),
    ["m/44'/118'/0'/0/0", "m/44'/330'/0'/0/0"],
  )
  assert.equal(accounts[0].address, fixture.address)
  assert.match(accounts[1].address, /^terra1/)
  const foreign = readCBOR(data)
  foreign.set(2, foreign.get(2).slice(1, -1))
  assert.throws(() => pairAccounts(encode(foreign)), UnsupportedKeystonePath)
})
test("a damaged frame preserves verified progress but a different export requires a reset", () => {
  const read = reader(pair)
  const [first, second, ...rest] = fixture.mixed
  const progress = read(first).progress
  assert.throws(() => read(second.slice(0, -1)), DamagedFrame)
  assert.equal(read(first).progress, progress)
  assert.deepEqual([second, ...rest].map(read).at(-1).data, pub)
  const mixed = reader(pair)
  mixed(first)
  assert.throws(() => mixed(fixture.keplr), MixedCodes)
})
test("invalid frames, foreign paths and private records fail closed", () => {
  assert.throws(() => reader(pair)(fixture.signature))
  assert.throws(() => reader(pair)(fixture.single.slice(0, -2) + "ae"))
  assert.throws(() => reader(pair)("x".repeat(4097)))
  assert.throws(() => frames(type, new Uint8Array(16385)))
  const read = reader(type)
  const a = frames(type, new Uint8Array(1024)),
    b = frames(type, new Uint8Array(1024).fill(3))
  assert.equal(read(a[3]).progress, read(a[3]).progress)
  assert.throws(() => read(b[2]), /Mixed/)
  for (const change of [
    (hd) => hd.set(1, true),
    (hd) => hd.set(2, true),
    (hd) => hd.set(3, new Uint8Array(33)),
    (_, origin) => origin.set(2, 123),
    (_, origin) => origin.set(3, 4),
    (_, origin) => (origin.get(1)[3] = false),
    (_, origin) => (origin.get(1)[2] = 60),
    (_, origin) => (origin.get(1)[8] = 2 ** 31),
    (_, __, data) => data.get(2).push(data.get(2)[0]),
    (hd) => hd.set(6, new Tagged(305, hd.get(6).value)),
  ]) {
    const data = readCBOR(pub),
      hd = data.get(2)[0].value
    change(hd, hd.get(6).value, data)
    assert.throws(() => pairAccounts(encode(data)))
  }
  const terra = readCBOR(pub)
  terra.get(2)[0].value.get(6).value.get(1)[2] = 330
  const [paired] = pairAccounts(encode(terra))
  assert.equal(paired.keystone.chainId, "phoenix-1")
  assert.match(paired.address, /^terra1/)
  assert.equal(decodeRequest(prepare(paired, draft).device).get(5)[0], paired.address)
})
test("registry request matches byte for byte and signature is bound to ID, key and original document", (t) => {
  t.mock.method(crypto, "randomUUID", () => fixture.uuid)
  const doc = new TextEncoder().encode("test-only")
  const device = deviceReview(account, chain, "Send", doc, "direct")
  doc.fill(0)
  assert.equal(
    Buffer.from(reader(type)(device.codes[0]).data).toString("hex"),
    fixture.request,
  )
  const response = reader("cosmos-signature")(fixture.signature).data
  for (const field of [1, 2, 3]) {
    const record = readCBOR(response)
    const bytes = field === 1 ? record.get(1).value : record.get(field)
    bytes[0] ^= 1
    assert.throws(() => device.finish(encode(record)))
  }
  assert.throws(() =>
    deviceReview(account, chain, "Send", doc, "direct").finish(response),
  )
  assert.throws(() => deviceReview(account, "phoenix-1", "Send", doc, "direct"))
  for (const action of ["Custom message", "Astroport swap", "Edit validator"])
    assert.throws(() => deviceReview(account, chain, action, doc, "direct"))
  assert.equal(device.check(response).length, 64)
  device.finish(response)
  assert.throws(() => device.finish(response))
})
test("signed Direct export and site review use the exact same bytes, with independent IDs", () => {
  const doc = buildSignDoc(account, draft, chain)
  const prepared = prepare(account, draft)
  const base64 = (data) => Buffer.from(data).toString("base64")
  const direct = reviewDirect(account, {
    chainId: chain,
    signer: account.address,
    accountNumber: "3",
    bodyBytes: base64(doc.bodyBytes),
    authInfoBytes: base64(doc.authInfoBytes),
  })
  const one = decodeRequest(prepared.device),
    two = decodeRequest(direct.device)
  assert.equal(one.get(3), 2)
  assert.deepEqual(one.get(2), SignDoc.encode(doc).finish())
  assert.deepEqual(one.get(2), two.get(2))
  assert.throws(() => prepared.sign())
  assert.throws(() => direct.approve(undefined, respond(one)))
  const raw = TxRaw.decode(Buffer.from(prepared.sign(respond(one)).tx_bytes, "base64"))
  assert.equal(
    base64(raw.signatures[0]),
    direct.approve(undefined, respond(two)).signature,
  )
  assert.equal(base64(raw.bodyBytes), base64(doc.bodyBytes))
})
test("Amino request carries canonical typed data and requires a verified response", () => {
  const doc = {
    chain_id: chain,
    account_number: "3",
    sequence: "4",
    fee: { gas: "200000", amount: [{ denom: "uatom", amount: "100" }] },
    memo: "",
    msgs: [
      {
        type: "cosmos-sdk/MsgVote",
        value: { proposal_id: "11", option: 1, voter: account.address },
      },
    ],
  }
  const review = reviewAmino(
    account,
    { chainId: chain, signer: account.address, amino: JSON.stringify(doc) },
    networkFor(chain),
  )
  const request = decodeRequest(review.device)
  assert.equal(request.get(3), 1)
  assert.deepEqual(JSON.parse(new TextDecoder().decode(request.get(2))), doc)
  assert.throws(() => review.approve())
  assert.ok(review.approve(undefined, respond(request)).signature)
})
