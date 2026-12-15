import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

const denom = "factory/terra1" + "a".repeat(58) + "/example"
const defaults = {
  denom,
  symbol: "PFC",
  name: "Example token",
  decimals: "6",
}

export async function testTokens(page, step, chain = "phoenix-1") {
  const fields = { chain, ...defaults }
  const panel = page.locator(".tokenManager")
  const button = (name) => panel.getByRole("button", { name, exact: true })
  const click = (name) => button(name).click()
  const fill = (name, value) => panel.locator('input[name="' + name + '"]').fill(value)
  const saved = panel.locator(".tokenRow")
  const upload = panel.locator('input[type="file"]')
  const originalSize = page.viewportSize()
  await page.getByRole("button", { name: "My tokens", exact: true }).click()
  await panel.getByRole("heading", { name: "My tokens" }).waitFor()
  await page.waitForFunction(
    () => document.querySelector(".tokenManager h2") === document.activeElement,
  )
  await page.keyboard.press("Tab")
  assert.ok(await button("Back").evaluate((b) => document.activeElement === b))
  if (step === "restore") {
    await saved.locator("canvas").waitFor()
    assert.equal(await saved.locator("code").innerText(), denom)
    await click("Add token")
    for (const [k, v] of Object.entries(fields)) await fill(k, v)
    await click("Save locally")
    await panel.getByText(/already saved/).waitFor()
    await click("Back")
    await saved.click()
    assert.ok(await panel.locator('[name="denom"]').evaluate((e) => e.readOnly))
    await click("Remove image")
    await fill("symbol", "EDIT")
    await click("Save locally")
    await saved.getByText("EDIT").waitFor()
    assert.equal(await saved.locator("canvas").count(), 0)
    await saved.click()
    page.once("dialog", (d) => d.accept())
    await click("Remove token")
    await panel.locator(".tokenEmpty").waitFor()
  } else {
    await panel.locator(".tokenEmpty").waitFor()
    assert.equal(await saved.count(), 0)
    if (step === "add") {
      await click("Add token")
      for (const [k, v] of Object.entries(fields)) await fill(k, v)
      await fill("decimals", "31")
      await click("Save locally")
      await panel.getByText(/Decimals must/).waitFor()
      await fill("decimals", "6")
      await upload.setInputFiles({
        name: "bad.png",
        mimeType: "image/png",
        buffer: Buffer.from("invalid"),
      })
      await panel.getByText(/Choose a PNG/).waitFor()
      assert.ok(await button("Save locally").isDisabled())
      await upload.setInputFiles({
        name: "token.png",
        mimeType: "image/png",
        buffer: await readFile(new URL("../extension/icon48.png", import.meta.url)),
      })
      await panel.locator("canvas").waitFor()
      await page.setViewportSize({ width: 320, height: 660 })
      const fits = async () =>
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        )
      await fits()
      if (process.env.TOKEN_PREVIEW)
        await page.screenshot({
          path: process.env.TOKEN_PREVIEW + "-form.png",
          fullPage: true,
        })
      await click("Save locally")
      await saved.locator("canvas").waitFor()
      await fits()
      if (process.env.TOKEN_PREVIEW)
        await page.screenshot({
          path: process.env.TOKEN_PREVIEW + ".png",
          fullPage: true,
        })
      if (originalSize) await page.setViewportSize(originalSize)
    }
  }
  await click("Back")
}
