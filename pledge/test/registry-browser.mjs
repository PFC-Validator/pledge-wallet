import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import * as wasm from "cosmjs-types/cosmwasm/wasm/v1/query"
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { TxRaw, TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import {
  QueryAccountInfoRequest,
  QueryAccountInfoResponse,
} from "cosmjs-types/cosmos/auth/v1beta1/query"
import { registry, terraRegistry } from "../registry-pin.ts"
import { recoverTestWallet } from "./setup.mjs"
import { testTokens } from "./tokens.mjs"

const rehearsal = process.argv.includes("--rehearsal")
const dir = fileURLToPath(
  new URL(
    rehearsal ? "../dist/rehearsal/extension" : "../dist/extension",
    import.meta.url,
  ),
)
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  offline: true,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
context.setDefaultTimeout(6000)
const terra = !rehearsal || process.argv.includes("--terra")
const p = terra ? terraRegistry : registry
const height = String(Number(p.anchor) + 100)
const bytes = (val) => Buffer.from(JSON.stringify(val))
const chain_name = p.home
let broadcasts = 0,
  hash,
  submitMessage,
  badPin = true,
  reads = 0
try {
  const page =
    context.pages().find((p) => p.url().startsWith("chrome-extension:")) ??
    (await context.waitForEvent("page", {
      predicate: (p) => p.url().startsWith("chrome-extension:"),
    }))
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  await page.setViewportSize({ width: 360, height: 760 })
  await page.clock.install()
  let rpcTimeOffset = 0
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime)
    chrome.runtime.sendMessage = (m) =>
      m.kind === "registry" ? Promise.resolve({ error: true }) : send(m)
  })
  await recoverTestWallet(page)
  const sender = await page.locator(".address").textContent()
  await testTokens(page, "add", p.id)
  await page
    .locator(".homeTabs")
    .getByText(/Saved menu/)
    .waitFor()
  // No real RPC access or network submission. Only a synthetic profile is used.
  await page.exposeFunction("simulateRegistry", ({ path, tx, slug }) => {
    assert.equal(slug, chain_name)
    reads++
    if (path === "/status")
      return {
        node_info: { network: p.id },
        sync_info: {
          latest_block_height: height,
          catching_up: false,
          latest_block_time: new Date(Date.now() + rpcTimeOffset).toISOString(),
        },
      }
    if (path === "/block?height=" + p.anchor)
      return { block_id: { hash: badPin ? "wrong" : p.hash } }
    if (path === "/") {
      broadcasts++
      assert.ok(rehearsal)
      const raw = Buffer.from(tx, "base64")
      const { bodyBytes, authInfoBytes, signatures } = TxRaw.decode(raw)
      const body = TxBody.decode(bodyBytes),
        auth = AuthInfo.decode(authInfoBytes)
      assert.equal(body.messages.length, 1)
      assert.equal(body.timeoutHeight, BigInt(height) + 25n)
      assert.equal(body.messages[0].typeUrl, "/cosmwasm.wasm.v1.MsgExecuteContract")
      assert.deepEqual(auth.fee.amount, [{ denom: "uluna", amount: "37500" }])
      assert.equal(auth.signerInfos[0].sequence, 3n)
      assert.equal(signatures.length, 1)
      const msg = MsgExecuteContract.decode(body.messages[0].value)
      assert.equal(msg.contract, p.address)
      assert.equal(msg.sender, sender)
      assert.deepEqual(msg.funds, [])
      assert.deepEqual(JSON.parse(Buffer.from(msg.msg)), submitMessage)
      hash = createHash("sha256").update(raw).digest("hex").toUpperCase()
      return { hash, code: 0 }
    }
    if (hash && path === "/tx?hash=0x" + hash)
      return { hash, tx_result: { code: 0 }, height }
    const url = new URL(path, p.rpc)
    const q = url.searchParams
    assert.equal(q.get("height"), height)
    const method = JSON.parse(q.get("path")).split("/").pop()
    const data = Buffer.from(q.get("data").slice(2), "hex")
    let result
    if (method === "AccountInfo") {
      assert.equal(QueryAccountInfoRequest.decode(data).address, sender)
      result = QueryAccountInfoResponse.encode(
        QueryAccountInfoResponse.fromPartial({
          info: { address: sender, sequence: 3n, accountNumber: 7n },
        }),
      ).finish()
    } else {
      const input = wasm["Query" + method + "Request"].decode(data)
      const encoder = wasm["Query" + method + "Response"]
      let reply
      if (method === "CodeInfo") {
        assert.equal(input.codeId, BigInt(p.code))
        reply = { codeId: input.codeId, checksum: Buffer.from(p.checksum, "hex") }
      } else {
        assert.equal(input.address, p.address)
        if (method === "ContractInfo")
          reply = { address: p.address, contractInfo: { codeId: BigInt(p.code) } }
        else {
          const query = JSON.parse(Buffer.from(input.queryData))
          let response
          if (query.wallet) response = { lane: p.lane, chain_id: p.id }
          else if (query.directory)
            response = { home: p.home, chains: [p.home], revision: 7 }
          else if (query.chain) response = { chain_name, chain_id: p.id }
          else if (query.metadata) response = { chain_name, revision: 7, assets: 1 }
          else if (query.listings) {
            assert.equal(query.listings.chain_name, chain_name)
            const entry = {
              subject: { kind: "asset", chain_name, id: "uexample" },
              publisher: "community",
              revision: 1,
              document: bytes({
                base: "uexample",
                symbol: "EX",
                name: "Example",
                display: "uexample",
                denom_units: [{ denom: "uexample", exponent: 0 }],
              }).toString("base64"),
            }
            response = {
              listings: [
                {
                  entry,
                  trust: "verified",
                  approval: {
                    revision: 1,
                    publisher: "community",
                    verified_by: "reviewer",
                  },
                },
                {
                  entry: { ...entry, publisher: "another" },
                  trust: "basic",
                  approval: null,
                },
              ],
              next: null,
            }
          } else if (query.listing_status) {
            assert.equal(query.listing_status.publisher, sender)
            response = { state: { blocked: false, decision: 0 }, publisher_revision: 0 }
          } else if (query.config) response = { owner: "owner" }
          else if (query.policy)
            response = { admins: [], maintainers: [], submission_fee: null }
          else assert.fail("Unexpected smart query")
          reply = { data: bytes(response) }
        }
      }
      result = encoder.encode(encoder.fromPartial(reply)).finish()
    }
    return {
      response: { height, code: 0, value: Buffer.from(result).toString("base64") },
    }
  })
  await page.evaluate(() => {
    chrome.runtime.sendMessage = async (message) => ({
      result: await window.simulateRegistry(message),
    })
  })
  await click("My tokens")
  await click("Public registry")
  if (terra) await click("Terra")
  assert.equal(reads, 0)
  await click("Load listings")
  await page.getByText("Unexpected registry chain or code checksum.").waitFor()
  badPin = false
  await click("Load listings")
  await page.locator(".verified").waitFor()
  assert.equal(await page.locator(".basic").count(), 0)
  await page.getByLabel("Trust All").check()
  await page.locator(".basic").waitFor()
  await page.getByText("Submit a saved token").click()
  await page.locator(".registryAdd button").click()
  await page.locator("[name=uri]").fill("https://example.org/token.png")
  await click("Review submission")
  await page.getByText(/Provide both/).waitFor()
  await page.locator("[name=digest]").fill("a".repeat(64))
  await click("Review submission")
  await page.getByText("Basic submission").waitFor()
  const downloaded = page.waitForEvent("download")
  await click("Download unsigned message")
  submitMessage = JSON.parse(await readFile(await (await downloaded).path(), "utf8"))
  assert.equal(submitMessage.submit_listing.image.uri, "https://example.org/token.png")
  assert.equal(submitMessage.submit_listing.subject.chain_name, chain_name)
  assert.equal(submitMessage.submit_listing.expected_revision, 0)
  assert.equal(submitMessage.submit_listing.expected_decision, undefined)
  assert.ok(!JSON.stringify(submitMessage).includes("pixels"))
  const name = "Sign and publish on Pledge-2"
  assert.equal(broadcasts, 0)
  assert.equal(await page.locator(".registryPanel dl").getByText(p.address).count(), 1)
  if (rehearsal && !terra) {
    // Keep the simulated RPC head fresh when the browser advances past review expiry.
    await page.clock.fastForward(120001)
    rpcTimeOffset = 120001
    await page.getByText(/Review expired/).waitFor()
    assert.equal(broadcasts, 0)
    await click("Review submission")
    await page.getByText("Basic submission").waitFor()
    if (process.env.REGISTRY_REVIEW)
      await page.screenshot({ path: process.env.REGISTRY_REVIEW, fullPage: true })
    await click(name)
    await page.getByText(/Confirmed on Pledge-2/).waitFor()
    assert.equal(broadcasts, 1)
  } else assert.equal(await page.getByRole("button", { name }).count(), 0)
  console.log("Offline registry checks passed for", rehearsal ? "rehearsal" : "release")
} finally {
  await context.close()
}
