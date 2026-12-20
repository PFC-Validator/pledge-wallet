import { QuerySpendableBalancesResponse } from "cosmjs-types/cosmos/bank/v1beta1/query"
import { registry } from "../registry-pin.ts"
import { chromium } from "playwright"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { fileURLToPath } from "node:url"
import { recoverTestWallet } from "./setup.mjs"

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const live = process.env.PLEDGE_TEST_RPC === "1"
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  offline: !live,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
ctx.setDefaultTimeout(15000)
try {
  const isWallet = (p) => p.url().startsWith("chrome-extension:")
  const page =
    ctx.pages().find(isWallet) ??
    (await ctx.waitForEvent("page", { predicate: isWallet }))
  if (!live) {
    const disable = () => {
      const send = chrome.runtime.sendMessage.bind(chrome.runtime)
      chrome.runtime.sendMessage = (m) =>
        m.kind === "registry" || m.kind === "balances"
          ? Promise.resolve({ error: true })
          : send(m)
    }
    await page.addInitScript(disable)
    await page.evaluate(disable)
  }
  await page.setViewportSize({ width: 360, height: 760 })
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  const fill = (field, value) => page.locator('[name="' + field + '"]').fill(value)
  const password = randomUUID()
  await recoverTestWallet(page, false, true)
  const address = await page.locator(".wallet .address").textContent()
  const summary = page.locator(".accountDetails summary")
  assert.equal(
    await summary.locator("code").innerText(),
    address.slice(0, 5) + "…" + address.slice(-5),
  )
  assert.ok(await page.locator(".wallet .address").isHidden())
  assert.ok((await page.locator(".wallet").boundingBox()).height <= 64)
  await summary.focus()
  await page.keyboard.press("Enter")
  assert.ok(await page.locator(".wallet .address").isVisible())
  assert.equal(await page.locator(".wallet .address").innerText(), address)
  await page.keyboard.press("Enter")
  await fill("password", password)
  await fill("confirm", randomUUID())
  await click("Encrypt and save")
  await page.getByText("Passwords do not match.").waitFor()
  assert.equal(await page.locator('[name="password"]').inputValue(), "")
  await fill("password", password)
  await fill("confirm", password)
  await click("Encrypt and save")
  await page.getByText("Wallets encrypted and saved on this device.").waitFor()
  const stored = await page.evaluate(() =>
    localStorage.getItem("pledge-wallet.encrypted-collection.v1"),
  )
  assert.equal(JSON.parse(stored).format, "pledge-wallet/collection/v2")
  assert.ok(!stored.includes(password) && !stored.includes(address))
  await click("Lock wallet")
  await page.reload()
  await click("Unlock saved wallets")
  await fill("password", randomUUID())
  await click("Unlock account")
  await page.getByRole("alert").filter({ hasText: "Check your password" }).waitFor()
  await fill("password", password)
  await click("Unlock account")
  await page.locator(".wallet .address").waitFor({ state: "attached" })
  assert.equal(await page.locator(".wallet .address").textContent(), address)
  await page
    .locator(".homeTabs")
    .getByText(live ? /On-chain/ : /Saved menu/)
    .waitFor()
  if (!live) {
    await page.setViewportSize({ width: 320, height: 760 })
    const tabs = page.getByRole("group", { name: "Wallet tabs" }).getByRole("button")
    assert.deepEqual(await tabs.allTextContents(), [
      "Bank",
      "Vote",
      "Portfolio",
      "Swap",
      "Bridge",
    ])
    assert.equal(
      await tabs.evaluateAll(
        (buttons) => new Set(buttons.map((b) => b.offsetTop)).size,
      ),
      1,
    )
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    await page.setViewportSize({ width: 360, height: 760 })
  }
  await click("Vote")
  if (live) await page.getByText("Open for voting").waitFor()
  else await page.getByText(/Refresh the wallet tabs/).waitFor()
  await click("Bank")
  assert.equal(await page.locator(".amount").count(), 0)
  await click("Manage chains")
  await click("Add chain")
  if (live) {
    await page.getByLabel("Search chains").fill("juno")
    await page.getByRole("button", { name: /Juno.*juno-1/i }).click()
    for (const [key, value] of Object.entries({
      coin: "118",
      denom: "ujuno",
      prefix: "juno",
      symbol: "JUNO",
      id: "juno-1",
      slug: "juno",
      decimals: "6",
      name: "Juno",
    }))
      assert.equal(await page.locator('[name="' + key + '"]').inputValue(), value)
    await click("Back")
  }
  await click("Enter manually")
  for (const [f, v] of Object.entries({
    name: "Juno",
    id: "juno-1",
    slug: "juno",
    prefix: "juno",
    coin: "118",
    denom: "ujuno",
    symbol: "JUNO",
    decimals: "6",
  }))
    await fill(f, v)
  await click("Save and enable")
  assert.ok(await page.getByLabel("Juno").isChecked())
  await click("Done")
  await page.locator(".balances").getByText("Juno", { exact: true }).waitFor()
  const dropdown = page.getByLabel("Active chain")
  assert.equal(await dropdown.inputValue(), "juno")
  const selected = () => page.locator(".wallet .address").textContent()
  assert.match(await selected(), /^juno1/)
  assert.match(await page.locator(".wallet .path").textContent(), /118'/)
  await dropdown.selectOption("xion")
  assert.match(await selected(), /^xion1/)
  assert.match(
    await page.locator(".chainContext").innerText(),
    /xion-mainnet-1.*Mainnet/,
  )
  for (const [slug, prefix] of [
    ["osmosis", "osmo1"],
    ["cosmoshub", "cosmos1"],
  ]) {
    await dropdown.selectOption(slug)
    assert.ok((await selected()).startsWith(prefix))
    if (live)
      await page
        .locator(".networkStatus")
        .filter({ hasText: /Block [0-9]+.*No registry entry/ })
        .waitFor()
    await dropdown.selectOption(":bridge")
    assert.equal(await page.getByLabel("From", { exact: true }).inputValue(), slug)
    await page.getByLabel("You send").fill("1")
    await page.getByLabel("From", { exact: true }).selectOption("terra2")
    assert.equal(await selected(), address)
    assert.equal(await page.getByLabel("You send").inputValue(), "")
    await click("Wallet")
    assert.equal(await dropdown.inputValue(), "terra2")
  }
  if (live)
    await page
      .locator(".networkStatus")
      .filter({ hasText: /Terra · Block [0-9]+.*assets.*Terra registry/ })
      .waitFor()
  await click("My tokens")
  await click("Public registry")
  assert.equal(
    await page
      .getByRole("button", { name: "Terra", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  )
  await click("Back")
  await click("Back")
  await dropdown.selectOption("juno")
  assert.equal(await page.getByRole("button", { name: "Swap", exact: true }).count(), 0)
  await click("Manage chains")
  await click("Edit chain")
  await click("Remove chain")
  assert.equal(await page.getByLabel("Juno").count(), 0)
  await page.getByLabel("Terra", { exact: true }).check()
  await page.getByLabel("Pledge-2", { exact: true }).check()
  await click("Done")
  assert.equal(await selected(), address)
  const coins = page.locator(".amount summary strong")
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".amount summary strong").length === 2 &&
      !document.querySelector(".balances").innerText.includes("Checking"),
  )
  for (const value of await coins.allTextContents())
    assert.match(value, live ? /^[0-9.]+ LUNA$/ : /^Unavailable$/)
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  if (live) {
    await page
      .locator(".amount .bankNative")
      .filter({ hasText: "Registry" })
      .last()
      .waitFor({ state: "attached" })
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".amount .bankNative").length === 2 &&
        [...document.querySelectorAll(".amount .bankNative")].every((el) =>
          el.textContent.includes("Registry"),
        ),
    )
    assert.equal(await page.locator(".amount .assetLogo").count(), 2)
  }
  if (!live) {
    await page.locator(".amount summary").filter({ hasText: "Terra" }).click()
    await page.evaluate(() => {
      const send = chrome.runtime.sendMessage.bind(chrome.runtime)
      chrome.runtime.sendMessage = (m) =>
        m.kind === "balances" && m.slug === "terra2"
          ? Promise.resolve({ error: "limited" })
          : send(m)
    })
    await click("Retry Terra")
    await page.getByText(/RPC rate limit/).waitFor()
    assert.equal(await coins.first().innerText(), "Unavailable")

    const denom = "ibc/2C962DAB9F57FE0921435426AE75196009FAA1981BF86991203C8411F8980FDB"
    const value = Buffer.from(
      QuerySpendableBalancesResponse.encode({
        balances: [
          { denom, amount: "1234567" },
          { denom: "utest", amount: "245" },
          { denom: "uluna", amount: "5000000" },
        ],
      }).finish(),
    ).toString("base64")
    await page.evaluate(
      ({ registry, value }) => {
        const send = chrome.runtime.sendMessage.bind(chrome.runtime)
        chrome.runtime.sendMessage = async (m) => {
          if (m.kind !== "balances" && m.kind !== "send") return send(m)
          const height = registry.anchor
          if (m.path === "/status")
            return {
              result: {
                node_info: {
                  network: m.slug === "pledge-2" ? registry.id : "phoenix-1",
                },
                sync_info: {
                  catching_up: false,
                  latest_block_time: new Date().toISOString(),
                  latest_block_height: height,
                },
              },
            }
          if (m.path.startsWith("/block?"))
            return { result: { block_id: { hash: registry.hash } } }
          return { result: { response: { code: 0, height, value } } }
        }
      },
      { registry, value },
    )
    const pledge = page.locator(".amount").filter({ hasText: "Pledge-2" })
    await pledge.locator("summary").click()
    await click("Retry Pledge-2")
    await pledge.getByText("1.234567 USDC.n").waitFor()
    await click("My tokens")
    await click("Add token")
    assert.equal(await page.locator('[name="chain"]').inputValue(), registry.id)
    for (const [key, val] of Object.entries({
      denom,
      symbol: "LocalUSDC",
      name: "USD Coin",
      decimals: "4",
    }))
      await fill(key, val)
    await page
      .locator('.tokenManager input[type="file"]')
      .setInputFiles(fileURLToPath(new URL("../extension/icon48.png", import.meta.url)))
    await page.locator(".tokenManager canvas").waitFor()
    await click("Save locally")
    await page.locator(".tokenRow").waitFor()
    await click("Back")
    await pledge.locator("summary").click()
    await pledge.getByText("123.4567 LocalUSDC").waitFor()
    await pledge.locator(".bankCoin canvas").waitFor()
    await pledge.getByText("Unlisted token").waitFor()
    assert.doesNotMatch(await pledge.innerText(), /ibc\/|1234567/)
    await pledge.getByText("245 base units").waitFor()
    await pledge.getByText("utest", { exact: true }).waitFor()
    await pledge.getByRole("button", { name: "Add details" }).click()
    for (const [key, value] of Object.entries({ chain: registry.id, denom: "utest" })) {
      const input = page.locator('.tokenManager [name="' + key + '"]')
      assert.equal(await input.inputValue(), value)
      assert.equal(await input.isEditable(), false)
    }
    for (const [key, val] of Object.entries({
      name: "Example",
      symbol: "TEST",
      decimals: "2",
    }))
      await fill(key, val)
    await click("Save locally")
    await pledge.getByText("2.45 TEST").waitFor()
    await pledge.getByRole("button", { name: "Copy denom for LocalUSDC" }).waitFor()
    const terra = page.locator(".amount").filter({ hasText: "phoenix-1" })
    await terra.locator("summary").click()
    await terra.getByText("1.234567 USDC.n").waitFor()
    const inspect = async (name) => {
      for (const width of [980, 320]) {
        await page.setViewportSize({ width, height: 840 })
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          name,
        )
        if (process.env.SEND_PREVIEW)
          await page.screenshot({
            path: process.env.SEND_PREVIEW + name + width + ".png",
            fullPage: true,
          })
      }
    }
    assert.equal(await terra.getByText("LocalUSDC").count(), 0)
    await inspect("rows")
    const shortcut = (symbol) =>
      page.getByRole("button", { name: "Send " + symbol + " on Pledge-2", exact: true })
    await shortcut("LUNA").waitFor()
    await shortcut("LocalUSDC").press("Enter")
    const panel = page.locator(".sendPanel")
    await panel.getByText("1.234567 USDC.n").waitFor()
    assert.equal(await panel.getByRole("combobox").inputValue(), denom)
    await panel.locator(".sendIdentity canvas").waitFor()
    await panel.getByText("LocalUSDC · USD Coin", { exact: true }).waitFor()
    await click("Max")
    assert.equal(await page.locator("#sendAmount").inputValue(), "1.234567")
    await inspect("alias")
    await panel.getByRole("button", { name: "Bank", exact: true }).click()
    await pledge.locator("summary").click()
    await shortcut("TEST").waitFor()
    await click("Send tokens")
    await panel.getByRole("combobox").selectOption("utest")
    await panel.getByText("TEST · Example", { exact: true }).waitFor()
    await panel.getByText("245 base units").waitFor()
    await panel.getByRole("button", { name: "Bank", exact: true }).click()
    await pledge.locator("summary").click()
    await shortcut("TEST").waitFor()
    // The account spends the token in another window before the shortcut opens.
    await page.evaluate(
      (empty) => {
        const send = chrome.runtime.sendMessage.bind(chrome.runtime)
        chrome.runtime.sendMessage = async (m) => {
          const response = await send(m)
          if (m.kind === "send" && response.result?.response)
            response.result.response.value = empty
          return response
        }
      },
      Buffer.from(
        QuerySpendableBalancesResponse.encode({
          balances: [{ denom: "uluna", amount: "5000000" }],
        }).finish(),
      ).toString("base64"),
    )
    await shortcut("TEST").click()
    await panel.getByText(/no longer spendable/).waitFor()
    assert.equal(await panel.getByRole("combobox").inputValue(), "")
    assert.equal(await panel.locator("#sendAmount").count(), 0)
    await inspect("missing")
    await panel.getByRole("button", { name: "Bank", exact: true }).click()
    // A shortcut on a different network must not use the focused chain.
    await terra.locator("summary").click()
    await click("Send LUNA on Terra")
    await panel.getByText("Terra · Mainnet").waitFor()
    await panel.getByText("5 LUNA", { exact: true }).waitFor()
    assert.equal(await panel.getByRole("combobox").inputValue(), "uluna")
    await panel.getByRole("button", { name: "Bank", exact: true }).click()
    assert.equal(await page.getByLabel("Active chain").inputValue(), "terra2")
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
  }
  await click("Lock wallet")
  assert.equal(await page.locator(".amount").count(), 0)
  console.log(
    "Device vault, wrong password, reload, tabs, governance and chain balances passed",
    live ? "live" : "offline",
  )
} finally {
  await ctx.close()
}
