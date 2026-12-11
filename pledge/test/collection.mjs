import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import expected from "./recovery/addresses.json" with { type: "json" }
import { createTestWallet } from "./setup.mjs"

// Run on the disposable browser test's imported 12-word fixture.
export async function testCollection(page, extension) {
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  const addr = () => page.locator(".wallet .address").innerText()
  const fill = (field, text) => page.locator('.manager [name="' + field + '"]').fill(text)
  const first = await addr()
  const derived = expected["16/ml_dsa_65/m/44'/330'/0'/0/0"]
  await click("Wallets")
  await click("Add account")
  await page.getByLabel("Wallet index").fill("0")
  await page.getByText("This account is already in Wallet 1.").waitFor()
  await page.getByLabel("Address path").selectOption("330")
  await page.getByLabel("Key type").selectOption("ml_dsa_65")
  await page.locator(".accountPreview code").getByText(derived).waitFor()
  await click("Add and switch")
  assert.equal(await addr(), derived)
  await click("Wallets")
  await click("Add account")
  await page.getByLabel("Wallet index").fill("1000001")
  assert.ok(await page.getByRole("button", { name: "Add and switch" }).isDisabled())
  await page.getByLabel("Wallet index").fill("7")
  await click("Add and switch")
  const third = await addr()
  assert.ok(third !== first && third !== derived)
  await click("Wallets")
  await click("Rename Wallet 1")
  await fill("name", "Operator")
  await click("Save name")
  await click("Wallets")
  await click("Add wallet")
  await createTestWallet(page)
  await page.locator(".wallet .address").waitFor()
  const last = await addr()
  assert.notEqual(last, third)
  await click("Wallets")
  assert.equal(await page.locator(".group").count(), 2)
  assert.equal(await page.locator(".accountRow").count(), 4)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (process.env.WALLETS_PREVIEW)
    await page.screenshot({ path: process.env.WALLETS_PREVIEW, fullPage: true })
  await page.locator(".accountRow").filter({ hasText: first }).click()
  assert.equal(await addr(), first)
  await click("Wallets")
  await click("Save all wallets")
  const password = randomUUID()
  await fill("password", password)
  await fill("confirm", password)
  if (extension) await page.locator('[name="remember"]').check()
  const download = page.waitForEvent("download")
  await click("Download collection")
  const file = await readFile(await (await download).path())
  for (const value of [first, third, last, password, "Operator"])
    assert.ok(!file.includes(value))
  await click("Back")
  await click("Lock wallet")
  assert.equal(await page.locator(".address").count(), 0)
  if (extension) {
    assert.ok(await page.evaluate(() => localStorage.length === 1))
    await page.reload()
    await click("Unlock saved wallets")
  } else {
    await click("Restore from file")
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: "wallets.json", mimeType: "application/json", buffer: file })
  }
  await page.locator('input[name="password"]').fill(password)
  await click("Unlock account")
  await page.locator(".wallet .address").waitFor()
  assert.equal(await addr(), first)
  await click("Wallets")
  await page.locator(".manager").getByText("Operator", { exact: true }).waitFor()
  await page.locator(".accountRow").filter({ hasText: third }).click()
  assert.equal(await addr(), third)
  await click("Wallets")
  await page
    .locator(".group")
    .filter({ hasText: last })
    .getByRole("button", { name: "Add account" })
    .click()
  await click("Add and switch")
  assert.notEqual(await addr(), last)
  await click("Lock wallet")
  if (extension) {
    await click("Unlock saved wallets")
    page.once("dialog", (dialog) => dialog.accept())
    await click("Forget saved wallets")
    assert.equal(
      await page.getByRole("button", { name: "Unlock saved wallets" }).count(),
      0,
    )
  }
  console.log(
    "Multiple seeds, same-seed key types and indices, switching, lock and encrypted collection restore passed",
  )
}
