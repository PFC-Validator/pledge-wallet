import { contactsFor } from "./savedAddresses.ts"
import { builtinDecimals, denoms } from "./bankAssets.ts"
import { router } from "./siteSwap.ts"
export { router }
import { QueryClientImpl as Auth } from "cosmjs-types/cosmos/auth/v1beta1/query"
import { QueryClientImpl as Bank } from "cosmjs-types/cosmos/bank/v1beta1/query"
import type { Account } from "./account.ts"
import { contractTx, submitTx } from "./contractTx.ts"
import { bankDirectory, type Directory } from "./bankMetadata.ts"
import { chains, openRegistry, type Chain } from "./publicRegistry.ts"
import { registryFor } from "./registry-pin.ts"
import { rpc, RpcReadError } from "./registry-rpc.ts"
import { reviewRemaining, reviewLifetime } from "./reviewTime.ts"

// Router 2.0 and its factory at the same addresses on phoenix-1 and Pledge-2.
// No remote metadata, dApp or imported token can supply a route or a recipient.
const factory = "terra14x9fr055x5hvr48hzy2t4q7kvjvfttsvxusa4xsdcy702mnzsvuqprer8r"
const routerHash = "085456994918f9ca688e00955974869578c97b9e4f7b0f4d0287e30062d74e75"
// Astroport moved the Terra factory from 1.8.0 to 1.11.0 at block 24345228. The checksum
// matches its v5.21.1 release. Pledge-2 still runs the earlier code.
export const factoryCode = {
  terra2: ["4137", "70c117e7a27b62410ced74723d1bd484d651063afe37ac3c84c34eae48b614dd"],
  "pledge-2": [
    "3108",
    "363b4859ac08d9acbf2387b864cf74d3f7954ac34b52acae9d9d71c6fdde1dd1",
  ],
} as const
export type Asset = { denom: string; symbol: string; decimals: number }
type Market = {
  chain: Chain
  assets: Map<string, Asset>
  pairs: Map<string, Set<string>>
  height: bigint
  hasRegistry: boolean
  featured: Pair[]
  deprecated: Set<string>
}
const max = (1n << 128n) - 1n
export class SwapError extends Error {}
export function units(value: string, decimals = 6) {
  if (
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 30 ||
    typeof value !== "string" ||
    !/^(0|[1-9]\d{0,38})(\.\d{1,30})?$/.test(value)
  )
    throw new SwapError("Enter a positive decimal amount.")
  const [whole, part = ""] = value.split(".")
  if (part.length > decimals)
    throw new SwapError("Use at most " + decimals + " decimal places.")
  const n = BigInt(whole + part.padEnd(decimals, "0"))
  if (n <= 0n || n > max)
    throw new SwapError("Enter a positive amount within the token limit.")
  return n
}
function positive(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[1-9]\d{0,38}$/.test(value) ||
    BigInt(value) > max
  )
    throw new SwapError("Invalid or zero output. Try a different amount.")
  return BigInt(value)
}
// Astroport enumerates all pools, including CW20s. This signer sends bank
// coins only. A label alone can never create a market or pick a contract.
export async function readMarket(
  chain: Chain,
  height: bigint,
  query: (query: object) => Promise<string>,
  directory: Directory,
  signal: AbortSignal,
  progress?: (n: number) => void,
) {
  const snapshot = await scanPools(chain, height, query, signal, progress)
  return marketFor(snapshot, directory)
}

type Pools = {
  chain: Chain
  factory: string
  height: string
  at: number
  edges: [string, string][]
}
const week = 7 * 24 * 60 * 60 * 1000
const poolKey = (chain: Chain) => "pledge-wallet.astroport-pools.v1." + chain
const memory = new Map<Chain, Pools>()
const validDenom = (s: unknown): s is string =>
  typeof s === "string" && /^[A-Za-z][a-zA-Z0-9/:._-]{2,127}$/.test(s)
