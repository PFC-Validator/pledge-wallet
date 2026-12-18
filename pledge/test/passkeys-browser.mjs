import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { randomUUID } from "node:crypto"
import { chromium } from "playwright"
import { recoverTestWallet } from "./setup.mjs"

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  offline: true,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
context.setDefaultTimeout(14000)
const match = (p) => p.url().startsWith("chrome-extension:")
const page =
  context.pages().find(match) ??
  (await context.waitForEvent("page", { predicate: match }))
page.on("dialog", (d) => d.accept())
const cdp = await context.newCDPSession(page)
await cdp.send("WebAuthn.enable")
const key = async (transport = "usb", hasPrf = true) =>
  (
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        ctap2Version: "ctap2_1",
        transport,
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        hasPrf,
        automaticPresenceSimulation: true,
      },
    })
  ).authenticatorId
const presence = (authenticatorId, enabled) =>
  cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled })
const button = (name) => page.getByRole("button", { name, exact: true })
const click = (name) => button(name).click()
const fill = (field, value) => page.locator('[name="' + field + '"]').fill(value)
const password = randomUUID()
const stored = () =>
  page.evaluate(() => localStorage.getItem("pledge-wallet.encrypted-collection.v1"))
const inspect = async (name) => {
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  if (process.env.PASSKEY_SCREENSHOTS)
    await page.screenshot({
      path: "/private/tmp/pledge-unlock-" + name + ".png",
      fullPage: true,
    })
}
const open = async () => {
  await click("Lock wallet")
  await page.reload()
  await click("Unlock saved wallets")
}
const choose = async (method) => {
  await page.getByLabel("Unlock with").selectOption(method)
  await page.getByRole("checkbox").check()
}
const home = async () => {
  await button("Lock wallet").waitFor()
  return page.locator(".wallet .address").textContent()
}
try {
  await page.setViewportSize({ width: 360, height: 800 })
  await page.emulateMedia({ reducedMotion: "reduce" })
  await recoverTestWallet(page, false, true)
  const address = await page.locator(".wallet .address").textContent()
  const unsupported = await key("internal", false)
  await choose("passkey")
  await click("Create passkey and save")
  await page.getByText(/did not supply WebAuthn PRF/).waitFor()
  assert.equal(await stored(), null)
  await cdp.send("WebAuthn.removeVirtualAuthenticator", {
    authenticatorId: unsupported,
  })
  const native = await key("internal")
  await choose("passkey")
  await inspect("native")
  await button("Create passkey and save").press("Enter")
  assert.equal(await home(), address)
  const sealed = await stored()
  assert.equal(JSON.parse(sealed).method, "passkey")
  assert.ok(!sealed.includes(address))
  await open()
  await page.setViewportSize({ width: 980, height: 850 })
  await inspect("unlock")
  await presence(native, false)
  await click("Unlock with passkey")
  await click("Cancel")
  await presence(native, true)
  await click("Unlock saved wallets")
  assert.equal(await stored(), sealed)
  await click("Unlock with passkey")
  assert.equal(await home(), address)
  // Unlock cannot grant a site access or satisfy a signing request.
  await click("Lock wallet")
  const site = await context.newPage()
  await site.route("**/*", (r) =>
    r.fulfill({ contentType: "text/html", body: "<title>Offline</title>" }),
  )
  await site.goto("https://approval.invalid/")
  const pending = site.evaluate(() => window.keplr.enable("phoenix-1"))
  await button("Connect").waitFor()
  await click("Unlock saved wallets")
  await click("Unlock with passkey")
  await page.getByText(address, { exact: true }).first().waitFor()
  await assert.rejects(
    site.evaluate(() => window.keplr.getKey("phoenix-1")),
    /enable/,
  )
  await click("Connect")
  await pending
  const rejected = assert.rejects(
    site.evaluate(
      (addr) => window.keplr.signArbitrary("phoenix-1", addr, "test"),
      address,
    ),
    /rejected/i,
  )
  await page.getByText("Review message").waitFor()
  await click("Reject")
  await rejected
  await site.close()
  await open()
  await click("Forget saved wallets")
  await recoverTestWallet(page, false, true)
  await page.setViewportSize({ width: 360, height: 800 })
  await fill("password", password)
  await fill("confirm", password)
  await click("Encrypt and save")
  assert.equal(await home(), address)
  const previous = await stored()
  await click("Update saved wallets")
  const first = await key()
  await choose("security-key")
  await inspect("key")
  await fill("password", randomUUID())
  await click("Register key and save")
  await page.getByText(/Check your password/).waitFor()
  assert.equal(await stored(), previous)
  await fill("password", password)
  await click("Register key and save")
  assert.equal(await home(), address)
  await click("Update saved wallets")
  await page.getByLabel("Save action").selectOption("backup")
  await fill("password", password)
  await click("Verify current key")
  await button("Register backup key").waitFor()
  await inspect("swap")
  const one = await stored()
  await click("Register backup key")
  await page.locator(".vault [role=alert]").waitFor()
  assert.equal(await stored(), one)
  await fill("password", password)
  await click("Verify current key")
  await button("Register backup key").waitFor()
  await presence(first, false)
  const second = await key()
  await click("Register backup key")
  assert.equal(await home(), address)
  const saved = await stored()
  assert.equal(JSON.parse(saved).slots.length, 2)
  assert.ok(!saved.includes(password) && !saved.includes(address))
  await open()
  await page
    .getByRole("combobox", { name: "Security key", exact: true })
    .selectOption("1")
  await inspect("backup")
  await fill("password", randomUUID())
  await click("Unlock account")
  await page.getByText(/Could not unlock/).waitFor()
  await fill("password", password)
  await click("Unlock account")
  assert.equal(await home(), address)
  await presence(second, false)
  await presence(first, true)
  await open()
  await fill("password", password)
  await click("Unlock account")
  assert.equal(await home(), address)
  await click("Update saved wallets")
  await fill("password", password)
  await click("Encrypt and save")
  assert.equal(await home(), address)
  const updated = JSON.parse(await stored())
  assert.notEqual(updated.dataKey, JSON.parse(saved).dataKey)
  assert.deepEqual(updated.slots, JSON.parse(saved).slots)
  // Simulate losing the primary. Retain the backup and enroll a replacement.
  await presence(first, false)
  await presence(second, true)
  await click("Update saved wallets")
  await page.getByLabel("Save action").selectOption("backup")
  await page.getByLabel("Key to keep").selectOption("1")
  await fill("password", password)
  await click("Verify current key")
  await button("Register backup key").waitFor()
  await presence(second, false)
  const third = await key()
  await click("Register backup key")
  assert.equal(await home(), address)
  const rotated = JSON.parse(await stored())
  assert.equal(rotated.slots[0].id, updated.slots[1].id)
  assert.notEqual(rotated.slots[0].wrapped, updated.slots[1].wrapped)
  assert.ok(!rotated.slots.some((s) => s.id === updated.slots[0].id))
  await open()
  await page.getByRole("combobox", { name: "Security key" }).selectOption("1")
  await fill("password", password)
  await click("Unlock account")
  assert.equal(await home(), address)
  await click("Wallets")
  await click("Save all wallets")
  assert.equal(await page.locator('[name="remember"]').count(), 0)
  await page.getByText(/This file opens with its password alone/).waitFor()
  await page.reload()
  await presence(third, false)
  await presence(second, true)
  // Removing the backup descriptor invalidates authenticated metadata.
  await page.evaluate((copy) => {
    copy.slots.pop()
    localStorage.setItem("pledge-wallet.encrypted-collection.v1", JSON.stringify(copy))
  }, rotated)
  await page.reload()
  await click("Unlock saved wallets")
  await fill("password", password)
  await click("Unlock account")
  await page.getByText(/Could not unlock/).waitFor()
  console.log(
    "Native passkey, site separation, migration, backup, duplicate rejection, both keys and tamper checks passed",
  )
} catch (e) {
  console.error(
    await page
      .locator(".vault")
      .innerText({ timeout: 800 })
      .catch(() => "Vault closed"),
  )
  throw e
} finally {
  await context.close()
}
