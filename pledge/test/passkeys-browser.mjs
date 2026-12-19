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
const algorithmWarnings = []
page.on("console", (message) => {
  if (message.text().includes("pubKeyCredParams"))
    algorithmWarnings.push(message.text())
})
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
let password = randomUUID()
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
  await page.getByText(/doesn’t support WebAuthn PRF/).waitFor()
  assert.equal(await stored(), null)
  await cdp.send("WebAuthn.removeVirtualAuthenticator", {
    authenticatorId: unsupported,
  })
  const native = await key("internal")
  // Windows Hello can report PRF disabled for an empty registration request.
  // Model that signal but leave the real virtual authenticator and assertion intact.
  await page.evaluate(() => {
    const credentials = navigator.credentials
    const create = credentials.create.bind(credentials)
    const get = credentials.get.bind(credentials)
    let probe
    window.verifiedWithSeparateInput = false
    credentials.create = async (options) => {
      probe = options.publicKey.extensions.prf?.eval?.first
      const credential = await create(options)
      const extensions = credential.getClientExtensionResults()
      credential.getClientExtensionResults = () => ({
        ...extensions,
        prf:
          probe?.byteLength === 32
            ? { ...extensions.prf, results: { first: new ArrayBuffer(32) } }
            : { enabled: false },
      })
      return credential
    }
    credentials.get = async (options) => {
      const input = options.publicKey.extensions.prf?.eval?.first
      window.verifiedWithSeparateInput =
        probe?.byteLength === 32 &&
        input?.byteLength === 32 &&
        input.some((byte, i) => byte !== probe[i])
      return get(options)
    }
  })
  await choose("passkey")
  await inspect("native")
  await button("Create passkey and save").press("Enter")
  const prfError = page.getByText(/doesn’t support WebAuthn PRF/)
  await button("Lock wallet").or(prfError).waitFor()
  assert.equal(await prfError.isVisible(), false, "PRF not enabled during registration")
  assert.equal(await home(), address)
  assert.equal(await page.evaluate(() => window.verifiedWithSeparateInput), true)
  const sealed = await stored()
  assert.equal(JSON.parse(sealed).method, "passkey")
  assert.deepEqual(algorithmWarnings, [])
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
  // A saved site may reconnect to this account after a native unlock.
  // Its next message still needs a separate approval.
  await click("Lock wallet")
  await assert.rejects(
    site.evaluate(() => window.keplr.getKey("phoenix-1")),
    /enable/,
  )
  const reconnect = site.evaluate(() => window.keplr.enable("phoenix-1"))
  await button("Connect").waitFor()
  await click("Unlock saved wallets")
  await click("Unlock with passkey")
  await reconnect
  assert.equal(
    await site.evaluate(
      async () => (await window.keplr.getKey("phoenix-1")).bech32Address,
    ),
    address,
  )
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
  const original = await stored()
  await click("Change wallet password")
  const next = randomUUID()
  async function rotate(current, replacement, confirmation = replacement) {
    await fill("current", current)
    await fill("password", replacement)
    await fill("confirm", confirmation)
    await click("Change wallet password")
  }
  await page.setViewportSize({ width: 320, height: 800 })
  await inspect("rotate")
  await rotate(password, next, password)
  await page.getByText("Passwords do not match.").waitFor()
  await rotate(password, password)
  await page.getByText(/Choose a different wallet password/).waitFor()
  await rotate(randomUUID(), next)
  await page.getByText(/Check your password/).waitFor()
  assert.equal(await stored(), original)
  await rotate(password, next)
  assert.equal(await home(), address)
  const previous = await stored()
  assert.notEqual(previous, original)
  await open()
  await fill("password", password)
  await click("Unlock account")
  await page.getByText(/Check your password/).waitFor()
  password = next
  await fill("password", password)
  await click("Unlock account")
  assert.equal(await home(), address)
  await click("Change wallet password")
  await page.getByLabel("Unlock method").selectOption("switch")
  await inspect("migrate")
  await page.getByRole("checkbox").check()
  // A provider can create the credential yet decline to supply a PRF.
  await page.evaluate(() => {
    const credentials = navigator.credentials
    const create = credentials.create.bind(credentials)
    credentials.create = async (options) => {
      credentials.create = create
      const credential = await create(options)
      credential.getClientExtensionResults = () => ({ prf: { enabled: false } })
      return credential
    }
  })
  await fill("password", password)
  await click("Change protection")
  await page.getByText(/doesn’t support WebAuthn PRF/).waitFor()
  assert.equal(await stored(), previous)
  await click("Cancel")
  await click("Change wallet password")
  await page.getByLabel("Unlock method").selectOption("switch")
  await page.getByRole("checkbox").check()
  await fill("password", password)
  await click("Change protection")
  assert.equal(await home(), address)
  assert.equal(JSON.parse(await stored()).method, "passkey")
  await open()
  await click("Unlock with passkey")
  assert.equal(await home(), address)
  // Simulate another window replacing the snapshot before a password change.
  const migrated = await stored()
  const replace = (value) =>
    page.evaluate(
      (file) => localStorage.setItem("pledge-wallet.encrypted-collection.v1", file),
      value,
    )
  await replace(previous)
  await page.reload()
  await click("Unlock saved wallets")
  await fill("password", password)
  await click("Unlock account")
  await click("Change wallet password")
  await replace(migrated)
  await rotate(password, randomUUID())
  await page.getByText(/saved copy changed/).waitFor()
  assert.equal(await stored(), migrated)
  await replace(previous)
  await click("Cancel")
  // Retire the disposable platform authenticator (including the failed PRF
  // registration) before the independent multi-key migration scenario.
  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: native })
  await page.setViewportSize({ width: 360, height: 800 })
  await click("Update saved wallets")
  await fill("current", randomUUID())
  await fill("password", password)
  await fill("confirm", password)
  await click("Encrypt and save")
  await page.getByText(/Check your password/).waitFor()
  assert.equal(await stored(), previous)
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
  const beforeCancel = await stored()
  await click("Cancel")
  assert.equal(await home(), address)
  assert.equal(await stored(), beforeCancel)
  // Exercise the single-device path before a second key is available.
  await click("Update saved wallets")
  await page.getByLabel("Save action").selectOption("password")
  await fill("current", password)
  const newPassword = randomUUID()
  await fill("password", newPassword)
  await fill("confirm", newPassword)
  await click("Change wallet password")
  assert.equal(await home(), address)
  const one = await stored()
  assert.equal(JSON.parse(one).slots[0].id, JSON.parse(beforeCancel).slots[0].id)
  await open()
  await fill("password", password)
  await click("Unlock account")
  await page.getByText(/Could not unlock/).waitFor()
  password = newPassword
  await fill("password", password)
  await click("Unlock account")
  assert.equal(await home(), address)
  await click("Update saved wallets")
  await page.getByLabel("Save action").selectOption("backup")
  await fill("password", password)
  await click("Verify current key")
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
  assert.equal(await page.locator(".vault select").count(), 0)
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
  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: first })
  await presence(second, true)
  await click("Update saved wallets")
  await page.getByLabel("Save action").selectOption("backup")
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
  // Chrome's virtual keys stay attached when touch simulation is off.
  // Verify the retained key after enrollment so its simulated UV attempts
  // aren't exhausted by the other key's registration and repeated prompts.
  await presence(third, false)
  await presence(second, true)
  await open()
  await fill("password", password)
  await click("Unlock account")
  assert.equal(await home(), address)
  await presence(second, false)
  await presence(third, true)
  await open()
  await fill("password", password)
  await click("Unlock account")
  assert.equal(await home(), address)
  await click("Wallets")
  await click("Rename Wallet 1")
  await fill("name", "Session edit")
  await click("Save name")
  const replacement = randomUUID()
  const rotatePassword = async (old = password, next = replacement) => {
    await page.getByLabel("Save action").selectOption("password")
    await inspect("change")
    await fill("current", old)
    await fill("password", next)
    await fill("confirm", next)
    await click("Change wallet password")
    await button("Verify other key").waitFor()
  }
  await click("Update saved wallets")
  await rotatePassword()
  await click("Cancel")
  assert.equal(await home(), address)
  assert.deepEqual(JSON.parse(await stored()), rotated)
  // Retry immediately with the same key, then verify the other one.
  await click("Update saved wallets")
  await rotatePassword()
  await presence(third, false)
  await presence(second, true)
  await click("Verify other key")
  assert.equal(await home(), address)
  await page
    .getByText("Session edit", { exact: true })
    .first()
    .waitFor({ state: "attached" })
  const renewed = JSON.parse(await stored())
  assert.notEqual(renewed.salt, rotated.salt)
  assert.deepEqual(
    renewed.slots.map((s) => s.id).sort(),
    rotated.slots.map((s) => s.id).sort(),
  )
  await open()
  await fill("password", password)
  await click("Unlock account")
  await page.getByText(/Could not unlock/).waitFor()
  await fill("password", replacement)
  await click("Unlock account")
  assert.equal(await home(), address)
  await click("Wallets")
  await button("Rename Wallet 1").waitFor()
  await click("Back")
  // Repeat with the other key first, then verify the previously retained key.
  const changedAgain = randomUUID()
  await click("Update saved wallets")
  await rotatePassword(replacement, changedAgain)
  await presence(second, false)
  await presence(third, true)
  await click("Verify other key")
  assert.equal(await home(), address)
  const twice = JSON.parse(await stored())
  assert.notEqual(twice.salt, renewed.salt)
  await open()
  await fill("password", changedAgain)
  await click("Unlock account")
  assert.equal(await home(), address)
  await click("Update saved wallets")
  await page.getByLabel("Save action").selectOption("switch")
  await page.getByRole("checkbox").check()
  await fill("password", password)
  await click("Change protection")
  await page.getByText(/Could not unlock/).waitFor()
  assert.deepEqual(JSON.parse(await stored()), twice)
  await key("internal")
  await fill("password", changedAgain)
  await click("Change protection")
  assert.equal(await home(), address)
  assert.equal(JSON.parse(await stored()).method, "passkey")
  await open()
  await click("Unlock with passkey")
  assert.equal(await home(), address)
  await click("Update saved wallets")
  await page.getByLabel("Save action").selectOption("switch")
  await page.getByRole("checkbox").check()
  await fill("password", changedAgain)
  await fill("confirm", changedAgain)
  await click("Change protection")
  assert.equal(await home(), address)
  assert.equal(JSON.parse(await stored()).method, "security-key")
  await open()
  await fill("password", changedAgain)
  await click("Unlock account")
  assert.equal(await home(), address)
  await click("Wallets")
  await click("Save all wallets")
  assert.equal(await page.locator('[name="remember"]').count(), 0)
  await page.getByText(/This file opens with its password alone/).waitFor()
  await page.reload()
  // Use the snapshot where the connected key is primary.
  assert.equal(renewed.slots[0].id, rotated.slots[1].id)
  // Removing the backup descriptor invalidates authenticated metadata.
  await page.evaluate((copy) => {
    copy.slots.pop()
    localStorage.setItem("pledge-wallet.encrypted-collection.v1", JSON.stringify(copy))
  }, renewed)
  await page.reload()
  await click("Unlock saved wallets")
  await fill("password", replacement)
  await click("Unlock account")
  await page.getByText(/Could not unlock/).waitFor()
  assert.deepEqual(algorithmWarnings, [])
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
