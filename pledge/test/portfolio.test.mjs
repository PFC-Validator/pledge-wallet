import { test } from "node:test"
import assert from "node:assert/strict"
import { bech32 } from "bech32"
import { BinaryWriter } from "cosmjs-types/binary"
import {
  QueryContractInfoResponse,
  QueryContractInfoRequest,
  QueryCodeInfoResponse,
  QuerySmartContractStateResponse,
  QuerySmartContractStateRequest,
} from "cosmjs-types/cosmwasm/wasm/v1/query"
import {
  QueryBalanceRequest,
  QueryBalanceResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import {
  QueryProposalsResponse,
  QueryTallyResultResponse,
} from "cosmjs-types/cosmos/gov/v1/query"
import { snapshot, profiles, sample } from "../portfolio/data.ts"
import {
  receipt,
  deposit,
  limit,
  quote,
  withdrawal,
  units,
  decimal,
  vault,
  creda,
} from "../portfolio/model.ts"
import { liquidState } from "../portfolio/rpc.ts"
const [phoenix, lane] = profiles
const moduleState = {
  backing: "0",
  supply: "0",
  bond_denom: "uluna",
  receipt_denom: "uxluna",
  pause: { paused: false, reason: "" },
}
const params = {
  deposits_disabled: false,
  min_locked_shares: "1000",
  min_initial_deposit: "1000000",
}
const writer = () => BinaryWriter.create()
function moduleResponses() {
  const pause = writer().uint32(8).bool(true).uint32(18).string("paused").finish()
  const p = writer()
    .uint32(10)
    .string("20")
    .uint32(18)
    .string("4")
    .uint32(34)
    .string("uxluna")
    .uint32(42)
    .string("uluna")
    .uint32(98)
    .bytes(pause)
    .finish()
  const terms = writer()
    .uint32(10)
    .string("1000000")
    .uint32(18)
    .string("1000")
    .uint32(200)
    .bool(true)
    .finish()
  return [p, writer().uint32(10).bytes(terms).finish()]
}
test("xLUNA bootstrap, integer rates, governance and pause gates", () => {
  assert.deepEqual(quote(moduleState, params, units("10")), {
    estimate: 9999000n,
    minimum: 9949005n,
  })
  assert.throws(() => quote(moduleState, params, 999999n))
  assert.equal(
    quote({ ...moduleState, supply: "3", backing: "5" }, params, 21n).estimate,
    12n,
  )
  const result = liquidState(...moduleResponses())
  assert.equal(result.pool.pause.paused, true)
  assert.equal(result.params.deposits_disabled, true)
  assert.throws(() => quote(result.pool, params, 10000000n))
  assert.throws(() => quote(moduleState, result.params, 10000000n))
  assert.throws(() =>
    quote({ ...moduleState, receipt_denom: "other" }, params, 10000000n),
  )
})
test("PF Vault walkthrough exports one exact withdrawal in both DAO formats", async () => {
  const p = await (await snapshot(sample, new AbortController().signal)).position(vault)
  const n = limit(p)
  assert.equal(decimal(n), "1,930,358.319395")
  assert.throws(() => units("0.0000001"))
  for (const amount of [0n, n + 1n, p.supplied])
    assert.throws(() => withdrawal(p, amount))
  assert.throws(() => withdrawal({ ...p, blocked: "debt" }, 1n))
  const { raw, custom } = withdrawal(p, n)
  const msg = custom.wasm.execute.msg
  assert.equal(raw.wasm.execute.contract_addr, creda)
  assert.deepEqual(JSON.parse(atob(raw.wasm.execute.msg)), msg)
  assert.equal(msg.withdraw.asset.amount, "1930358319395")
  assert.deepEqual(raw.wasm.execute.funds, [])
})

test("unsigned xLUNA review binds the recipient, floor, deadline and operation", () => {
  const a = bech32.encode("terra", bech32.toWords(new Uint8Array(20).fill(5)))
  assert.deepEqual(deposit(a, 10000000n, 9949005n, 323n, "op-01"), {
    "@type": "/phoenix.liquidstaking.v1.MsgDeposit",
    signer: a,
    recipient: a,
    amount: { denom: "uluna", amount: "10000000" },
    min_shares: "9949005",
    deadline_height: "343",
    operation_id: "op-01",
  })
  assert.throws(() => deposit("terra1bad", 1n, 1n, 3n, "op"))
  assert.throws(() => deposit(a, 1n, 0n, 3n, "op"))
  assert.throws(() => deposit(a, 1n, 1n, 2n ** 63n, "op"))
  assert.throws(() => deposit(a, 1n, 1n, 3n, ""))
})

function mockRpc(t, c) {
  const height = String(BigInt(c.anchor) + 15n)
  const state = {
    hash: c.hash,
    checksum: c.checksum,
    paused: false,
    receipt,
    wrongHeight: false,
    calls: [],
  }
  const encode = (type, obj) => type.encode(type.fromPartial(obj)).finish()
  function response(path, bytes) {
    state.calls.push(path)
    switch (path) {
      case "/cosmwasm.wasm.v1.Query/ContractInfo": {
        const { address } = QueryContractInfoRequest.decode(bytes)
        assert.ok([c.address, creda].includes(address))
        return encode(QueryContractInfoResponse, {
          address,
          contractInfo: { codeId: address === creda ? 3995n : BigInt(c.code) },
        })
      }
      case "/cosmwasm.wasm.v1.Query/CodeInfo":
        return encode(QueryCodeInfoResponse, {
          codeId: BigInt(c.code),
          checksum: Buffer.from(state.checksum, "hex"),
        })
      case "/phoenix.liquidstaking.v1.Query/Pool":
        return state.paused ? moduleResponses()[0] : undefined
      case "/phoenix.liquidstaking.v1.Query/Params":
        return moduleResponses()[1]
      case "/cosmos.bank.v1beta1.Query/Balance": {
        const { address, denom } = QueryBalanceRequest.decode(bytes)
        assert.ok([vault, creda].includes(address))
        return encode(QueryBalanceResponse, {
          balance: { denom, amount: denom === "uluna" ? "12000000" : "3000000" },
        })
      }
      case "/cosmos.gov.v1.Query/Proposals":
        return encode(QueryProposalsResponse, {
          proposals: [{ id: 5n, title: "Test proposal", status: 2 }],
        })
      case "/cosmos.gov.v1.Query/TallyResult":
        return encode(QueryTallyResultResponse, {
          tally: {
            yesCount: "3",
            noCount: "1",
            abstainCount: "0",
            noWithVetoCount: "0",
          },
        })
      case "/cosmwasm.wasm.v1.Query/SmartContractState": {
        const { address, queryData } = QuerySmartContractStateRequest.decode(bytes)
        const q = JSON.parse(Buffer.from(queryData))
        const asset = { native: "uluna" }
        let data
        if (q.portfolio && address === creda)
          data = {
            address: q.portfolio.address,
            supplied: [{ info: asset, amount: "1000000" }],
            borrowed: [],
          }
        else if (q.metrics && address === creda)
          data = {
            assets: [
              {
                info: asset,
                state: { disable_withdraw: false },
                supply_index: "1.25",
                vproxy_addr: state.receipt,
              },
            ],
          }
        else if (q.balance && address === receipt) data = { balance: "800000" }
        else if (q.all_addresses)
          data = [
            ["ASSET_GAUGE", vault],
            ["ASSET_STAKING__bluechip", creda],
          ]
        else if (q.distributions && address === vault)
          data = [
            { gauge: "bluechip", period: 1, assets: [{ asset, distribution: "0.25" }] },
          ]
        else if (q.all_pending_rewards_detail?.address === vault && address === creda)
          data = [{ amount: "7" }]
        else assert.fail("Unexpected contract query")
        return encode(QuerySmartContractStateResponse, {
          data: Buffer.from(JSON.stringify(data)),
        })
      }
      default:
        assert.fail(path)
    }
  }
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.credentials, "omit")
    assert.equal(opts.redirect, "error")
    assert.equal(opts.method, undefined)
    const u = new URL(url)
    assert.equal(u.origin, c.rpc)
    if (u.pathname === "/status")
      return Response.json({
        result: {
          node_info: { network: c.id },
          sync_info: {
            catching_up: false,
            latest_block_height: height,
            latest_block_time: new Date().toISOString(),
          },
        },
      })
    if (u.pathname === "/block") {
      assert.equal(u.searchParams.get("height"), c.anchor)
      return Response.json({ result: { block_id: { hash: state.hash } } })
    }
    assert.equal(u.pathname, "/abci_query")
    assert.equal(u.searchParams.get("height"), height)
    const value = response(
      JSON.parse(u.searchParams.get("path")),
      Buffer.from(u.searchParams.get("data").slice(2), "hex"),
    )
    return Response.json({
      result: {
        response: {
          code: value ? 0 : 1,
          height: state.wrongHeight ? "100" : height,
          value: value ? Buffer.from(value).toString("base64") : null,
        },
      },
    })
  })
  return state
}
test("Pledge-2 checks the anchor and registry code before querying a compatible pool", async (t) => {
  const state = mockRpc(t, lane)
  const open = () => snapshot(lane, new AbortController().signal)
  state.hash = "wrong"
  await assert.rejects(open(), /chain or code checksum/)
  state.hash = lane.hash
  state.checksum = "ffff"
  await assert.rejects(open(), /contract code checksum/)
  assert.ok(!state.calls.some((path) => path.endsWith("/Pool")))
  state.checksum = lane.checksum
  assert.deepEqual((await open()).tabs, ["bank.v1", "gov.v1"])
  state.paused = true
  const view = await open()
  assert.deepEqual(view.tabs, ["bank.v1", "xluna.v1", "gov.v1"])
  assert.equal(view.liquid.pool.pause.paused, true)
  await assert.rejects(view.position(vault), /requires Phoenix/)
  await assert.rejects(view.rewards(vault), /requires Phoenix/)
  assert.deepEqual(await view.balances(vault, true), {
    luna: 12000000n,
    xluna: 3000000n,
  })
  state.wrongHeight = true
  await assert.rejects(view.balances(vault, true), /Could not read Balance/)
})
test("Terra positions, TLA, governance and tallies use one pinned reader", async (t) => {
  const state = mockRpc(t, phoenix)
  const ctl = new AbortController()
  const view = await snapshot(phoenix, ctl.signal)
  assert.deepEqual(view.tabs, ["bank.v1", "creda.v1", "tla.v1", "gov.v1"])
  assert.equal(limit(await view.position(vault)), 1000000n)
  assert.deepEqual((await view.rewards(vault))[0].pending, [{ amount: "7" }])
  assert.equal((await view.gov())[0].title, "Test proposal")
  assert.equal((await view.tally("5"))[0].share, "75.00%")
  state.receipt = vault
  await assert.rejects(view.position(vault), /receipt contract mismatch/)
  ctl.abort()
  await assert.rejects(view.gov(), { name: "AbortError" })
})
