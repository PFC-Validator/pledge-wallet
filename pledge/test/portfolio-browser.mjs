import { chromium } from "playwright"
import { pathToFileURL } from "node:url"
import assert from "node:assert/strict"
import { terraRegistry, registry } from "../registry-pin.ts"

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
})
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 860 },
    reducedMotion: "reduce",
    colorScheme: "light",
    hasTouch: true,
    offline: true,
  })
  const errors = [],
    reads = []
  page.setDefaultTimeout(5000)
  page.on("pageerror", (e) => errors.push(e.message))
  await page.route(/^https?:/, (route) => {
    const req = route.request()
    reads.push([req.method(), req.url()])
    return route.fulfill({
      json: { result: { node_info: { network: "wrong" } } },
      headers: { "Access-Control-Allow-Origin": "*" },
    })
  })
  await page.addInitScript(() => {
    Object.defineProperty(window, "pledgeWallet", {
      get() {
        throw Error("Unexpected provider access")
      },
    })
  })
  await page.clock.install()
  await page.goto(pathToFileURL("dist/portfolio.html").href)
  const button = (name) => page.getByRole("button", { name, exact: true })
  const capture = (name) => page.screenshot({ path: "dist/portfolio-" + name + ".png" })
  const fits = async () =>
    assert.equal(
      await page.evaluate(() => document.body.scrollWidth),
      page.viewportSize().width,
    )
  await page.getByText("Wallet balance").waitFor()
  await capture("home")
  await button("Explore NFTs").tap()
  await button("Terra mainnet").waitFor()
  await button("Pledge-2 rehearsal").waitFor()
  await capture("network-picker")
  await fits()
  assert.deepEqual(reads, [])
  await button("Overview").tap()
  await button("Positions").focus()
  await page.keyboard.press("Enter")
  await page.getByText("Maximum").waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "H1")
  await button("Maximum").tap()
  await button("Review LUNA withdrawal").tap()
  await page.getByText("Unsigned DAO action").waitFor()
  await page.getByText(/Export is disabled/).waitFor()
  await fits()
  await button("Rewards").tap()
  await page.getByText(/gauges · Epoch/).waitFor()
  await page.locator("summary").first().tap()
  await page
    .getByText(/No pending rewards/)
    .first()
    .waitFor({ state: "visible" })
  await button("Governance").tap()
  await page.locator("summary").first().tap()
  await page.getByText(/Illustrative proposal/).waitFor()
  await page.getByLabel("Filter recent proposals").fill("unmatched")
  await page.getByText("No recent proposals match.").waitFor()
  await button("xLUNA").tap()
  const input = page.getByLabel("Deposit LUNA")
  await input.fill("0.01")
  await page.getByRole("alert").waitFor()
  assert.ok(await button("Review deposit").isDisabled())
  await input.fill("10")
  await button("Review deposit").tap()
  await page.getByText("Unsigned deposit review").waitFor()
  await page.getByText("9.949005 xLUNA").waitFor()
  await button("Dark mode").tap()
  await page.setViewportSize({ width: 1180, height: 1000 })
  await capture("desktop")
  await page.setViewportSize({ width: 320, height: 720 })
  await fits()
  await page.evaluate(() => scrollTo(0, 0))
  await capture("narrow")
  await page.clock.fastForward(61000)
  await page.getByText("Quote expired · Refresh").waitFor()
  assert.equal(await page.getByText("Unsigned deposit review").count(), 0)
  assert.deepEqual(reads, [])
  for (const [label, p] of [
    ["Terra", terraRegistry],
    ["Pledge-2", registry],
  ]) {
    await page.getByLabel("Network").selectOption({ label })
    await page.getByText(/Unexpected chain ID/).waitFor()
    await page.getByText("Choose address").click()
    await page.getByLabel("Terra address").fill("bad")
    await button("Watch address").click()
    await page.getByText("Enter a valid terra1 address.").waitFor()
    await page.getByLabel("Terra address").fill(p.address)
    await page.keyboard.press("Enter")
    await page.getByText("Watched address").waitFor()
    await page.getByText(/Unexpected chain ID/).waitFor()
    assert.deepEqual(reads.splice(0), [
      ["GET", p.rpc + "/status"],
      ["GET", p.rpc + "/status"],
    ])
  }
  await page.getByLabel("Network").selectOption({ label: "Offline" })
  await page.getByText("PF Vault", { exact: true }).waitFor()
  await button("NFTs").press("Enter")
  await button("Pledge-2 rehearsal").waitFor()
  await fits()
  assert.deepEqual(reads, [])
  await button("Pledge-2 rehearsal").click()
  await page.getByText(/Unexpected chain ID/).waitFor()
  assert.deepEqual(reads.splice(0), [["GET", registry.rpc + "/status"]])
  assert.equal(await button("My NFTs").count(), 0)
  assert.deepEqual(reads, [])
  assert.deepEqual(errors, [])
  console.log("Portfolio browser checks passed")
} finally {
  await browser.close()
}
