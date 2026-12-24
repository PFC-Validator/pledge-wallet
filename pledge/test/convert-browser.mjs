// Disposable extension, no network. Use a simulated Pledge-2 relay.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { converter } from "../converter-pin.ts"
import { fixture } from "./stake-fixture.mjs"
import { recoverTestWallet } from "./setup.mjs"
const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  offline: true,
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
ctx.setDefaultTimeout(8500)
try {
  const match = (p) => p.url().startsWith("chrome-extension:")
  const page =
    ctx.pages().find(match) ?? (await ctx.waitForEvent("page", { predicate: match }))
  await page.emulateMedia({ reducedMotion: "reduce" })
  const button = (name) => page.getByRole("button", { name, exact: true })
  const click = (name) => button(name).click()
  const panel = page.locator(".sendPanel")
  const inspect = async (step) => {
    for (const width of [980, 320]) {
      await page.setViewportSize({ width, height: 840 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        "overflow " + step,
      )
      if (process.env.SEND_PREVIEW)
        await page.screenshot({
          path: process.env.SEND_PREVIEW + step + width + ".png",
          fullPage: true,
        })
    }
  }
  const f = fixture()
  await page.exposeFunction("convertMock", f.mock)
  await page.evaluate(() => {
    chrome.runtime.sendMessage = window.convertMock
  })
  await recoverTestWallet(page)
  await page.getByLabel("Active chain").selectOption("terra2")
  assert.equal(await button("Convert to xLUNA").count(), 0)
  await page.getByLabel("Active chain").selectOption("pledge-2")
  f.sender = await page.locator(".wallet .address").textContent()
  await button("Convert to xLUNA").waitFor()
  await inspect("convertHome")
  await button("Convert to xLUNA").press("Enter")
  await panel.getByText("200 ampLUNA").waitFor()
  const amount = page.getByLabel(/^Amount/)
  await amount.fill("201")
  await panel.getByText("Insufficient ampLUNA.").waitFor()
  assert.ok(await button("Get quote").isDisabled())
  // The converter refuses bLUNA below its redemption floor.
  await click("bLUNA")
  await amount.fill("10")
  f.quote = {
    sale: {
      available: false,
      reason: "the sale returns less than the redemption floor",
    },
  }
  await click("Get quote")
  await panel
    .getByRole("alert")
    .getByText(/more than 5% below/)
    .waitFor()
  await inspect("convertRefused")
  f.quote = undefined
  await click("ampLUNA")
  await click("Max")
  assert.equal(await amount.inputValue(), "200")
  await inspect("convert")
  await click("Get quote")
  await panel
    .getByText("495.012500 xLUNA")
    .or(panel.getByText("495.0125 xLUNA"))
    .waitFor()
  await panel.getByText("98.81%").waitFor()
  await panel.getByText("Transaction details").click()
  await panel.getByText(converter.address).waitFor()
  const sign = button("Sign and convert")
  assert.ok(await sign.isDisabled())
  await inspect("convertReview")
  await panel.getByRole("checkbox").check()
  await click("Edit")
  await click("Get quote")
  await sign.waitFor()
  assert.equal(await panel.getByRole("checkbox").isChecked(), false)
  assert.equal(f.sent.length, 0)
  await panel.getByRole("checkbox").check()
  await sign.click()
  await panel.getByText(/Confirmed on/).waitFor()
  assert.equal(f.sent.length, 1)
  await panel.getByText(f.hash).waitFor()
  await click("Done")
  console.log("Offline Pledge-2 conversion quote, refusal, review and receipt passed")
} finally {
  await ctx.close()
}
