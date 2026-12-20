import { createTestWallet, recoverTestWallet } from "./setup.mjs"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { SignDoc, TxRaw, TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1/tx"
import { serveDemo } from "../demo-server.mjs"

const directory = fileURLToPath(new URL("../dist/rehearsal/extension", import.meta.url))
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  viewport: null,
  args: ["--disable-extensions-except=" + directory, "--load-extension=" + directory],
})
context.setDefaultTimeout(8000)
const server = await serveDemo()
const origin = "http://127.0.0.1:" + server.address().port
const walletPage = (p) => p.url().startsWith("chrome-extension:")
const waitPopup = () => context.waitForEvent("page", { predicate: walletPage })
const errors = []
context.on("weberror", (e) => errors.push(e.error().message))
try {
  // Close the install window. First enable must be able to open a new popup.
  const installed = context.pages().find(walletPage) ?? (await waitPopup())
  await installed.close()
  const site = await context.newPage()
  await site.goto(origin)
  const request = (name) => site.getByRole("button", { name, exact: true }).click()
  const chain = "pledgeway-rehearsal-1"
  assert.equal(await site.evaluate(() => window.keplr === window.pledgeWallet), true)
  await assert.rejects(
    site.evaluate((id) => window.keplr.getKey(id), chain),
    /enable/,
  )
  await assert.rejects(
    site.evaluate(() => window.keplr.enable("other")),
    /only/,
  )
  const popup = waitPopup()
  await request("Connect wallet")
  const wallet = await popup
  await wallet.clock.install()
  const approve = (name) => wallet.getByRole("button", { name, exact: true }).click()
  await wallet.getByText(origin, { exact: true }).waitFor()
  const winInfo = await wallet.evaluate(async () => {
    const win = await chrome.windows.getCurrent()
    return { type: win.type, width: win.width }
  })
  assert.equal(winInfo.type, "popup")
  assert.ok(winInfo.width <= 460, JSON.stringify(winInfo))
  await approve("Reject")
  await site.getByText("Request rejected.").waitFor()
  // The pause covers another document on the same origin, even before setup.
  const sibling = await context.newPage()
  await sibling.goto(origin)
  for (const tab of [site, sibling]) {
    await assert.rejects(
      tab.evaluate((id) => window.keplr.enable(id), chain),
      /prompts paused/,
    )
    assert.equal(await wallet.locator(".approval").count(), 0)
  }
  await sibling.close()
  await wallet.clock.fastForward(30_001)
  await approve("Recover from seed phrase")
  await assert.rejects(
    site.evaluate((id) => window.keplr.enable(id), chain),
    /Finish the current wallet task/,
  )
  assert.equal(await wallet.locator(".approval").count(), 0)
  await approve("Cancel")
  await request("Connect wallet")
  const legacy = process.argv.includes("--legacy")
  if (legacy) await recoverTestWallet(wallet, true)
  else await createTestWallet(wallet)
  await approve("Connect")
  await site.getByText("Connected. Choose a vote to review.").waitFor()
  const key = await site.evaluate(async (id) => {
    const { pubKey, bech32Address, algo } = await window.keplr.getKey(id)
    const [account] = await window.getOfflineSigner(id).getAccounts()
    if (account.address !== bech32Address || algo !== account.algo)
      throw Error("Account mismatch")
    return { bytes: Array.from(pubKey), bech32Address, algo }
  }, chain)
  assert.equal(key.algo, legacy ? "secp256k1" : "ml_dsa_65")
  assert.equal(key.bytes.length, legacy ? 33 : 1952)
  // A new prompt cannot interrupt a private task or appear when it finishes.
  for (const [start, finish] of [
    ["Save encrypted backup", "Cancel"],
    ["Wallets", "Back"],
    ["New transaction", "Wallet"],
  ]) {
    await approve(start)
    await assert.rejects(
      site.evaluate(() => window.keplr.enable("phoenix-1")),
      /Finish the current wallet task/,
    )
    await site.evaluate((id) => window.keplr.getKey(id), chain)
    await approve(finish)
    assert.equal(await wallet.locator(".approval").count(), 0)
  }
  if (!legacy) {
    const blocked = assert.rejects(
      site.evaluate(() => window.keplr.enable("phoenix-1")),
      /rejected/,
    )
    await wallet.getByRole("button", { name: "Switch account", exact: true }).waitFor()
    assert.equal(
      await wallet.getByRole("button", { name: "Connect", exact: true }).count(),
      0,
    )
    await approve("Reject")
    await blocked
    await wallet.clock.fastForward(30_001)
  }
  const other = await context.newPage()
  await other.goto(origin)
  await assert.rejects(
    other.evaluate((id) => window.keplr.getKey(id), chain),
    /enable/,
  )
  await other.close()
  await site.locator("[name=accountNumber]").fill("9007199254740993")
  await request("Request signature")
  await wallet.getByText("Review transaction", { exact: true }).first().waitFor()
  await wallet.getByText("9007199254740993").waitFor()
  await wallet.getByText("Pledge Wallet demo").waitFor()
  if (process.env.POPUP_PREVIEW)
    await wallet.screenshot({ path: process.env.POPUP_PREVIEW, fullPage: true })
  await approve("Reject")
  await site.getByText("Request rejected.").waitFor()
  assert.equal(await site.locator("textarea").inputValue(), "")
  await site.evaluate((id) => window.keplr.getKey(id), chain)
  await wallet.clock.fastForward(30_001)
  await request("Request signature")
  await approve("Approve & sign")
  await site.getByText("Signature received. Nothing was broadcast.").waitFor()
  const tx_bytes = await site.locator("textarea").inputValue()
  const tx = TxRaw.decode(Buffer.from(tx_bytes, "base64"))
  const vote = MsgVote.decode(TxBody.decode(tx.bodyBytes).messages[0].value)
  assert.equal(vote.proposalId, 42n)
  assert.equal(vote.voter, key.bech32Address)
  assert.equal(
    AuthInfo.decode(tx.authInfoBytes).signerInfos[0].publicKey.typeUrl,
    legacy ? "/cosmos.crypto.secp256k1.PubKey" : "/cosmos.crypto.mldsa65.PubKey",
  )
  const bytes = SignDoc.encode({
    ...tx,
    chainId: chain,
    accountNumber: 9007199254740993n,
  }).finish()
  assert.ok(
    (legacy ? secp256k1 : ml_dsa65).verify(
      tx.signatures[0],
      bytes,
      Uint8Array.from(key.bytes),
    ),
  )
  if (process.env.PLEDGE_VERIFY) {
    const result = spawnSync(process.env.PLEDGE_VERIFY, [chain, "9007199254740993"], {
      input: JSON.stringify({ tx_bytes }),
    })
    assert.equal(result.status, 0, result.stderr.toString())
    console.log(result.stdout.toString().trim())
  }
  await request("Disconnect")
  await site.getByText("Disconnected.").waitFor()
  await assert.rejects(
    site.evaluate((id) => window.keplr.getKey(id), chain),
    /enable/,
  )
  await request("Connect wallet")
  await approve("Connect")
  await site.getByText("Connected. Choose a vote to review.").waitFor()
  await request("Request signature")
  await wallet.getByText("Pledge Wallet demo").waitFor()
  await approve("Reject and switch account")
  await wallet.clock.fastForward(30_001)
  await approve("Add account")
  await wallet.getByLabel("Key type").selectOption(legacy ? "ml_dsa_65" : "secp256k1")
  await approve("Add and switch")
  await site.getByText("Wallet changed. Reconnect to continue.").waitFor()
  await assert.rejects(
    site.evaluate((id) => window.keplr.getKey(id), chain),
    /enable/,
  )
  await request("Connect wallet")
  await approve("Connect")
  await site.getByText("Connected. Choose a vote to review.").waitFor()
  const switched = await site.evaluate(async (id) => {
    const a = await window.keplr.getKey(id)
    return { algo: a.algo, address: a.bech32Address }
  }, chain)
  assert.notEqual(switched.address, key.bech32Address)
  assert.notEqual(switched.algo, key.algo)
  await request("Request signature")
  await approve("Approve & sign")
  await site.getByText("Signature received. Nothing was broadcast.").waitFor()
  const switchedTx = TxRaw.decode(
    Buffer.from(await site.locator("textarea").inputValue(), "base64"),
  )
  assert.equal(
    MsgVote.decode(TxBody.decode(switchedTx.bodyBytes).messages[0].value).voter,
    switched.address,
  )
  if (legacy) {
    await wallet.clock.fastForward(14 * 60_000 + 1000)
    const warning = wallet.getByText(/Wallet locks in under a minute/)
    await warning.waitFor()
    await wallet.locator(".accountDetails summary").click()
    await wallet.getByRole("button", { name: "Receive", exact: true }).click()
    await warning.waitFor({ state: "hidden" })
    await approve("Close QR code")
    await wallet.clock.fastForward(14 * 60_000 + 1000)
    await warning.waitFor()
    await site.evaluate((id) => window.keplr.getKey(id), chain)
    await request("Request signature")
    await wallet.getByText("Pledge Wallet demo").waitFor()
    await wallet.clock.fastForward(60_000)
    await wallet.getByText(/Wallet locked after 15 minutes/).waitFor()
    assert.equal(await wallet.locator(".approval").count(), 0)
    assert.equal(await wallet.locator(".wallet .address").count(), 0)
    await wallet.clock.fastForward(30_001)
  } else {
    wallet.once("dialog", (dialog) => dialog.accept())
    await approve("Lock wallet")
  }
  await site.getByText("Wallet changed. Reconnect to continue.").waitFor()
  await assert.rejects(
    site.evaluate((id) => window.keplr.getKey(id), chain),
    /enable/,
  )
  await request("Connect wallet")
  await wallet.getByText("Connect to site?").waitFor()
  await wallet.close()
  await site.getByText(/Wallet closed|Wallet changed/).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    "Popup, Keplr provider, origin approval, rejection, verified direct vote, disconnect, lock and close passed",
  )
} finally {
  await context.close()
  server.close()
}
