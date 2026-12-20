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
  const click = (name) => wallet.getByRole("button", { name, exact: true }).click()
  const address = await wallet.locator(".wallet .address").textContent()
  async function visit(origin) {
    const site = await context.newPage()
    await site.route("**/*", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>Offline site</title>" }),
    )
    await site.goto(origin + "/pledge-2")
    return site
  }
  const explorer = await visit("https://ping.pledge.pfc.zone")
  const app = await visit("https://other.invalid")
  const pledge = "pledgeway-rehearsal-1"
  const unknown = "sample-7"
  const enable = (page, id) => page.evaluate((id) => window.pledgeWallet.enable(id), id)
  const key = (page, id) =>
    page.evaluate(async (id) => {
      const k = await window.pledgeWallet.getKey(id)
      return { address: k.bech32Address, pub: Array.from(k.pubKey) }
    }, id)
  const read = wallet.getByText(/Read-only access/)
  const lane = await explorer.evaluate(
    (id) => window.keplr.getChainInfoWithoutEndpoints(id),
    pledge,
  )
  assert.equal(lane.chainName, "Pledge v2 · Core upgrade")
  await assert.rejects(key(explorer, pledge), /enable/)
  const connect = enable(explorer, pledge)
  await read.waitFor()
  await wallet.getByRole("radio", { name: /Just this page/ }).check()
  await click("Connect")
  await connect
  assert.equal((await key(explorer, pledge)).address, address)
  assert.equal((await key(explorer, unknown)).address, address)
  await assert.rejects(key(app, pledge), /enable/)
  await assert.rejects(
    explorer.evaluate((id) => window.pledgeWallet.getOfflineSignerAuto(id), pledge),
  )
  await assert.rejects(
    explorer.evaluate(
      (addr) => window.pledgeWallet.signArbitrary("phoenix-1", addr, "test"),
      address,
    ),
    /enable/,
  )
  await explorer.evaluate((id) => window.pledgeWallet.disable(id), pledge)
  await assert.rejects(key(explorer, unknown), /enable/)

  // Approving Terra on an unrelated origin permits cross-chain reads, without
  // registering the other IDs or opening a new signing session.
  const terra = enable(app, "phoenix-1")
  await wallet.getByText(/for any chain/).waitFor()
  await click("Connect")
  await terra
  const selected = await key(app, "phoenix-1")
  assert.deepEqual(await key(app, pledge), selected)
  assert.deepEqual(await key(app, unknown), selected)
  const osmo = await key(app, "osmosis-1")
  assert.match(osmo.address, /^osmo1/)
  assert.deepEqual(osmo.pub, selected.pub)
  const verona = await key(app, "xion-mainnet-1")
  assert.match(verona.address, /^xion1/)
  assert.deepEqual(verona.pub, selected.pub)
  await enable(app, pledge)
  await assert.rejects(
    app.evaluate((id) => window.pledgeWallet.getOfflineSignerAuto(id), pledge),
  )
  await assert.rejects(key(explorer, pledge), /enable/)
  assert.equal(await wallet.locator(".approval").count(), 0)
  await app.reload()
  await assert.rejects(key(app, unknown), /enable/)
  await enable(app, "phoenix-1")
  assert.deepEqual(await key(app, pledge), selected)
  await click("Site permissions")
  await click("Revoke https://other.invalid on phoenix-1")
  await click("Back")
  await assert.rejects(key(app, unknown), /enable/)

  // A first connection can also be read-only on an unlisted ID.
  const custom = enable(app, unknown)
  await read.waitFor()
  await click("Connect")
  await custom
  await app.reload()
  await enable(app, unknown)
  assert.deepEqual(await key(app, pledge), selected)
  await click("Site permissions")
  await wallet.getByText("Read-only access", { exact: true }).waitFor()
  await click("Back")
  await app.evaluate(() => window.pledgeWallet.disable())
  await assert.rejects(key(app, pledge), /enable/)
  console.log(
    "Site-wide reads, temporary and saved permissions, signing boundaries and revocation passed",
  )
} finally {
  await context.close()
}
