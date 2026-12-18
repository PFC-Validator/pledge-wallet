import { rpc, liquidState } from "./rpc.ts"
import {
  address,
  creda,
  type Kind,
  receipt,
  supports,
  uint,
  units,
  type Chain,
  type Position,
} from "./model.ts"
import { registry, terraRegistry } from "../registry-pin.ts"
import { rewards } from "./rewards.ts"
export const profiles: Chain[] = [
  { ...terraRegistry, name: "Terra" },
  { ...registry, name: "Pledge-2" },
]
export const sample = { ...profiles[0], name: "Offline", demo: true }
type Asset = { info: { native?: string }; amount: string }
type Market = {
  info: { native?: string }
  state: { disable_withdraw: boolean }
  supply_index: string
  vproxy_addr: string
}
type CredaAccount = { address: string; supplied: Asset[]; borrowed: Asset[] }
type Proposal = {
  id: string
  title: string
  summary: string
  status: string
  voting_end_time: string
  messages: Array<{ "@type": string; contract?: string }>
}
// Each view gets a fresh pinned reader. No data or address crosses a
// chain switch, a refresh or a change to the watched address.
export async function snapshot(c: Chain, signal: AbortSignal) {
  const { check, smart, balance, head, request, proposals, tally } = rpc(c, signal)
  const height = await head()
  async function pool() {
    if (c.demo)
      return {
        pool: {
          supply: "0",
          backing: "0",
          receipt_denom: "uxluna",
          bond_denom: "uluna",
          pause: { paused: false, reason: "" },
        },
        params: {
          min_initial_deposit: "1000000",
          min_locked_shares: "1000",
          deposits_disabled: false,
        },
      }
    const service = "phoenix.liquidstaking.v1.Query"
    const [p, paramsBytes] = await Promise.all([
      request(service, "Pool"),
      request(service, "Params"),
    ])
    const { pool, params } = liquidState(p, paramsBytes)
    if (!supports(pool, params)) throw Error("Unsupported liquid staking module.")
    uint(pool.backing)
    uint(pool.supply)
    uint(params.min_locked_shares)
    uint(params.min_initial_deposit)
    return { pool, params }
  }
  // These are local watch-only views, independent of the extension's
  // registry-driven transaction menu. A module probe never enables signing.
  const tabs: Kind[] = ["bank.v1"]
  if (c.home === "terra2") tabs.push("creda.v1", "tla.v1")
  const liquid = await pool().catch(() => undefined)
  signal.throwIfAborted()
  if (liquid) tabs.push("xluna.v1")
  tabs.push("gov.v1")
  async function position(a: string): Promise<Position> {
    if (c.demo)
      return {
        supplied: 3068055200687n,
        borrowed: 0n,
        receipts: 2610620559309n,
        cash: 1930358319395n,
        index: (3068055200687n * 10n ** 18n) / 2610620559309n,
        blocked: "",
      }
    if (c.home !== "terra2") throw Error("Creda requires Phoenix.")
    await check(creda, "3995")
    const [p, markets, liquid, cash] = await Promise.all([
      smart<CredaAccount>(creda, { portfolio: { address: address(a) } }),
      smart<{ assets: Market[] }>(creda, { metrics: {} }),
      smart<{ balance: string }>(receipt, { balance: { address: a } }),
      balance(creda),
    ])
    const m = markets.assets.find((item) => item.info.native === "uluna")
    if (p.address !== a || !m || m.vproxy_addr !== receipt)
      throw Error("Position or receipt contract mismatch.")
    const luna = (assets: Asset[]) =>
      uint(assets.find((t) => t.info.native === "uluna")?.amount ?? "0")
    return {
      supplied: luna(p.supplied),
      borrowed: luna(p.borrowed),
      receipts: uint(liquid.balance),
      cash,
      index: units(m.supply_index, 18),
      blocked:
        m.state.disable_withdraw !== false
          ? "Withdrawals are disabled."
          : p.borrowed.length
            ? "Debt present. A collateral check is required before withdrawal."
            : "",
    }
  }
  async function balances(a: string, xluna: boolean) {
    if (c.demo) return { luna: 1250625000n, xluna: 0n }
    const [luna, shares] = await Promise.all([
      balance(a),
      xluna ? balance(a, "uxluna") : Promise.resolve(0n),
    ])
    return { luna, xluna: shares }
  }
  async function gov() {
    if (c.demo)
      return [
        {
          id: "4866",
          title: "Example treasury proposal",
          summary:
            "Illustrative proposal. Choose a network to view recent proposals and vote totals.",
          status: "Example",
          voting_end_time: "",
          messages: [],
        },
      ] as Proposal[]
    return proposals()
  }
  return {
    height,
    tabs,
    liquid,
    position,
    balances,
    gov,
    balance,
    tally,
    rewards: (a: string) => rewards(c, a, { smart }),
  }
}
