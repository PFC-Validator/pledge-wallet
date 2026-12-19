import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { fileURLToPath } from "node:url"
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
try {
  const match = (p) => p.url().startsWith("chrome-extension:")
  const page =
    context.pages().find(match) ??
    (await context.waitForEvent("page", { predicate: match }))
  page.on("dialog", (d) => d.accept())
  await page.setViewportSize({ width: 360, height: 800 })
  await page.emulateMedia({ reducedMotion: "reduce" })
  const cdp = await context.newCDPSession(page)
  await cdp.send("WebAuthn.enable")
  const platform = async (hasPrf) =>
    (
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          ctap2Version: "ctap2_1",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          hasPrf,
          automaticPresenceSimulation: true,
        },
      })
    ).authenticatorId
  const remove = (authenticatorId) =>
    cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId })
  const button = (name) => page.getByRole("button", { name, exact: true })
  const click = (name) => button(name).click()
  const fill = (name, value) => page.locator('[name="' + name + '"]').fill(value)
  const stored = () =>
    page.evaluate(() => localStorage.getItem("pledge-wallet.encrypted-collection.v1"))
  const inspect = async (screen) => {
    for (const width of [320, 1100]) {
      await page.setViewportSize({ width, height: 800 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      if (process.env.PASSKEY_SCREENSHOTS)
        await page.screenshot({
          path: "/tmp/pledge-quick-" + screen + "-" + width + ".png",
          fullPage: true,
        })
    }
  }
  const open = async () => {
    await click("Lock wallet")
    await page.reload()
    await click("Unlock saved wallets")
  }
  const password = randomUUID()
  const submit = async (action, value = password) => {
    await fill("password", value)
    await click(action)
  }
  const rejected = async (message, snapshot) => {
    await page.locator(".vault [role=alert]").filter({ hasText: message }).waitFor()
    assert.equal(await page.locator('[name="password"]').inputValue(), "")
    assert.ok((await stored()) === snapshot)
  }

  await recoverTestWallet(page, false, true)
  const address = await page.locator(".wallet .address").textContent()
  const home = async () => {
    await button("Lock wallet").waitFor()
    assert.equal(await page.locator(".wallet .address").textContent(), address)
  }
  await fill("password", password)
  await fill("confirm", password)
  await click("Encrypt and save")
  await home()
  const original = await stored()
  await click("Quick unlock")
  await inspect("setup")
  // The wrong password must fail before the first registration prompt.
  // Simulate cancelling that prompt on the next attempt.
  await page.evaluate(() => {
    const credentials = navigator.credentials
    const create = credentials.create.bind(credentials)
    credentials.create = async () => {
      credentials.create = create
      throw new DOMException("Cancelled", "NotAllowedError")
    }
  })
  await submit("Enable quick unlock", randomUUID())
  await rejected(/Check your password/, original)
  await submit("Enable quick unlock")
  await rejected(/cancelled/i, original)
  const unsupported = await platform(false)
  await submit("Enable quick unlock")
  await rejected(/WebAuthn PRF/, original)
  await remove(unsupported)
  const native = await platform(true)
  await submit("Enable quick unlock")
  await home()
  const enabled = await stored()
  assert.equal(JSON.parse(enabled).method, "quick")
  assert.ok(!enabled.includes(password) && !enabled.includes(address))

  // The credential still verifies, but its provider stops returning PRF output.
  await open()
  await inspect("unlock")
  await page.evaluate(() => {
    const credentials = navigator.credentials
    const get = credentials.get.bind(credentials)
    credentials.get = async (options) => {
      const assertion = await get(options)
      assertion.getClientExtensionResults = () => ({})
      return assertion
    }
  })
  await click("Unlock with passkey")
  await rejected(/PRF/, enabled)
  await submit("Unlock with password", randomUUID())
  await rejected(/password|Could not unlock/i, enabled)
  await submit("Unlock with password")
  await home()
  await open()
  await click("Unlock with passkey")
  await home()

  // Both paths must reopen the updated collection after a full reload.
  await click("Wallets")
  await click("Rename Wallet 1")
  await fill("name", "Renamed")
  await click("Save name")
  await click("Update saved wallets")
  await submit("Encrypt and save")
  await home()
  const updated = await stored()
  assert.equal(JSON.parse(updated).method, "quick")
  assert.ok(updated !== enabled)
  const checkRename = async () => {
    await home()
    await click("Wallets")
    await button("Rename Renamed").waitFor()
    await click("Back")
  }
  await open()
  await click("Unlock with passkey")
  await checkRename()
  await remove(native)
  await open()
  await submit("Unlock with password")
  await checkRename()
  await click("Quick unlock")
  await submit("Disable quick unlock", randomUUID())
  await rejected(/password|Could not unlock/i, updated)
  await submit("Disable quick unlock")
  await home()
  const passwordOnly = async () => {
    await open()
    await button("Unlock account").waitFor()
    assert.equal(await button("Unlock with passkey").count(), 0)
    assert.notEqual(JSON.parse(await stored()).method, "quick")
  }
  await passwordOnly()
  await submit("Unlock account")
  await checkRename()

  // A password change must also retire the alternate unlock method.
  await platform(true)
  await click("Quick unlock")
  await submit("Enable quick unlock")
  await home()
  assert.equal(JSON.parse(await stored()).method, "quick")
  await click("Change wallet password")
  const next = randomUUID()
  await fill("current", password)
  await fill("password", next)
  await fill("confirm", next)
  await click("Change wallet password")
  await home()
  await passwordOnly()
  await submit("Unlock account")
  await page.getByText(/Check your password/).waitFor()
  await submit("Unlock account", next)
  await checkRename()
  console.log("Quick unlock enrollment, fallback, updates, removal and rotation passed")
} finally {
  await context.close()
}
