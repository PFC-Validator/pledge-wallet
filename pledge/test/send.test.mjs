import assert from "node:assert/strict"
import test from "node:test"
import { bech32 } from "bech32"
import { createHash } from "node:crypto"
import { generatePhrase, rootFromPhrase } from "../account.ts"
import { registry } from "../registry-pin.ts"
import { sendUnits, sendSource, maxAmount, prepareSend } from "../send.ts"
import { sendRelay } from "../registry-relay.ts"
import { QueryAccountInfoResponse } from "cosmjs-types/cosmos/auth/v1beta1/query"
import {
  QuerySpendableBalanceByDenomResponse,
  QuerySpendableBalanceByDenomRequest,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx"
import { TxRaw, TxBody, AuthInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"

const luna = {
  kind: "bank",
  id: "uluna",
  decimals: 6,
  symbol: "LUNA",
  balance: "1012500",
}
const target = (prefix) =>
  bech32.encode(prefix, bech32.toWords(new Uint8Array(20).fill(8)))
test("Send parses exact base units, reserves native fees, and rejects ambiguous amounts", () => {
  assert.equal(sendUnits("9007199254740993.000001", luna), 9007199254740993000001n)
  assert.equal(maxAmount(luna, "terra2"), "1")
  assert.equal(
    maxAmount({ ...luna, kind: "cw20", id: target("terra") }, "terra2"),
    "1.0125",
  )
  for (const bad of ["", "0", "-0.1", "0.0000001", "1e6", "1,000", " 1", "01", "1\n"])
    assert.throws(() => sendUnits(bad, luna))
  assert.throws(() => sendUnits(String(1n << 128n), { ...luna, kind: "cw20" }))
})

test("Send signs the selected chain, recipient, fee and memo exactly once", async (t) => {
  const root = await rootFromPhrase(generatePhrase(12))
  t.after(() => {
    root.lock()
    delete globalThis.chrome
  })
  for (const [slug, chainId, prefix, denom, symbol, fee] of [
    ["terra2", "phoenix-1", "terra", "uluna", "LUNA", "12500"],
    ["pledge-2", registry.id, "terra", "uluna", "LUNA", "12500"],
    ["cosmoshub", "cosmoshub-4", "cosmos", "uatom", "ATOM", "12500"],
    ["xion", "xion-mainnet-1", "xion", "uxion", "VERONA", "500"],
    ["osmosis", "osmosis-1", "osmo", "uosmo", "OSMO", "50000"],
  ]) {
    const pq = slug === "pledge-2"
    const account = root.derive(0, {
      algo: pq ? "ml_dsa_65" : "secp256k1",
      coin: prefix === "terra" ? 330 : 118,
      hub: prefix !== "terra",
    })
    t.after(() => account.lock())
    const sender = sendSource(account, slug).signer.address
    const recipient = target(prefix)
    const asset = { ...luna, id: denom, symbol }
    const height = "25000000"
    let fail = "",
      sent = []
    globalThis.chrome = {
      runtime: {
        sendMessage: async (msg) => {
          const { path, tx } = msg
          assert.equal(msg.kind, "send")
          assert.equal(msg.slug, slug)
          if (path === "/status")
            return {
              result: {
                node_info: { network: chainId },
                sync_info: {
                  latest_block_height: height,
                  latest_block_time: new Date().toISOString(),
                  catching_up: false,
                },
              },
            }
          if (path === "/block?height=" + registry.anchor)
            return {
              result: { block_id: { hash: fail === "anchor" ? "bad" : registry.hash } },
            }
          if (path === "/") {
            const raw = Buffer.from(tx, "base64")
            sent.push(raw)
            return {
              result: {
                hash: createHash("sha256").update(raw).digest("hex").toUpperCase(),
                code: 1,
              },
            }
          }
          const params = new URL(path, "https://test.invalid").searchParams
          assert.equal(params.get("height"), height)
          const method = JSON.parse(params.get("path")).split("/").at(-1)
          let response
          if (method === "AccountInfo")
            response = QueryAccountInfoResponse.encode(
              QueryAccountInfoResponse.fromPartial({
                info: {
                  address: fail === "address" ? recipient : sender,
                  accountNumber: 7n,
                  sequence: 2n,
                },
              }),
            )
          else {
            assert.equal(method, "SpendableBalanceByDenom")
            const q = QuerySpendableBalanceByDenomRequest.decode(
              Buffer.from(params.get("data").slice(2), "hex"),
            )
            assert.equal(q.address, sender)
            assert.equal(q.denom, denom)
            response = QuerySpendableBalanceByDenomResponse.encode({
              balance: { denom, amount: fail === "short" ? "1000000" : "1050000" },
            })
          }
          return {
            result: {
              response: {
                height: fail === "height" ? "1" : height,
                code: 0,
                value: Buffer.from(response.finish()).toString("base64"),
              },
            },
          }
        },
      },
    }
    const task = new AbortController()
    const prepare = (to = recipient, memo = "deposit 42", token = asset) =>
      prepareSend(account, slug, token, "1", to, memo, task.signal)
    await assert.rejects(prepare(sender))
    await assert.rejects(prepare(target("cosmosvaloper")))
    await assert.rejects(prepare(recipient, "\u202ehidden"))
    await assert.rejects(prepare(recipient, "é".repeat(129)))
    await assert.rejects(prepare(recipient, "", { ...asset, decimals: 1 }))
    if (pq) {
      assert.equal(sendSource(account, "terra2"), undefined)
      fail = "anchor"
      await assert.rejects(prepare())
    }
    for (fail of ["height", "address", "short"]) await assert.rejects(prepare())
    fail = ""
    assert.equal(sent.length, 0)
    const r = await prepare()
    const { confirmation } = r.submit()
    assert.match(await confirmation, /rejected/)
    assert.throws(() => r.submit())
    assert.equal(sent.length, 1)
    const { authInfoBytes, bodyBytes, signatures } = TxRaw.decode(sent[0])
    assert.deepEqual(AuthInfo.decode(authInfoBytes).fee.amount, [
      { denom, amount: fee },
    ])
    const body = TxBody.decode(bodyBytes)
    assert.equal(body.memo, "deposit 42")
    assert.equal(body.messages.length, 1)
    assert.deepEqual(MsgSend.decode(body.messages[0].value), {
      fromAddress: sender,
      toAddress: recipient,
      amount: [{ denom, amount: "1000000" }],
    })
    const signed = SignDoc.encode({
      bodyBytes,
      authInfoBytes,
      chainId,
      accountNumber: 7n,
    }).finish()
    assert(
      pq
        ? ml_dsa65.verify(signatures[0], signed, account.publicKey)
        : secp256k1.verify(signatures[0], signed, account.publicKey, { prehash: true }),
    )
    const cancelled = await prepare()
    task.abort()
    assert.throws(() => cancelled.submit())
    assert.equal(sent.length, 1)
  }
})

test("Send only reaches built-in endpoints and restricts contract reads to Terra", async (t) => {
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push([url, options.method ?? "GET"])
    return Response.json({ result: { ok: true } })
  })
  const q =
    "/abci_query?" +
    new URLSearchParams({
      path: '"/cosmwasm.wasm.v1.Query/SmartContractState"',
      height: "123",
      data: "0x01",
    })
  for (const args of [
    ["custom", "/", "AQID"],
    ["osmosis", q],
    ["xion", q],
    ["terra2", "/status", "AQID"],
    ["terra2", "/"],
    ["cosmoshub", "https://example.org"],
    ["pledge-2", "/block?height=1"],
  ])
    await assert.rejects(sendRelay(...args))
  assert.equal(calls.length, 0)
  await sendRelay("xion", "/status")
  await sendRelay("terra2", q)
  await sendRelay("terra2", "/", "AQID")
  assert.deepEqual(calls, [
    ["https://rpc.cosmos.directory/xion/status", "GET"],
    ["https://terra-rpc.publicnode.com" + q, "GET"],
    ["https://rpc.cosmos.directory/terra2/", "POST"],
  ])
})
