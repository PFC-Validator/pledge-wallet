import assert from "node:assert/strict"
import { test } from "node:test"
import { bech32 } from "bech32"
import { reviewAmino, reviewMessage, verifyMessage } from "../amino.ts"
import { networkFor } from "../networks.ts"

const network = networkFor("cosmoshub-4")
const signer = bech32.encode("cosmos", bech32.toWords(new Uint8Array(20).fill(1)))
const target = bech32.encode("cosmos", bech32.toWords(new Uint8Array(20).fill(2)))
const amount = { denom: "uatom", amount: "9007199254740993" }
const account = {
  address: signer,
  hub: true,
  path: "m/44'/118'/0'/0/0",
  publicKey: new Uint8Array(33),
  algo: "secp256k1",
}

function payment() {
  return {
    chain_id: network.id,
    sequence: "1",
    fee: { gas: "200000", amount: [{ denom: "uatom", amount: "20" }] },
    msgs: [
      {
        type: "cosmos-sdk/MsgSend",
        value: { from_address: signer, to_address: target, amount: [{ ...amount }] },
      },
    ],
    account_number: "22",
    memo: "A&B",
  }
}

function review(doc, sign) {
  return reviewAmino(
    { ...account, sign },
    { chainId: network.id, signer, amino: JSON.stringify(doc) },
    network,
  )
}

test("Amino signs the reviewed canonical JSON only on approval", () => {
  const doc = payment()
  const signed = []
  const request = review(doc, (bytes) => {
    signed.push(new TextDecoder().decode(bytes))
    return Uint8Array.of(1)
  })
  assert.equal(request.draft.target, target)
  assert.equal(request.draft.amount, amount.amount)
  assert.equal(request.draft.denom, "uatom")
  assert.equal(request.draft.feeDenom, "uatom")
  doc.memo = "later change"
  assert.equal(signed.length, 0)
  assert.equal(request.approve().signature, "AQ==")
  assert.deepEqual(signed, [
    '{"account_number":"22","chain_id":"cosmoshub-4","fee":{"amount":[{"amount":"20","denom":"uatom"}],"gas":"200000"},' +
      '"memo":"A\\u0026B","msgs":[{"type":"cosmos-sdk/MsgSend","value":{"amount":[{"amount":"9007199254740993","denom":"uatom"}],' +
      '"from_address":"' +
      signer +
      '","to_address":"' +
      target +
      '"}}],"sequence":"1"}',
  ])
})

test("Amino delegation and governance expose reviewable details", () => {
  const doc = payment()
  const validator = bech32.encode("cosmosvaloper", bech32.decode(target).words)
  doc.msgs[0] = {
    type: "cosmos-sdk/MsgDelegate",
    value: { delegator_address: signer, validator_address: validator, amount },
  }
  const delegation = review(doc).draft
  assert.equal(delegation.action, "Delegate")
  assert.equal(delegation.target, validator)
  doc.msgs[0] = {
    type: "cosmos-sdk/MsgVote",
    value: { voter: signer, proposal_id: "12", option: 4 },
  }
  const vote = review(doc).draft
  assert.equal(vote.action, "Vote")
  assert.equal(vote.vote, "No with veto")
  assert.equal(vote.target, "12")
})

test("Amino requires one well-formed message and exact account and fee fields", () => {
  for (const change of [
    (doc) => (doc.chain_id = "phoenix-1"),
    (doc) => (doc.msgs[0].value.from_address = target),
    (doc) => (doc.msgs[0].value.extra = ""),
    (doc) => (doc.msgs[0].value.amount[0].amount = 1),
    (doc) => (doc.msgs[0].type = "bad type"),
    (doc) => doc.msgs.push(doc.msgs[0]),
    (doc) => (doc.fee.amount[0].denom = "uluna"),
    (doc) => (doc.fee.payer = target),
    (doc) => (doc.sequence = "18446744073709551616"),
    (doc) => (doc.account_number = 22),
    (doc) => (doc.timeout_height = "1"),
  ]) {
    const doc = payment()
    change(doc)
    assert.throws(() => review(doc), String(change))
  }
})

function message(data = "SGk=") {
  return {
    account_number: "0",
    chain_id: "",
    fee: { amount: [], gas: "0" },
    memo: "",
    msgs: [{ type: "sign/MsgSignData", value: { data, signer } }],
    sequence: "0",
  }
}

function requestFor(doc) {
  return { chainId: network.id, signer, amino: JSON.stringify(doc) }
}

test("ADR-36 approval signs only the reviewed canonical envelope", () => {
  const doc = message()
  const expected = JSON.stringify(doc)
  const signed = []
  const review = reviewMessage(
    {
      ...account,
      sign(bytes) {
        signed.push(new TextDecoder().decode(bytes))
        return Uint8Array.of(1)
      },
    },
    requestFor(doc),
    network,
  )
  doc.msgs[0].value.data = "QQ=="
  assert.equal(review.text, '"Hi"')
  assert.equal(review.length, 2)
  assert.equal(review.data, "SGk=")
  assert.deepEqual(signed, [])
  assert.equal(review.approve().signature, "AQ==")
  assert.deepEqual(signed, [expected])
})

