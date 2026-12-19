// Disposable extension, no network. Decode the signed bytes at the simulated relay.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { bech32 } from "bech32"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys"
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx"
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import {
  QuerySmartContractStateRequest,
  QuerySmartContractStateResponse,
} from "cosmjs-types/cosmwasm/wasm/v1/query"
import { TxRaw, TxBody, AuthInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { QueryAccountInfoResponse } from "cosmjs-types/cosmos/auth/v1beta1/query"
import {
  QuerySpendableBalancesRequest,
  QuerySpendableBalancesResponse,
  QuerySpendableBalanceByDenomRequest,
  QuerySpendableBalanceByDenomResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import { recoverTestWallet } from "./setup.mjs"
import { denoms } from "../bankAssets.ts"

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  offline: true,
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
ctx.setDefaultTimeout(8500)
try {
  const match = (p) => p.url().startsWith("chrome-extension:")
  const page =
    ctx.pages().find(match) ?? (await ctx.waitForEvent("page", { predicate: match }))
  await page.emulateMedia({ reducedMotion: "reduce" })
  const button = (name) => page.getByRole("button", { name, exact: true })
  const click = (name) => button(name).click()
  const panel = page.locator(".sendPanel")
  const inspect = async (step) => {
    for (const width of [980, 320]) {
      await page.setViewportSize({ width, height: 840 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        "overflow " + step,
      )
      if (process.env.SEND_PREVIEW)
        await page.screenshot({
          path: process.env.SEND_PREVIEW + step + width + ".png",
          fullPage: true,
        })
    }
  }
  const addr = (prefix, len) =>
    bech32.encode(prefix, bech32.toWords(new Uint8Array(len).fill(4)))
  const contract = addr("terra", 32),
    recipient = addr("terra", 20)
  const height = "25000000"
  let sender,
    hash,
    changed = false,
    balance = "10000000",
    cw20 = false
  const sent = []
  const reads = []
  await page.exposeFunction("sendMock", ({ kind, path, tx, slug }) => {
    if (kind !== "send") return { error: true }
    assert.equal(slug, "terra2")
    if (path === "/") {
      const bytes = Buffer.from(tx, "base64")
      sent.push(bytes)
      hash = createHash("sha256").update(bytes).digest("hex").toUpperCase()
      return { result: { hash, code: 0 } }
    }
    if (path === "/tx?hash=0x" + hash)
      return { result: { hash, height, tx_result: { code: 0 } } }
    if (path === "/status")
      return {
        result: {
          node_info: { network: "phoenix-1" },
          sync_info: {
            latest_block_height: height,
            latest_block_time: new Date().toISOString(),
            catching_up: false,
          },
        },
      }
    const q = new URL(path, "https://test.invalid").searchParams
    assert.equal(q.get("height"), height)
    const method = JSON.parse(q.get("path")).split("/").at(-1)
    const data = Buffer.from(q.get("data").slice(2), "hex")
    reads.push(method)
    let response
    if (method === "SpendableBalances") {
      assert.equal(QuerySpendableBalancesRequest.decode(data).address, sender)
      response = QuerySpendableBalancesResponse.encode({
        balances: [
          { amount: balance, denom: "uluna" },
          { amount: "125000001", denom: denoms.WBTC },
        ],
      })
    } else if (method === "AccountInfo") {
      response = QueryAccountInfoResponse.encode(
        QueryAccountInfoResponse.fromPartial({
          info: { address: sender, accountNumber: 9n, sequence: 15n },
        }),
      )
    } else if (method === "SpendableBalanceByDenom") {
      const { address, denom } = QuerySpendableBalanceByDenomRequest.decode(data)
      assert.equal(address, sender)
      response = QuerySpendableBalanceByDenomResponse.encode({
        balance: { denom, amount: denom === "uluna" ? balance : "125000001" },
      })
    } else if (method === "SmartContractState") {
      const { address, queryData } = QuerySmartContractStateRequest.decode(data)
      assert.equal(address, contract)
      const query = JSON.parse(Buffer.from(queryData))
      if (query.balance) assert.equal(query.balance.address, sender)
      else assert.deepEqual(query, { token_info: {} })
      const result = query.balance
        ? { balance: "33001234" }
        : { symbol: "TEST", decimals: changed ? 8 : 6, total_supply: "66000000" }
      response = QuerySmartContractStateResponse.encode({
        data: Buffer.from(JSON.stringify(result)),
      })
    } else assert.fail(method)
    return {
      result: {
        response: {
          height,
          code: 0,
          value: Buffer.from(response.finish()).toString("base64"),
        },
      },
    }
  })
  await page.evaluate(() => {
    chrome.runtime.sendMessage = window.sendMock
  })
  await recoverTestWallet(page)
  await page.getByLabel("Active chain").selectOption("terra2")
  sender = await page.locator(".wallet .address").textContent()
  await button("Send tokens").waitFor()
  assert.equal(reads.length, 0)
  await inspect("home")
  for (cw20 of [false, true]) {
    await button("Send tokens").press("Enter")
    await panel.getByText("Available in this account").waitFor()
    const amount = page.getByLabel(/Amount ·/)
    if (cw20) {
      await click("CW20")
      await page.getByLabel("Terra CW20 contract").fill(contract)
      await click("Load token")
      await panel.getByText("33.001234 TEST").waitFor()
    } else {
      await click("Max")
      assert.equal(await amount.inputValue(), "9.9875")
      await panel.getByRole("combobox").selectOption(denoms.WBTC)
      assert.equal(await amount.inputValue(), "")
      await click("Max")
      assert.equal(await amount.inputValue(), "1.25000001")
    }
    await page.getByLabel("Recipient on Terra").fill(addr("osmo", 20))
    await amount.fill(cw20 ? "2.5" : "0.00123456")
    await page.getByLabel(/Memo \(optional/).fill("exchange 1234")
    await click("Review transfer")
    await panel.getByText(/Enter a valid terra1/).waitFor()
    await page.getByLabel("Recipient on Terra").fill(recipient)
    if (cw20) {
      changed = true
      await click("Review transfer")
      await panel.getByText(/Token details changed/).waitFor()
      changed = false
    } else {
      balance = "1"
      await click("Review transfer")
      await panel.getByText(/for the network fee/).waitFor()
      balance = "10000000"
    }
    await amount.fill(cw20 ? "2.5" : "0.00123456")
    await inspect(cw20 ? "cw20" : "bank")
    await click("Review transfer")
    const sign = button("Sign and send on Terra")
    await sign.waitFor()
    assert(await sign.isDisabled())
    assert.equal(sent.length, cw20 ? 1 : 0)
    assert(await panel.getByText(recipient, { exact: true }).isVisible())
    assert(
      await panel.getByText(cw20 ? contract : denoms.WBTC, { exact: true }).isVisible(),
    )
    await inspect(cw20 ? "cw20-review" : "bank-review")
    await panel.getByRole("checkbox").check()
    await click("Edit transfer")
    await click("Review transfer")
    await sign.waitFor()
    assert(!(await panel.getByRole("checkbox").isChecked()))
    await panel.getByRole("checkbox").check()
    await sign.click()
    await panel.getByText(/Confirmed on Terra/).waitFor()
    await panel.getByText(hash).waitFor()
    assert.equal(sent.length, cw20 ? 2 : 1)
    const { bodyBytes, authInfoBytes, signatures } = TxRaw.decode(sent.at(-1))
    const { signerInfos, fee } = AuthInfo.decode(authInfoBytes)
    const body = TxBody.decode(bodyBytes)
    assert.equal(signatures.length, 1)
    assert.equal(body.messages.length, 1)
    assert.equal(body.memo, "exchange 1234")
    assert.equal(body.timeoutHeight, BigInt(height) + 25n)
    assert.equal(signerInfos[0].sequence, 15n)
    const key = PubKey.decode(signerInfos[0].publicKey.value).key
    assert(
      secp256k1.verify(
        signatures[0],
        SignDoc.encode({
          bodyBytes,
          authInfoBytes,
          chainId: "phoenix-1",
          accountNumber: 9n,
        }).finish(),
        key,
        { prehash: true },
      ),
    )
    assert.deepEqual(fee.amount, [{ denom: "uluna", amount: cw20 ? "15000" : "12500" }])
    const msg = body.messages[0]
    if (cw20) {
      assert.equal(msg.typeUrl, MsgExecuteContract.typeUrl)
      const exec = MsgExecuteContract.decode(msg.value)
      assert.equal(exec.contract, contract)
      assert.equal(exec.sender, sender)
      assert.deepEqual(exec.funds, [])
      assert.deepEqual(JSON.parse(Buffer.from(exec.msg)), {
        transfer: { recipient, amount: "2500000" },
      })
    } else {
      assert.equal(msg.typeUrl, MsgSend.typeUrl)
      assert.deepEqual(MsgSend.decode(msg.value), {
        fromAddress: sender,
        toAddress: recipient,
        amount: [{ denom: denoms.WBTC, amount: "123456" }],
      })
    }
    await click("Done")
  }
  console.log(
    "Offline bank and CW20 review, fees, precision, signing and receipts passed",
  )
} finally {
  await ctx.close()
}
