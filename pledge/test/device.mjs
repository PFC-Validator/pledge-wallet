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
  await click("Governance")
  if (live) await page.getByText("Open for voting").waitFor()
  else await page.getByText(/Refresh the wallet tabs/).waitFor()
  await click("Bank")
  assert.equal(await page.locator(".amount").count(), 0)
  await click("Manage chains")
  await click("Add chain")
  for (const [f, v] of Object.entries({
    name: "Osmosis",
    id: "osmosis-1",
    slug: "osmosis",
    prefix: "osmo",
    coin: "118",
    denom: "uosmo",
    symbol: "OSMO",
    decimals: "6",
  }))
    await fill(f, v)
  await click("Save chain")
  await page.getByLabel("Osmosis").check()
  await click("Edit chain")
  await click("Remove chain")
  assert.equal(await page.getByLabel("Osmosis").count(), 0)
  await page.getByLabel("Terra", { exact: true }).check()
  await page.getByLabel("Pledge-2", { exact: true }).check()
  await click("Done")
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
