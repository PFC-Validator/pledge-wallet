// Exercise the public dashboard's Keplr calls on an intercepted HTTPS page.
// No dashboard or node connection is made and no signed transaction is sent.
import { spawnSync } from "node:child_process"
import { MsgEditValidator } from "cosmjs-types/cosmos/staking/v1beta1/tx"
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
import { AuthInfo, SignDoc, TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"

const directory = fileURLToPath(new URL("../dist/rehearsal/extension", import.meta.url))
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
      body: `<!doctype html><title>Offline dashboard</title>
        <script>
          if (location.hostname === "validator.tools") {
            window.startup = window.keplr.enable("phoenix-1")
              .then(() => "unexpected approval", error => error.message)
          }
        </script>`,
    }),
  )
  await page.goto(origin + "/dashboard")
  // This request runs on initial page load, before any browser interaction.
  assert.match(await page.evaluate(() => window.startup), /Interact with the site/)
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
  await wallet.clock.install()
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
  // The governance page shows Vote only for an active proposal with a
  // current account. Reproduce its multi-chain lookup after initial login.
  const votingAccounts = await page.evaluate(async () => {
    const ids = ["phoenix-1", "Oraichain", "pio-mainnet-1"]
    const accounts = {}
    await window.keplr.enable(ids)
    for (const id of ids) {
      const [account] = await window.keplr.getOfflineSigner(id).getAccounts()
      if (account) accounts[id] = account.address
    }
    return accounts
  })
  assert.deepEqual(votingAccounts, { [terra]: address })
  await assert.rejects(
    page.evaluate(() => window.keplr.getKey("Oraichain")),
    /only/,
  )
  const val = bech32.encode("terravaloper", bech32.decode(address).words)
  const vote = [
    {
      typeUrl: MsgVote.typeUrl,
      value: MsgVote.encode({
        proposalId: 42n,
        voter: votingAccounts[terra],
        option: 1,
      }).finish(),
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
  // Same wire format as the profile editor's Save & sign action.
  const profile = (commissionRate) => [
    {
      typeUrl: MsgEditValidator.typeUrl,
      value: MsgEditValidator.encode(
        MsgEditValidator.fromPartial({
          validatorAddress: val,
          description: {
            moniker: "Example Operator",
            identity: "[do-not-modify]",
            website: "https://validator.example",
            securityContact: "ops@validator.example",
            details: "Example profile",
          },
          commissionRate,
        }),
      ).finish(),
    },
  ]
  const unchanged = profile(undefined)
  const commission = profile("12500000000000000")
  for (const messages of [vote, claim, unchanged, commission]) {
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
    const sign = () =>
      page.evaluate(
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
    const edit = messages === unchanged || messages === commission
    if (messages === unchanged) {
      const rejected = assert.rejects(sign(), /rejected/i)
      await wallet.getByText("Edit validator", { exact: true }).waitFor()
      await click("Reject")
      await rejected
      await wallet.clock.fastForward(30_001)
    }
    const request = sign()
    await wallet
      .getByText(
        edit
          ? "Edit validator"
          : messages === vote
            ? "Vote"
            : "Claim commission and rewards",
        {
          exact: true,
        },
      )
      .first()
      .waitFor()
    await wallet.getByText(/spend real funds/).waitFor()
    await wallet.locator(".approval").getByText(terra, { exact: true }).waitFor()
    if (edit) {
      const rows = await wallet
        .locator(".approval dl > div")
        .evaluateAll((items) =>
          Object.fromEntries(
            items.map((item) => [
              item.querySelector("dt").textContent,
              item.querySelector("dd").textContent,
            ]),
          ),
        )
      assert.equal(rows.Signer, address)
      assert.equal(rows.Validator, val)
      assert.equal(rows.Moniker, '"Example Operator"')
      assert.equal(rows.Website, '"https://validator.example"')
      assert.equal(rows.About, '"Example profile"')
      assert.equal(rows["Security contact"], '"ops@validator.example"')
      assert.equal(rows["Logo identity"], "Unchanged")
      assert.equal(
        rows["Commission rate"],
        messages === unchanged ? "Unchanged" : "1.25%",
      )
      assert.equal(rows.Fee, "28000 uluna")
      assert.ok(!("Amount" in rows))
      assert.ok(
        await wallet.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      if (process.env.EDIT_PREVIEW && messages === commission)
        await wallet.screenshot({ path: process.env.EDIT_PREVIEW, fullPage: true })
    }
    await click("Approve & sign")
    const sig = Buffer.from(await request, "base64")
    assert.ok(secp256k1.verify(sig, SignDoc.encode(doc).finish(), key))
    if (edit && process.env.PLEDGE_VERIFY) {
      const tx = TxRaw.encode({ bodyBytes, authInfoBytes, signatures: [sig] }).finish()
      const result = spawnSync(
        process.env.PLEDGE_VERIFY,
        [terra, String(doc.accountNumber)],
        {
          input: JSON.stringify({ tx_bytes: Buffer.from(tx).toString("base64") }),
        },
      )
      assert.equal(result.status, 0, result.stderr.toString())
      assert.match(result.stdout.toString(), /MsgEditValidator/)
      console.log(
        "SDK verified Terra MsgEditValidator",
        messages === unchanged ? "with unchanged commission" : "with commission change",
      )
    }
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
  await page.evaluate(() => window.pledgeWallet.ping())
  await assert.rejects(
    page.evaluate((id) => window.pledgeWallet.getKey(id), pledge),
    /enable/,
  )
  const reconnect = page.evaluate((id) => window.pledgeWallet.enable(id), pledge)
  await wallet.getByText("https://unrelated.invalid", { exact: true }).waitFor()
  await click("Connect")
  await reconnect
  assert.equal(
    await page.evaluate(
      async (id) => (await window.pledgeWallet.getKey(id)).bech32Address,
      pledge,
    ),
    address,
  )
  console.log(
    "Offline validator.tools connection, isolated grants, Terra vote, paired reward claim and validator edits passed",
  )
} finally {
  await context.close()
}
