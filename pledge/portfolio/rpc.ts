import { BinaryReader } from "cosmjs-types/binary"
import { rpc as reader } from "../registry-rpc.ts"
import { QueryClientImpl as Bank } from "cosmjs-types/cosmos/bank/v1beta1/query"
import {
  QueryClientImpl as Gov,
  QueryProposalsRequest,
} from "cosmjs-types/cosmos/gov/v1/query"
import { ProposalStatus } from "cosmjs-types/cosmos/gov/v1/gov"
import {
  MsgExecuteContract,
  MsgMigrateContract,
} from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { address, uint, type Chain } from "./model.ts"

export type Read = (path: string) => Promise<unknown>
export function rpc(c: Chain, signal: AbortSignal, read?: Read) {
  const { pin, check, smartText, transport } = reader(
    c,
    signal,
    c.demo
      ? async () => {
          throw Error("The preview is offline.")
        }
      : read,
  )
  async function head() {
    if (c.demo) return 24184659n
    const height = await pin(c.address, c.code, c.checksum, c.anchor, c.hash)
    if (height + 20n >= 2n ** 63n) throw Error("Invalid block height.")
    return height
  }
  async function smart<T>(a: string, query: object): Promise<T> {
    return JSON.parse(await smartText(a, query))
  }
  async function balance(a: string, denom = "uluna") {
    const b = await new Bank(transport).Balance({ address: address(a), denom })
    if (b.balance?.denom !== denom) throw Error("Balance denomination mismatch.")
    return uint(b.balance.amount)
  }
  async function tally(id: string) {
    const { tally } = await new Gov(transport).TallyResult({ proposalId: uint(id) })
    if (!tally) throw Error("Vote tally is unavailable.")
    const counts = [
      tally.yesCount,
      tally.noCount,
      tally.noWithVetoCount,
      tally.abstainCount,
    ].map(uint)
    const total = counts.reduce((a, b) => a + b, 0n)
    return counts.map((n, i) => {
      const percent = total ? Number((n * 10000n) / total) / 100 : undefined
      return {
        name: ["Yes", "No", "No with veto", "Abstain"][i],
        percent,
        share: percent === undefined ? "—" : percent.toFixed(2) + "%",
      }
    })
  }
  async function proposals() {
    const { proposals } = await new Gov(transport).Proposals(
      QueryProposalsRequest.fromPartial({ pagination: { limit: 12n, reverse: true } }),
    )
    if (proposals.length > 12 || proposals.some((p) => !p.id))
      throw Error("Unexpected proposal list.")
    const clean = (s: string, max = 180) =>
      s.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, max)
    return proposals.map((p) => ({
      id: String(p.id),
      title: clean(p.title) || "Untitled",
      summary: clean(p.summary, 4096),
      status:
        ProposalStatus[p.status]
          ?.replace("PROPOSAL_STATUS_", "")
          .replaceAll("_", " ") || "Unknown",
      voting_end_time: p.votingEndTime
        ? new Date(Number(p.votingEndTime.seconds) * 1000).toLocaleString()
        : "",
      messages: p.messages.map((m) => ({
        "@type": clean(m.typeUrl),
        contract:
          m.typeUrl === MsgExecuteContract.typeUrl
            ? MsgExecuteContract.decode(m.value).contract
            : m.typeUrl === MsgMigrateContract.typeUrl
              ? MsgMigrateContract.decode(m.value).contract
              : "",
      })),
    }))
  }
  return { head, request: transport.request, check, smart, balance, proposals, tally }
}

// Only the module fields used by v1 are interpreted. Omitted protobuf bools
// default to false. Require the parent PauseState and Params messages.
export function fields(bytes: Uint8Array) {
  const r = new BinaryReader(bytes),
    values = new Map<number, Uint8Array | bigint>()
  while (r.pos < r.len) {
    const tag = r.uint32(),
      wire = tag & 7,
      key = tag >>> 3
    if (!key) throw Error("Malformed module response.")
    if (wire === 2) values.set(key, r.bytes())
    else if (wire === 0) values.set(key, r.uint64())
    else r.skipType(wire)
  }
  const data = (key: number) => {
    const b = values.get(key)
    if (!(b instanceof Uint8Array)) throw Error("Missing liquid staking state.")
    return b
  }
  const flag = (key: number) => {
    const n = values.get(key) ?? 0n
    if (n !== 0n && n !== 1n) throw Error("Invalid module flag.")
    return n === 1n
  }
  const text = (key: number) => new TextDecoder().decode(data(key))
  function number(key: number) {
    const n = values.get(key)
    if (typeof n !== "bigint") throw Error("Missing module number.")
    return n
  }
  return { text, flag, data, number, has: (key: number) => values.has(key) }
}
export function liquidState(poolBytes: Uint8Array, paramsBytes: Uint8Array) {
  const p = fields(poolBytes),
    pause = fields(p.data(12)),
    params = fields(fields(paramsBytes).data(1))
  return {
    pool: {
      backing: p.text(1),
      supply: p.text(2),
      receipt_denom: p.text(4),
      bond_denom: p.text(5),
      pause: { paused: pause.flag(1), reason: pause.has(2) ? pause.text(2) : "" },
    },
    params: {
      min_initial_deposit: params.text(1),
      min_locked_shares: params.text(2),
      deposits_disabled: params.flag(25),
    },
  }
}
