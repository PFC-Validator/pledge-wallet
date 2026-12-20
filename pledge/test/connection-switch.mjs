import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { recoverTestWallet } from "./setup.mjs"

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const ctx = await chromium.launchPersistentContext("", {
  offline: true,
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
ctx.setDefaultTimeout(9000)
try {
  const isWallet = (p) => p.url().startsWith("chrome-extension:")
  const wallet =
    ctx.pages().find(isWallet) ??
    (await ctx.waitForEvent("page", { predicate: isWallet }))
  await wallet.clock.install()
  await wallet.setViewportSize({ width: 360, height: 730 })
  await recoverTestWallet(wallet, false, false, "ML-DSA-65 · Terra 330")
  const site = await ctx.newPage()
  await site.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Wallet test</title>" }),
  )
  await site.goto("https://example.invalid/")
  const enable = (id) => site.evaluate((id) => window.keplr.enable(id), id)
  const key = (id) =>
    site.evaluate(async (id) => (await window.keplr.getKey(id)).bech32Address, id)
  const button = (name) => wallet.getByRole("button", { name, exact: true })
  const review = wallet.locator(".approval")
  const verona = "xion-mainnet-1",
    terra = "phoenix-1"
  async function switchTo(prefix) {
    await button("Switch account").click()
    await button("Connect").waitFor()
    assert.ok(await button("Connect").isDisabled())
    const address = await review.locator(".address").innerText()
    assert.ok(address.startsWith(prefix + "1"))
    assert.ok(await review.evaluate((e) => e.scrollWidth <= e.clientWidth))
    return address
  }
  const first = enable(verona)
  const address = await switchTo("xion")
  await assert.rejects(key(verona), /enable/)
  await button("Connect").click()
  await first
  assert.equal(await key(verona), address)
  assert.equal(await wallet.getByLabel("Active chain").inputValue(), "xion")
  const second = enable(terra)
  const terraAddress = await switchTo("terra")
  await assert.rejects(key(verona), /enable/)
  await button("Connect").click()
  await second
  assert.equal(await key(terra), terraAddress)
  const custom = "sample-7"
  const add = site.evaluate((chainId) => {
    const currency = {
      coinDenom: "SAMPLE",
      coinMinimalDenom: "usample",
      coinDecimals: 6,
    }
    return window.keplr.experimentalSuggestChain({
      chainId,
      chainName: "Sample",
      bip44: { coinType: 529 },
      stakeCurrency: currency,
      feeCurrencies: [currency],
      bech32Config: {
        bech32PrefixAccAddr: "sample",
        bech32PrefixValAddr: "samplevaloper",
      },
    })
  }, custom)
  await button("Add network").click()
  await add
  const third = enable(custom)
  const customAddress = await switchTo("sample")
  await review.getByText("m/44'/529'/0'/0/0", { exact: true }).waitFor()
  await button("Connect").click()
  await third
  assert.equal(await key(custom), customAddress)
  // Even a saved connection on the target account must wait for approval.
  const denied = assert.rejects(enable(verona), /rejected/)
  assert.equal(await switchTo("xion"), address)
  await assert.rejects(key(custom), /enable/)
  await button("Reject").click()
  await denied
  await wallet.clock.fastForward(30001)
  const expired = assert.rejects(enable(terra), /expired/)
  await button("Switch account").waitFor()
  await wallet.clock.fastForward(110000)
  await switchTo("terra")
  await wallet.clock.fastForward(11000)
  await expired
  await assert.rejects(key(terra), /enable/)
  // At index 1, explicitly choose the existing index 0 key instead of deriving.
  await wallet.clock.fastForward(30001)
  await button("Wallets").click()
  await button("Add account").click()
  await button("Add and switch").click()
  const hub = enable("cosmoshub-4")
  const picker = review.getByLabel("Switch to")
  await picker.waitFor()
  assert.equal(await picker.locator("option").count(), 2)
  assert.match(await picker.locator("option").first().innerText(), /0\/1.*new/)
  await picker.selectOption("1")
  const preview = await review.locator(".address").innerText()
  assert.ok(await review.evaluate((e) => e.scrollWidth <= e.clientWidth))
  assert.equal(await switchTo("cosmos"), preview)
  await review.getByText("m/44'/118'/0'/0/0", { exact: true }).waitFor()
  await button("Connect").click()
  await hub
  assert.equal(await key("cosmoshub-4"), preview)
  console.log(
    "Switching preserved enable, required fresh approval, revoked grants and kept the original deadline.",
  )
} finally {
  await ctx.close()
}
