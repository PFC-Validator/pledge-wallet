import { testTokens } from "./tokens.mjs"
import { testCollection } from "./collection.mjs"
import { createTestWallet, recoverTestWallet } from "./setup.mjs"
import metadata from "../package.json" with { type: "json" }
import expected from "./recovery/addresses.json" with { type: "json" }
import { chromium } from "playwright"
import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { bech32 } from "bech32"

const extension = process.argv.includes("--extension")
const directory = fileURLToPath(new URL("../dist/rehearsal/extension", import.meta.url))
const browser = extension
  ? await chromium.launchPersistentContext("", {
      channel: "chromium",
      executablePath: process.env.CHROMIUM_PATH,
      args: [
        "--disable-extensions-except=" + directory,
        "--load-extension=" + directory,
      ],
    })
  : await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      channel: process.env.CHROME_CHANNEL || undefined,
    })
try {
  const page = extension
    ? (browser.pages().find((p) => p.url().startsWith("chrome-extension:")) ??
      (await browser.waitForEvent("page", {
        predicate: (p) => p.url().startsWith("chrome-extension:"),
        timeout: 10000,
      })))
    : await browser.newPage({ viewport: { width: 1152, height: 940 } })
  const errors = [],
    external = []
  page.setDefaultTimeout(5000)
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text().slice(0, 200))
  })
  page.on("request", (req) => {
    if (!req.url().startsWith(extension ? "chrome-extension://" : "file:"))
      external.push(req.url())
  })
  if (extension) {
    assert.match(page.url(), /^chrome-extension:\/\/[a-p]{32}\/wallet\.html$/)
    await page.reload()
  } else {
    await page.goto(
      new URL("../dist/rehearsal/pledge-wallet.html", import.meta.url).href,
    )
  }
  const version = extension
    ? await page.evaluate(() => chrome.runtime.getManifest().version)
    : metadata.version
  assert.equal(await page.locator("footer span").innerText(), "v" + version)
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  const fill = (name, value) => page.locator('input[name="' + name + '"]').fill(value)
  const save = async (name) => {
    const download = page.waitForEvent("download")
    await click(name)
    return readFile(await (await download).path())
  }
  const address = () => page.locator(".address").textContent()
  assert.ok(await page.getByText("Review transaction").isDisabled())
  const legacy = process.argv.includes("--legacy")
  await page.clock.install()
  // Setup holds sensitive data before there is an account to lock.
  await click("Create test account")
  await click("Generate and show seed phrase")
  await page.locator("ol.wordGrid").waitFor()
  await page.emulateMedia({ media: "print" })
  assert.equal(await page.locator("#root").isVisible(), false)
  await page.emulateMedia({ media: "screen" })
  await page.clock.fastForward(60_001)
  await page.locator("ol.wordGrid").waitFor({ state: "detached" })
  await click("Show words")
  await page.locator("ol.wordGrid").waitFor()
  await page.clock.fastForward(15 * 60_000 + 1)
  await page.getByText(/locked after 15 minutes/).waitFor()
  assert.equal(await page.locator(".setup").count(), 0)
  await click("Recover from seed phrase")
  const phrase = page.getByLabel("Seed phrase", { exact: true })
  await phrase.fill("disposable input")
  await page.clock.fastForward(15 * 60_000 + 1)
  await phrase.waitFor({ state: "detached" })
  await click("Recover from seed phrase")
  assert.equal(await phrase.inputValue(), "")
  await click("Cancel")
  await createTestWallet(page, legacy, true)
  const original = await address()
  assert.match(original, /^terra1/)
  if (extension) {
    const worker = browser.serviceWorkers()[0]
    assert.ok(worker)
    await (await browser.newPage()).bringToFront()
    await worker.evaluate(async () => {
      if (!chrome.action.onClicked.hasListener(openWallet))
        throw Error("Missing toolbar action")
      await openWallet()
    })
    assert.equal(browser.pages().filter((p) => p.url() === page.url()).length, 1)
    assert.equal(await address(), original)
    await page.waitForFunction(() => document.hasFocus())
  }
  if (!legacy) await testTokens(page, "add")
  await page.locator(".accountDetails summary").click()
  await click("Receive")
  await click("Close QR code")
  await click("Save encrypted backup")
  const password = randomUUID()
  await fill("password", password)
  await fill("confirm", randomUUID())
  await click("Download backup")
  await page.getByText("Passwords do not match.").waitFor()
  for (const field of ["password", "confirm"])
    assert.equal(await page.locator('input[name="' + field + '"]').inputValue(), "")
  await fill("password", password)
  await fill("confirm", password)
  const backup = await save("Download backup")
  assert.ok(!backup.toString().includes(password))
  await click("Lock wallet")
  if (!legacy) {
    await recoverTestWallet(page)
    assert.notEqual(await address(), original)
    await testTokens(page, "other")
    await click("Lock wallet")
  }
  await click("Restore from file")
  await page.locator('input[type="file"]').setInputFiles({
    name: "wallet.json",
    mimeType: "application/json",
    buffer: backup,
  })
  await fill("password", password)
  await click("Unlock account")
  if (extension) await click("Use this session only")
  if (!legacy) await testTokens(page, "restore")
  assert.equal(await address(), original)
  assert.equal(await page.locator("aside").count(), 1)
  if (extension) await click("New transaction")
  for (const action of ["Send", "Delegate", "Vote"]) {
    await click(action)
    assert.equal(
      await page
        .locator(".manualAmount")
        .getByRole("button", { name: "Check balance" })
        .count(),
      extension && action !== "Vote" ? 1 : 0,
    )
    if (action === "Send") {
      await fill("target", "terra1invalid")
      await fill("amount", "252")
      await fill("accountNumber", "9007199254740993")
    }
    if (action === "Delegate") {
      await fill("target", bech32.encode("terravaloper", bech32.decode(original).words))
      await fill("amount", "777")
    }
    if (action === "Vote") {
      await fill("target", "52")
      await page.locator("select").selectOption({ label: "Yes" })
    }
    await fill("sequence", "7")
    await fill("memo", "Browser test")
    if (action === "Send") {
      await click("Review transaction")
      await page.getByRole("alert").waitFor()
      await fill("target", original)
    }
    if (action === "Send")
      await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)))
    await click("Review transaction")
    if (action === "Send") {
      const sign = page.getByRole("button", { name: /Sign with/ })
      assert.ok(await sign.isDisabled())
      assert.ok(
        await page.getByRole("button", { name: "Edit", exact: true }).isEnabled(),
      )
      await page.clock.fastForward(751)
      assert.ok(await sign.isEnabled())
      await page.clock.resume()
      await page.clock.fastForward(120_001)
      await page.getByText(/Review expired/).waitFor()
      assert.equal(await page.getByRole("button", { name: /Sign with/ }).count(), 0)
      assert.equal(await page.locator('input[name="target"]').inputValue(), original)
      await click("Review transaction")
      // Advance wall time without firing application timers.
      await page.clock.setSystemTime(
        new Date(await page.evaluate(() => Date.now() + 121_000)),
      )
      await click(legacy ? "Sign with secp256k1" : "Sign with ML-DSA-65")
      await page.getByText(/Review expired/).waitFor()
      assert.equal(await page.locator("textarea").count(), 0)
      await click("Review transaction")
    }
    await click("Edit")
    await click("Review transaction")
    await page.getByText(original, { exact: true }).last().waitFor()
    await click(legacy ? "Sign with secp256k1" : "Sign with ML-DSA-65")
    const file = await save("Download REST JSON")
    const { tx_bytes, mode } = JSON.parse(file)
    assert.equal(mode, "BROADCAST_MODE_SYNC")
    assert.equal(tx_bytes, await page.locator("textarea").inputValue())
    if (process.env.PLEDGE_VERIFY) {
      const result = spawnSync(
        process.env.PLEDGE_VERIFY,
        ["pledgeway-rehearsal-1", "9007199254740993"],
        { input: file },
      )
      assert.equal(result.status, 0, result.stderr.toString())
      assert.ok(result.stdout.toString().includes(original))
      console.log(result.stdout.toString().trim())
    }
    await click("New transaction")
  }
  await page.setViewportSize({ width: 375, height: 812 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  if (process.env.PREVIEW)
    await page.screenshot({ path: process.env.PREVIEW, fullPage: true })
  if (extension) await click("Wallet")
  await click("Lock wallet")
  assert.equal(await page.locator(".address").count(), 0)
  await recoverTestWallet(page)
  assert.equal(await address(), expected["16/secp256k1/m/44'/118'/0'/0/0"])
  if (!legacy) await testCollection(page, extension)
  else {
    await page.clock.fastForward(14 * 60_000 + 1000)
    await page.getByText(/Wallet locks in under a minute/).waitFor()
    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    await page.clock.fastForward(60_000)
    await page.getByText(/Wallet locked after 15 minutes/).waitFor()
    assert.equal(await page.locator(".wallet .address").count(), 0)
  }
  assert.deepEqual(
    await page.evaluate(() => [localStorage.length, sessionStorage.length]),
    [0, 0],
  )
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  console.log(
    "Offline signing, restore, review, download, lock and mobile layout passed",
  )
} finally {
  await browser.close()
}
