import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import expected from "./recovery/addresses.json" with { type: "json" }
import { createTestWallet, recoverTestWallet } from "./setup.mjs"

// A second wallet window replaces the saved copy while a save or forget form
// is open. The older form must never replace or remove the newer collection.
async function checkChangedCopy(page, password) {
  const other = await page.context().newPage()
  const click = (p, name) => p.getByRole("button", { name, exact: true }).click()
  const prepare = async (p) => {
    await click(p, "Wallets")
    await click(p, "Save all wallets")
    await p.locator('.manager [name="password"]').fill(password)
    await p.locator('.manager [name="confirm"]').fill(password)
    await p.locator('[name="remember"]').check()
  }
  async function save(p) {
    p.once("dialog", (dialog) => dialog.accept())
    const download = p.waitForEvent("download")
    await click(p, "Download collection")
    await download
    await p.locator('.manager [role="status"]').waitFor()
  }
  try {
    await other.goto(page.url())
    await recoverTestWallet(other)
    await prepare(other)
    await prepare(page)
    await save(page)
    await save(other)
    await other
      .getByRole("alert")
      .filter({ hasText: "The saved copy changed" })
      .waitFor()
    await click(other, "Back")
    await click(other, "Lock wallet")
    await click(other, "Unlock saved wallets")
    await click(page, "Back")
    await prepare(page)
    await save(page)
    other.once("dialog", (dialog) => dialog.accept())
    await click(other, "Forget saved wallets")
    await other
      .getByRole("alert")
      .filter({ hasText: "The saved copy changed" })
      .waitFor()
    await other.locator('input[name="password"]').fill(password)
    await click(other, "Unlock account")
    await other
      .getByRole("alert")
      .filter({ hasText: "The saved copy changed" })
      .waitFor()
    assert.equal(await other.locator(".wallet .address").count(), 0)
  } finally {
    await other.close()
  }
}

