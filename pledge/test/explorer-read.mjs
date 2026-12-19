import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { recoverTestWallet } from "./setup.mjs"
const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const context = await chromium.launchPersistentContext("", {
  offline: true,
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
context.setDefaultTimeout(10000)
const isWallet = (p) => p.url().startsWith("chrome-extension:")
try {
  const wallet =
    context.pages().find(isWallet) ??
    (await context.waitForEvent("page", { predicate: isWallet }))
  await wallet.clock.install()
  await wallet.setViewportSize({ width: 375, height: 740 })
  await wallet.emulateMedia({ reducedMotion: "reduce" })
  await recoverTestWallet(wallet)
  const site = await context.newPage()
  await site.route("**/*", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Explorer</title>",
    }),
  )
  await site.goto("https://ping.pledge.pfc.zone/pledge-2")
  const id = "pledgeway-rehearsal-1"
  const enable = () => site.evaluate((id) => window.pledgeWallet.enable(id), id)
  const key = () => site.evaluate((id) => window.pledgeWallet.getKey(id), id)
  await assert.rejects(key(), /enable/)
  const connect = enable()
  await wallet.getByText(/Read-only access/).waitFor()
  assert.equal(await wallet.getByText("Until revoked").count(), 0)
  await wallet.getByRole("button", { name: "Connect", exact: true }).click()
  await connect
  const result = await site.evaluate(
    async (id) => (await window.pledgeWallet.getKey(id)).bech32Address,
    id,
  )
  assert.equal(result, await wallet.locator(".wallet .address").textContent())
  await assert.rejects(
    site.evaluate((id) => window.pledgeWallet.getOfflineSignerAuto(id), id),
  )
  await site.evaluate((id) => window.pledgeWallet.disable(id), id)
  await assert.rejects(
    site.evaluate((id) => window.pledgeWallet.getKey(id), id),
    /enable/,
  )
  const reconnect = enable()
  await wallet.getByText(/Read-only access/).waitFor()
  await wallet.getByRole("button", { name: "Connect", exact: true }).click()
  await reconnect
  await site.evaluate(() => window.pledgeWallet.disable())
  await assert.rejects(key(), /enable/)
  console.log("Approved read-only access, fresh approval and both disconnects passed")
} finally {
  await context.close()
}
