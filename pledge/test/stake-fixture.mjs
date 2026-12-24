import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { BinaryWriter } from "cosmjs-types/binary"
import { QueryAccountInfoResponse } from "cosmjs-types/cosmos/auth/v1beta1/query"
import {
  QuerySpendableBalanceByDenomRequest,
  QuerySpendableBalanceByDenomResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import {
  QueryCodeInfoResponse,
  QueryContractInfoRequest,
  QueryContractInfoResponse,
  QuerySmartContractStateRequest,
  QuerySmartContractStateResponse,
} from "cosmjs-types/cosmwasm/wasm/v1/query"
import { converter, lsts } from "../converter-pin.ts"
import { registry } from "../registry-pin.ts"
import { fields } from "../portfolio/rpc.ts"

const w = () => BinaryWriter.create()
// A qualifying quote at 2.5 LUNA per token against a redemption value of 2.53.
export function quoteFor(amount) {
  const h = (amount * 50n) / 10000n,
    r = amount - h
  const sale = (r * 25n) / 10n,
    m = (sale * 50n) / 10000n,
    p = sale - m
  return {
    terms_version: 3,
    h: String(h),
    r: String(r),
    issuer_value: String((r * 253n) / 100n),
    quoted_luna: String(sale),
    m: String(m),
    p: String(p),
    min_sale_output: String((sale * 995n) / 1000n),
    previewed_x: String(p),
    suggested_min_xluna: String((p * 9999n) / 10000n),
    sale: { available: true, reason: null },
  }
}
export function fixture() {
  const state = {
    sender: "",
    sent: [],
    empty: true,
    paused: false,
    paid: false,
    pending: false,
    status: 3n,
    wrong: false,
    luna: "10000000",
    anchor: registry.hash,
    checksum: converter.checksum,
    tokens: "200000000",
    quote: undefined,
    queries: [],
  }
  const height = "25000000"
  state.mock = ({ kind, path, tx, slug }) => {
    if (kind !== "send") return { error: true }
    assert.equal(slug, "pledge-2")
    if (path === "/status")
      return {
        result: {
          node_info: { network: registry.id },
          sync_info: {
            latest_block_height: height,
            latest_block_time: new Date().toISOString(),
            catching_up: false,
          },
        },
      }
    if (path === "/block?height=" + registry.anchor)
      return { result: { block_id: { hash: state.anchor } } }
    if (path === "/") {
      const bytes = Buffer.from(tx, "base64")
      state.sent.push(bytes)
      state.hash = createHash("sha256").update(bytes).digest("hex").toUpperCase()
      return { result: { hash: state.hash, code: state.reject ? 1 : 0 } }
    }
    if (path === "/tx?hash=0x" + state.hash)
      return { result: { hash: state.hash, height, tx_result: { code: 0 } } }
    const q = new URL(path, "https://test.invalid").searchParams
    assert.equal(q.get("height"), height)
    const method = JSON.parse(q.get("path")).split("/").at(-1)
    const data = Buffer.from(q.get("data").slice(2), "hex")
    const { sender, empty } = state
    let response = w()
    switch (method) {
      case "SpendableBalanceByDenom": {
        const { address, denom } = QuerySpendableBalanceByDenomRequest.decode(data)
        assert.equal(address, sender)
        response = QuerySpendableBalanceByDenomResponse.encode({
          balance: {
            denom,
            amount: denom === "uluna" ? state.luna : empty ? "0" : "2000000",
          },
        })
        break
      }
      case "ContractInfo": {
        const { address } = QueryContractInfoRequest.decode(data)
        assert.equal(address, converter.address)
        response = QueryContractInfoResponse.encode(
          QueryContractInfoResponse.fromPartial({
            address,
            contractInfo: { codeId: BigInt(converter.code) },
          }),
        )
        break
      }
      case "CodeInfo":
        response = QueryCodeInfoResponse.encode(
          QueryCodeInfoResponse.fromPartial({
            codeId: BigInt(converter.code),
            checksum: Buffer.from(state.checksum, "hex"),
          }),
        )
        break
      case "SmartContractState": {
        const { address, queryData } = QuerySmartContractStateRequest.decode(data)
        const query = JSON.parse(Buffer.from(queryData).toString())
        let answer
        if (address === converter.address) {
          state.queries.push(query)
          answer = { ...quoteFor(BigInt(query.quote.amount)), ...state.quote }
        } else {
          const symbol = Object.keys(lsts).find((k) => lsts[k] === address)
          assert.ok(symbol, address)
          answer = query.token_info
            ? { symbol, decimals: 6 }
            : { balance: state.tokens }
          if (query.balance) assert.equal(query.balance.address, sender)
        }
        response = QuerySmartContractStateResponse.encode({
          data: Buffer.from(JSON.stringify(answer)),
        })
        break
      }
      case "AccountInfo":
        response = QueryAccountInfoResponse.encode(
          QueryAccountInfoResponse.fromPartial({
            info: { address: sender, accountNumber: 9n, sequence: 15n },
          }),
        )
        break
      case "Pool":
        response
          .uint32(10)
          .string(empty ? "0" : "15000000")
          .uint32(18)
          .string(empty ? "0" : "10000000")
          .uint32(34)
          .string("uxluna")
          .uint32(42)
          .string("uluna")
          .uint32(98)
          .bytes(w().uint32(8).bool(state.paused).finish())
        break
      case "Params":
        response
          .uint32(10)
          .bytes(w().uint32(10).string("1000000").uint32(18).string("1000").finish())
        break
      case "Redemptions":
        assert.equal(fields(data).text(1), sender)
        response
          .uint32(10)
          .bytes(
            w()
              .uint32(8)
              .uint64(7n)
              .uint32(18)
              .string(state.wrong ? "wrong" : sender)
              .uint32(26)
              .string("1000000")
              .uint32(34)
              .string("1000000")
              .uint32(42)
              .string("2000000")
              .uint32(48)
              .bool(state.paid)
              .finish(),
          )
          .uint32(18)
          .bytes(new Uint8Array())
        break
      case "Allocation":
        response
          .uint32(8)
          .bool(state.pending)
          .uint32(18)
          .bytes(w().uint32(8).uint64(7n).finish())
        break
      case "Batch":
        assert.equal(fields(data).number(1), 7n)
        response
          .uint32(10)
          .bytes(
            w()
              .uint32(8)
              .uint64(7n)
              .uint32(16)
              .uint64(state.status)
              .uint32(34)
              .string("3000000")
              .uint32(42)
              .string("2999999")
              .finish(),
          )
        break
      default:
        assert.fail(method)
    }
    return {
      result: {
        response: {
          height,
          code: 0,
          value: Buffer.from(response.finish()).toString("base64"),
        },
      },
    }
  }
  return state
}
