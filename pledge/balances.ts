import {
  QuerySpendableBalancesRequest,
  QuerySpendableBalancesResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import { chainAccount } from "./chainAccount.ts"
import { builtins, terraChain, hubChain, suggestion, type Network } from "./networks.ts"
import type { Account } from "./account.ts"
import { registry } from "./registry-pin.ts"
import { rpc, RpcReadError } from "./registry-rpc.ts"
import { balanceEndpoint } from "./balance-route.ts"

export interface Profile {
  slug: string
  network: Network
}
const terra = builtins.get(terraChain)!
const osmoCoin = { coinDenom: "OSMO", coinMinimalDenom: "uosmo", coinDecimals: 6 }
export const defaults: Profile[] = [
  { slug: "pledge-2", network: { ...terra, id: registry.id, name: "Pledge-2" } },
  { slug: "terra2", network: terra },
  { slug: "cosmoshub", network: builtins.get(hubChain)! },
  {
    slug: "osmosis",
    network: {
      ...builtins.get(hubChain)!,
      name: "Osmosis",
      id: "osmosis-1",
      prefix: "osmo",
      validatorPrefix: "osmovaloper",
      denom: "uosmo",
      fees: ["uosmo"],
      stakeCurrency: osmoCoin,
      feeCurrencies: [osmoCoin],
    },
  },
]

export interface ChainFields {
  id: string
  name: string
  slug: string
  prefix: string
  coin: number
  symbol: string
  denom: string
  decimals: number
}

export function profile(f: ChainFields): Profile {
  balanceEndpoint(f.slug)
  if (defaults.some((p) => p.slug === f.slug || p.network.id === f.id))
    throw Error("Use the built-in chain for this ID or directory name.")
  const stakeCurrency = {
    coinDenom: f.symbol,
    coinMinimalDenom: f.denom,
    coinDecimals: f.decimals,
  }
  const network = suggestion(f.id, {
    chainId: f.id,
    chainName: f.name,
    stakeCurrency,
    feeCurrencies: [stakeCurrency],
    bip44: { coinType: f.coin },
    bech32Config: {
      bech32PrefixAccAddr: f.prefix,
      bech32PrefixValAddr: f.prefix + "valoper",
    },
  })
  return { slug: f.slug, network }
}

export function balanceAddress(account: Account, p: Profile) {
  if (p.slug === "pledge-2")
    return !account.custom && !account.hub ? account.address : undefined
  return chainAccount(account, p.network)?.address
}

export function formatAmount(amount: string, decimals: number) {
  if (
    !/^(0|[1-9][0-9]{0,77})$/.test(amount) ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 30
  )
    throw Error("Invalid balance.")
  if (!decimals) return amount
  const full = amount.padStart(decimals + 1, "0")
  return (full.slice(0, -decimals) + "." + full.slice(-decimals))
    .replace(/0+$/, "")
    .replace(/\.$/, "")
}

export function relayFailure(code: unknown) {
  switch (code) {
    case "limited":
      return new RpcReadError("RPC rate limit reached. Wait a minute before retrying.")
    case "busy":
      return new RpcReadError(
        "The RPC is temporarily unavailable. Try again shortly.",
        true,
      )
    case "timeout":
      return new RpcReadError("The RPC timed out. Check your connection and retry.")
    case "http":
      return new RpcReadError(
        "The RPC rejected the request. Check the directory name and endpoint.",
      )
    case "invalid":
      return new RpcReadError(
        "The RPC returned an unreadable response. Try again shortly.",
        true,
      )
    case "network":
      return new RpcReadError(
        "Could not reach the RPC. Check your connection and browser settings.",
        true,
      )
    default:
      return new RpcReadError(
        "The extension could not contact its background process. Reopen the wallet and retry.",
      )
  }
}

export async function spendable(
  p: Profile,
  address: string,
  signal: AbortSignal,
  relay: (path: string) => Promise<unknown>,
  watched: string[] = [],
) {
  if (watched.length > 16 || new Set([address, ...watched]).size !== watched.length + 1)
    throw Error("Invalid watch list.")
  // Directory requests can land on different nodes. Restart the complete read
  // at a newly checked head, never mix pages or move to another provider.
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      const result = await readBalances(p, address, signal, relay, watched)
      signal.throwIfAborted()
      return result
    } catch (e) {
      signal.throwIfAborted()
      const failure = e instanceof RpcReadError ? e : relayFailure("invalid")
      if (!failure.retryable || attempt >= 2) throw failure
      await new Promise<void>((resolve) =>
        setTimeout(resolve, attempt === 0 ? 350 : 1100),
      )
    }
  }
}