export function savedPools(chain: Chain, now = Date.now()) {
  try {
    const raw = localStorage.getItem(poolKey(chain))
    if (!raw || raw.length > 1024 * 1024) return
    const s: Pools = JSON.parse(raw)
    if (
      s.chain !== chain ||
      s.factory !== factory ||
      !Number.isSafeInteger(s.at) ||
      s.at > now ||
      now - s.at >= week ||
      typeof s.height !== "string" ||
      !/^[1-9]\d{0,19}$/.test(s.height) ||
      !Array.isArray(s.edges) ||
      !s.edges.length ||
      s.edges.length > 3000 ||
      !s.edges.every(
        (e) =>
          Array.isArray(e) && e.length === 2 && e[0] !== e[1] && e.every(validDenom),
      )
    )
      return
    return s
  } catch {
    return
  }
}
type Pair = [string, string]
const defaultPools: Pair[] = [
  [denoms.LUNA, denoms["USDC.inj"]],
  [denoms.LUNA, denoms.WBTC],
]
const pairKey = (a: string, b: string) => (a < b ? a + "|" + b : b + "|" + a)
function validPairs(value: unknown, limit: number): value is Pair[] {
  return (
    Array.isArray(value) &&
    value.length <= limit &&
    value.every(
      (p) => Array.isArray(p) && p.length === 2 && p[0] !== p[1] && p.every(validDenom),
    )
  )
}
function curate(directory: Directory, pairs: Market["pairs"]) {
  const luna = directory.get(denoms.LUNA)
  const policy = luna?.verified ? luna.poolPolicy : undefined
  const valid =
    policy &&
    typeof policy === "object" &&
    "featured" in policy &&
    "deprecated" in policy &&
    validPairs(policy.featured, 8) &&
    validPairs(policy.deprecated, 64)
      ? { featured: policy.featured, deprecated: policy.deprecated }
      : { featured: defaultPools, deprecated: [] }
  const deprecated = new Set(valid.deprecated.map(([a, b]) => pairKey(a, b)))
  const seen = new Set<string>()
  const featured = valid.featured.filter(([a, b]) => {
    const key = pairKey(a, b)
    if (!pairs.get(a)?.has(b) || isDeprecated({ deprecated }, a, b) || seen.has(key))
      return false
    seen.add(key)
    return true
  })
  return { featured, deprecated }
}
export function isDeprecated(m: Pick<Market, "deprecated">, a: string, b: string) {
  return (
    a === denoms["USDC.n"] || b === denoms["USDC.n"] || m.deprecated.has(pairKey(a, b))
  )
}
export function defaultTarget(m: Market, from: string) {
  for (const [a, b] of m.featured) {
    if (from === a) return b
    if (from === b) return a
  }
  const active = [...(m.pairs.get(from) ?? [])].filter(
    (to) => !isDeprecated(m, from, to),
  )
  return active.includes(denoms.LUNA) ? denoms.LUNA : (active[0] ?? "")
}
export function defaultPair(m: Market): Pair {
  if (m.featured.length) return m.featured[0]
  const sources = [...m.assets.keys()]
  if (m.assets.has(denoms.LUNA)) sources.unshift(denoms.LUNA)
  for (const from of sources) {
    const to = defaultTarget(m, from)
    if (to) return [from, to]
  }
  return [sources.find((a) => a !== denoms["USDC.n"])!, ""]
}