test("ADR-36 shows controls, preserves exact bytes and distinguishes binary data", () => {
  const inspect = (bytes) =>
    reviewMessage(account, requestFor(message(bytes.toString("base64"))), network)
  const bytes = Buffer.from('\ufeff hello\n\u202e "👋" \0')
  const view = inspect(bytes)
  assert.equal(view.text, '"\\u{feff} hello\\n\\u{202e} \\"👋\\" \\u0000"')
  assert.equal(view.data, bytes.toString("base64"))
  assert.equal(inspect(Buffer.of(255)).text, undefined)
  assert.equal(inspect(Buffer.alloc(8192)).length, 8192)
  assert.throws(() => inspect(Buffer.alloc(8193)))
})

test("ADR-36 highlights binary, blank, invisible and control content for confirmation", () => {
  const inspect = (input) =>
    reviewMessage(
      account,
      requestFor(message(Buffer.from(input).toString("base64"))),
      network,
    )
  assert.equal(inspect("Login\nnonce = 42\t👋").warning, undefined)
  assert.equal(inspect("\\u{202e}").warning, undefined)
  assert.match(inspect(" \t\n").warning, /whitespace/)
  assert.match(inspect([255, 0]).warning, /binary/)
  for (const c of [
    "\u202e",
    "\u200b",
    "\u00a0",
    "\u034f",
    "\u2028",
    "\u2029",
    "\u0000",
  ]) {
    const view = inspect("a" + c + "b")
    assert.match(view.warning, /hidden/)
    assert.ok(!view.text.includes(c))
    assert.equal(view.data, Buffer.from("a" + c + "b").toString("base64"))
  }
})

test("ADR-36 confirmation is required before signing and scoped to one review", () => {
  let calls = 0
  const signer = {
    ...account,
    sign() {
      calls++
      return Uint8Array.of(1)
    },
  }
  const request = requestFor(message("/wA="))
  const first = reviewMessage(signer, request, network)
  const second = reviewMessage(signer, request, network)
  assert.throws(() => second.approve(), /Confirm/)
  assert.throws(() => second.approve(first.confirmation), /Confirm/)
  assert.equal(calls, 0)
  assert.equal(second.approve(second.confirmation).signature, "AQ==")
  assert.equal(calls, 1)
})

test("ADR-36 requires a single exact zero-fee document scoped to the selected account", () => {
  for (const change of [
    (d) => (d.account_number = "1"),
    (d) => (d.sequence = 0),
    (d) => (d.memo = "memo"),
    (d) => (d.chain_id = network.id),
    (d) => (d.fee.gas = "1"),
    (d) => (d.fee.amount = [amount]),
    (d) => (d.fee.payer = signer),
    (d) => (d.timeout_height = "0"),
    (d) => d.msgs.push(d.msgs[0]),
    (d) => (d.msgs[0].type = "cosmos-sdk/MsgSend"),
    (d) => (d.msgs[0].value.signer = target),
    (d) => (d.msgs[0].value.extra = "x"),
    (d) => (d.msgs[0].value.data = ""),
    (d) => (d.msgs[0].value.data = "SGk"),
    (d) => (d.msgs[0].value.data = "SGk=\n"),
    (d) => (d.msgs[0].value.data = "SGm="),
    (d) => (d.msgs[0].value.data = 123),
  ]) {
    const doc = message()
    change(doc)
    assert.throws(
      () => reviewMessage(account, requestFor(doc), network),
      String(change),
    )
  }
  const request = requestFor(message())
  assert.throws(() => reviewAmino(account, request, network))
  assert.throws(() =>
    reviewMessage({ ...account, algo: "ml_dsa_65" }, request, network),
  )
  assert.throws(() => reviewMessage(account, { ...request, signer: target }, network))
  assert.throws(() =>
    reviewMessage(account, { ...request, chainId: "phoenix-1" }, network),
  )
  assert.equal(verifyMessage(account, request, network, undefined), false)
})

test("custom Amino transactions require their own confirmation and preserve canonical signing", () => {
  const doc = payment()
  doc.msgs = [
    { type: "custom/MsgBid", value: { memo: "test\u202E", bid: "9007199254740993" } },
  ]
  let signed
  const req = review(doc, (bytes) => {
    signed = new TextDecoder().decode(bytes)
    return Uint8Array.of(3)
  })
  assert.equal(req.draft.custom.type, "custom/MsgBid")
  assert.ok(req.draft.custom.json.includes("\\u202e"))
  assert.throws(() => req.approve())
  assert.throws(() => req.approve(review(doc).confirmation))
  assert.equal(signed, undefined)
  req.approve(req.confirmation)
  assert.ok(signed.includes('"value":{"bid":"9007199254740993","memo":'))
  assert.deepEqual(JSON.parse(signed), doc)
  doc.msgs[0].value.bid = Number.MAX_SAFE_INTEGER + 1
  assert.throws(() => review(doc))
  doc.msgs = [{ type: "sign/MsgSignData", value: { signer, data: "AQ==" } }]
  assert.throws(() => review(doc))
})