async function readBalances(
  p: Profile,
  address: string,
  signal: AbortSignal,
  relay: (path: string) => Promise<unknown>,
  watched: string[],
) {
  const { slug, network } = p
  const client = rpc({ id: network.id, rpc: balanceEndpoint(slug) }, signal, relay)
  const height = await client.head()
  if (slug === "pledge-2") {
    const anchor = (await relay("/block?height=" + registry.anchor)) as {
      block_id: { hash: string }
    }
    if (height < BigInt(registry.anchor) || anchor.block_id.hash !== registry.hash)
      throw new RpcReadError(
        "Unexpected Pledge rehearsal network. Check the Pledge-2 deployment.",
      )
  }
  const active = await readCoins(client, height, address)
  const holdings = [active]
  for (const other of watched) {
    signal.throwIfAborted()
    holdings.push(await readCoins(client, height, other))
  }
  // Bound the combined display just as strictly as an individual bank page.
  if (watched.length) {
    const totals = new Map<string, bigint>()
    for (const coins of holdings)
      for (const [denom, amount] of coins) {
        const total = (totals.get(denom) ?? 0n) + BigInt(amount)
        if (total >= 10n ** 78n || (totals.size >= 1000 && !totals.has(denom)))
          throw new RpcReadError(
            "This portfolio exceeds the display limit. No partial total is shown.",
          )
        totals.set(denom, total)
      }
  }
  return {
    height: String(height),
    coins: active,
    holdings,
    main: formatAmount(
      active.get(network.denom) ?? "0",
      network.stakeCurrency.coinDecimals,
    ),
  }
}

export function breakdown(
  holdings: Map<string, string>[],
  denom: string,
  decimals: number,
) {
  const amounts = holdings.map((coins) => BigInt(coins.get(denom) ?? "0"))
  const total = amounts.reduce((sum, value) => sum + value, 0n)
  return {
    total: formatAmount(String(total), decimals),
    rows: amounts.map((n) => ({
      amount: formatAmount(String(n), decimals),
      share: total
        ? formatAmount(String((n * 10000n + total / 2n) / total), 2) + "%"
        : "—",
    })),
  }
}

async function readCoins(
  client: ReturnType<typeof rpc>,
  height: bigint,
  address: string,
) {
  const coins = new Map<string, string>()
  let key: Uint8Array = new Uint8Array()
  // Fetch every page at one block. Never display partial data as a full balance.
  for (let page = 0; page < 10; page++) {
    const request = QuerySpendableBalancesRequest.encode({
      address,
      pagination: { key, offset: 0n, limit: 100n, countTotal: false, reverse: false },
    }).finish()
    const bytes = await client.transport.request(
      "cosmos.bank.v1beta1.Query",
      "SpendableBalances",
      request,
    )
    let response
    try {
      response = QuerySpendableBalancesResponse.decode(bytes)
      // Some RPCs return success with unrelated bytes, which protobuf may
      // silently skip. Require an actual bank page before displaying zero.
      if (!response.balances.length && !response.pagination) throw Error()
      if (response.balances.length > 100) throw Error()
    } catch {
      throw new RpcReadError(
        "The RPC returned an invalid balance page at block " +
          height +
          ". Try refreshing shortly.",
        true,
      )
    }
    for (const { denom, amount } of response.balances) {
      if (!/^[A-Za-z][A-Za-z0-9/:._-]{2,127}$/.test(denom) || coins.has(denom))
        throw Error("Unexpected denomination.")
      // Keep atomic units intact until display metadata has been resolved.
      coins.set(denom, formatAmount(amount, 0))
    }
    key = response.pagination?.nextKey ?? new Uint8Array()
    if (!key.length) return coins
    if (key.length > 1024) break
  }
  throw new RpcReadError(
    "The balance list exceeds the display limit. No partial total is shown.",
  )
}
