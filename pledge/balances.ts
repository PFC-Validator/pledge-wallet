import {
  QuerySpendableBalancesRequest,
  QuerySpendableBalancesResponse,
} from "cosmjs-types/cosmos/bank/v1beta1/query"
import { chainAccount } from "./chainAccount.ts"
import { builtins, terraChain, hubChain, suggestion, type Network } from "./networks.ts"
import type { Account } from "./account.ts"
import { registry } from "./registry-pin.ts"
import { rpc } from "./registry-rpc.ts"
import { balanceEndpoint } from "./balance-route.ts"

export interface Profile {
  slug: string
  network: Network
}
const terra = builtins.get(terraChain)!
export const defaults: Profile[] = [
  { slug: "pledge-2", network: { ...terra, id: registry.id, name: "Pledge-2" } },
  { slug: "terra2", network: terra },
  { slug: "cosmoshub", network: builtins.get(hubChain)! },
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

export async function spendable(
  p: Profile,
  address: string,
  signal: AbortSignal,
  relay: (path: string) => Promise<unknown>,
) {
  const { slug, network } = p
  const client = rpc({ id: network.id, rpc: balanceEndpoint(slug) }, signal, relay)
  const height = await client.head()
  if (slug === "pledge-2") {
    const anchor = (await relay("/block?height=" + registry.anchor)) as {
      block_id: { hash: string }
    }
    if (height < BigInt(registry.anchor) || anchor.block_id.hash !== registry.hash)
      throw Error("Unexpected Pledge rehearsal network.")
  }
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
    const response = QuerySpendableBalancesResponse.decode(bytes)
    if (response.balances.length > 100) throw Error("Unexpected balance page.")
    for (const { denom, amount } of response.balances) {
      if (!/^[A-Za-z][A-Za-z0-9/:._-]{2,127}$/.test(denom) || coins.has(denom))
        throw Error("Unexpected denomination.")
      coins.set(
        denom,
        formatAmount(
          amount,
          denom === network.denom ? network.stakeCurrency.coinDecimals : 0,
        ),
      )
    }
    key = response.pagination?.nextKey ?? new Uint8Array()
    if (!key.length)
      return { height: String(height), coins, main: coins.get(network.denom) ?? "0" }
    if (key.length > 1024) break
  }
  throw Error("Too many balances to display.")
}
