// Only virtual credentials and disposable locally generated wallets. Keep
// words inside the browser and never capture a screenshot of the word list.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createTestWallet } from "./setup.mjs"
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
  assert.equal(await page.locator(".recoveryPreview").count(), 0)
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
  // A local Mac profile can verify a user but have no PRF support.
  await page.evaluate(() =>
    Object.defineProperty(navigator, "platform", { value: "MacIntel" }),
  )
  const unsupported = await key("internal", false)
  await button("Create Easy Wallet").press("Enter")
  await page.getByText(/Chrome’s local profile lacks WebAuthn PRF/).waitFor()
  await inspect("create")
  await page.getByText(/We recommend 20 or more characters/).waitFor()
  for (const name of ["password", "confirm"]) {
    assert.equal(
      await page.locator(`input[name=${name}]`).getAttribute("minlength"),
      "12",
    )
  }
  await page.setViewportSize({ width: 960, height: 900 })
  await inspect("create-desktop")
  await page.setViewportSize({ width: 360, height: 820 })
  await fill("password", "correct horse battery staple")
  await fill("confirm", "correct horse battery staple")
  await check()
  await click("Download recovery file")
  await page.getByText(/easy to guess/).waitFor()
  assert.equal(await stored(), null)
  const preview = page.locator(".recoveryPreview")
  await button("Generate and show passphrase").press("Enter")
  await preview.waitFor()
  assert.ok(
    await page.evaluate(() => {
      const field = document.querySelector("input[name=password]")
      return (
        field.type === "password" &&
        field.value.split("-").length === 10 &&
        field.value === document.querySelector(".recoveryPreview").textContent &&
        document.documentElement.scrollWidth <= innerWidth &&
        !document.querySelector("input[type=checkbox]").checked &&
        !JSON.stringify(localStorage).includes(field.value)
      )
    }),
  )
  await page.keyboard.press("Escape")
  await preview.waitFor({ state: "detached" })
  await click("Show passphrase")
  await page.evaluate(() => window.dispatchEvent(new Event("blur")))
  await preview.waitFor({ state: "detached" })
  await click("Show passphrase")
  await page.clock.fastForward(31000)
  await preview.waitFor({ state: "detached" })
  // Keep the disposable passphrase out of locator descriptions and failure logs.
  const password = await page.evaluate(
    () => document.querySelector("input[name=password]").value,
  )
  const enterPassword = (field) =>
    page.locator('[name="' + field + '"]').evaluate((node, secret) => {
      node.value = secret
    }, password)
  await enterPassword("confirm")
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
  await enterPassword("password")
  await click("Verify file and create passkey")
  await page.getByRole("alert").filter({ hasText: "Keep this recovery file" }).waitFor()
  assert.equal(await stored(), null)
  assert.equal(await page.locator('input[name="password"]').inputValue(), "")
  await inspect("unsupported")
  await cdp.send("WebAuthn.removeVirtualAuthenticator", {
    authenticatorId: unsupported,
  })
  const native = await key("internal")
  // Keep the original file selected and retry with a compatible provider.
  await enterPassword("password")
  await button("Verify file and create passkey").press("Enter")
  const original = await address()
  assert.match(original, /^terra1/)
  assert.equal(
    download.suggestedFilename(),
    "pledge-easy-recovery-" + original.slice(-8) + ".json",
  )
  const snapshot = await stored()
  assert.ok(!snapshot.includes(original))
  assert.ok(
    await page.evaluate(
      (secret) => !JSON.stringify(localStorage).includes(secret),
      password,
    ),
  )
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
  // Model a native sheet holding focus after WebAuthn resolves.
  const holdFocus = () =>
    page.evaluate(() => {
      window.waitingForFocus = false
      Object.defineProperty(document, "hasFocus", {
        configurable: true,
        value() {
          window.waitingForFocus = true
          return false
        },
      })
    })
  await holdFocus()
  await check()
  await click("Verify and reveal words")
  await page.waitForFunction(() => window.waitingForFocus)
  assert.equal(await list.count(), 0)
  // Dismissing a reveal while the platform UI still has focus must
  // prevent a late focus event from displaying any words.
  await page.keyboard.press("Escape")
  await page.evaluate(() => {
    delete document.hasFocus
    window.dispatchEvent(new Event("focus"))
  })
  await page.clock.fastForward(2100)
  assert.equal(await list.count(), 0)
  await page.getByText(/Reveal cancelled/).waitFor()
  // Model sleep while a native prompt still has focus. The focus event
  // can run before the delayed timer, even though two seconds have elapsed.
  await holdFocus()
  await check()
  await click("Verify and reveal words")
  await page.waitForFunction(() => window.waitingForFocus)
  await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 2500))
  await page.evaluate(() => {
    delete document.hasFocus
    window.dispatchEvent(new Event("focus"))
  })
  assert.equal(await list.count(), 0)
  await page.getByText("Return to the wallet and verify again.").waitFor()
  await holdFocus()
  await check()
  await click("Verify and reveal words")
  await page.waitForFunction(() => window.waitingForFocus)
  await page.clock.fastForward(2100)
  await page.getByText("Return to the wallet and verify again.").waitFor()
  assert.equal(await list.count(), 0)
  await page.evaluate(() => {
    window.waitingForFocus = false
  })
  await check()
  await click("Verify and reveal words")
  await page.waitForFunction(() => window.waitingForFocus)
  assert.equal(await list.count(), 0)
  await page.evaluate(() => {
    delete document.hasFocus
    window.dispatchEvent(new Event("focus"))
  })
  await list.first().waitFor()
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
  await click("Back")
  await click("Wallets")
  await click("Rename Easy Wallet")
  await fill("name", "Unsaved change")
  await click("Save name")
  await click("Wallets")
  await click("Add wallet")
  await createTestWallet(page, true)
  assert.notEqual(await address(), original)
  await page.getByText(/Think coffee or dinner/).waitFor()
  await click("Easy Wallet recovery")
  await click("Reveal seed phrase")
  await page.getByText(/The selected wallet has a different backup/).waitFor()
  assert.equal(await page.locator(".easyAccount code").first().textContent(), original)
  await verify()
  await same(phrase)
  await click("Hide words")
  await click("Cancel")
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
  const twoKeys = JSON.parse(await stored())
  await click("Replace native passkey")
  await page.getByLabel("Security key to keep").selectOption("2")
  await page.getByText(/This also removes security key 1/).waitFor()
  await inspect("replace-two")
  await click("Cancel")
  await click("Back")
  await click("Lock wallet")
  await presence(native, false)
  await click("Unlock saved wallets")
  await page.getByLabel("Verify with").selectOption("2")
  await click("Unlock account")
  assert.equal(await address(), original)
  await click("Easy Wallet recovery")
  await click("Reveal seed phrase")
  await page.getByText(/Easy Wallet ·/).waitFor()
  await page.getByLabel("Verify with").selectOption("2")
  await verify()
  await same(phrase)
  await click("Hide words")
  await click("Cancel")
  await presence(native, true)
  await page.setViewportSize({ width: 360, height: 820 })
  await click("Remove security key 1")
  await inspect("remove-one")
  await check()
  await click("Verify passkey")
  await page.getByText(/Security keys enrolled · 1/).waitFor()
  const kept = JSON.parse(await stored())
  assert.deepEqual(
    kept.slots.map((s) => s.id),
    [twoKeys.slots[0].id, twoKeys.slots[2].id],
  )
  assert.notEqual(kept.slots[0].wrapped, twoKeys.slots[0].wrapped)
  assert.notEqual(kept.recovery.data, twoKeys.recovery.data)
  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: native })
  await click("Back")
  await click("Lock wallet")
  await click("Unlock saved wallets")
  await page.getByLabel("Verify with").selectOption("1")
  await click("Unlock account")
  assert.equal(await address(), original)
  const replacement = await key("internal")
  await click("Easy Wallet recovery")
  await button("Replace native passkey").press("Enter")
  await inspect("replace-one")
  await check()
  await click("Verify security key")
  await page.getByText(/Native passkey replaced/).waitFor()
  await page.getByText(/Security keys enrolled · 1/).waitFor()
  const replaced = JSON.parse(await stored())
  assert.notEqual(replaced.slots[0].id, kept.slots[0].id)
  assert.equal(replaced.slots[1].id, kept.slots[1].id)
  assert.notEqual(replaced.slots[1].wrapped, kept.slots[1].wrapped)
  await click("Back")
  await click("Lock wallet")
  await click("Unlock saved wallets")
  await click("Unlock with passkey")
  assert.equal(await address(), original)
  await click("Easy Wallet recovery")
  await click("Reveal seed phrase")
  await verify()
  await same(phrase)
  await click("Hide words")
  await click("Cancel")
  await click("Remove security key 1")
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
  await cdp.send("WebAuthn.removeVirtualAuthenticator", {
    authenticatorId: replacement,
  })
  await click("Restore Easy Wallet")
  await click("Reveal from recovery file")
  await page.locator('input[type="file"]').setInputFiles(path)
  await enterPassword("password")
  await verify()
  await same(phrase)
  assert.ok((await page.locator(".easyPanel code").textContent()).includes(original))
  await page.keyboard.press("Escape")
  await hidden()
  await click("Cancel")
  await key("internal")
  await page.locator('input[type="file"]').setInputFiles(path)
  await enterPassword("password")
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
