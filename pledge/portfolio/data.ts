import { nftReader } from "./nfts.ts"
import { parseMenu } from "../walletTabs.ts"
import { rpc, liquidState, type Read } from "./rpc.ts"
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
export async function snapshot(c: Chain, signal: AbortSignal, read?: Read) {
  const { check, smart, balance, head, request, proposals, tally } = rpc(
    c,
    signal,
    read,
  )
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
  // The only built-in menu is the offline example. A live registry must
  // pass the same lane, version and action checks as the wallet home.
  const menu = c.demo
    ? {
        revision: 0,
        tabs: ["bank.v1", "creda.v1", "tla.v1", "xluna.v1", "gov.v1"] as Kind[],
        actions: new Set<Kind>(["creda.v1", "xluna.v1"]),
      }
    : parseMenu(await smart(c.address, { wallet: {} }), c.home)
  const liquid = menu.tabs.includes("xluna.v1")
    ? await pool().catch(() => undefined)
    : undefined
  signal.throwIfAborted()
  const tabs = menu.tabs.filter((tab) => tab !== "xluna.v1" || !!liquid)
  if (!tabs.length)
    throw Error("No published portfolio pages are available on this network.")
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
    if (!tabs.includes("creda.v1")) throw Error("Creda is not on this menu.")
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
    nfts: !c.demo && tabs.includes("bank.v1") ? nftReader(c, smart) : undefined,
    revision: menu.revision,
    canReview: (tab: Kind) => tabs.includes(tab) && menu.actions.has(tab),
    liquid,
    position,
    balances,
    gov,
    balance,
    tally,
    async rewards(a: string) {
      if (!tabs.includes("tla.v1")) throw Error("TLA is not on this menu.")
      return rewards(c, a, { smart })
    },
  }
}
