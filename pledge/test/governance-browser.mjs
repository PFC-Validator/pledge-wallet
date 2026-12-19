import { bech32 } from "bech32"
import * as staking from "cosmjs-types/cosmos/staking/v1beta1/query"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys"
import * as wasm from "cosmjs-types/cosmwasm/wasm/v1/query"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1/tx"
import * as gov from "cosmjs-types/cosmos/gov/v1/query"
import { TxRaw, TxBody, AuthInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import {
  QueryAccountInfoRequest,
  QueryAccountInfoResponse,
} from "cosmjs-types/cosmos/auth/v1beta1/query"
import {
  QuerySpendableBalanceByDenomRequest,
  QuerySpendableBalanceByDenomResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import { registry } from "../registry-pin.ts"
import { recoverTestWallet } from "./setup.mjs"

const dir = fileURLToPath(new URL("../dist/extension", import.meta.url))
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  offline: true,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
})
ctx.setDefaultTimeout(9500)

const height = String(BigInt(registry.anchor) + 100n)
const terra = process.argv.includes("--terra")
const pq = !terra && !process.argv.includes("--legacy")
const network = terra ? "phoenix-1" : registry.id
let hash,
  submissions = 0,
  privateQueries = 0,
  funded = false,
  prior = false
const tally = {
  yesCount: "10000000",
  noCount: "5000000",
  abstainCount: "5000000",
  noWithVetoCount: "0",
}
const p = {
  id: 42n,
  title: "Test proposal",
  summary: "Test summary",
  metadata: JSON.stringify({ forum: "https://forum.phoenix.money/t/test/42" }),
  status: 2,
  votingEndTime: { seconds: BigInt(Math.floor(Date.now() / 1000) + 7200), nanos: 0 },
  finalTallyResult: { ...tally, yesCount: "90000000" },
}
try {
  const match = (p) => p.url().startsWith("chrome-extension:")
  const page =
    ctx.pages().find(match) ?? (await ctx.waitForEvent("page", { predicate: match }))
  await page.setViewportSize({ width: 360, height: 740 })
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  let address
  const words = bech32.toWords(new Uint8Array(20).fill(9))
  const operatorAddress = bech32.encode("terravaloper", words)
  const validatorVoter = bech32.encode("terra", words)
  let lookups = 0
  let missing = false
  let unreadable

  await page.exposeFunction("fakeGov", ({ kind, slug, path, tx, proposal, voter }) => {
    if (kind === "vote" || kind === "vote-history")
      assert.equal(slug, terra ? "terra2" : "pledge-2")
    if (kind === "vote-history") {
      assert.equal(proposal, "42")
      assert.equal(voter, address)
      return {
        result: {
          txs: [
            {
              height,
              tx_result: {
                code: 0,
                events: [
                  {
                    type: "proposal_vote",
                    attributes: [
                      { key: "proposal_id", value: "42" },
                      { key: "voter", value: address },
                      {
                        key: "option",
                        value: JSON.stringify([{ option: 1, weight: "1.0" }]),
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      }
    }
    if (!["registry", "terra-governance", "vote"].includes(kind)) return { error: true }
    const id = kind === "registry" ? registry.id : network
    if (path === "/status")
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
    if (path === "/block?height=" + registry.anchor)
      return {
        result: { block_id: { hash: registry.hash } },
      }
    if (path === "/") {
      submissions++
      assert.equal(kind, "vote")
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

      assert.equal(auth.fee.gasLimit, 500000n)
      assert.deepEqual(auth.fee.amount, [{ denom: "uluna", amount: "12500" }])
      assert.equal(body.timeoutHeight, BigInt(height) + 25n)
      assert.equal(body.messages.length, 1)
      assert.equal(body.messages[0].typeUrl, "/cosmos.gov.v1.MsgVote")
      assert.deepEqual(MsgVote.decode(body.messages[0].value), {
        proposalId: 42n,
        voter: address,
        option: 1,
        metadata: "",
      })
      hash = createHash("sha256").update(raw).digest("hex").toUpperCase()
      return { result: { hash, code: 0 } }
    }
    if (hash && path === "/tx?hash=0x" + hash)
      return { result: { hash, tx_result: { code: 0 }, height } }
    const q = new URL(path, registry.rpc).searchParams
    assert.equal(q.get("height"), height)
    const method = JSON.parse(q.get("path")).split("/").pop()
    if (method === unreadable) {
      // A successful ABCI status with a non-protobuf payload must block review.
      const value = Buffer.alloc(32, 0xff).toString("base64")
      return { result: { response: { height, code: 0, value } } }
    }
    const data = Buffer.from(q.get("data").slice(2), "hex")
    let response, encoder
    if (method === "AccountInfo") {
      privateQueries++
      assert.equal(QueryAccountInfoRequest.decode(data).address, address)
      response = { info: { address, sequence: 3n, accountNumber: 7n } }
      encoder = QueryAccountInfoResponse
    } else if (method === "SpendableBalanceByDenom") {
      privateQueries++
      const query = QuerySpendableBalanceByDenomRequest.decode(data)
      assert.equal(query.address, address)
      response = {
        balance: { denom: query.denom, amount: funded ? "12500" : "12499" },
      }
      encoder = QuerySpendableBalanceByDenomResponse
    } else {
      encoder =
        gov["Query" + method + "Response"] ?? wasm["Query" + method + "Response"]
      if (method === "CodeInfo")
        response = {
          codeId: BigInt(registry.code),
          checksum: Buffer.from(registry.checksum, "hex"),
        }
      else if (method === "ContractInfo")
        response = {
          address: registry.address,
          contractInfo: { codeId: BigInt(registry.code) },
        }
      else if (method === "SmartContractState")
        response = {
          data: Buffer.from(
            JSON.stringify({
              chain_id: registry.id,
              lane: "pledge-2",
              version: 1,
              revision: 1,
              tabs: [{ query: "bank.v1" }, { query: "gov.v1" }],
            }),
          ),
        }
      else if (method === "Proposals") response = { proposals: [p] }
      else if (method === "Proposal") response = { proposal: p }
      else if (method === "TallyResult") response = { tally }
      else if (method === "Pool") {
        if (missing) return { error: true }
        encoder = staking.QueryPoolResponse
        response = { pool: { bondedTokens: "40000000" } }
      } else if (method === "Params") {
        assert.equal(gov.QueryParamsRequest.decode(data).paramsType, "tallying")
        response = {
          params: { quorum: "0.4", threshold: "0.5", vetoThreshold: "0.334" },
        }
      } else if (method === "Validators") {
        lookups++
        encoder = staking.QueryValidatorsResponse
        assert.equal(
          staking.QueryValidatorsRequest.decode(data).status,
          "BOND_STATUS_BONDED",
        )
        response = {
          validators: [
            { operatorAddress, description: { moniker: "Test validator" }, status: 3 },
          ],
        }
      } else if (method === "Votes") {
        const q = gov.QueryVotesRequest.decode(data)
        assert.equal(q.proposalId, 42n)
        response = q.pagination.key.length
          ? {
              votes: [
                {
                  proposalId: 42n,
                  voter: validatorVoter,
                  options: [
                    { option: 1, weight: "0.8" },
                    { option: 2, weight: "0.2" },
                  ],
                },
              ],
            }
          : {
              votes: [
                {
                  proposalId: 42n,
                  voter: bech32.encode("terra", bech32.toWords(new Uint8Array(20))),
                  options: [{ option: 3, weight: "1" }],
                },
              ],
              pagination: { nextKey: Uint8Array.of(1) },
            }
      } else if (method === "Vote") {
        privateQueries++
        const q = gov.QueryVoteRequest.decode(data)
        assert.equal(q.voter, address)
        assert.equal(q.proposalId, 42n)
        if (!prior)
          return {
            result: {
              response: {
                height,
                code: 18,
                codespace: "sdk",
                log:
                  "rpc error: code = InvalidArgument desc = voter: " +
                  address +
                  " not found for proposal: 42: invalid request",
              },
            },
          }
        response = {
          vote: {
            proposalId: 42n,
            voter: address,
            options: hash
              ? [{ option: 1, weight: "1.0" }]
              : [
                  { option: 2, weight: "0.25" },
                  { option: 3, weight: "0.75" },
                ],
          },
        }
      } else assert.fail(method)
    }
    const value = Buffer.from(
      encoder.encode(encoder.fromPartial(response)).finish(),
    ).toString("base64")
    return { result: { response: { height, code: 0, value } } }
  })
  await page.evaluate(() => {
    chrome.runtime.sendMessage = window.fakeGov
  })
  await recoverTestWallet(page, false, false, pq ? "ML-DSA-65 · Terra 330" : undefined)
  address = await page.locator(".wallet .address").textContent()

  if (terra) await page.getByLabel("Active chain").selectOption("terra2")
  await click("Governance")
  await page
    .locator(".proposalRow")
    .filter({ hasText: /h .*m left/ })
    .click()
  const panel = page.locator(".govPanel")
  await panel.getByText("50.00%").waitFor()
  await panel.getByText("Passing", { exact: true }).waitFor()
  assert.equal(
    await panel.locator(".forum").getAttribute("href"),
    "https://forum.phoenix.money/t/test/42",
  )
  assert.equal(lookups, 0)
  const expand = async (i) => {
    const row = panel.locator("summary.tallyRow").nth(i)
    await row.focus()
    await row.press("Enter")
  }
  await expand(0)
  await panel.locator("details[open]").getByText("Test validator").waitFor()
  await panel.getByText("80%", { exact: true }).waitFor()
  if (process.env.GOV_PREVIEW) await panel.screenshot({ path: process.env.GOV_PREVIEW })
  await expand(0)
  await expand(2)
  await panel.getByText("20%", { exact: true }).waitFor()
  await expand(1)
  await panel
    .locator("details[open]")
    .getByText(/No bonded validator/)
    .waitFor()
  assert.equal(lookups, 1)
  for (const width of [320, 980, 360]) {
    await page.setViewportSize({ width, height: 740 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
  }
  missing = true
  await click("Refresh")
  await panel.getByText(/Estimate unavailable/).waitFor()
  missing = false
  assert.equal(privateQueries, 0)
  await click("Check my vote")
  await panel.getByText("No direct vote").waitFor()
  prior = true
  await click("Yes")
  await click("Review vote")
  await panel.getByText(/spendable LUNA/).waitFor()
  funded = true
  if (terra) {
    for (const [method, reason] of [
      ["Proposal", "the proposal"],
      ["Vote", "your current vote"],
      ["AccountInfo", "your account"],
      ["SpendableBalanceByDenom", "your spendable LUNA balance"],
    ]) {
      unreadable = method
      await click("Review vote")
      await panel
        .getByText("Could not verify " + reason + ". Refresh to retry.")
        .waitFor()
      assert.equal(await page.getByRole("button", { name: /Sign and vote/ }).count(), 0)
      assert.equal(submissions, 0)
    }
    unreadable = undefined
  }
  await click("Review vote")
  await panel.getByText("Abstain 25% · No 75%").waitFor()
  await panel.getByText(/replaces your entire/).waitFor()
  if (terra) await panel.getByText(/Terra mainnet uses real funds/).waitFor()
  const sign = page.getByRole("button", {
    name: "Sign and vote on " + (terra ? "Terra" : "Pledge-2"),
  })
  assert.ok(await sign.isDisabled())
  assert.equal(submissions, 0)
  await click("Cancel")
  await click("Review vote")
  await panel.getByRole("checkbox").check()
  await sign.click()
  await panel
    .getByText(terra ? /Confirmed on Terra/ : /Confirmed on Pledge-2/)
    .waitFor()
  assert.equal(submissions, 1)
  await panel.getByText(hash).waitFor()

  await panel.locator(".row strong").filter({ hasText: /^Yes$/ }).waitFor()
  p.status = 3
  await click("Refresh")
  await panel.getByText("Final tally").waitFor()
  await panel.getByText("90.00%").waitFor()
  assert.equal(await panel.locator(".voteOptions").count(), 0)
  await click("Check my vote")
  await panel.getByText("Yes (indexed)").waitFor()
  assert.equal(submissions, 1)
  await click("Governance")
  await page.locator(".proposalList").waitFor()
  await click("Bank")
  await click("Manage chains")
  await click("Done")
  await page.getByText("Spendable balances").waitFor()
  console.log(
    "Governance reads, replacement, offline signature and history passed",
    pq ? "ML-DSA" : "secp256k1",
  )
} finally {
  await ctx.close()
}
