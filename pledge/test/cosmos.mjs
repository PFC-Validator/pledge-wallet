// Release extension, an intercepted HTTPS site and a disposable test profile.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { recoverTestWallet } from "./setup.mjs"

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  ignoreDefaultArgs: ["--disable-back-forward-cache"],
  executablePath: process.env.CHROMIUM_PATH,
  viewport: null,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
context.setDefaultTimeout(10000)
const isWallet = (page) => page.url().startsWith("chrome-extension:")
try {
  const wallet =
    context.pages().find(isWallet) ??
    (await context.waitForEvent("page", { predicate: isWallet }))
  const click = (name) => wallet.getByRole("button", { name, exact: true }).click()
  await wallet.clock.install()
  await wallet.setViewportSize({ width: 375, height: 720 })
  await wallet.emulateMedia({ reducedMotion: "reduce" })
  await wallet.evaluate(() => {
    localStorage.setItem(
      "pledge-wallet.balance-chains.v1",
      JSON.stringify({
        enabled: ["oldprefix"],
        custom: [
          {
            name: "Saved chain",
            id: "old-4",
            slug: "oldprefix",
            prefix: "oldprefix",
            coin: 118,
            denom: "uold",
            symbol: "OLD",
            decimals: 6,
          },
        ],
      }),
    )
    const send = chrome.runtime.sendMessage.bind(chrome.runtime)
    window.directoryRequests = 0
    chrome.runtime.sendMessage = async (message) => {
      if (message.kind !== "directory") return send(message)
      window.directoryRequests++
      return {
        result: [
          {
            chain_name: "correctname",
            chain_id: "old-4",
            pretty_name: "Old",
            bech32_prefix: "oldprefix",
            slip44: 118,
            denom: "uold",
            symbol: "OLD",
            decimals: 6,
            network_type: "mainnet",
            status: "live",
            proxy_status: { rpc: true },
          },
          {
            chain_name: "sample-directory",
            chain_id: "sample-7",
            pretty_name: "Sample",
            bech32_prefix: "sample",
            slip44: 118,
            denom: "usample",
            symbol: "SAMPLE",
            decimals: 6,
            network_type: "mainnet",
            status: "live",
            proxy_status: { rpc: true },
          },
        ],
      }
    }
  })
  await recoverTestWallet(wallet)
  const selector = wallet.getByLabel("Active chain")
  assert.equal(
    await selector.locator('option[value="correctname"]').innerText(),
    "Saved chain",
  )
  assert.deepEqual(
    await wallet.evaluate(
      () => JSON.parse(localStorage.getItem("pledge-wallet.balance-chains.v1")).enabled,
    ),
    [],
  )
  await wallet.evaluate(() => {
    window.directoryRequests = 0
  })
  assert.equal(await selector.locator('option[value="xion"]').innerText(), "Verona")
  const page = await context.newPage()
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Offline Cosmos dApp</title>",
    }),
  )
  await page.goto("https://example.invalid/")
  const id = "sample-7"
  const propose = (id) =>
    page.evaluate((chainId) => {
      const currency = {
        coinDenom: "SAMPLE",
        coinMinimalDenom: "usample",
        coinDecimals: 6,
      }
      return window.keplr.experimentalSuggestChain({
        chainId,
        chainName: "Sample",
        bip44: { coinType: 118 },
        stakeCurrency: currency,
        feeCurrencies: [currency],
        bech32Config: {
          bech32PrefixAccAddr: "sample",
          bech32PrefixValAddr: "samplevaloper",
        },
      })
    }, id)
  const deniedNetwork = assert.rejects(propose("rejected-1"), /rejected/)
  await click("Reject")
  await deniedNetwork
  assert.equal(await wallet.evaluate(() => window.directoryRequests), 0)
  assert.equal(
    await selector.locator("option").filter({ hasText: "Sample" }).count(),
    0,
  )
  await wallet.clock.fastForward(30_001)
  const proposed = propose(id)
  await wallet.getByText("https://example.invalid", { exact: true }).waitFor()
  const countdown = wallet.getByRole("timer", { name: /Request expires in/ })
  assert.match(await countdown.innerText(), /^Expires in (2:00|1:5[0-9])$/)
  assert.ok(
    await wallet
      .locator(".approval h2")
      .evaluate((el) => document.activeElement === el),
  )
  await wallet.keyboard.press("Tab")
  assert.ok(
    await wallet
      .getByRole("button", { name: "Reject", exact: true })
      .evaluate((el) => document.activeElement === el),
  )
  await click("Add network")
  await proposed
  assert.equal(
    await selector.locator('option[value="sample-directory"]').innerText(),
    "Sample",
  )
  await click("Manage chains")
  await wallet
    .getByText("https://rpc.cosmos.directory/sample-directory", { exact: true })
    .waitFor()
  assert.equal(await wallet.getByLabel("Sample", { exact: true }).isChecked(), false)
  await click("Done")
  await assert.rejects(
    page.evaluate((id) => window.keplr.getKey(id), id),
    /enable/,
  )
  const connection = page.evaluate((id) => window.keplr.enable(id), id)
  await click("Connect")
  await connection
  const { address, key } = await page.evaluate(async (id) => {
    const k = await window.keplr.getKey(id)
    return { address: k.bech32Address, key: Array.from(k.pubKey) }
  }, id)
  assert.match(address, /^sample1/)
  // Keys are sorted here so the expected signature can be verified independently.
  const doc = {
    account_number: "1",
    chain_id: id,
    fee: { amount: [{ amount: "20", denom: "usample" }], gas: "200000" },
    memo: "  Sample  vote ",
    msgs: [
      {
        type: "cosmos-sdk/MsgVote",
        value: { option: 1, proposal_id: "4", voter: address },
      },
    ],
    sequence: "2",
  }
  const request = page.evaluate(
    ({ id, address, doc }) =>
      window.getOfflineSignerOnlyAmino(id).signAmino(address, doc),
    { id, address, doc },
  )
  await wallet.locator(".approval").getByText("Amino", { exact: true }).waitFor()
  await wallet.getByText("20 usample", { exact: true }).waitFor()
  assert.equal(await wallet.locator(".approval .memo bdi").textContent(), doc.memo)
  assert.equal(await wallet.locator(".network b").innerText(), "Site-suggested chain")
  await wallet
    .locator(".approval")
    .getByText("m/44'/118'/0'/0/0", { exact: true })
    .waitFor()
  await wallet.locator(".approval").getByText(address, { exact: true }).waitFor()
  await click("Approve & sign")
  const { signed, signature } = await request
  assert.deepEqual(signed, doc)
  assert.ok(
    secp256k1.verify(
      Buffer.from(signature.signature, "base64"),
      new TextEncoder().encode(JSON.stringify(doc)),
      Uint8Array.from(key),
    ),
  )
  // Construct the expected sorted ADR-36 envelope independently of the provider.
  const text = "  Login to example.invalid 👋  "
  const adr = {
    account_number: "0",
    chain_id: "",
    fee: { amount: [], gas: "0" },
    memo: "",
    msgs: [
      {
        type: "sign/MsgSignData",
        value: { data: Buffer.from(text).toString("base64"), signer: address },
      },
    ],
    sequence: "0",
  }
  const message = page.evaluate(
    ({ id, address, text }) => window.keplr.signArbitrary(id, address, text),
    { id, address, text },
  )
  const approval = wallet.locator(".approval")
  await approval.getByText("Review message", { exact: true }).waitFor()
  await approval.getByText(address, { exact: true }).waitFor()
  await approval.getByText("https://example.invalid", { exact: true }).waitFor()
  assert.equal(
    await approval.locator(".message-body bdi").textContent(),
    JSON.stringify(text),
  )
  await click("Sign message")
  const proof = await message
  assert.deepEqual(proof.pub_key, {
    type: "tendermint/PubKeySecp256k1",
    value: Buffer.from(key).toString("base64"),
  })
  assert.ok(
    secp256k1.verify(
      Buffer.from(proof.signature, "base64"),
      Buffer.from(JSON.stringify(adr)),
      Uint8Array.from(key),
    ),
  )
  const verify = (data, signature, signer = address) =>
    page.evaluate(
      ({ id, signer, data, signature }) =>
        window.keplr.verifyArbitrary(id, signer, data, signature),
      { id, signer, data, signature },
    )
  assert.equal(await verify(text, proof), true)
  assert.equal(await verify(text.trim(), proof), false)
  assert.equal(await verify(text, proof, address + "x"), false)
  assert.equal(
    await verify(text, {
      ...proof,
      pub_key: { ...proof.pub_key, value: Buffer.alloc(33).toString("base64") },
    }),
    false,
  )
  assert.equal(
    await verify(text, { ...proof, signature: Buffer.alloc(64).toString("base64") }),
    false,
  )
  const amino = page.evaluate(
    ({ id, address, adr }) =>
      window.getOfflineSignerOnlyAmino(id).signAmino(address, adr),
    { id, address, adr },
  )
  await approval.getByText("Review message", { exact: true }).waitFor()
  await click("Sign message")
  assert.deepEqual(await amino, { signed: adr, signature: proof })
  const binary = page.evaluate(
    ({ id, address }) => window.keplr.signArbitrary(id, address, Uint8Array.of(255, 0)),
    { id, address },
  )
  await approval.getByText("/wA=", { exact: true }).waitFor()
  await wallet.setViewportSize({ width: 320, height: 660 })
  assert.ok(
    await wallet.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  await wallet.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await approval.locator(".origin").waitFor()
  assert.ok(
    await approval.locator(".origin").evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return rect.top >= 0 && rect.bottom <= innerHeight
    }),
  )
  await wallet.setViewportSize({ width: 375, height: 720 })
  const sign = approval.getByRole("button", { name: "Sign message", exact: true })
  const confirm = approval.getByRole("checkbox", {
    name: /I checked the exact message/,
  })
  assert.ok(await sign.isDisabled())
  await confirm.check()
  await approval.locator(".decision button:last-child:enabled").waitFor()
  await wallet.evaluate(() => window.dispatchEvent(new Event("blur")))
  await approval.locator('input[type="checkbox"]:not(:checked)').waitFor()
  assert.ok(await sign.isDisabled())
  await confirm.check()
  await confirm.uncheck()
  assert.ok(await sign.isDisabled())
  await confirm.check()
  await click("Sign message")
  assert.equal(
    await page.evaluate(
      ({ id, address, signature }) =>
        window.keplr.verifyArbitrary(id, address, Uint8Array.of(255, 0), signature),
      { id, address, signature: await binary },
    ),
    true,
  )
  // Both entry points apply the same confirmation to the same bytes.
  const hidden = "Login\u202e!"
  const withControl = structuredClone(adr)
  withControl.msgs[0].value.data = Buffer.from(hidden).toString("base64")
  for (const useAmino of [false, true]) {
    const denied = assert.rejects(
      page.evaluate(
        ({ id, address, hidden, withControl, useAmino }) =>
          useAmino
            ? window.keplr.signAmino(id, address, withControl)
            : window.keplr.signArbitrary(id, address, hidden),
        { id, address, hidden, withControl, useAmino },
      ),
      /rejected/,
    )
    await approval.getByText('"Login\\u{202e}!"', { exact: true }).waitFor()
    assert.equal(await confirm.isChecked(), false)
    assert.ok(await sign.isDisabled())
    await confirm.check()
    await approval.locator(".decision button:last-child:enabled").waitFor()
    await click("Reject")
    await denied
    await wallet.clock.fastForward(30_001)
  }
  const rejected = assert.rejects(
    page.evaluate(
      ({ id, address, text }) => window.keplr.signArbitrary(id, address, text),
      { id, address, text },
    ),
    /rejected/,
  )
  await approval.getByText("Review message", { exact: true }).waitFor()
  await click("Reject")
  await rejected
  await wallet.clock.fastForward(30_001)
  // Reaching a deadline during sleep must discard the pending request on wake.
  const expired = assert.rejects(
    page.evaluate(
      ({ id, address }) =>
        window.keplr.signArbitrary(id, address, "Time-limited review"),
      { id, address },
    ),
    /Request expired/,
  )
  await approval.getByText("Review message", { exact: true }).waitFor()
  assert.equal(
    await sign.evaluate((button) => button === document.activeElement),
    false,
  )
  await wallet.clock.fastForward(95_000)
  await approval.locator('[role="timer"][data-urgent="true"]').waitFor()
  assert.match(await countdown.innerText(), /^Expires in 0:[12][0-9]$/)
  // Set wall time without advancing JS timers to emulate a suspended tab.
  await wallet.clock.setSystemTime(
    new Date(await wallet.evaluate(() => Date.now() + 30_000)),
  )
  await wallet.evaluate(() => window.dispatchEvent(new Event("focus")))
  await expired
  await approval.waitFor({ state: "hidden" })
  await wallet
    .getByRole("status")
    .filter({ hasText: /expired/ })
    .waitFor()
  assert.equal(await verify(text, proof), true)

  // A paused site can still use an existing grant, but cannot start a
  // different review. An unrelated site can connect during the pause.
  await assert.rejects(
    page.evaluate(() => window.keplr.enable("cosmoshub-4")),
    /prompts paused/,
  )
  assert.equal(await approval.count(), 0)
  // Connected sites must reconnect after an account change.
  const second = await context.newPage()
  await second.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Other dApp</title>",
    }),
  )
  await second.goto("https://second.invalid/")
  const connectHub = second.evaluate(() => window.keplr.enable("cosmoshub-4"))
  await wallet.getByText("https://second.invalid", { exact: true }).waitFor()
  await click("Connect")
  await connectHub
  assert.match(
    await second.evaluate(
      async () => (await window.keplr.getKey("cosmoshub-4")).bech32Address,
    ),
    /^cosmos1/,
  )
  await wallet.clock.fastForward(30_001)
  // Revoke one grant while retaining a different chain and another site.
  const hub = page.evaluate(() => window.keplr.enable("cosmoshub-4"))
  await click("Connect")
  await hub
  const revoke = assert.rejects(
    page.evaluate(async () => {
      const id = "cosmoshub-4"
      const key = await window.keplr.getKey(id)
      return window.keplr.signArbitrary(id, key.bech32Address, "Disconnect me")
    }),
    /rejected/,
  )
  await click("Reject and disconnect this site on cosmoshub-4")
  await revoke
  await wallet.clock.fastForward(30_001)
  // The sample connection still permits reads, but Hub signing was revoked.
  const hubKey1 = await page.evaluate(() => window.keplr.getKey("cosmoshub-4"))
  assert.match(hubKey1.bech32Address, /^cosmos1/)
  await assert.rejects(
    page.evaluate(
      (address) => window.keplr.signArbitrary("cosmoshub-4", address, "no grant"),
      hubKey1.bech32Address,
    ),
    /enable/,
  )
  const again = page.evaluate(() => window.keplr.enable("cosmoshub-4"))
  await click("Connect")
  await again
  await click("Site permissions")
  await wallet
    .getByRole("button", {
      name: "Revoke all networks for https://example.invalid",
    })
    .waitFor()
  await click("Revoke https://example.invalid on cosmoshub-4")
  await click("Back")
  // The sample connection still permits reads, but Hub signing was revoked.
  const hubKey2 = await page.evaluate(() => window.keplr.getKey("cosmoshub-4"))
  assert.match(hubKey2.bech32Address, /^cosmos1/)
  await assert.rejects(
    page.evaluate(
      (address) => window.keplr.signArbitrary("cosmoshub-4", address, "no grant"),
      hubKey2.bech32Address,
    ),
    /enable/,
  )
  assert.equal(
    await page.evaluate(
      async (id) => (await window.keplr.getKey(id)).bech32Address,
      id,
    ),
    address,
  )
  await second.evaluate(() => window.keplr.getKey("cosmoshub-4"))
  await second.evaluate(() => {
    window.addEventListener("pageshow", (e) => {
      window.restoredFromCache = e.persisted
    })
  })
  await second.goto("https://third.invalid/")
  await second.goBack({ waitUntil: "commit" })
  await second.waitForURL("https://second.invalid/", { waitUntil: "commit" })
  await second.waitForFunction(() => !!window.pledgeWallet)
  console.log(
    "Back navigation used BFCache:",
    await second.evaluate(() => window.restoredFromCache === true),
  )
  await assert.rejects(
    second.evaluate(() => window.keplr.getKey("cosmoshub-4")),
    /enable/,
  )
  // A new page must call enable again. A saved grant needs no new prompt.
  await second.evaluate(() => window.keplr.enable("cosmoshub-4"))
  const reconnectHub = page.evaluate(() => window.keplr.enable("cosmoshub-4"))
  await click("Connect")
  await reconnectHub
  await click("Site permissions")
  await click("Revoke all networks for https://example.invalid")
  await click("Back")
  for (const network of [id, "cosmoshub-4"])
    await assert.rejects(
      page.evaluate((id) => window.keplr.getKey(id), network),
      /enable/,
    )
  await second.evaluate(() => window.keplr.getKey("cosmoshub-4"))
  const restored = page.evaluate((id) => window.keplr.enable(id), id)
  await click("Connect")
  await restored
  await click("Wallets")
  await click("Add account")
  await click("Add and switch")
  await wallet.locator(".manager").waitFor({ state: "hidden" })
  await assert.rejects(
    page.evaluate((id) => window.keplr.getKey(id), id),
    /enable/,
  )
  await assert.rejects(
    second.evaluate(() => window.keplr.getKey("cosmoshub-4")),
    /enable/,
  )
  await assert.rejects(verify(text, proof), /enable/)
  await assert.rejects(
    page.evaluate(
      ({ id, address, text }) => window.keplr.signArbitrary(id, address, text),
      { id, address, text },
    ),
    /enable/,
  )
  await page.reload()
  await assert.rejects(
    page.evaluate((id) => window.keplr.getKey(id), id),
    /enable/,
  )
  const repeated = propose(id)
  await click("Add network")
  await repeated
  assert.equal(await selector.locator('option[value="sample-directory"]').count(), 1)
  assert.equal(await wallet.evaluate(() => window.directoryRequests), 1)
  const unlisted = propose("unlisted-1")
  await click("Add network")
  await unlisted
  await selector.selectOption(":local:unlisted-1")
  await click("Manage chains")
  const row = wallet.locator(".chainRow").filter({ hasText: "unlisted-1" })
  assert.ok(await row.getByRole("checkbox").isDisabled())
  await row.getByRole("button", { name: "Edit chain" }).click()
  assert.equal(await wallet.locator('input[name="slug"]').inputValue(), "")
  console.log(
    "Release extension approved a custom chain, connected separately and verified the Amino vote and ADR-36 messages locally. Switching accounts disconnected both sites.",
  )
} finally {
  await context.close()
}
