// Only virtual credentials and disposable locally generated wallets. Keep
// words inside the browser and never capture a screenshot of the word list.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  offline: true,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
context.setDefaultTimeout(12000)
const match = (p) => p.url().startsWith("chrome-extension:")
const page =
  context.pages().find(match) ??
  (await context.waitForEvent("page", { predicate: match }))
page.on("dialog", (d) => d.accept())
const cdp = await context.newCDPSession(page)
await cdp.send("WebAuthn.enable")
const key = async (transport = "usb") =>
  (
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        ctap2Version: "ctap2_1",
        transport,
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        hasPrf: true,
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
const address = async () => {
  await button("Lock wallet").waitFor()
  return page.locator(".wallet .address").textContent()
}
const check = () => page.locator(".easyPanel input[type=checkbox]").check()
const list = page.locator(".easyWords li")
const inspect = async (name) => {
  assert.equal(await list.count(), 0)
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  if (process.env.EASY_SCREENSHOTS)
    await page.screenshot({
      fullPage: true,
      path: "/private/tmp/pledge-easy-" + name + ".png",
    })
}
const verify = async () => {
  await check()
  await click("Verify and reveal words")
  await list.first().waitFor()
}
const hidden = async () => {
  await list.first().waitFor({ state: "detached" })
}
const read = async () =>
  page.evaluateHandle(() =>
    Array.from(
      document.querySelectorAll(".easyWords li"),
      (li) => li.lastChild.textContent,
    ).join(" "),
  )
const same = async (handle) =>
  assert.ok(
    await page.evaluate(
      (phrase) =>
        phrase ===
        Array.from(
          document.querySelectorAll(".easyWords li"),
          (li) => li.lastChild.textContent,
        ).join(" "),
      handle,
    ),
  )
try {
  await page.clock.install()
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize({ width: 360, height: 820 })
  const native = await key("internal")
  await button("Create Easy Wallet").press("Enter")
  await inspect("create")
  await fill("password", password)
  await fill("confirm", password)
  await check()
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click("Download recovery file"),
  ])
  const path = await download.path()
  assert.equal(await stored(), null)
  await inspect("verify")
  await page.locator('input[type="file"]').setInputFiles(path)
  await fill("password", randomUUID())
  await click("Verify file and create passkey")
  await page.getByText(/Check the Easy Wallet recovery file/).waitFor()
  assert.equal(await stored(), null)
  await fill("password", password)
  await click("Verify file and create passkey")
  const original = await address()
  assert.match(original, /^terra1/)
  const snapshot = await stored()
  assert.ok(!snapshot.includes(original) && !snapshot.includes(password))
  assert.equal(JSON.parse(snapshot).method, "easy")
  await click("Lock wallet")
  await page.reload()
  await click("Unlock saved wallets")
  await click("Unlock with passkey")
  assert.equal(await address(), original)
  await click("Easy Wallet recovery")
  await inspect("manage")
  await click("Reveal seed phrase")
  await inspect("reveal")
  await presence(native, false)
  await check()
  await click("Verify and reveal words")
  await click("Cancel")
  await presence(native, true)
  assert.equal(await list.count(), 0)
  await click("Easy Wallet recovery")
  await click("Reveal seed phrase")
  await verify()
  assert.equal(await list.count(), 24)
  const phrase = await read()
  assert.ok(
    await page.evaluate(
      (words) => !JSON.stringify(localStorage).includes(words),
      phrase,
    ),
  )
  await page.evaluate(() => window.dispatchEvent(new Event("blur")))
  await hidden()
  await verify()
  await page.clock.fastForward(31000)
  await hidden()
  await click("Cancel")
  await page.setViewportSize({ width: 960, height: 900 })
  const one = await key()
  await click("Add a security key")
  await check()
  await click("Verify passkey")
  await page.getByText(/Security keys enrolled · 1/).waitFor()
  await presence(one, false)
  await key()
  await click("Add a security key")
  await check()
  await click("Verify passkey")
  await page.getByText(/Security keys enrolled · 2/).waitFor()
  await inspect("keys")
  await click("Back")
  await click("Lock wallet")
  await presence(native, false)
  await click("Unlock saved wallets")
  await page.getByLabel("Verify with").selectOption("2")
  await click("Unlock account")
  assert.equal(await address(), original)
  await click("Easy Wallet recovery")
  await click("Reveal seed phrase")
  await page.getByLabel("Verify with").selectOption("2")
  await verify()
  await same(phrase)
  await click("Hide words")
  await click("Cancel")
  await presence(native, true)
  await click("Remove security keys")
  await check()
  await click("Verify passkey")
  await page.getByText(/Security keys enrolled · 0/).waitFor()
  await click("Back")
  await click("Update saved wallets")
  await click("Encrypt and save")
  assert.equal(await address(), original)
  await click("Lock wallet")
  await click("Unlock saved wallets")
  await click("Forget saved wallets")
  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: native })
  await click("Restore Easy Wallet")
  await click("Reveal from recovery file")
  await page.locator('input[type="file"]').setInputFiles(path)
  await fill("password", password)
  await verify()
  await same(phrase)
  await click("Hide words")
  await click("Cancel")
  await key("internal")
  await page.locator('input[type="file"]').setInputFiles(path)
  await fill("password", password)
  await click("Restore with a new passkey")
  assert.equal(await address(), original)
  await click("Easy Wallet recovery")
  await click("Reveal seed phrase")
  await verify()
  await same(phrase)
  await phrase.dispose()
  console.log(
    "Easy Wallet setup, restore, fresh verification, redaction and optional key rotation passed",
  )
} catch (e) {
  console.error(await page.locator("h2:visible,[role=alert]").allTextContents())
  throw e
} finally {
  await context.close()
}
