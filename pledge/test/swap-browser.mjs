import { bech32 } from "bech32"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys"
import * as wasm from "cosmjs-types/cosmwasm/wasm/v1/query"
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { TxRaw, TxBody, AuthInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import {
  QueryAccountInfoRequest,
  QueryAccountInfoResponse,
} from "cosmjs-types/cosmos/auth/v1beta1/query"
import {
  QuerySpendableBalancesRequest,
  QuerySpendableBalancesResponse,
  QuerySpendableBalanceByDenomRequest,
  QuerySpendableBalanceByDenomResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import { registry } from "../registry-pin.ts"
import { recoverTestWallet } from "./setup.mjs"

const rehearsal = process.argv.includes("--rehearsal")
const dir = fileURLToPath(
  new URL(
    rehearsal ? "../dist/rehearsal/extension" : "../dist/extension",
    import.meta.url,
  ),
)
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  offline: true,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
ctx.setDefaultTimeout(9500)
const router = "terra1txm8xcy8mete9e5zh5ktqr4jm4cq4ja8djttg3zkqll64x4ksq7qknaesf"
const factory = "terra14x9fr055x5hvr48hzy2t4q7kvjvfttsvxusa4xsdcy702mnzsvuqprer8r"
const entry = "terra13jfx06k2zpajtxymdgq2r6mrezzx3ngrhzfe24gdh9mqs8x67lmspee8lp"
const pool = "terra1heml6j6ewfmjj845vmhm27a4xt9hfgs67uv8qfsjkyza0auelyksmm6cxv"
const hashes = {
  3239: "ad769c800f304595d8d5009c88315210d056c6b03beb3e86ab64c216c3ae01e1",
  4035: "085456994918f9ca688e00955974869578c97b9e4f7b0f4d0287e30062d74e75",
  3108: "363b4859ac08d9acbf2387b864cf74d3f7954ac34b52acae9d9d71c6fdde1dd1",
}
const height = String(BigInt(registry.anchor) + 200n)
const terra = process.argv.includes("--terra")
const pq = !rehearsal && !terra
const network = terra ? "phoenix-1" : registry.id
let pages = 0
let swapHeads = 0
let malformedLookup = true
let wrongLane = false
let broken = false,
  funded = false,
  hash,
  operations,
  privateQueries = 0,
  submissions = 0
try {
  const match = (p) => p.url().startsWith("chrome-extension:")
  const page =
    ctx.pages().find(match) ?? (await ctx.waitForEvent("page", { predicate: match }))
  await page.setViewportSize({ width: 360, height: 740 })
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  let address
  const cold = bech32.encode("terra", bech32.toWords(new Uint8Array(20).fill(8)))
  const redirect = !rehearsal
  await page.exposeFunction("fakeSwap", ({ kind, slug, path, tx }) => {
    if (kind !== "swap" && kind !== "balances") return { error: true }
    const id = slug === "pledge-2" ? registry.id : "phoenix-1"
    if (path === "/status") {
      if (kind === "swap") swapHeads++
      return {
        result: {
          node_info: { network: id },
          sync_info: {
            latest_block_height: height,
            latest_block_time: new Date().toISOString(),
            catching_up: false,
          },
        },
      }
    }
    if (path === "/block?height=" + registry.anchor)
      return {
        result: { block_id: { hash: wrongLane ? "different-lane" : registry.hash } },
      }
    if (path === "/") {
      submissions++
      assert.equal(id, network)
      const raw = Buffer.from(tx, "base64")
      const { bodyBytes, authInfoBytes, signatures } = TxRaw.decode(raw)
      const body = TxBody.decode(bodyBytes),
        auth = AuthInfo.decode(authInfoBytes)
      const signBytes = SignDoc.encode({
        bodyBytes,
        authInfoBytes,
        chainId: network,
        accountNumber: 7n,
      }).finish()
      assert.equal(signatures.length, 1)
      const publicKey = auth.signerInfos[0].publicKey
      assert.equal(
        publicKey.typeUrl,
        pq ? "/cosmos.crypto.mldsa65.PubKey" : "/cosmos.crypto.secp256k1.PubKey",
      )
      // Both Cosmos public keys encode the raw bytes in field 1.
      const key = PubKey.decode(publicKey.value).key
      assert.ok(
        pq
          ? ml_dsa65.verify(signatures[0], signBytes, key)
          : secp256k1.verify(signatures[0], signBytes, key, { prehash: true }),
      )
      assert.equal(auth.signerInfos[0].sequence, 3n)
      assert.equal(auth.fee.gasLimit, 1500000n)
      assert.deepEqual(auth.fee.amount, [{ denom: "uluna", amount: "37500" }])
      assert.equal(body.timeoutHeight, BigInt(height) + 15n)
      assert.equal(body.messages.length, 1)
      assert.equal(body.messages[0].typeUrl, "/cosmwasm.wasm.v1.MsgExecuteContract")
      const msg = MsgExecuteContract.decode(body.messages[0].value)
      assert.equal(msg.sender, address)
      assert.equal(msg.contract, router)
      assert.deepEqual(msg.funds, [{ denom: "uluna", amount: "1250000" }])
      assert.deepEqual(JSON.parse(Buffer.from(msg.msg)), {
        execute_swap_operations: {
          operations,
          minimum_receive: "39801",
          to: redirect ? cold : address,
        },
      })
      hash = createHash("sha256").update(raw).digest("hex").toUpperCase()
      return { result: { hash, code: 0 } }
    }
    if (hash && path === "/tx?hash=0x" + hash)
      return { result: { hash, tx_result: { code: 0 }, height } }
    const q = new URL(path, registry.rpc).searchParams
    assert.equal(q.get("height"), height)
    const method = JSON.parse(q.get("path")).split("/").pop()
    const data = Buffer.from(q.get("data").slice(2), "hex")
    let response, encoder
    if (method === "SpendableBalances") {
      assert.equal(kind, "balances")
      assert.equal(slug, "pledge-2")
      const who = QuerySpendableBalancesRequest.decode(data).address
      assert.ok(who === address || (redirect && !terra && who === cold))
      response = {
        balances: [
          { denom: "uluna", amount: "9007199254740993" },
          {
            denom:
              "ibc/E8481AD838C31D4FC12A504B10F9B4E2F830F8818D2735C2FFC707579B5FA60B",
            amount: "2180000",
          },
        ],
      }
      encoder = QuerySpendableBalancesResponse
    } else if (method === "AccountInfo") {
      privateQueries++
      assert.equal(QueryAccountInfoRequest.decode(data).address, address)
      response = { info: { address, sequence: 3n, accountNumber: 7n } }
      encoder = QueryAccountInfoResponse
    } else if (method === "SpendableBalanceByDenom") {
      privateQueries++
      const query = QuerySpendableBalanceByDenomRequest.decode(data)
      assert.equal(query.address, address)
      response = {
        balance: { denom: query.denom, amount: funded ? "1287500" : "1287499" },
      }
      encoder = QuerySpendableBalanceByDenomResponse
    } else {
      const input = wasm["Query" + method + "Request"].decode(data)
      encoder = wasm["Query" + method + "Response"]
      if (method === "CodeInfo")
        response = {
          codeId: input.codeId,
          checksum: Buffer.from(broken ? "00" : hashes[input.codeId], "hex"),
        }
      else if (method === "ContractInfo") {
        assert.ok([factory, router, entry].includes(input.address))
        if (malformedLookup && input.address === factory) {
          malformedLookup = false
          return { result: { response: { height, code: 0, value: "/w==" } } }
        }
        response = {
          address: input.address,
          contractInfo: {
            codeId:
              input.address === entry
                ? 3239n
                : input.address === router
                  ? 4035n
                  : 3108n,
          },
        }
      } else {
        assert.ok([router, factory].includes(input.address))
        const query = JSON.parse(Buffer.from(input.queryData))
        if (query.pairs) pages++
        if (query.simulate_swap_operations) {
          assert.equal(query.simulate_swap_operations.offer_amount, "1250000")
          operations = query.simulate_swap_operations.operations
          assert.equal(
            operations[0].astro_swap.offer_asset_info.native_token.denom,
            "uluna",
          )
          assert.equal(
            operations[0].astro_swap.ask_asset_info.native_token.denom,
            "ibc/E8481AD838C31D4FC12A504B10F9B4E2F830F8818D2735C2FFC707579B5FA60B",
          )
        }
        response = {
          data: Buffer.from(
            JSON.stringify(
              query.pairs
                ? {
                    pairs: query.pairs.start_after
                      ? []
                      : [
                          "ibc/2C962DAB9F57FE0921435426AE75196009FAA1981BF86991203C8411F8980FDB",
                          "ibc/05D299885B07905B6886F554B39346EA6761246076A1120B1950049B92B922DD",
                          "ibc/E8481AD838C31D4FC12A504B10F9B4E2F830F8818D2735C2FFC707579B5FA60B",
                        ].map((denom) => ({
                          asset_infos: [
                            { native_token: { denom: "uluna" } },
                            { native_token: { denom } },
                          ],
                        })),
                  }
                : query.pair
                  ? { contract_addr: pool, asset_infos: query.pair.asset_infos }
                  : query.config
                    ? { astroport_factory: factory }
                    : { amount: "40001" },
            ),
          ),
        }
      }
    }
    const value = Buffer.from(
      encoder.encode(encoder.fromPartial(response)).finish(),
    ).toString("base64")
    return { result: { response: { height, code: 0, value } } }
  })
  await page.evaluate(() => {
    chrome.runtime.sendMessage = window.fakeSwap
  })
  await recoverTestWallet(page, false, false, pq ? "ML-DSA-65 · Terra 330" : undefined)
  address = await page.locator(".wallet .address").textContent()
  if (redirect) {
    await click("Wallets")
    await click("Account settings")
    if (terra)
      await page
        .getByRole("combobox", { name: "Network", exact: true })
        .selectOption("terra2")
    await page.getByLabel("Address name").fill("Cold storage")
    await page.getByLabel("Public address", { exact: true }).fill(cold)
    await page.getByLabel("Allow as a swap destination").check()
    if (process.env.SETTINGS_PREVIEW)
      await page.locator(".manager").screenshot({ path: process.env.SETTINGS_PREVIEW })
    await click("Save address")
    await page.getByText(cold, { exact: true }).waitFor()
    await click("Back")
    await click("Back")
  }
  const bridge = page
    .getByRole("group", { name: "Wallet tabs" })
    .getByRole("button", { name: "Bridge via Skip" })
  assert.equal(await bridge.innerText(), "Bridge")
  const swap = page.getByRole("button", { name: "Swap", exact: true })
  assert.equal(await swap.count(), 1)
  await click("Panels")
  await click("Add My tokens")
  assert.equal(
    await page
      .locator(".homeTabs")
      .getByRole("button", { name: "My tokens", exact: true })
      .count(),
    1,
  )
  await click("Panels")
  await click("Remove My tokens")
  await click("Swap")
  const pay = page.getByLabel("You pay")
  await pay.waitFor()
  const receive = page.getByLabel("Receive token")
  assert.equal(
    await receive.inputValue(),
    "ibc/E8481AD838C31D4FC12A504B10F9B4E2F830F8818D2735C2FFC707579B5FA60B",
  )
  const source = page.getByLabel("Pay token")
  await source.selectOption(
    "ibc/2C962DAB9F57FE0921435426AE75196009FAA1981BF86991203C8411F8980FDB",
  )
  assert.equal(await receive.inputValue(), "")
  await pay.fill("1.25")
  assert.ok(await page.getByRole("button", { name: "Get quote" }).isDisabled())
  await page.getByText(/USDC.n is deprecated/).waitFor()
  await click("LUNA / USDC.inj")
  assert.equal(await pay.inputValue(), "")
  assert.equal(
    await receive.inputValue(),
    "ibc/E8481AD838C31D4FC12A504B10F9B4E2F830F8818D2735C2FFC707579B5FA60B",
  )
  await click("LUNA / WBTC")
  assert.equal(
    await receive.inputValue(),
    "ibc/05D299885B07905B6886F554B39346EA6761246076A1120B1950049B92B922DD",
  )
  await page.getByText(/Axelar WBTC liquidity/).waitFor()
  await receive.selectOption(
    "ibc/2C962DAB9F57FE0921435426AE75196009FAA1981BF86991203C8411F8980FDB",
  )
  await page.getByText(/USDC.n is deprecated/).waitFor()
  await click("LUNA / USDC.inj")
  assert.equal(await page.locator(".swapWarning").count(), 0)
  assert.equal(malformedLookup, false)
  assert.equal(pages, 2)
  await page.evaluate(() =>
    localStorage.setItem(
      "pledge-wallet.balance-chains.v1",
      JSON.stringify({ enabled: ["pledge-2"], custom: [] }),
    ),
  )
  await click("Wallet")
  if (redirect && !terra) {
    await page
      .locator(".amount summary")
      .filter({ hasText: "18014398509.481986 LUNA" })
      .click()
    await page.locator(".portfolio").getByText("Cold storage · Read only").waitFor()
    assert.equal(
      await page.locator(".portfolio").getByText("50%", { exact: true }).count(),
      2,
    )
    const holding = page.getByLabel("Combined spendable balance")
    await holding.focus()
    await holding.selectOption({ index: 1 })
    await page.locator(".amount summary").filter({ hasText: "4.36 USDC.inj" }).waitFor()
    await holding.selectOption("uluna")
    if (process.env.BANK_PREVIEW)
      await page.locator(".balances").screenshot({ path: process.env.BANK_PREVIEW })
  }
  await click("Swap")
  await pay.waitFor()
  const balance = page.locator(".swapPanel .spendable bdi")
  await balance.waitFor()
  assert.equal(await balance.innerText(), "9007199254.740993 LUNA")
  await click("Reverse tokens")
  assert.equal(await balance.innerText(), "2.18 USDC.inj")
  await click("Reverse tokens")
  assert.equal(pages, 2)
  const poolKey = "pledge-wallet.astroport-pools.v1.pledge-2"
  const oldStamp = await page.evaluate(
    (k) => JSON.parse(localStorage.getItem(k)).at,
    poolKey,
  )
  await click("Refresh pools")
  await page.waitForFunction(
    ([k, stamp]) => JSON.parse(localStorage.getItem(k)).at > stamp,
    [poolKey, oldStamp],
  )
  await page.getByRole("button", { name: "Refresh pools" }).waitFor()
  assert.equal(pages, 4)
  wrongLane = true
  await click("Refresh pools")
  await page.getByText(/Using the last saved pools/).waitFor()
  assert.equal(pages, 4)
  await pay.fill("1.25")
  await click("Get quote")
  await page
    .getByRole("alert")
    .filter({ hasText: "Unexpected registry chain or code checksum" })
    .waitFor()
  wrongLane = false
  broken = true
  await click("Get quote")
  await page
    .getByRole("alert")
    .filter({ hasText: "Unexpected contract code checksum" })
    .waitFor()
  assert.equal(privateQueries, 0)
  assert.equal(submissions, 0)
  broken = false
  await click("Get quote")
  await page.getByText("0.039801 USDC.inj").waitFor()
  assert.equal(
    await page
      .getByRole("button", { name: "Pledge-2", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  )
  assert.equal(await page.getByText("Review swap").count(), 1)
  await click("LUNA / WBTC")
  assert.equal(await page.getByText("Review swap").count(), 0)
  assert.equal(await pay.inputValue(), "1.25")
  await click("LUNA / USDC.inj")
  if (terra) {
    await click("Terra")
    await page.getByRole("button", { name: "Check balance" }).waitFor()
    assert.equal(await balance.count(), 0)
    assert.equal(await page.getByText("0.039801 USDC.inj").count(), 0)
  }
  await click("Reverse tokens")
  assert.equal(await pay.inputValue(), "")
  await click("Reverse tokens")
  const start = Date.now()
  await page.clock.install({ time: new Date(start) })
  await page.clock.pauseAt(new Date(start + 1000))
  const before = swapHeads
  await pay.fill("1")
  await page.clock.runFor(400)
  await pay.fill("1.")
  await page.clock.runFor(600)
  await pay.fill("1.25")
  await click("LUNA / WBTC")
  await page.clock.runFor(600)
  await click("LUNA / USDC.inj")
  await pay.fill("1.2")
  await page.clock.runFor(400)
  await pay.fill("1.25")
  await page.clock.runFor(499)
  assert.equal(swapHeads, before)
  await page.clock.runFor(1)
  await page.getByText("0.039801 USDC.inj").waitFor()
  assert.ok(await pay.evaluate((el) => el === document.activeElement))
  assert.equal(swapHeads, before + 1)
  await pay.fill("1")
  assert.equal(await page.locator(".swapTerms").count(), 0)
  await pay.fill("1.25")
  await click("Get quote")
  await page.getByText("0.039801 USDC.inj").waitFor()
  await page.clock.runFor(600)
  assert.equal(swapHeads, before + 2)
  await page.clock.resume()
  assert.equal(privateQueries, 0)
  let site
  if (terra) {
    // Intercept the site locally. No account is shared with the live dApp.
    site = await ctx.newPage()
    await site.route("**/*", (r) =>
      r.fulfill({ contentType: "text/html", body: "<title>Offline Astroport</title>" }),
    )
    await site.goto("https://app.astroport.fi/swap?chain=terra")
    const connected = site.evaluate(async () => {
      const k = window.keplr
      k.defaultOptions = { sign: { preferNoSetFee: true, preferNoSetMemo: true } }
      await k.experimentalSuggestChain({ chainId: "phoenix-1" })
      await k.enable("phoenix-1")
      return (await k.getKey("phoenix-1")).bech32Address
    })
    await page.getByText("https://app.astroport.fi", { exact: true }).waitFor()
    await click("Connect")
    assert.equal(await connected, address)
    assert.equal(await pay.inputValue(), "1.25")
    const key = Uint8Array.from(
      await site.evaluate(async () => [
        ...(await window.keplr.getKey("phoenix-1")).pubKey,
      ]),
    )
    const usdc = await receive.inputValue()
    const payload = {
      swap_and_action: {
        user_swap: {
          swap_exact_asset_in: {
            swap_venue_name: "terra-astroport",
            operations: [{ pool, denom_in: "uluna", denom_out: usdc }],
          },
        },
        min_asset: { native: { denom: usdc, amount: "39801" } },
        timeout_timestamp: (Date.now() + 600000) * 1e6,
        post_swap_action: { transfer: { to_address: address } },
        affiliates: [],
      },
    }
    const value = MsgExecuteContract.encode({
      contract: entry,
      sender: address,
      msg: Buffer.from(JSON.stringify(payload)),
      funds: [{ denom: "uluna", amount: "1250000" }],
    }).finish()
    const bodyBytes = TxBody.encode(
      TxBody.fromPartial({
        messages: [{ typeUrl: MsgExecuteContract.typeUrl, value }],
      }),
    ).finish()
    const authInfoBytes = AuthInfo.encode(
      AuthInfo.fromPartial({
        signerInfos: [
          {
            publicKey: {
              typeUrl: PubKey.typeUrl,
              value: PubKey.encode({ key }).finish(),
            },
            modeInfo: { single: { mode: 1 } },
          },
        ],
        fee: { amount: [{ denom: "uluna", amount: "37500" }], gasLimit: 1500000n },
      }),
    ).finish()
    const ask = () =>
      site.evaluate(
        async ({ address, body, auth }) => {
          const result = await window.keplr.signDirect("phoenix-1", address, {
            chainId: "phoenix-1",
            accountNumber: 1n,
            bodyBytes: Uint8Array.from(body),
            authInfoBytes: Uint8Array.from(auth),
          })
          return result.signature.signature
        },
        { address, body: [...bodyBytes], auth: [...authInfoBytes] },
      )
    const approve = page.getByRole("button", { name: "Approve & sign" })
    const signature = ask()
    await page.getByText(/Astroport route checked at block/).waitFor()
    await page.getByText("Minimum received", { exact: true }).first().waitFor()
    assert.equal(await page.locator(".approval input[type=checkbox]").count(), 0)
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    await approve.click()
    const signed = SignDoc.encode({
      chainId: network,
      accountNumber: 1n,
      bodyBytes,
      authInfoBytes,
    }).finish()
    assert.ok(secp256k1.verify(Buffer.from(await signature, "base64"), signed, key))
    assert.equal(submissions, 0)
    broken = true
    const rejected = assert.rejects(ask(), /reject/i)
    await page.getByText(/Could not verify this route/).waitFor()
    assert.ok(await approve.isDisabled())
    await click("Reject")
    await rejected
    broken = false
    console.log("Site swap route failure and verified Direct signature passed")
    await assert.rejects(
      site.evaluate(async () => {
        const k = window.keplr
        const { bech32Address } = await k.getKey("phoenix-1")
        await k.signArbitrary("phoenix-1", bech32Address, "Test")
      }),
      /Finish the current wallet task/,
    )
  }
  if (redirect) {
    const recipient = page.getByLabel("Send swap output to")
    assert.equal(await recipient.inputValue(), address)
    await recipient.selectOption(cold)
  }
  await click("Review swap")
  await page.getByText(/Insufficient spendable/).waitFor()
  funded = true
  await click("Review swap")
  const sign = page.getByRole("button", { name: /Sign and swap on/ })
  await sign.waitFor()
  if (redirect)
    await page.locator(".swapCard").getByText(cold, { exact: true }).waitFor()
  if (site) {
    await assert.rejects(
      site.evaluate(() => window.keplr.enable("cosmoshub-4")),
      /Finish the current wallet task/,
    )
    await site.close()
  }
  assert.equal(
    await sign.innerText(),
    "Sign and swap on " + (terra ? "Terra" : "Pledge-2"),
  )
  if (!terra) await page.getByText(/Other rehearsals share this chain ID/).waitFor()
  assert.ok(await sign.isDisabled())
  assert.equal(submissions, 0)
  await page.getByRole("checkbox").check()
  await page.waitForFunction(
    () =>
      document.querySelector(".swapConsent")?.parentElement.querySelector("button")
        ?.disabled === false,
  )
  // Expire between the last UI tick and confirmation without changing the
  // browser's timer implementation or the clocks for subsequent quotes.
  await sign.evaluate((button) => {
    const now = Date.now
    try {
      Date.now = () => now() + 70000
      button.click()
    } finally {
      Date.now = now
    }
  })
  await page.getByRole("alert").waitFor()
  assert.equal(submissions, 0)
  await click("Get quote")
  await click("Review swap")
  await page.getByRole("checkbox").check()
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  if (redirect) {
    // A second wallet window can revoke a destination after review.
    const key = "pledge-wallet.contacts.v1." + address
    const saved = await page.evaluate((k) => {
      const rows = JSON.parse(localStorage.getItem(k))
      localStorage.setItem(k, JSON.stringify([{ ...rows[0], receive: false }]))
      return rows
    }, key)
    await sign.click()
    await page
      .getByRole("alert")
      .filter({ hasText: "Destination unavailable" })
      .waitFor()
    assert.equal(submissions, 0)
    await page.evaluate(
      ([k, rows]) => localStorage.setItem(k, JSON.stringify(rows)),
      [key, saved],
    )
    await click("Get quote")
    await click("Review swap")
    await page.getByRole("checkbox", { name: /full destination address/ }).check()
  }
  await sign.click()
  await page.getByText(/Confirmed on/).waitFor()
  if (redirect)
    await page.locator(".swapCard").getByText(cold, { exact: true }).waitFor()
  assert.equal(submissions, 1)
  await page.getByText(hash).waitFor()
  await click("Done")
  assert.equal(
    await page.getByLabel("Active chain").inputValue(),
    terra ? "terra2" : "pledge-2",
  )
  await click("Panels")
  await click("Remove Bridge via Skip")
  assert.equal(await bridge.count(), 0)
  await click("Panels")
  await click("Remove Swap")
  assert.equal(await swap.count(), 0)
  await page.reload()
  await page.evaluate(() => {
    chrome.runtime.sendMessage = window.fakeSwap
  })
  await recoverTestWallet(page)
  assert.equal(await swap.count(), 0)
  assert.equal(await bridge.count(), 0)
  await page.getByLabel("Active chain").selectOption(":bridge")
  await page.locator(".bridgePanel").waitFor()
  await click("Wallet")
  await click("Add panel")
  await click("Add Bridge via Skip")
  assert.equal(await bridge.count(), 1)
  await click("Panels")
  await click("Add Swap")
  const count = pages
  await click("Swap")
  await pay.waitFor()
  assert.equal(pages, count)
  await click("Wallet")
  await page.evaluate(() => {
    const key = "pledge-wallet.astroport-pools.v1.pledge-2"
    const snapshot = JSON.parse(localStorage.getItem(key))
    snapshot.at = Date.now() - 7 * 24 * 3600 * 1000
    localStorage.setItem(key, JSON.stringify(snapshot))
  })
  await click("Swap")
  await pay.waitFor()
  assert.equal(pages, count + 2)
  await click("Wallet")
  assert.equal(await swap.count(), 1)
  console.log(
    "Offline Astroport quote, expiry, funds, signature, exact router message and receipt passed for",
    network,
    pq ? "ML-DSA-65" : "secp256k1",
  )
} finally {
  await ctx.close()
}
