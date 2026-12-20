import assert from "node:assert/strict"
import { receipt, creda, vault } from "../portfolio/model.ts"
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
const writer = () => BinaryWriter.create()
export function moduleResponses() {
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
export function portfolioFixture(c, watched = vault) {
  const height = String(BigInt(c.anchor) + 15n)
  const state = {
    hash: c.hash,
    checksum: c.checksum,
    hasPool: false,
    emptyGauge: false,
    nftReads: [],
    collections: [],
    nftSupply: 7,
    nftImage: "https://example.invalid/do-not-load.png",
    menu: {
      chain_id: c.id,
      lane: c.lane,
      version: 1,
      revision: 2,
      tabs:
        c.home === "terra2"
          ? [
              { query: "bank.v1" },
              { query: "creda.v1", action: "withdraw-dao.v1" },
              { query: "tla.v1" },
              { query: "gov.v1" },
            ]
          : [
              { query: "bank.v1" },
              { query: "xluna.v1", action: "deposit.v1" },
              { query: "gov.v1" },
            ],
    },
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
        return state.hasPool ? moduleResponses()[0] : undefined
      case "/phoenix.liquidstaking.v1.Query/Params":
        return moduleResponses()[1]
      case "/cosmos.bank.v1beta1.Query/Balance": {
        const { address, denom } = QueryBalanceRequest.decode(bytes)
        assert.ok([watched, vault, creda].includes(address))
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
        if (q.wallet && address === c.address) data = state.menu
        else if (q.listings && address === c.address) {
          assert.deepEqual(q.listings, {
            chain_name: c.home,
            kind: "collection",
            trust_all: false,
            limit: 12,
          })
          data = { listings: state.collections, next: null }
        } else if (q.listing_status && address === c.address) {
          assert.equal(q.listing_status.subject.chain_name, c.home)
          data = { state: { blocked: false, sequence: 0 } }
        } else if (q.tokens || q.all_tokens || q.nft_info || q.num_tokens) {
          state.nftReads.push({ address, q })
          if (q.num_tokens) data = { count: state.nftSupply }
          else if (q.nft_info)
            data = {
              token_uri: "https://example.invalid/metadata",
              extension: {
                name: "Moon #" + q.nft_info.token_id,
                image: state.nftImage,
                attributes: [{ trait_type: "Orbit", value: "Polar" }],
              },
            }
          else if (q.tokens) {
            assert.ok([watched, vault].includes(q.tokens.owner))
            data = { tokens: q.tokens.owner === vault ? [] : ["42"] }
          } else
            data = {
              tokens: q.all_tokens.start_after ? ["7"] : ["1", "2", "3", "4", "5", "6"],
            }
        } else if (q.portfolio && address === creda)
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
            {
              gauge: "bluechip",
              period: 1,
              assets: state.emptyGauge ? [] : [{ asset, distribution: "0.25" }],
            },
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
  state.fetch = async (url, opts) => {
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
  }
  return state
}

export function collectionListing(chain, id = receipt) {
  const doc = { id, name: "Lunar Atlas", standard: "cw721" }
  const publisher = vault
  return {
    trust: "verified",
    entry: {
      subject: { kind: "collection", chain_name: chain.home, id },
      revision: 2,
      publisher,
      document: Buffer.from(JSON.stringify(doc)).toString("base64"),
    },
    approval: { publisher, revision: 2, verified_by: creda },
  }
}
