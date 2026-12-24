import test from "node:test"
import assert from "node:assert/strict"
import { TxRaw, TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { Coin } from "cosmjs-types/cosmos/base/v1beta1/coin"
import { generatePhrase, rootFromPhrase } from "../account.ts"
import { prepareStake, stakeRedemptions, stakePosition, stakeQuote } from "../stake.ts"
import { sendRelay } from "../registry-relay.ts"
import { fields } from "../portfolio/rpc.ts"
import { fixture } from "./stake-fixture.mjs"

test("Pledge-2 self-only deposit, queued redemption and allocated claim", async (t) => {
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
  const prepare = (intent) => prepareStake(account, intent, signal)
  const bond = { kind: "Bond", value: "1" }
  const redeem = { kind: "Redeem", value: "1" }
  const claim = { kind: "Claim", batch: 7n, key: new Uint8Array() }
  async function sign(intent, type) {
    const review = await prepare(intent)
    const { confirmation } = review.submit()
    assert.match(await confirmation, /rejected/)
    assert.throws(() => review.submit())
    const raw = TxRaw.decode(f.sent.at(-1)),
      body = TxBody.decode(raw.bodyBytes)
    assert.equal(body.timeoutHeight, 25000019n)
    assert.equal(body.messages.length, 1)
    assert.equal(body.messages[0].typeUrl, "/phoenix.liquidstaking.v1.Msg" + type)
    const msg = fields(body.messages[0].value)
    assert.equal(msg.text(1), account.address)
    assert.equal(msg.text(type === "Claim" ? 3 : 2), account.address)
    assert.deepEqual(AuthInfo.decode(raw.authInfoBytes).fee.amount, [
      { denom: "uluna", amount: String(review.fee) },
    ])
    return msg
  }
  await assert.rejects(prepareStake({ ...account, keystone: true }, bond, signal))
  const p = await stakePosition(account, signal)
  assert.throws(() => stakeQuote(p, "Bond", "0.99"), /minimum/)
  assert.throws(() => stakeQuote(p, "Bond", "9.900001"), /fee/)
  assert.throws(() => stakeQuote(p, "Bond", "1.0000001"), /decimal/)
  assert.throws(() => stakeQuote(p, "Redeem", "1"), /Insufficient/)
  const deposit = await sign(bond, "Deposit")
  assert.deepEqual(Coin.decode(deposit.data(3)), { amount: "1000000", denom: "uluna" })
  assert.equal(deposit.text(4), "994005")
  assert.equal(deposit.number(5), 25000020n)
  assert.match(deposit.text(6), /^[a-f0-9-]{36}$/)
  f.empty = false
  f.paused = true
  await assert.rejects(prepare(bond), /unavailable/)
  assert.equal((await prepare(redeem)).estimate, 1500000n)
  assert.equal((await sign(redeem, "Redeem")).text(3), "1000000")
  for (const status of [1n, 2n]) {
    f.status = status
    await assert.rejects(prepare(claim), /No payout/)
  }
  f.status = 3n
  f.pending = true
  await assert.rejects(prepare(claim), /No payout/)
  f.pending = false
  const page = await stakeRedemptions(account, signal)
  assert.equal(page.rows[0].payout, 1000000n)
  assert.equal((await sign(claim, "Claim")).number(2), 7n)
  f.paid = true
  await assert.rejects(prepare(claim), /No payout/)
  f.wrong = true
  await assert.rejects(prepare(claim), /Invalid redemption/)
  f.luna = "10"
  await assert.rejects(prepare(redeem), /fee/)
  f.network = "wrong"
  await assert.rejects(prepare(redeem), /network/)
  assert.equal(f.sent.length, 3)
})
test("liquid staking RPC reads stay on the Pledge-2 wallet relay", async () => {
  const path =
    "/abci_query?" +
    new URLSearchParams({
      path: JSON.stringify("/phoenix.liquidstaking.v1.Query/Pool"),
      data: "0x",
      height: "25000000",
    })
  for (const slug of ["terra2", "osmosis", "cosmoshub"])
    await assert.rejects(sendRelay(slug, path), /Invalid send query/)
  await assert.rejects(
    sendRelay("pledge-2", path.replace("Pool", "Other")),
    /Invalid send query/,
  )
})
