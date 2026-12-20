import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { profiles } from "../portfolio/data.ts"
import { portfolioFixture, collectionListing } from "./portfolio-fixture.mjs"
import { recoverTestWallet } from "./setup.mjs"

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  offline: true,
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
ctx.setDefaultTimeout(8000)
try {
  const match = (p) => p.url().startsWith("chrome-extension:")
  const page =
    ctx.pages().find(match) ?? (await ctx.waitForEvent("page", { predicate: match }))
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize({ width: 375, height: 810 })
  await recoverTestWallet(page)
  const address = await page.locator(".wallet .address").textContent()
  const panel = page.locator(".walletPortfolio")
  const button = (name) => page.getByRole("button", { name, exact: true })
  const inspect = async (name) => {
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      name,
    )
    if (process.env.PORTFOLIO_PREVIEW)
      await page.screenshot({ path: "dist/portfolio-" + name + ".png", fullPage: true })
  }
  const [terra, pledge] = profiles
  let c = pledge,
    fixture = portfolioFixture(c, address)
  fixture.hasPool = true
  fixture.menu.revision = 3
  fixture.menu.tabs.splice(
    1,
    0,
    { query: "creda.v1", action: "withdraw-dao.v1" },
    { query: "tla.v1" },
  )
  fixture.emptyGauge = true
  const served = []
  const reference = "ipfs://QmbMPJVEoRqbtAoSz3Ldg5PZrse7KTZ7ZtDNZLyCCcUEeN"
  let artReads = 0
  await page.exposeFunction("artRead", async (m) => {
    assert.deepEqual(m, { kind: "nft-art", reference })
    artReads++
    if (artReads === 1) return { error: true }
    return {
      result:
        "data:image/png;base64," +
        readFileSync(dir + "/icon128.png").toString("base64"),
    }
  })
  await page.exposeFunction("portfolioRead", async ({ slug, path, tx }) => {
    assert.equal(slug, c.home)
    assert.equal(tx, undefined)
    served.push(path)
    const response = await fixture.fetch(c.rpc + path, {
      credentials: "omit",
      redirect: "error",
    })
    return response.json()
  })
  // The wallet menu and the portfolio use separate read-only relays.
  await page.exposeFunction("menuRead", async ({ slug, path, tx }) => {
    assert.equal(tx, undefined)
    if (slug !== c.home) return { error: true }
    const response = await fixture.fetch(c.rpc + path, {
      credentials: "omit",
      redirect: "error",
    })
    return response.json()
  })
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime)
    chrome.runtime.sendMessage = (m) =>
      m.kind === "nft-art"
        ? window.artRead(m)
        : m.kind === "portfolio"
          ? window.portfolioRead(m)
          : m.kind === "registry"
            ? window.menuRead(m)
            : send(m)
  })
  const select = page.getByLabel("Active chain")
  await select.selectOption(c.home)
  await button("Refresh wallet tabs").click()
  await page.setViewportSize({ width: 320, height: 760 })
  await button("Portfolio").click()
  await button("Creda").waitFor()
  const tabs = page.getByRole("group", { name: "Wallet tabs" }).getByRole("button")
  assert.equal(
    await tabs.evaluateAll(
      (items) => new Set(items.map((item) => item.offsetTop)).size,
    ),
    1,
  )
  await page.getByText(/even if Bank balances are off/).waitFor()
  await inspect("wallet-home")
  assert.equal(served.length, 0)
  await button("Overview").press("Enter")
  await panel.getByText("Wallet balance").waitFor()
  assert.equal(await panel.getByTitle(address).count(), 1)
  assert.deepEqual(await panel.locator("nav button").allTextContents(), [
    "Overview",
    "Creda",
    "TLA",
    "xLUNA",
    "Votes",
    "NFTs",
  ])
  await panel.getByText("xLUNA balances and pool").waitFor()
  await panel
    .getByRole("img", { name: "92.31% in wallet, 7.69% supplied to Creda" })
    .waitFor()
  await panel.getByText("3 xLUNA held").waitFor()
  await panel.getByText("1 LUNA supplied · 0 borrowed").waitFor()
  await inspect("wallet")
  assert.equal(fixture.nftReads.length, 0)
  fixture.collections = [collectionListing(pledge)]
  await button("NFTs").press("Enter")
  await panel.getByText("7 in collection").waitFor()
  assert(!fixture.nftReads.some((x) => x.q.tokens))
  const source = panel.getByLabel("Collection source")
  assert.ok(
    await source.evaluate((el) => el.offsetWidth >= el.parentElement.offsetWidth - 2),
  )
  await inspect("nft-collections")
  fixture.nftImage = reference
  await panel.getByText("Lunar Atlas").click()
  await panel.getByText("Moon #1", { exact: true }).waitFor()
  await inspect("nft-gallery")
  const artwork = panel.getByRole("switch", { name: "Show artwork" })
  assert.equal(artReads, 0)
  assert.equal(await artwork.getAttribute("aria-checked"), "false")
  await artwork.click()
  await panel.locator(".nftGrid canvas:not([hidden])").nth(4).waitFor()
  assert.equal(artReads, 6)
  await button("Retry images").click()
  await panel.locator(".nftGrid canvas:not([hidden])").nth(5).waitFor()
  assert.equal(artReads, 7)
  await artwork.click()
  await panel
    .locator(".nftGrid canvas:not([hidden])")
    .first()
    .waitFor({ state: "detached" })
  await button("Collections").click()
  await artwork.click()
  await panel.locator(".nftRow canvas:not([hidden])").waitFor()
  assert.equal(artReads, 8)
  await artwork.click()
  await panel.getByText("Lunar Atlas").click()
  await panel.getByText("Moon #1", { exact: true }).waitFor()
  fixture.nftImage =
    "data:image/png;base64," + readFileSync(dir + "/icon128.png").toString("base64")
  await button("Next").click()
  await panel.getByText("Moon #7", { exact: true }).waitFor()
  await panel.locator(".nftGrid canvas:not([hidden])").waitFor()
  fixture.nftImage = "https://example.invalid/never.png"
  await button("Collections").click()
  await button("My NFTs").click()
  await panel.getByText("1 held").waitFor()
  await panel.getByText("Lunar Atlas").click()
  await panel.getByText("Moon #42").click()
  await panel.getByText("Polar").waitFor()
  assert.equal(await panel.locator(".nftView img,.nftView a").count(), 0)
  await page.setViewportSize({ width: 320, height: 780 })
  await inspect("nft-detail")
  await panel.getByText("Change address").click()
  await button("Watch PF Vault").click()
  await button("My NFTs").click()
  await panel.getByText(/No direct holdings/).waitFor()
  assert.equal(await panel.getByText("Moon #42").count(), 0)
  await panel.getByText("Change address").click()
  await button("Use wallet address").click()
  await button("Overview").click()
  await page.setViewportSize({ width: 375, height: 810 })
  await panel.getByText("Wallet balance").waitFor()
  const validReceipt = fixture.receipt
  fixture.receipt = "mismatch"
  await button("Refresh chain data").click()
  await panel.getByText(/Position unavailable/).waitFor()
  await panel.getByText("Wallet balance").waitFor()
  assert.equal(await panel.locator(".allocation [role=img]").count(), 0)
  fixture.receipt = validReceipt
  await button("Votes").click()
  await panel.getByText("Test proposal").click()
  await panel.getByLabel("Yes share").waitFor()
  await inspect("wallet-votes")
  await button("Overview").click()
  await panel.getByText("Change address").click()
  await button("Watch PF Vault").click()
  await panel.getByText("PF Vault", { exact: true }).waitFor()
  await panel.getByText("Change address").click()
  await button("Use wallet address").click()
  await panel.getByTitle(address).waitFor()
  await button("Wallet").click()
  assert.equal(await select.inputValue(), "pledge-2")
  await button("Portfolio").click()
  await button("xLUNA").click()
  await panel.getByText(/Deposits unavailable/).waitFor()
  await button("Wallet").click()
  await button("Portfolio").click()
  await button("TLA").click()
  await panel.getByText("1 gauge · Epoch 1").waitFor()
  await button("Wallet").click()
  await button("Portfolio").click()
  await button("Creda").press("Enter")
  await panel.getByText("Supplied to Creda").waitFor()
  assert.equal(await panel.locator("nav [aria-current]").innerText(), "Creda")
  await panel.getByText("Change address").click()
  await button("Watch PF Vault").click()
  await button("Creda").press("Enter")
  await button("Maximum").click()
  await button("Review LUNA withdrawal").click()
  await panel.getByText(/Pledge-2 rehearsal · Use this action/).waitFor()
  await page.setViewportSize({ width: 320, height: 720 })
  await inspect("pledge-creda")
  await button("TLA").click()
  await panel.getByText("1 gauge · Epoch 1").waitFor()
  await panel.getByText(/bluechip · 0 pools/).click()
  await panel.getByText("Pending rewards by asset").waitFor()
  await inspect("pledge-tla")
  fixture.emptyGauge = false
  await button("Refresh chain data").click()
  await panel.getByText(/bluechip · 1 pool/).click()
  await panel.getByLabel("uluna allocation").waitFor()
  assert.equal(await panel.locator(".amount small").innerText(), "pool")
  await inspect("gauge-allocation")
  await button("xLUNA").click()
  await panel.getByText(/Deposits unavailable/).waitFor()
  fixture.menu = {
    ...fixture.menu,
    revision: 4,
    tabs: [{ query: "gov.v1" }, { query: "xluna.v1" }],
  }
  await button("Refresh chain data").click()
  await panel.getByText(/Deposit reviews are disabled/).waitFor()
  assert.equal(await page.getByLabel("Deposit LUNA").count(), 0)
  assert.deepEqual(await panel.locator("nav button").allTextContents(), [
    "Votes",
    "xLUNA",
  ])
  await page.setViewportSize({ width: 320, height: 720 })
  await inspect("wallet-narrow")
  fixture.menu.tabs = [{ query: "gov.v1" }]
  await button("Refresh chain data").click()
  await panel.getByText("Test proposal").waitFor()
  assert.equal(await button("xLUNA").count(), 0)
  fixture.menu.lane = "pledge-3"
  await button("Refresh chain data").click()
  await panel.getByText("Unsupported wallet menu.").waitFor()
  assert.equal(await panel.locator("nav").count(), 0)
  fixture.menu.lane = pledge.lane
  await button("Try again").click()
  await panel.getByText("Test proposal").waitFor()
  await button("Wallet").click()
  await select.selectOption("osmosis")
  assert.equal(await button("Portfolio").count(), 0)
  c = terra
  fixture = portfolioFixture(c, address)
  await select.selectOption(c.home)
  await page.setViewportSize({ width: 1100, height: 880 })
  await button("Portfolio").click()
  await button("Overview").click()
  await panel.getByText("Wallet balance").waitFor()
  assert.equal(await panel.getByText(/xLUNA held/).count(), 0)
  await inspect("terra-overview")
  await button("NFTs").click()
  fixture.nftSupply = -1
  await button("Browse unverified Station list").click()
  await panel.getByText("Galactic Punks").waitFor()
  await panel.getByLabel("Search this page").fill("galactic")
  assert.equal(await panel.locator(".nftRow").count(), 1)
  await panel.getByText("Count unavailable").waitFor()
  await inspect("nfts-terra")
  await button("Overview").click()
  await panel.getByText("Change address").click()
  await button("Watch PF Vault").click()
  await button("Creda").click()
  await button("Maximum").waitFor()
  await inspect("wallet-wide")
  fixture.menu.tabs = [{ query: "creda.v1" }]
  await button("Refresh chain data").click()
  await panel.getByText(/Withdrawal reviews are disabled/).waitFor()
  assert.equal(await button("Maximum").count(), 0)
  await button("Wallet").click()
  assert.equal(await page.locator(".wallet .address").textContent(), address)
  assert.ok(served.length > 0 && !served.includes("/"))
  assert.deepEqual(errors, [])
  console.log("Integrated portfolio menu, review gates and recovery passed")
} finally {
  await ctx.close()
}