// Only public denom pairs survive a restart. Rejoin fresh approved metadata
// before offering them. Neither amounts nor quotes are cached here.
function marketFor(snapshot: Pools, directory: Directory) {
  const known = new Map<string, Asset>()
  for (const [denom, t] of directory)
    known.set(denom, { denom, symbol: t.symbol, decimals: t.decimals })
  for (const [symbol, denom] of Object.entries(denoms))
    known.set(denom, { denom, symbol, decimals: builtinDecimals(denom) })
  const pairs = new Map<string, Set<string>>()

  function connect(a: string, b: string) {
    if (!pairs.has(a)) pairs.set(a, new Set())
    pairs.get(a)!.add(b)
  }

  for (const [a, b] of snapshot.edges) {
    if (!known.has(a) || !known.has(b)) continue
    connect(a, b)
    connect(b, a)
  }
  if (!pairs.size) throw new SwapError("No supported bank token pairs found.")
  const assets = new Map(
    [...known]
      .filter(([k]) => pairs.has(k))
      .sort((a, b) => a[1].symbol.localeCompare(b[1].symbol)),
  )

  return {
    chain: snapshot.chain,
    height: BigInt(snapshot.height),
    assets,
    pairs,
    ...curate(directory, pairs),
    hasRegistry: directory.size > 0,
    updated: snapshot.at,
  }
}
async function scanPools(
  chain: Chain,
  height: bigint,
  query: (q: object) => Promise<string>,
  signal: AbortSignal,
  progress?: (n: number) => void,
) {
  const cursors = new Set<string>()
  const edges: [string, string][] = []
  let count = 0
  let start_after: unknown
  for (let page = 0; page < 100; page++) {
    signal.throwIfAborted()
    // Some nodes return unreadable data with a success code. Use the same
    // block and cursor on retry and keep incomplete pages out of the cache.
    const rows = await retryRead(signal, async (attempt) => {
      const limit = [30, 20, 10][attempt]
      const result = JSON.parse(await query({ pairs: { limit, start_after } })).pairs
      if (!Array.isArray(result) || result.length > limit)
        throw Error("Invalid pair page")
      if (result.length) {
        const next = result.at(-1)?.asset_infos
        const key = JSON.stringify(next)
        if (!Array.isArray(next) || key.length > 2048 || cursors.has(key))
          throw Error("Invalid factory cursor")
        cursors.add(key)
      }
      return result
    })
    signal.throwIfAborted()
    count += rows.length
    progress?.(count)
    if (!rows.length) {
      return { chain, height: String(height), factory, edges, at: Date.now() }
    }
    for (const row of rows) {
      const info = row?.asset_infos
      if (!Array.isArray(info) || info.length !== 2) continue
      const a = info[0]?.native_token?.denom,
        b = info[1]?.native_token?.denom
      if (a !== b && validDenom(a) && validDenom(b)) edges.push([a, b])
    }
    start_after = rows.at(-1)?.asset_infos
  }
  throw Error("Too many factory pages")
}
export async function discover(
  chain: Chain,
  signal: AbortSignal,
  refresh = false,
  progress?: (n: number) => void,
) {
  const fallback = memory.get(chain)
  const saved =
    fallback && fallback.at <= Date.now() && Date.now() - fallback.at < week
      ? fallback
      : savedPools(chain)
  const directory = openRegistry(signal, chain)
    .then(async (s) => {
      if (!(await s.directory(chain, chains[chain].id)))
        throw Error("Missing directory")
      return bankDirectory(s, chain, signal)
    })
    .catch(() => new Map())
  if (!refresh && saved) {
    const labels = await directory
    signal.throwIfAborted()
    try {
      return marketFor(saved, labels)
    } catch {
      /* Retry an unusable snapshot against the current factory. */
    }
  }
  try {
    const { client, height } = await retryRead(signal, () => exchange(chain, signal))
    const snapshot = await scanPools(
      chain,
      height,
      (q) => client.smartText(factory, q),
      signal,
      progress,
    )
    const market = marketFor(snapshot, await directory)
    signal.throwIfAborted()
    try {
      localStorage.setItem(poolKey(chain), JSON.stringify(snapshot))
      memory.delete(chain)
    } catch {
      memory.set(chain, snapshot)
    }
    return market
  } catch (e) {
    signal.throwIfAborted()
    if (refresh && saved && Date.now() - saved.at < week)
      return { ...marketFor(saved, await directory), refreshFailed: true }
    throw e
  }
}
export function routes(m: Market, from: string) {
  const neighbors = m.pairs.get(from)
  const available = new Map<string, string[]>()
  if (!neighbors) return available
  for (const to of neighbors) available.set(to, [from, to])
  for (const via of [denoms.LUNA, ...neighbors]) {
    if (!neighbors.has(via) || isDeprecated(m, from, via)) continue
    for (const to of m.pairs.get(via) ?? [])
      if (to !== from && !available.has(to) && !isDeprecated(m, via, to))
        available.set(to, [from, via, to])
  }
  return available
}
export function route(m: Market, from: string, to: string) {
  const ids = routes(m, from).get(to)
  if (!ids) throw new SwapError("No supported Astroport route for this pair.")
  const path = ids.map((id) => m.assets.get(id)!)
  const native = (asset: Asset) => ({ native_token: { denom: asset.denom } })
  return {
    path,
    operations: path.slice(1).map((token, i) => ({
      astro_swap: {
        offer_asset_info: native(path[i]),
        ask_asset_info: native(token),
      },
    })),
  }
}
export function minimum(output: bigint, bps: number) {
  if (![10, 50, 100].includes(bps) || output < 1n || output > max)
    throw new SwapError("Invalid quote.")
  // Round up so a one-unit output can never turn into a zero minimum.
  return (output * BigInt(10000 - bps) + 9999n) / 10000n
}
export function unavailable(chain: Chain, account: Account) {
  if (
    account.hub ||
    account.custom ||
    !account.address.startsWith("terra1") ||
    (chain === "terra2" && account.algo !== "secp256k1")
  )
    return chain === "terra2"
      ? "Select a secp256k1 Terra account to swap."
      : "Select a Pledge account to swap."
}
export async function exchange(chain: Chain, signal: AbortSignal) {
  const network = chains[chain]
  async function request(path: string, tx?: string) {
    signal.throwIfAborted()
    const reply = await chrome.runtime.sendMessage({
      kind: "swap",
      slug: chain,
      path,
      tx,
    })
    if (!reply?.result) throw Error("RPC request failed.")
    return reply.result
  }
  const client = rpc(registryFor(chain), signal, request)
  const height = await client.head()
  if (height >= (1n << 64n) - 15n) throw Error("Bad height.")
  await client.verifyCode(router, "4035", routerHash)
  const [code, checksum] = factoryCode[chain]
  const [config] = await Promise.all([
    client.smartText(router, { config: {} }),
    client.verifyCode(factory, code, checksum),
  ])
  if (JSON.parse(config).astroport_factory !== factory)
    throw new SwapError("Unexpected Astroport factory. Cannot quote this route.")
  return { client, network, request, height }
}
export async function quoteSwap(
  market: Market,
  source: string,
  target: string,
  input: string,
  bps: number,
  signal: AbortSignal,
) {
  if (!Object.hasOwn(chains, market.chain)) throw new SwapError("Unsupported network.")
  return retryRead(signal, () => readQuote(market, source, target, input, bps, signal))
}

