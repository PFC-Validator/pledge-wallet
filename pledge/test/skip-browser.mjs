import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys"
import { MsgTransfer } from "cosmjs-types/ibc/applications/transfer/v1/tx"
import { TxRaw, TxBody, AuthInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { QueryAccountInfoResponse } from "cosmjs-types/cosmos/auth/v1beta1/query"
import {
  QuerySpendableBalancesRequest,
  QuerySpendableBalancesResponse,
  QuerySpendableBalanceByDenomRequest,
  QuerySpendableBalanceByDenomResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import { recoverTestWallet } from "./setup.mjs"
const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  offline: true,
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
ctx.setDefaultTimeout(12000)
try {
  const match = (p) => p.url().startsWith("chrome-extension:")
  const page =
    ctx.pages().find(match) ?? (await ctx.waitForEvent("page", { predicate: match }))
  await page.setViewportSize({ width: 360, height: 740 })
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  const source = process.argv[2] ?? "terra2"
  const terra = source === "terra2",
    hub = source === "cosmoshub"
  const chain = terra ? "phoenix-1" : hub ? "cosmoshub-4" : "osmosis-1"
  const channel = terra ? "channel-0" : hub ? "channel-339" : "channel-251"
  const feeDenom = terra ? "uluna" : hub ? "uatom" : "uosmo"
  const recipient = !terra
    ? "terra1qurswpc8qurswpc8qurswpc8qurswpc84ha6zp"
    : "cosmos1qurswpc8qurswpc8qurswpc8qurswpc8nn86qp"
  const atom = "ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2"
  const denom = terra
    ? atom
    : hub
      ? "uatom"
      : "ibc/785AFEC6B3741100D15E7AF01374E3C4C36F24888E96479B1C33F5C71F364EF9"
  const target = terra ? "cosmoshub-4" : "phoenix-1"
  const height = "24100000"
  let laggingPath,
    retried = false
  let sender,
    hash,
    bad = true,
    submits = 0
  let balanceReads = 0
  await page.exposeFunction("skipFixture", ({ kind, path, data, slug }) => {
    if (kind === "bridge-rpc" || kind === "balances") {
      assert.equal(slug, source)
      if (path === "/status")
        return {
          result: {
            node_info: { network: chain },
            sync_info: {
              catching_up: false,
              latest_block_height: height,
              latest_block_time: new Date().toISOString(),
            },
          },
        }
      const p = new URL(path, "https://example.org").searchParams
      assert.equal(p.get("height"), height)
      if (kind === "balances") {
        const request = Buffer.from(p.get("data").slice(2), "hex")
        assert.equal(QuerySpendableBalancesRequest.decode(request).address, sender)
        if (++balanceReads === 1) return { error: "limited" }
        const balances = [{ denom: feeDenom, amount: "12001234" }]
        if (denom !== feeDenom) balances.push({ denom, amount: "98765000" })
        const value = Buffer.from(
          QuerySpendableBalancesResponse.encode({ balances }).finish(),
        ).toString("base64")
        return { result: { response: { height, code: 0, value } } }
      }
      if (!bad && path.includes("AccountInfo")) {
        if (!laggingPath) {
          laggingPath = path
          return {
            result: {
              response: terra
                ? { height, code: 0, value: "/w==" }
                : { height, code: 26, value: null },
            },
          }
        }
        assert.equal(path, laggingPath)
        retried = true
      }
      const request = Buffer.from(p.get("data").slice(2), "hex")
      const enc = JSON.parse(p.get("path")).endsWith("/AccountInfo")
        ? QueryAccountInfoResponse.encode(
            QueryAccountInfoResponse.fromPartial({
              info: { address: sender, accountNumber: 5n, sequence: 1n },
            }),
          )
        : QuerySpendableBalanceByDenomResponse.encode({
            balance: {
              denom: QuerySpendableBalanceByDenomRequest.decode(request).denom,
              amount: "12000000",
            },
          })
      return {
        result: {
          response: {
            height,
            code: 0,
            value: Buffer.from(enc.finish()).toString("base64"),
          },
        },
      }
    }
    if (kind !== "skip") return { error: true }
    if (path === "fungible/route") {
      assert.equal(data.source_asset_denom, denom)
      assert.equal(data.amount_in, "10000000")
      assert.equal(data.allow_unsafe, false)
      assert.ok(!JSON.stringify(data).includes(recipient))
      assert.equal(data.source_asset_chain_id, chain)
      const ids = [chain, target]
      return {
        result: {
          ...data,
          amount_out: data.amount_in,
          estimated_amount_out: data.amount_in,
          does_swap: false,
          operations: [
            {
              tx_index: 0,
              amount_in: data.amount_in,
              amount_out: data.amount_in,
              transfer: {
                from_chain_id: ids[0],
                to_chain_id: ids[1],
                channel: channel,
                port: "transfer",
                bridge_id: "IBC",
                denom_in: denom,
                denom_out: terra ? "uatom" : hub ? atom : "uluna",
              },
            },
          ],
          estimated_fees: [],
          txs_required: 1,
          chain_ids: ids,
          required_chain_addresses: ids,
        },
      }
    }
    if (path === "fungible/msgs") {
      assert.deepEqual(data.address_list, [sender, recipient])
      const msg = {
        sender,
        receiver: bad ? sender : recipient,
        source_port: "transfer",
        source_channel: channel,
        timeout_timestamp: (Date.now() + 500000) * 1e6,
        timeout_height: {},
        token: { denom, amount: data.amount_in },
      }
      return {
        result: {
          txs: [
            {
              cosmos_tx: {
                chain_id: chain,
                signer_address: sender,
                msgs: [{ msg: JSON.stringify(msg), msg_type_url: MsgTransfer.typeUrl }],
              },
            },
          ],
        },
      }
    }
    if (path === "tx/submit") {
      submits++
      assert.equal(data.chain_id, chain)
      const bytes = Buffer.from(data.tx, "base64")
      const { authInfoBytes, bodyBytes, signatures } = TxRaw.decode(bytes)
      const auth = AuthInfo.decode(authInfoBytes),
        body = TxBody.decode(bodyBytes)
      const key = PubKey.decode(auth.signerInfos[0].publicKey.value).key
      assert.ok(
        secp256k1.verify(
          signatures[0],
          SignDoc.encode({
            bodyBytes,
            authInfoBytes,
            chainId: data.chain_id,
            accountNumber: 5n,
          }).finish(),
          key,
          { prehash: true },
        ),
      )
      assert.deepEqual(auth.fee.amount, [
        { denom: feeDenom, amount: source === "osmosis" ? "100000" : "25000" },
      ])
      assert.equal(body.messages.length, 1)
      assert.equal(body.timeoutHeight, BigInt(height) + 15n)
      assert.equal(body.messages[0].typeUrl, MsgTransfer.typeUrl)
      const msg = MsgTransfer.decode(body.messages[0].value)
      assert.equal(msg.sender, sender)
      assert.equal(msg.receiver, recipient)
      assert.equal(msg.sourceChannel, channel)
      assert.equal(msg.memo, "")
      assert.deepEqual(msg.token, { denom, amount: "10000000" })
      hash = createHash("sha256").update(bytes).digest("hex").toUpperCase()
      return { result: { tx_hash: hash } }
    }
    assert.equal(path, "tx/status?chain_id=" + chain + "&tx_hash=" + hash)
    return { result: { transfers: [{ state: "STATE_COMPLETED_SUCCESS" }] } }
  })
  await page.evaluate(() => {
    chrome.runtime.sendMessage = window.skipFixture
  })
  await recoverTestWallet(page)
  if (terra) {
    await click("Bridge via Skip")
    await click("Switch to Terra mainnet")
  } else {
    await page.getByLabel("Active chain").selectOption(source)
    await page.getByLabel("Active chain").selectOption(":bridge")
  }
  sender = await page.locator(".wallet .address").textContent()
  assert.ok(sender.startsWith(terra ? "terra1" : hub ? "cosmos1" : "osmo1"))
  assert.equal(balanceReads, 0)
  await click("Check balance")
  await page.getByText("Balance unavailable").waitFor()
  await click("Retry balance")
  const bal = page.locator(".spendable bdi")
  await bal.waitFor()
  assert.equal(
    await bal.innerText(),
    terra ? "12.001234 LUNA" : hub ? "12.001234 ATOM" : "12.001234 OSMO",
  )
  for (const [id, name] of [
    ["1", "Ethereum"],
    ["8453", "Base"],
  ]) {
    await page.getByLabel("Destination network").selectOption(id)
    const input = page.getByLabel(name + " recipient")
    assert.equal(await input.inputValue(), "")
    await input.fill("0x" + "17".repeat(20))
    await page.getByText("Receive USDC on " + name, { exact: false }).waitFor()
  }
  if (!hub) {
    await page.getByLabel("Send token").selectOption("USDC.n")
    assert.equal(await bal.innerText(), "0 USDC.n")
  }
  await page.getByLabel("Destination network").selectOption(target)
  if (source === "osmosis") await page.getByLabel("Send token").selectOption("LUNA")
  assert.equal(
    await bal.innerText(),
    terra ? "98.765 ATOM" : hub ? "12.001234 ATOM" : "98.765 LUNA",
  )
  assert.equal(balanceReads, 2)
  await click("Refresh balance")
  await bal.waitFor()
  assert.equal(balanceReads, 3)
  await page.getByLabel("You send").fill("10")
  await page
    .getByLabel(terra ? "Cosmos Hub recipient" : "Terra recipient")
    .fill(recipient)
  await click("Contacts")
  await click("Add contact")
  await page.getByLabel("Contact name").fill("Original")
  await click("Save contact")
  await click("Edit Original")
  await page.getByLabel("Contact name").fill("Destination")
  await click("Save contact")
  await page
    .getByText(terra ? "Destination · Cosmos Hub" : "Destination · Terra")
    .click()
  await click("Get route")
  await click("Review bridge")
  await page.getByRole("alert").filter({ hasText: "cannot verify" }).waitFor()
  assert.equal(submits, 0)
  bad = false
  await click("Review bridge")
  const sign = page.getByRole("button", { name: /Sign and bridge/ })
  await sign.waitFor()
  assert.ok(await sign.isDisabled())
  await page.getByRole("checkbox").check()
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  await sign.click()
  await page.getByText(/Submitted to Skip/).waitFor()
  await click("Check status")
  await page.getByText(/Skip reports delivery complete/).waitFor()
  assert.ok(retried)
  assert.equal(submits, 1)
  await click("Wallet")
  await click("Bridge via Skip")
  await click("Contacts")
  await click("Edit Destination")
  page.once("dialog", (d) => d.accept())
  await click("Remove contact")
  await page.getByRole("button", { name: "Add contact" }).waitFor()
  assert.equal(
    await page
      .getByText(terra ? "Destination · Cosmos Hub" : "Destination · Terra")
      .count(),
    0,
  )
  console.log(
    "Offline Skip bridge, contacts, recipient binding, signature, receipt and status passed",
  )
} finally {
  await ctx.close()
}
