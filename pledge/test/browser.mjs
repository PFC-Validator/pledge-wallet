import { chromium } from "playwright"
import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { spawnSync } from "node:child_process"
import { bech32 } from "bech32"

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || undefined,
})
try {
  const page = await browser.newPage({ viewport: { width: 1152, height: 940 } })
  const errors = [],
    external = []
  page.setDefaultTimeout(5000)
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text().slice(0, 200))
  })
  page.on("request", (req) => {
    if (!req.url().startsWith("file:")) external.push(req.url())
  })
  await page.goto(new URL("../dist/pledge-wallet.html", import.meta.url).href)
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  const fill = (name, value) => page.locator('input[name="' + name + '"]').fill(value)
  const save = async (name) => {
    const download = page.waitForEvent("download")
    await click(name)
    return readFile(await (await download).path())
  }
  const address = () => page.locator(".address").innerText()
  assert.ok(await page.getByText("Review transaction").isDisabled())
  await click("Create test account")
  const original = await address()
  assert.match(original, /^terra1/)
  await click("Receive")
  await click("Close QR code")
  await click("Save encrypted backup")
  const password = randomUUID()
  await fill("password", password)
  await fill("confirm", password)
  const backup = await save("Download backup")
  assert.ok(!backup.toString().includes(password))
  await click("Lock wallet")
  await click("Restore from file")
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "wallet.json", mimeType: "application/json", buffer: backup })
  await fill("password", password)
  await click("Unlock account")
  assert.equal(await address(), original)
  assert.equal(await page.locator("aside").count(), 1)
  for (const action of ["Send", "Delegate", "Vote"]) {
    await click(action)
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
    await click("Review transaction")
    await click("Edit")
    await click("Review transaction")
    await page.getByText(original, { exact: true }).last().waitFor()
    await click("Sign with ML-DSA-65")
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
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (process.env.PREVIEW)
    await page.screenshot({ path: process.env.PREVIEW, fullPage: true })
  await click("Lock wallet")
  assert.equal(await page.locator(".address").count(), 0)
  assert.deepEqual(
    await page.evaluate(() => [localStorage.length, sessionStorage.length]),
    [0, 0],
  )
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  console.log("Offline signing, restore, review, download, lock and mobile layout passed")
} finally {
  await browser.close()
}
