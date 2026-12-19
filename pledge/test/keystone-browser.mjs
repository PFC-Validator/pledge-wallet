import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { QRCodeSVG } from "qrcode.react"
import jsQR from "jsqr"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import {
  QuerySpendableBalancesRequest,
  QuerySpendableBalancesResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import { bech32 } from "bech32"
import { encode } from "cborg"
import { frames, reader, readCBOR } from "../ur.ts"
import { recoverTestWallet } from "./setup.mjs"
import fixture from "./keystone-fixtures.json" with { type: "json" }

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  offline: true,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
context.setDefaultTimeout(12000)
const isWallet = (p) => p.url().startsWith("chrome-extension:")
const page =
  context.pages().find(isWallet) ??
  (await context.waitForEvent("page", { predicate: isWallet }))
const button = (name) => page.getByRole("button", { name, exact: true })
const click = (name) => button(name).click()
async function inspect(name) {
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  if (process.env.QR_SCREENSHOTS)
    await page.screenshot({
      fullPage: true,
      path: "/private/tmp/pledge-qr-" + name + ".png",
    })
}
async function enter(value) {
  const area = page.getByLabel("Keystone QR text")
  if (!(await area.isVisible()))
    await page.getByText("Enter QR text", { exact: true }).click()
  await area.fill(value)
  await click("Read frame")
}
// Paint SVG paths in the extension's own document, without image URLs or network.
async function camera(ur) {
  const svg = renderToStaticMarkup(
    createElement(QRCodeSVG, { value: ur, marginSize: 4 }),
  )
  await page.evaluate((markup) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const svg = new DOMParser().parseFromString(
        markup,
        "image/svg+xml",
      ).documentElement
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height =
        Number(svg.getAttribute("viewBox").split(" ")[2]) * 6
      const ctx = canvas.getContext("2d")
      ctx.scale(6, 6)
      const paint = () => {
        for (const path of svg.querySelectorAll("path")) {
          ctx.fillStyle = path.getAttribute("fill")
          ctx.fill(new Path2D(path.getAttribute("d")))
        }
      }
      paint()
      const stream = canvas.captureStream(12)
      window.track = stream.getTracks()[0]
      const timer = setInterval(
        () => (window.track.readyState === "ended" ? clearInterval(timer) : paint()),
        80,
      )
      return stream
    }
  }, svg)
  await click("Start camera")
}
async function scanRequest(mode) {
  const read = reader("cosmos-sign-request")
  for (let i = 0; i < 10; i++) {
    const { width, gray } = await page.locator(".deviceCode svg").evaluate((svg) => {
      const canvas = document.createElement("canvas")
      const w = (canvas.width = canvas.height = svg.viewBox.baseVal.width * 4)
      const ctx = canvas.getContext("2d")
      ctx.scale(4, 4)
      for (const path of svg.querySelectorAll("path")) {
        ctx.fillStyle = path.getAttribute("fill")
        ctx.fill(new Path2D(path.getAttribute("d")))
      }
      return {
        width: w,
        gray: Array.from(
          ctx.getImageData(0, 0, w, w).data.filter((_, j) => j % 4 === 0),
        ),
      }
    })
    const qr = jsQR(
      new Uint8ClampedArray(gray.flatMap((v) => [v, v, v, 255])),
      width,
      width,
    )
    const { data } = read(qr.data)
    if (data) {
      const req = readCBOR(data)
      assert.equal(req.get(3), mode)
      assert.deepEqual(req.get(5), [fixture.address])
      const testKey = new Uint8Array(32).fill(7)
      const sig = secp256k1.sign(req.get(2), testKey)
      const response = encode(
        new Map([
          [1, req.get(1)],
          [2, sig],
          [3, secp256k1.getPublicKey(testKey)],
        ]),
      )
      return { sig, qr: frames("cosmos-signature", response)[0] }
    }
    await click("Next frame")
  }
  throw Error("Incomplete animation.")
}
try {
  await page.clock.install()
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize({ width: 360, height: 760 })
  await button("Pair Keystone").press("Enter")
  await page.locator(".devicePanel h2:focus").waitFor()
  await inspect("pair")
  await page.setViewportSize({ width: 980, height: 840 })
  await inspect("pair-wide")
  await page.setViewportSize({ width: 320, height: 710 })
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw Error("Denied")
    }
  })
  await click("Start camera")
  await page.getByText(/Camera unavailable/).waitFor()
  await enter(fixture.signature)
  await page.getByText(/Could not pair/).waitFor()
  await page.getByText("Why verify signatures?").waitFor()
  await enter("terra:terra1example")
  await page.getByText(/Invalid receive address/).waitFor()
  assert.equal(await button("Watch this address").count(), 0)

  const response = (denom) =>
    Buffer.from(
      QuerySpendableBalancesResponse.encode({
        balances: [
          { denom, amount: "1234567" },
          { denom: "utest", amount: "42" },
        ],
      }).finish(),
    ).toString("base64")
  await page.evaluate(
    (values) => {
      const send = chrome.runtime.sendMessage.bind(chrome.runtime)
      window.reads = []
      chrome.runtime.sendMessage = async (m) => {
        if (m.kind !== "balances") return send(m)
        window.reads.push(m)
        if (window.failBalance) return { error: "limited" }
        const height = "521"
        if (m.path === "/status")
          return {
            result: {
              node_info: { network: m.slug === "terra2" ? "phoenix-1" : "cosmoshub-4" },
              sync_info: {
                catching_up: false,
                latest_block_time: new Date().toISOString(),
                latest_block_height: height,
              },
            },
          }
        return { result: { response: { code: 0, height, value: values[m.slug] } } }
      }
    },
    { cosmoshub: response("uatom"), terra2: response("uluna") },
  )
  const reads = () => page.evaluate(() => window.reads)
  await camera(fixture.address)
  await page.getByText(/receive address.*Watch its balances/).waitFor()
  assert.equal(await page.evaluate(() => window.track.readyState), "ended")
  assert.equal(await page.getByText(fixture.address).count(), 0)
  await click("Watch this address")
  await page.getByText(fixture.address).waitFor()
  await page.getByText(/rpc.cosmos.directory/).waitFor()
  assert.equal((await reads()).length, 0)
  await click("Check balance")
  await page.getByText("1.234567 ATOM").waitFor()
  await page.getByText("42 base units").waitFor()
  await inspect("watch-hub")
  const observer = await context.newPage()
  await observer.route("**/*", (r) =>
    r.fulfill({ contentType: "text/html", body: "<title>Offline</title>" }),
  )
  await observer.goto("https://observer.invalid/")
  await assert.rejects(
    observer.evaluate(() => window.keplr.enable("cosmoshub-4")),
    /Finish the current wallet task/,
  )
  await assert.rejects(
    observer.evaluate(() => window.keplr.getKey("cosmoshub-4")),
    /enable/,
  )
  await observer.close()
  await page.bringToFront()
  for (const name of ["New transaction", "Pair this account", "Site permissions"])
    assert.equal(await button(name).count(), 0)
  const addressOf = ({ path }) =>
    QuerySpendableBalancesRequest.decode(
      Buffer.from(
        new URL(path, "https://test.invalid").searchParams.get("data").slice(2),
        "hex",
      ),
    ).address
  assert.equal(addressOf((await reads()).at(-1)), fixture.address)
  await click("Scan another address")
  await page.getByRole("button", { name: "Watch only", pressed: true }).waitFor()
  await inspect("watch-scan")
  await camera(fixture.single)
  await page.getByText(/That’s a linking QR/).waitFor()
  assert.equal(await button("Pair this account").count(), 0)
  const terra = bech32.encode("terra", bech32.toWords(new Uint8Array(20)))
  await page.getByText("Enter address", { exact: true }).click()
  await page.getByLabel("Public address").fill(terra + "?amount=5")
  await click("Review address")
  await page.getByText(/without payment details/).waitFor()
  await page.getByLabel("Public address").fill(terra)
  await click("Review address")
  await page.getByText(terra).waitFor()
  assert.equal((await reads()).length, 2)
  await page.evaluate(() => {
    window.failBalance = true
  })
  await click("Check balance")
  await page.getByText(/RPC rate limit/).waitFor()
  await page.evaluate(() => {
    window.failBalance = false
  })
  await click("Retry balance")
  await page.getByText("1.234567 LUNA").waitFor()
  assert.equal(addressOf((await reads()).at(-1)), terra)
  await click("Refresh balance")
  await page.waitForFunction(() => window.reads.length === 7)
  await click("Close watch view")
  await page.setViewportSize({ width: 360, height: 760 })
  assert.equal(await page.evaluate(() => localStorage.length), 0)
  await click("Pair Keystone")
  await button("Watch only").press("Enter")
  await button("Pair to sign").press("Enter")
  await enter(frames("crypto-multi-accounts", encode([]))[0])
  await page.getByText(/could not be verified/).waitFor()
  await camera(fixture.keplr)
  await page.getByText(fixture.address).waitFor()
  const select = page.locator(".devicePanel select")
  assert.equal(await select.locator("option").count(), 2)
  await select.selectOption("1")
  await page.getByText("phoenix-1").waitFor()
  await page.getByRole("checkbox").check()
  await select.selectOption("0")
  assert.equal(await page.evaluate(() => window.track.readyState), "ended")
  assert.ok(await button("Pair this account").isDisabled())
  await page.getByRole("checkbox").check()
  await inspect("address")
  await click("Pair this account")
  await inspect("home")
  await click("New transaction")
  await click("Vote")
  for (const [key, v] of Object.entries({
    target: "11",
    accountNumber: "3",
    sequence: "4",
  }))
    await page.locator('[name="' + key + '"]').fill(v)
  await page.locator("select:visible").selectOption("Yes")
  await click("Review transaction")
  await click("Sign with Keystone · secp256k1")
  await inspect("request")
  const offline = await scanRequest(2)
  await click("Get signature")
  await enter(fixture.signature)
  await page.getByText(/Signature rejected/).waitFor()
  await camera(offline.qr)
  await click("Finish signed export")
  await page.getByText("Transaction signed").waitFor()
  await click("Wallet")
  await page.setViewportSize({ width: 980, height: 860 })
  const site = await context.newPage()
  await site.route("**/*", (r) =>
    r.fulfill({ contentType: "text/html", body: "<title>Offline</title>" }),
  )
  await site.goto("https://keystone.invalid/")
  const enable = site.evaluate(() => window.keplr.enable("cosmoshub-4"))
  await button("Connect").waitFor()
  assert.equal(await page.getByRole("radio").count(), 0)
  await click("Connect")
  await enable
  await click("Site permissions")
  await page.getByText(/Temporary · 1 connected page/).waitFor()
  await page.getByText(/All sites disconnect at/).waitFor()
  assert.equal(await page.getByLabel("Site connections").count(), 0)
  await click("Back")
  const key = () => site.evaluate(() => window.keplr.getKey("cosmoshub-4"))
  assert.equal((await key()).isKeystone, true)
  assert.equal((await key()).bech32Address, fixture.address)
  assert.match(
    await site.evaluate(
      async () => (await window.keplr.getKey("phoenix-1")).bech32Address,
    ),
    /^terra1/,
  )
  await assert.rejects(
    site.evaluate(
      (addr) => window.keplr.signArbitrary("cosmoshub-4", addr, "test"),
      fixture.address,
    ),
  )
  const sign = () =>
    site.evaluate(
      (addr) =>
        window.keplr.signAmino("cosmoshub-4", addr, {
          chain_id: "cosmoshub-4",
          account_number: "3",
          sequence: "4",
          fee: { gas: "200000", amount: [{ denom: "uatom", amount: "100" }] },
          memo: "",
          msgs: [
            {
              type: "cosmos-sdk/MsgVote",
              value: { proposal_id: "11", option: 1, voter: addr },
            },
          ],
        }),
      fixture.address,
    )
  const pending = sign()
  await click("Sign with Keystone")
  await inspect("site")
  const device = await scanRequest(1)
  await click("Get signature")
  await enter(device.qr)
  await click("Return signature to site")
  assert.equal(
    (await pending).signature.signature,
    Buffer.from(device.sig).toString("base64"),
  )
  const cancelled = assert.rejects(sign(), /reject|disconnect/i)
  await click("Sign with Keystone")
  await click("Get signature")
  await enter(device.qr)
  await page.getByText(/Signature rejected/).waitFor()
  await click("Cancel signing")
  await cancelled
  await page.clock.fastForward(31000)
  const expired = assert.rejects(sign(), /expired|rejected/i)
  await click("Sign with Keystone")
  await click("Get signature")
  await page.clock.fastForward(121000)
  await expired
  assert.equal(await page.locator(".deviceScan").count(), 0)
  await page.clock.fastForward(31000)
  const revoked = assert.rejects(sign(), /reject|disconnect/i)
  await click("Sign with Keystone")
  const valid = await scanRequest(1)
  await click("Get signature")
  await enter(valid.qr)
  await page.getByText("Signature verified", { exact: true }).waitFor()
  await site.evaluate(() => window.keplr.disable("cosmoshub-4"))
  await revoked
  await button("Return signature to site").waitFor({ state: "detached" })
  await assert.rejects(key())
  // Keep the wallet active while the separate grant timer elapses.
  await page.clock.fastForward(31000)
  const temporary = site.evaluate(() => window.keplr.enable("cosmoshub-4"))
  await click("Connect")
  await temporary
  await page.clock.fastForward(12 * 60000)
  await click("Site permissions")
  await page.clock.fastForward(12 * 60000)
  await click("Back")
  assert.equal((await key()).isKeystone, true)
  await page.clock.fastForward(6 * 60000 + 1000)
  await assert.rejects(key(), /enable/)
  await click("Disconnect Keystone")
  await assert.rejects(key())
  await button("Pair Keystone").waitFor()
  assert.equal(await page.evaluate(() => localStorage.length), 0)
  // Pairing from an unlocked collection leaves its policy and selection intact.
  await recoverTestWallet(page)
  const local = await page.locator(".wallet .address").textContent()
  await click("Wallets")
  await click("Pair Keystone")
  await page.getByText(/Your local wallets stay unlocked/).waitFor()
  await enter(fixture.mixed[0])
  await enter(fixture.single)
  await page.getByText(/Two different QR codes/).waitFor()
  await enter(fixture.mixed[0])
  await enter(fixture.mixed[1].slice(0, -1))
  await page.getByText(/Skipped a damaged frame/).waitFor()
  assert.ok(await page.getByRole("progressbar").isVisible())
  for (const part of fixture.mixed.slice(1)) await enter(part)
  await page.getByRole("checkbox").check()
  await click("Pair this account")
  await click("Disconnect Keystone")
  assert.equal(await page.locator(".wallet .address").textContent(), local)
  await click("Site permissions")
  assert.equal(await page.getByLabel("Site connections").inputValue(), "hot")
  console.log(
    "Offline Keystone pairing, camera cleanup, Direct export, site Amino, replay, cancellation, expiry, revocation and software wallet handoff passed",
  )
} finally {
  await context.close()
}
