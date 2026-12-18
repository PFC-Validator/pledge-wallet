import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { recoverTestWallet } from "./setup.mjs"

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const profile = await mkdtemp(join(tmpdir(), "pledge-site-test-"))
const start = () =>
  chromium.launchPersistentContext(profile, {
    channel: "chromium",
    executablePath: process.env.CHROMIUM_PATH,
    offline: true,
    args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  })
let context = await start()
context.setDefaultTimeout(9500)
try {
  const match = (p) => p.url().startsWith("chrome-extension:")
  let wallet =
    context.pages().find(match) ??
    (await context.waitForEvent("page", { predicate: match }))
  await wallet.clock.install()
  await wallet.setViewportSize({ width: 360, height: 780 })
  await wallet.emulateMedia({ reducedMotion: "reduce" })
  await recoverTestWallet(wallet, false, true)
  const password = randomUUID()
  await wallet.locator('[name="password"]').fill(password)
  await wallet.locator('[name="confirm"]').fill(password)
  await wallet.getByRole("button", { name: "Encrypt and save" }).click()
  const address = await wallet.locator(".wallet .address").textContent()
  const click = (name) => wallet.getByRole("button", { name, exact: true }).click()
  async function policy(mode) {
    await click("Site permissions")
    if (await wallet.locator(".siteGrant").count())
      wallet.once("dialog", (dialog) => dialog.accept())
    await wallet.getByLabel("Site connections").selectOption(mode)
    await click("Back")
  }
  async function site(host) {
    const page = await context.newPage()
    await page.route("**/*", (r) =>
      r.fulfill({ contentType: "text/html", body: "<title>Offline</title>" }),
    )
    await page.goto("https://" + host + ".invalid/")
    return page
  }
  let first = await site("first")
  let other = await site("other")
  const enable = (p) => p.evaluate(() => window.keplr.enable("phoenix-1"))
  const key = (p) =>
    p.evaluate(async () => (await window.keplr.getKey("phoenix-1")).bech32Address)
  async function connect(page) {
    const request = enable(page)
    await click("Connect")
    await request
    assert.equal(await key(page), address)
  }
  const inspect = async (name) => {
    assert.ok(
      await wallet.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    if (process.env.SITE_PREVIEW)
      await wallet.screenshot({
        path: "/private/tmp/pledge-sites-" + name + ".png",
        fullPage: true,
      })
  }
  const unlock = async () => {
    await click("Unlock saved wallets")
    await wallet.locator('input[name="password"]').fill(password)
    await click("Unlock account")
    await wallet.locator(".wallet .address").waitFor({ state: "attached" })
  }
  await click("Site permissions")
  await wallet.getByText("No sites have access").waitFor()
  await inspect("empty")
  await click("Back")
  await wallet.locator('button[aria-label="Site permissions"]:focus').waitFor()
  const once = enable(first)
  const option = (name) => wallet.getByRole("radio", { name: new RegExp(name) })
  await option("Until revoked").waitFor()
  assert.ok(await option("Until revoked").isChecked())
  await inspect("choice")
  await option("Until revoked").focus()
  await wallet.keyboard.press("ArrowUp")
  assert.ok(await option("Just this page").isChecked())
  await click("Connect")
  await once
  await click("Site permissions")
  await wallet.getByText(/Temporary · 1 connected page/).waitFor()
  await click("Back")
  await first.reload()
  await assert.rejects(key(first), /enable/)
  const failStorage = () =>
    wallet.evaluate(() => {
      window.originalSetItem = Storage.prototype.setItem
      Storage.prototype.setItem = () => {
        throw new Error("Simulated storage failure")
      }
    })
  const restoreStorage = () =>
    wallet.evaluate(() => {
      Storage.prototype.setItem = window.originalSetItem
    })
  await failStorage()
  const denied = assert.rejects(enable(first), /Could not save this connection/)
  await click("Connect")
  await denied
  await wallet.getByText(/No access granted/).waitFor()
  await assert.rejects(key(first), /enable/)
  await restoreStorage()
  const permanent = enable(first)
  await option("Until revoked").waitFor()
  assert.ok(await option("Until revoked").isChecked())
  await click("Connect")
  await permanent
  await connect(other)
  await other.close()
  await first.reload()
  await enable(first)
  const duplicate = await site("first")
  await enable(duplicate)
  await click("Site permissions")
  await wallet.getByText("Saved · 2 connected pages").waitFor()
  await wallet.getByText("Saved · Not connected").waitFor()
  await inspect("saved")
  await click("Back")
  await context.close()
  context = await start()
  context.setDefaultTimeout(10000)
  first = await site("first")
  other = await site("other")
  // Let the extension launcher own the wallet window on restart. A pending
  // enable can't read a key until the matching wallet is unlocked.
  const reconnect = enable(first)
  const unlocked = async () => {
    wallet =
      context.pages().find(match) ??
      (await context.waitForEvent("page", { predicate: match }))
    wallet.setDefaultTimeout(7000)
    await wallet.setViewportSize({ width: 960, height: 860 })
    await wallet.locator(".approval").waitFor()
    await assert.rejects(key(first), /enable/)
    await unlock()
  }
  await Promise.all([reconnect, unlocked()])
  assert.equal(await key(first), address)
  const twin = await site("first")
  await enable(twin)
  await click("Site permissions")
  await inspect("desktop")
  await click("Revoke https://first.invalid on phoenix-1")
  for (const p of [first, twin]) await assert.rejects(key(p), /enable/)
  await click("Back")
  await enable(other)
  assert.equal(await key(other), address)
  await wallet.reload()
  await unlock()
  await first.reload()
  await other.reload()
  await connect(first)
  await enable(other)
  await click("Site permissions")
  await failStorage()
  await click("Revoke all sites")
  await wallet.getByText(/Saved permissions could not be removed/).waitFor()
  await wallet.getByText(/Live access ended/).waitFor()
  await assert.rejects(key(first), /revoking/)
  await assert.rejects(enable(other), /revoking/)
  await restoreStorage()
  await click("Revoke all sites")
  await wallet.getByText("No sites have access").waitFor()
  await click("Back")
  await wallet.clock.install()
  await wallet.reload()
  await unlock()
  await first.reload()
  await other.reload()
  await click("Site permissions")
  await wallet.getByText("No sites have access").waitFor()
  await click("Back")
  await policy("cold")
  await connect(first)
  await wallet.clock.fastForward(12 * 60000)
  await connect(other)
  await wallet.clock.fastForward(12 * 60000)
  await wallet.locator(".accountDetails summary").click()
  await wallet.clock.fastForward(5 * 60000)
  assert.equal(await key(first), address)
  const pending = assert.rejects(
    first.evaluate(
      (address) => window.keplr.signArbitrary("phoenix-1", address, "Offline test"),
      address,
    ),
    /rejected|disconnected/i,
  )
  await wallet.getByText("Review message").waitFor()
  await wallet.clock.fastForward(61000)
  await pending
  for (const page of [first, other]) await assert.rejects(key(page), /enable/)
  await wallet.clock.fastForward(31000)
  await policy("hot")
  await connect(first)
  await first.reload()
  await click("Site permissions")
  await wallet.getByText(/Saved · Not connected/).waitFor()
  await click("Back")
  await enable(first)
  assert.equal(await key(first), address)
  await connect(other)
  await click("Lock wallet")
  await assert.rejects(key(first), /enable/)
  await unlock()
  await enable(first)
  assert.equal(await key(first), address)
  await click("Site permissions")
  await click("Revoke https://first.invalid on phoenix-1")
  await click("Back")
  await assert.rejects(key(first), /enable/)
  await enable(other)
  assert.equal(await key(other), address)
  await connect(first)
  await click("Site permissions")
  await click("Revoke all sites")
  await click("Back")
  await connect(first)
  await first.evaluate(() => window.keplr.disable("phoenix-1"))
  await connect(first)
  await policy("session")
  await assert.rejects(key(first), /enable/)
  await wallet.reload()
  await unlock()
  await first.reload()
  const session = enable(first)
  await wallet.locator(".approval").waitFor()
  assert.equal(await wallet.getByRole("radio").count(), 0)
  await click("Connect")
  await session
  console.log(
    "Temporary and persistent approvals, Chrome restart, multi-page revocation, cold expiry, pending review cancellation, hot reconnection, lock and revocation passed",
  )
} finally {
  await context.close()
  await rm(profile, { recursive: true, force: true })
}