// For public reads only. Never repeat a signing or submission request.
export async function retryRead<T>(
  signal: AbortSignal,
  read: (attempt: number) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      return await read(attempt)
    } catch (e) {
      signal.throwIfAborted()
      if (
        attempt >= 2 ||
        e instanceof SwapError ||
        (e instanceof RpcReadError && !e.retryable)
      )
        throw e
      await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 400 : 1100))
    }
  }
}
async function readQuote(
  market: Market,
  source: string,
  target: string,
  input: string,
  bps: number,
  signal: AbortSignal,
) {
  const chain = market.chain
  const { operations, path } = route(market, source, target)
  const from = path[0],
    to = path.at(-1)!
  const offer = units(input, from.decimals)
  const until = reviewRemaining()
  const remaining = () =>
    Math.min(until() - (reviewLifetime - 60000), signal.aborted ? 0 : 60000)
  const { client, network, request, height } = await exchange(chain, signal)
  const output = positive(
    JSON.parse(
      await client.smartText(router, {
        simulate_swap_operations: { offer_amount: String(offer), operations },
      }),
    ).amount,
  )
  const min = minimum(output, bps)
  const gas = operations.length === 1 ? 1500000n : 2500000n
  const fee = gas / 40n
  const timeoutHeight = height + 15n
  function fresh() {
    if (remaining() <= 0) throw new SwapError("This quote expired. Get a fresh quote.")
  }
  fresh()
  async function review(account: Account, recipient = account.address) {
    fresh()
    const error = unavailable(chain, account)
    if (error) throw new SwapError(error)
    const address = account.address
    function checkRecipient() {
      if (
        recipient !== address &&
        !contactsFor(account).some(
          (c) => c.slug === chain && c.receive && c.address === recipient,
        )
      )
        throw new SwapError(
          "Destination unavailable. Reopen Swap and choose a saved address on this network.",
        )
    }
    checkRecipient()
    const bank = new Bank(client.transport)
    async function check(token: Asset, needed: bigint) {
      const denom = token.denom
      const { balance } = await bank.SpendableBalanceByDenom({ address, denom })
      if (balance && balance.denom !== denom) throw Error("Unexpected token.")
      if (!balance || balance.amount === "0" || positive(balance.amount) < needed)
        throw new SwapError(
          "Insufficient spendable " +
            token.symbol +
            (denom === denoms.LUNA ? " including the network fee." : "."),
        )
    }
    await Promise.all(
      source === denoms.LUNA
        ? [check(from, offer + fee)]
        : [
            check(from, offer),
            check({ denom: denoms.LUNA, symbol: "LUNA", decimals: 6 }, fee),
          ],
    )
    const { info } = await new Auth(client.transport).AccountInfo({ address })
    if (!info || info.address !== address) throw Error("Invalid account.")
    fresh()
    const prepared = contractTx(account, {
      chainId: network.id,
      info,
      timeoutHeight,
      contract: router,
      gas,
      fee: String(fee),
      remaining,
      message: {
        execute_swap_operations: {
          operations,
          minimum_receive: String(min),
          to: recipient,
        },
      },
      funds: [{ denom: from.denom, amount: String(offer) }],
    })
    return {
      address,
      recipient,
      sequence: prepared.sequence,
      accountNumber: prepared.accountNumber,
      submit() {
        fresh()
        checkRecipient()
        const signed = prepared.sign()
        return {
          hash: signed.hash,
          confirmation: submitTx(signed, signal, request, network.name),
        }
      },
    }
  }
  return {
    chain,
    from,
    to,
    path,
    offer,
    output,
    min,
    bps,
    gas,
    fee,
    height,
    timeoutHeight,
    remaining,
    review,
  }
}
export type Quote = Awaited<ReturnType<typeof quoteSwap>>
