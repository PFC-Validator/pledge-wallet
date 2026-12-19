// Offline extension, no platform authenticator. Use only disposable generated
// wallets. Keep the phrase inside the test page and never capture the reveal.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
for (const access of ["key", "password-key"]) {
  const passwordMode = access === "password-key"
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    offline: true,
    executablePath: process.env.CHROMIUM_PATH,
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
  const add = async (transport = "usb") =>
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
  const check = () => page.locator('.easyPanel input[type="checkbox"]').check()
  const filePassword = randomUUID()
  let walletPassword = randomUUID()
  const fill = (name, value) =>
    page.locator('[name="' + name + '"]').evaluate((field, v) => {
      field.value = v
    }, value)
  const stored = () =>
    page.evaluate(() => localStorage.getItem("pledge-wallet.encrypted-collection.v1"))
  const record = async () => JSON.parse(await stored())
  const address = async () => {
    await button("Lock wallet").waitFor()
    return page.locator(".wallet .address").textContent()
  }
  const error = async (text) =>
    page.getByRole("alert").filter({ hasText: text }).waitFor()
  const list = page.locator(".easyWords li")
  const inspect = async (name) => {
    assert.equal(await list.count(), 0)
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    if (process.env.EASY_SCREENSHOTS)
      await page.screenshot({
        fullPage: true,
        path: "/private/tmp/pledge-" + access + "-" + name + ".png",
      })
  }
  const enter = async (value = walletPassword) => {
    if (passwordMode) await fill("walletPassword", value)
    else assert.equal(await page.locator("[name=walletPassword]").count(), 0)
  }
  const setup = async (value = walletPassword) => {
    await fill("password", filePassword)
    await enter(value)
    if (passwordMode) await fill("walletConfirm", value)
  }
  const verifyKey = async () => {
    await enter()
    await check()
    await click("Verify security key")
  }
  try {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.setViewportSize({ width: 360, height: 820 })
    const first = await add()
    await click("Create Easy Wallet")
    await page.getByLabel("Unlock with").selectOption(access)
    await inspect("setup")
    await fill("password", filePassword)
    await fill("confirm", filePassword)
    await check()
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      click("Download recovery file"),
    ])
    const path = await download.path()
    assert.equal(await page.getByLabel("Unlock with").inputValue(), access)
    await inspect("verify")
    await page.locator("input[type=file]").setInputFiles(path)
    if (passwordMode) {
      await setup(filePassword)
      await click("Verify file and register YubiKey")
      await error(/different from the recovery/)
      assert.equal(await stored(), null)
      await setup()
      await fill("walletConfirm", randomUUID())
      await click("Verify file and register YubiKey")
      await error(/do not match/)
      assert.equal(await stored(), null)
    }
    await setup()
    await button("Verify file and register YubiKey").press("Enter")
    const original = await address()
    assert.equal(
      download.suggestedFilename(),
      "pledge-easy-recovery-" + original.slice(-8) + ".json",
    )
    const single = await record()
    assert.equal(single.access, access)
    assert.equal(single.slots.length, 1)
    for (const secret of [walletPassword, filePassword, original])
      assert.ok(!(await stored()).includes(secret))
    await click("Easy Wallet recovery")
    await inspect("manage")
    assert.equal(await button("Replace native passkey").count(), 0)
    await click("Add a backup key")
    await verifyKey()
    await button("Register backup key").waitFor()
    await inspect("swap")
    await click("Cancel")
    assert.deepEqual(await record(), single)
    await click("Add a backup key")
    await verifyKey()
    await click("Register backup key")
    await error(/already enrolled|different key/)
    assert.deepEqual(await record(), single)
    await verifyKey()
    await button("Register backup key").waitFor()
    await presence(first, false)
    const second = await add()
    await click("Register backup key")
    await page.getByText(/Security keys enrolled · 2/).waitFor()
    const both = await record()
    assert.equal(both.access, access)
    assert.equal(both.slots.length, 2)
    assert.equal(both.slots[0].id, single.slots[0].id)
    assert.notEqual(both.slots[1].id, single.slots[0].id)
    assert.notEqual(both.slots[0].wrapped, single.slots[0].wrapped)
    await click("Back")
    await click("Lock wallet")
    await page.reload()
    const unlock = async (index, wrongPassword = false) => {
      await click("Unlock saved wallets")
      if (index !== null)
        await page.getByLabel("Verify with").selectOption(String(index))
      await inspect("unlock")
      if (passwordMode && wrongPassword) {
        await fill("password", filePassword)
        await click("Unlock account")
        await error(/Could not unlock/)
        assert.equal(await button("Lock wallet").count(), 0)
      }
      if (passwordMode) await fill("password", walletPassword)
      else assert.equal(await page.locator('input[type="password"]').count(), 0)
      await click("Unlock account")
      assert.equal(await address(), original)
    }
    // Turning off simulated presence leaves a virtual USB key connected.
    // Exercise each in turn before the other accumulates missed touches.
    // See the virtual CTAP note in PASSKEYS.md.
    await presence(second, false)
    await presence(first, true)
    await unlock(0)
    if (passwordMode) {
      const next = randomUUID()
      await click("Change wallet password")
      await fill("current", walletPassword)
      await fill("password", next)
      await fill("confirm", next)
      await click("Change wallet password")
      await button("Verify other key").waitFor()
      await presence(first, false)
      await presence(second, true)
      await click("Verify other key")
      assert.equal(await address(), original)
      const renewed = await record()
      assert.equal(renewed.access, access)
      assert.deepEqual(
        renewed.slots.map((s) => s.id),
        both.slots.map((s) => s.id),
      )
      assert.notEqual(renewed.salt, both.salt)
      walletPassword = next
      await presence(second, false)
      await presence(first, true)
      await click("Lock wallet")
      await unlock(0)
    }
    await click("Lock wallet")
    await presence(first, false)
    await presence(second, true)
    await unlock(1, true)
    await click("Easy Wallet recovery")
    await click("Reveal seed phrase")
    await page.getByLabel("Verify with").selectOption("1")
    await check()
    if (passwordMode) {
      await enter(filePassword)
      await click("Verify and reveal words")
      await error(/Could not unlock/)
      assert.equal(await list.count(), 0)
    }
    await enter()
    await click("Verify and reveal words")
    await list.first().waitFor()
    assert.equal(await list.count(), 24)
    const phrase = await page.evaluateHandle(() =>
      Array.from(
        document.querySelectorAll(".easyWords li"),
        (li) => li.lastChild.textContent,
      ).join(" "),
    )
    await page.keyboard.press("Escape")
    await list.first().waitFor({ state: "detached" })
    await click("Cancel")
    await click("Back")
    await click("Lock wallet")
    await presence(second, false)
    await presence(first, true)
    await unlock(0)
    await click("Update saved wallets")
    if (passwordMode) await fill("password", walletPassword)
    await click("Encrypt and save")
    assert.equal(await address(), original)
    assert.equal((await record()).access, access)
    await click("Easy Wallet recovery")
    await click("Replace the other key")
    await verifyKey()
    await button("Register backup key").waitFor()
    await presence(first, false)
    await add()
    await click("Register backup key")
    await page.getByText(/Backup key enrolled/).waitFor()
    const rotated = await record()
    assert.equal(rotated.slots[0].id, both.slots[0].id)
    assert.notEqual(rotated.slots[1].id, both.slots[1].id)
    await click("Remove the other key")
    await page.getByLabel("Security key to keep").selectOption("1")
    await verifyKey()
    await page.getByText(/Security keys enrolled · 1/).waitFor()
    const kept = await record()
    assert.equal(kept.slots[0].id, rotated.slots[1].id)
    assert.equal(kept.slots.length, 1)
    assert.equal(kept.access, access)
    assert.equal(await button("Remove the other key").count(), 0)
    await click("Back")
    await click("Lock wallet")
    await unlock(null, true)
    await click("Lock wallet")
    await click("Unlock saved wallets")
    await click("Forget saved wallets")
    await page.setViewportSize({ width: 960, height: 900 })
    await click("Restore Easy Wallet")
    await page.getByLabel("Unlock with").selectOption(access)
    await inspect("restore")
    await page.locator("input[type=file]").setInputFiles(path)
    await setup()
    await click("Restore with YubiKey")
    assert.equal(await address(), original)
    if (passwordMode) {
      await add("internal")
      await click("Change wallet password")
      await page.getByLabel("Unlock method").selectOption("switch")
      await fill("password", walletPassword)
      await page.getByRole("checkbox").check()
      await click("Change protection")
      assert.equal(await address(), original)
      assert.equal((await record()).method, "easy")
      assert.equal((await record()).access, undefined)
      await click("Lock wallet")
      await click("Unlock saved wallets")
      await click("Unlock with passkey")
      assert.equal(await address(), original)
    }
    await click("Easy Wallet recovery")
    await click("Reveal seed phrase")
    await check()
    if (!passwordMode) await enter()
    await click("Verify and reveal words")
    await list.first().waitFor()
    assert.ok(
      await page.evaluate(
        (expected) =>
          Array.from(
            document.querySelectorAll(".easyWords li"),
            (li) => li.lastChild.textContent,
          ).join(" ") === expected,
        phrase,
      ),
    )
    await phrase.dispose()
    await click("Hide words")
    console.log(
      access,
      "creation, backup, both unlocks, rotation, reveal and recovery passed",
    )
  } catch (e) {
    console.error(await page.locator("h2:visible,[role=alert]").allTextContents())
    throw e
  } finally {
    await context.close()
  }
}
