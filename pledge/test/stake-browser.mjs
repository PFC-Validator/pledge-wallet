// Disposable extension, no network. Use a simulated Pledge-2 relay.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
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
  await page.exposeFunction("stakeMock", f.mock)
  await page.evaluate(() => {
    chrome.runtime.sendMessage = window.stakeMock
  })
  await recoverTestWallet(page)
  await page.getByLabel("Active chain").selectOption("terra2")
  assert.equal(await button("Stake xLUNA").count(), 0)
  await page.getByLabel("Active chain").selectOption("pledge-2")
  f.sender = await page.locator(".wallet .address").textContent()
  await button("Stake xLUNA").waitFor()
  const checkIcon = async (parent) => {
    const image = parent.locator('img[src="xluna.png"]')
    await image.evaluate(async (el) => el.decode())
    assert.equal(await image.evaluate((el) => el.naturalWidth), 96)
    assert.ok(await image.isVisible())
  }
  await checkIcon(button("Stake xLUNA"))
  await inspect("stakeHome")
  for (const kind of ["bond", "redeem", "claim"]) {
    const count = f.sent.length
    f.empty = kind === "bond"
    await button("Stake xLUNA").press("Enter")
    await panel.getByText("Available in this account").waitFor()
    await checkIcon(panel.getByRole("heading", { name: "Stake xLUNA" }))
    if (kind === "bond") {
      await click("Max")
      const amount = page.getByLabel(/Bond amount/)
      assert.equal(await amount.inputValue(), "9.85")
      await amount.fill("0.9")
      assert.equal(await button("Review bond").isDisabled(), true)
      await amount.fill("1")
      await inspect("stake")
      await click("Review bond")
      await panel.getByText("0.994005 xLUNA").waitFor()
      await panel.getByRole("checkbox").check()
      await click("Edit")
      await click("Review bond")
    } else if (kind === "redeem") {
      await click("Redeem")
      await page.getByLabel(/Redeem amount/).fill("1")
      await panel.getByText("1.5 LUNA").waitFor()
      await inspect("redeem")
      await click("Review redemption")
    } else {
      f.status = 2n
      await click("Check redemptions")
      await panel.getByText("Unbonding").waitFor()
      f.status = 3n
      await click("Check redemptions")
      await click("Review claim · 1 LUNA")
    }
    const sign = button("Sign and " + kind)
    await sign.waitFor()
    assert.ok(await sign.isDisabled())
    assert.equal(f.sent.length, count)
    await inspect("review" + kind)
    await panel.getByRole("checkbox").check()
    await sign.click()
    await panel.getByText(/Confirmed on/).waitFor()
    assert.equal(f.sent.length, count + 1)
    await panel.getByText(f.hash).waitFor()
    await click("Done")
  }
  console.log("Offline Pledge-2 stake reviews and receipts passed")
} finally {
  await ctx.close()
}
