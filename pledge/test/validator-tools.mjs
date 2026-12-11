// Exercise the public dashboard's Keplr calls on an intercepted HTTPS page.
// No dashboard or node connection is made and no signed transaction is sent.
import { chromium } from "playwright"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"
import { recoverTestWallet } from "./setup.mjs"
import { bech32 } from "bech32"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1beta1/tx"
import {
  MsgWithdrawValidatorCommission,
  MsgWithdrawDelegatorReward,
} from "cosmjs-types/cosmos/distribution/v1beta1/tx"
import { PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys"
import { AuthInfo, SignDoc, TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx"

const directory = fileURLToPath(new URL("../dist/extension", import.meta.url))
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  viewport: null,
  args: ["--disable-extensions-except=" + directory, "--load-extension=" + directory],
})
context.setDefaultTimeout(8000)
const isPopup = (page) => page.url().startsWith("chrome-extension:")
const popup = () => context.waitForEvent("page", { predicate: isPopup })
const origin = "https://validator.tools"
const terra = "phoenix-1"
const pledge = "pledgeway-rehearsal-1"
try {
  const installed = context.pages().find(isPopup) ?? (await popup())
  await installed.close()
  const page = await context.newPage()
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Offline dashboard</title>",
    }),
  )
  await page.goto(origin + "/dashboard")
  await page.evaluate(() => window.keplr.ping())
  assert.ok(!context.pages().some(isPopup))
  const opening = popup()
  const connect = page.evaluate(async (id) => {
    const w = window.keplr
    await w.experimentalSuggestChain({ chainId: id, bip44: { coinType: 118 } })
    await Promise.all([w.enable(id), w.enable([id])])
    const signer = Object.assign(await window.getOfflineSignerAuto(id), { chainId: id })
    const [account] = await signer.getAccounts()
    const k = await w.getKey(id)
    if (account.address !== k.bech32Address) throw Error("Wrong address")
    return { address: k.bech32Address, pubKey: Array.from(k.pubKey) }
  }, terra)
  const wallet = await opening
  const click = (name) => wallet.getByRole("button", { name, exact: true }).click()
  await wallet.getByText(origin, { exact: true }).waitFor()
  await wallet.getByText("Terra mainnet", { exact: true }).waitFor()
  await click("Create test account")
  assert.equal(await wallet.getByLabel("Key type").inputValue(), "secp256k1")
  await click("Cancel")
  await recoverTestWallet(wallet, true)
  await click("Connect")
  const { address, pubKey } = await connect
  const key = Uint8Array.from(pubKey)
  assert.equal(key.length, 33)
  await assert.rejects(
    page.evaluate((id) => window.keplr.getKey(id), pledge),
    /enable/,
  )
  const val = bech32.encode("terravaloper", bech32.decode(address).words)
  const vote = [
    {
      typeUrl: MsgVote.typeUrl,
      value: MsgVote.encode({ proposalId: 42n, voter: address, option: 1 }).finish(),
    },
  ]
  const claim = [
    {
      typeUrl: MsgWithdrawValidatorCommission.typeUrl,
      value: MsgWithdrawValidatorCommission.encode({ validatorAddress: val }).finish(),
    },
    {
      typeUrl: MsgWithdrawDelegatorReward.typeUrl,
      value: MsgWithdrawDelegatorReward.encode({
        delegatorAddress: address,
        validatorAddress: val,
      }).finish(),
    },
  ]
  for (const messages of [vote, claim]) {
    const bodyBytes = TxBody.encode(
      TxBody.fromPartial({ messages, memo: "Offline test" }),
    ).finish()
    const authInfoBytes = AuthInfo.encode(
      AuthInfo.fromPartial({
        signerInfos: [
          {
            publicKey: {
              typeUrl: PubKey.typeUrl,
              value: PubKey.encode({ key }).finish(),
            },
            sequence: 1n,
            modeInfo: { single: { mode: 1 } },
          },
        ],
        fee: { amount: [{ amount: "28000", denom: "uluna" }], gasLimit: 300000n },
      }),
    ).finish()
    const doc = {
      bodyBytes,
      authInfoBytes,
      accountNumber: 9007199254740993n,
      chainId: terra,
    }
    const request = page.evaluate(
      async ({ address, doc }) => {
        const signer = await window.getOfflineSignerAuto(doc.chainId)
        const response = await signer.signDirect(address, {
          ...doc,
          bodyBytes: new Uint8Array(doc.bodyBytes),
          authInfoBytes: new Uint8Array(doc.authInfoBytes),
        })
        return response.signature.signature
      },
      {
        address,
        doc: {
          ...doc,
          bodyBytes: Array.from(bodyBytes),
          authInfoBytes: Array.from(authInfoBytes),
        },
      },
    )
    await wallet
      .getByText(messages === vote ? "Vote" : "Claim commission and rewards", {
        exact: true,
      })
      .first()
      .waitFor()
    await wallet.getByText(/spend real funds/).waitFor()
    await wallet.locator(".approval").getByText(terra, { exact: true }).waitFor()
    await click("Approve & sign")
    const sig = Buffer.from(await request, "base64")
    assert.ok(secp256k1.verify(sig, SignDoc.encode(doc).finish(), key))
  }
  const next = page.evaluate((id) => window.keplr.enable(id), pledge)
  await wallet.getByText(pledge, { exact: true }).waitFor()
  await click("Connect")
  await next
  await page.evaluate((id) => window.keplr.disable(id), terra)
  await assert.rejects(
    page.evaluate((id) => window.keplr.getKey(id), terra),
    /enable/,
  )
  assert.equal(
    await page.evaluate(
      async (id) => (await window.keplr.getKey(id)).bech32Address,
      pledge,
    ),
    address,
  )
  await page.goto("https://unrelated.invalid/")
  assert.equal(await page.evaluate(() => typeof window.pledgeWallet), "undefined")
  console.log(
    "Offline validator.tools connection, isolated grants, Terra vote and paired reward claim passed",
  )
} finally {
  await context.close()
}