// Run on the disposable browser test's imported 12-word fixture.
export async function testCollection(page, extension) {
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  const addr = () => page.locator(".wallet .address").textContent()
  const fill = (field, text) =>
    page.locator('.manager [name="' + field + '"]').fill(text)
  const first = await addr()
  const password = randomUUID()
  await click("Save encrypted backup")
  await page.locator('.actions [name="password"]').fill(password)
  await page.locator('.actions [name="confirm"]').fill(password)
  const singleDownload = page.waitForEvent("download")
  await click("Download backup")
  const single = await readFile(await (await singleDownload).path())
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
  await click("Add account")
  await page.getByLabel("Wallet index").fill("0")
  await page.getByLabel("Address path").selectOption({ label: "Cosmos Hub · 118" })
  await page
    .locator(".accountPreview code")
    .getByText(/^cosmos1/)
    .waitFor()
  await click("Add and switch")
  const hub = await addr()
  assert.match(hub, /^cosmos1/)
  if (extension)
    await page.locator(".chainContext").filter({ hasText: "cosmoshub-4" }).waitFor()
  else await page.getByText("cosmoshub-4", { exact: true }).waitFor()
  await page.locator(".accountDetails summary").click()
  await click("Receive")
  await click("Close QR code")
  assert.equal(await page.getByRole("button", { name: "New transaction" }).count(), 0)
  await click("Wallets")
  await click("Rename Wallet 1")
  await fill("name", "Operator")
  await click("Save name")
  await click("Wallets")
  await click("Add wallet")
  await createTestWallet(page)
  await page.locator(".wallet .address").waitFor({ state: "attached" })
  const last = await addr()
  assert.notEqual(last, third)
  await click("Wallets")
  assert.equal(await page.locator(".group").count(), 2)
  assert.equal(await page.locator(".accountRow").count(), 5)
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  if (process.env.WALLETS_PREVIEW)
    await page.screenshot({ path: process.env.WALLETS_PREVIEW, fullPage: true })
  await page.locator(".accountRow").filter({ hasText: first }).click()
  assert.equal(await addr(), first)
  await click("Wallets")
  await click("Save all wallets")
  await fill("password", password)
  await fill("confirm", randomUUID())
  await click("Download collection")
  await page.getByText("Passwords do not match.").waitFor()
  for (const field of ["password", "confirm"])
    assert.equal(await page.locator('.manager [name="' + field + '"]').inputValue(), "")
  await fill("password", password)
  await fill("confirm", password)
  if (extension) await page.locator('[name="remember"]').check()
  const download = page.waitForEvent("download")
  await click("Download collection")
  const file = await readFile(await (await download).path())
  for (const value of [first, third, last, password, "Operator"])
    assert.ok(!file.includes(value))
  const manager = page.locator(".manager")
  const report = manager.getByRole("status")
  const select = (buffer) =>
    manager.locator('[name="file"]').setInputFiles({
      name: "backup.json",
      mimeType: "application/json",
      buffer,
    })
  const check = async (pass = password) => {
    await fill("password", pass)
    await click("Check backup")
    assert.equal(await manager.locator('[name="password"]').inputValue(), "")
  }
  await click("Check backup")
  await select(file)
  await check(randomUUID())
  await manager.getByRole("alert").filter({ hasText: "Check your password" }).waitFor()
  await check()
  await report.getByText(/5 of 5 current accounts/).waitFor()
  assert.ok(await report.evaluate((el) => el === document.activeElement))
  await report.getByText(/Can derive more accounts/).waitFor()
  await select(single)
  assert.equal(await report.count(), 0)
  await check()
  await report.getByText(/1 of 5 current accounts/).waitFor()
  await report.getByText(/Single-account only/).waitFor()
  await report.getByText(/Missing accounts/).click()
  await report.getByText(hub, { exact: true }).waitFor()
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  await click("Back")
  await page.waitForFunction(
    () =>
      document.activeElement?.matches("button") &&
      document.activeElement.textContent.trim() === "Check backup",
  )
  assert.equal(await manager.locator(".accountRow").count(), 5)
  await click("Back")
  assert.equal(await addr(), first)
  if (extension) {
    await checkChangedCopy(page, password)
    await click("Back")
  }
  await click("Lock wallet")
  assert.equal(await page.locator(".address").count(), 0)
  if (extension) {
    assert.ok(await page.evaluate(() => localStorage.length === 1))
    await page.reload()
    await click("Unlock saved wallets")
  } else {
    await click("Restore from file")
    await page.locator('input[type="file"]').setInputFiles({
      name: "wallets.json",
      mimeType: "application/json",
      buffer: file,
    })
  }
  await page.locator('input[name="password"]').fill(password)
  await click("Unlock account")
  await page.locator(".wallet .address").waitFor({ state: "attached" })
  assert.equal(await addr(), first)
  await click("Wallets")
  await page.locator(".manager").getByText("Operator", { exact: true }).waitFor()
  await page.locator(".accountRow").filter({ hasText: hub }).click()
  assert.equal(await addr(), hub)
  await click("Wallets")
  await page.locator(".accountRow").filter({ hasText: third }).click()
  assert.equal(await addr(), third)
  await click("Wallets")
  await page
    .locator(".group")
    .filter({ hasText: last })
    .getByRole("button", { name: "Add account" })
    .click()
  await click("Add and switch")
  const added = await addr()
  assert.notEqual(added, last)
  await click("Wallets")
  await click("Check backup")
  await select(file)
  await check()
  await report.getByText("Active account missing").waitFor()
  await report.getByText(/5 of 6 current accounts/).waitFor()
  await report.getByText(/A different account/).waitFor()
  const details = report.getByText(/Missing accounts/)
  await details.focus()
  await page.keyboard.press("Enter")
  await report.getByText(added, { exact: true }).waitFor()
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  await report.getByText(/Saved seed/).waitFor()
  await click("Back")
  await click("Back")
  assert.equal(await addr(), added)
  await click("Lock wallet")
  if (extension) {
    await click("Unlock saved wallets")
    page.once("dialog", (dialog) => dialog.accept())
    await click("Forget saved wallets")
    await page
      .getByRole("button", { name: "Create test account", exact: true })
      .waitFor()
    assert.equal(
      await page.getByRole("button", { name: "Unlock saved wallets" }).count(),
      0,
    )
  }
  console.log(
    "Multiple seeds, same-seed key types and indices, switching, lock and encrypted collection restore passed",
  )
}
