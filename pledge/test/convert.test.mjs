import test from "node:test"
import assert from "node:assert/strict"
import { TxRaw, TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { generatePhrase, rootFromPhrase } from "../account.ts"
import { convertPosition, parseQuote, prepareConvert } from "../convert.ts"
import { converter, lsts } from "../converter-pin.ts"
import { sendRelay } from "../registry-relay.ts"
import { fixture, quoteFor } from "./stake-fixture.mjs"

test("Pledge-2 conversion signs only the reviewed terms", async (t) => {
  const root = await rootFromPhrase(generatePhrase(12))
  const account = root.derive(0, { algo: "ml_dsa_65", coin: 330 })
  const signal = new AbortController().signal
  const f = fixture()
  f.sender = account.address
  f.reject = true
  globalThis.chrome = { runtime: { sendMessage: f.mock } }
  t.after(() => {
    account.lock()
    root.lock()
    delete globalThis.chrome
  })
  const prepare = (value = "200", lst = "ampLUNA") =>
    prepareConvert(account, lst, value, signal)
  assert.deepEqual(await convertPosition(account, signal), {
    luna: 10000000n,
    ampLUNA: 200000000n,
    bLUNA: 200000000n,
  })
  for (const lst of ["ampLUNA", "bLUNA"]) {
    const review = await prepare("200", lst)
    assert.deepEqual(f.queries.at(-1), {
      quote: {
        asset: "cw20:" + lsts[lst],
        amount: "200000000",
        route: "swap_only",
      },
    })
    const { confirmation } = review.submit()
    assert.match(await confirmation, /rejected/)
    assert.throws(() => review.submit())
    const raw = TxRaw.decode(f.sent.at(-1)),
      body = TxBody.decode(raw.bodyBytes)
    assert.equal(body.timeoutHeight, 25000019n)
    assert.equal(body.messages.length, 1)
    assert.equal(body.messages[0].typeUrl, MsgExecuteContract.typeUrl)
    const msg = MsgExecuteContract.decode(body.messages[0].value)
    assert.equal(msg.sender, account.address)
    assert.equal(msg.contract, lsts[lst])
    assert.deepEqual(msg.funds, [])
    const { send } = JSON.parse(Buffer.from(msg.msg).toString())
    assert.equal(send.contract, converter.address)
    assert.equal(send.amount, "200000000")
    const q = quoteFor(200000000n)
    // Signing the preview instead of the suggested minimum fails once rewards accrue.
    assert.deepEqual(JSON.parse(atob(send.msg)), {
      convert: {
        route: "swap_only",
        min_xluna: q.suggested_min_xluna,
        min_luna: null,
        quoted_luna: q.quoted_luna,
        deadline_height: 25000020,
        expected_terms_version: 3,
      },
    })
    const { fee } = AuthInfo.decode(raw.authInfoBytes)
    assert.equal(fee.gasLimit, 12000000n)
    assert.deepEqual(fee.amount, [{ denom: "uluna", amount: "300000" }])
  }
  await assert.rejects(
    prepareConvert({ ...account, keystone: true }, "ampLUNA", "1", signal),
  )
  await assert.rejects(prepare("200.000001"), /Insufficient ampLUNA/)
  await assert.rejects(prepare("0"), /positive/)
  await assert.rejects(prepare("1.0000001"), /decimal/)
  await assert.rejects(prepare("1", "toString"), /Unsupported/)
  f.quote = {
    sale: {
      available: false,
      reason: "the sale returns less than the redemption floor",
    },
  }
  await assert.rejects(prepare("10", "bLUNA"), /more than 5% below/)
  f.quote = undefined
  f.luna = "299999"
  await assert.rejects(prepare(), /fee/)
  f.luna = "10000000"
  f.checksum = "00".repeat(32)
  await assert.rejects(prepare(), /checksum/)
  await assert.rejects(convertPosition(account, signal), /checksum/)
  f.checksum = converter.checksum
  f.network = "wrong"
  await assert.rejects(prepare(), /network/)
  assert.equal(f.sent.length, 2)
})

test("converter quotes with altered terms are rejected", () => {
  const amount = 200000000n
  const parse = (change) =>
    parseQuote(JSON.stringify({ ...quoteFor(amount), ...change }), amount)
  const good = parse({})
  assert.equal(good.terms, 3)
  const up = (key, n = 1n) => ({
    [key]: String(BigInt(quoteFor(amount)[key]) + n),
  })
  for (const change of [
    up("h"),
    up("r"),
    up("m"),
    up("p"),
    up("quoted_luna"),
    { issuer_value: "0" },
    { issuer_value: "600000000" },
    { min_sale_output: "0" },
    up("min_sale_output", 10000000n),
    { suggested_min_xluna: "0" },
    { suggested_min_xluna: "1" },
    up("suggested_min_xluna", 1000000n),
    { previewed_x: null },
    { quoted_luna: "-1" },
    { terms_version: 0 },
    { terms_version: "3" },
  ])
    assert.throws(() => parse(change), /Could not verify/, JSON.stringify(change))
  // Remote text never reaches the screen.
  for (const reason of ["<b>send funds</b>", "constructor", null, 4])
    assert.throws(() => parse({ sale: { available: false, reason } }), {
      message: "This conversion is unavailable right now.",
    })
})

test("contract reads for conversions stay on Pledge-2", async () => {
  const path =
    "/abci_query?" +
    new URLSearchParams({
      path: JSON.stringify("/cosmwasm.wasm.v1.Query/SmartContractState"),
      data: "0x00",
      height: "25000000",
    })
  for (const slug of ["osmosis", "cosmoshub"])
    await assert.rejects(sendRelay(slug, path), /Invalid send query/)
  await assert.rejects(
    sendRelay("pledge-2", path.replace("SmartContractState", "RawContractState")),
    /Invalid send query/,
  )
})
