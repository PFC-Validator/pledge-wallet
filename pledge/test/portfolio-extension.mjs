import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { profiles } from "../portfolio/data.ts"
import { portfolioFixture } from "./portfolio-fixture.mjs"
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
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime)
    chrome.runtime.sendMessage = (m) =>
      m.kind === "portfolio" ? window.portfolioRead(m) : send(m)
  })
  const select = page.getByLabel("Active chain")
  await select.selectOption(c.home)
  await inspect("wallet-home")
  assert.equal(served.length, 0)
  await button("Open portfolio").press("Enter")
  await panel.getByText("Wallet balance").waitFor()
  assert.equal(await panel.getByTitle(address).count(), 1)
  assert.deepEqual(await panel.locator("nav button").allTextContents(), [
    "Overview",
    "Positions",
    "Rewards",
    "xLUNA",
    "Governance",
  ])
  await panel.getByText("xLUNA balances and pool").waitFor()
  await inspect("wallet")
  await panel.getByText("Change address").click()
  await button("Watch PF Vault").click()
  await button("Positions").press("Enter")
  await button("Maximum").click()
  await button("Review LUNA withdrawal").click()
  await panel.getByText(/Pledge-2 rehearsal · Use this action/).waitFor()
  await page.setViewportSize({ width: 320, height: 720 })
  await inspect("pledge-creda")
  await button("Rewards").click()
  await panel.getByText("1 gauge · Epoch 1").waitFor()
  await panel.getByText(/bluechip · 0 pools/).click()
  await panel.getByText("Pending rewards by asset").waitFor()
  await inspect("pledge-tla")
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
    "Governance",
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
  assert.equal(await button("Open portfolio").count(), 0)
  c = terra
  fixture = portfolioFixture(c, address)
  await select.selectOption(c.home)
  await page.setViewportSize({ width: 1100, height: 880 })
  await button("Open portfolio").click()
  await panel.getByText("Wallet balance").waitFor()
  await panel.getByText("Change address").click()
  await button("Watch PF Vault").click()
  await button("Positions").click()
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
