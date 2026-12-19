import { parsePage, type Session } from "./publicRegistry.ts"
import { builtinDecimals, denoms } from "./bankAssets.ts"
import { logos } from "./bankLogos.ts"
import type { Profile } from "./balances.ts"
import { thumbnail, type Token } from "./tokenStore.ts"

type Listing = ReturnType<typeof parsePage>["rows"][number] & Pick<Token, "pixels">
export type Directory = Map<string, Listing>

// Read complete public pages at the same pinned height as the wallet menu.
// No address, private label or list of the user's denoms goes into these queries.
export async function bankDirectory(
  session: Pick<Session, "query">,
  chain: string,
  signal: AbortSignal,
) {
  const result: Directory = new Map()
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < 12; page++) {
    signal.throwIfAborted()
    const response = await session.query({
      listings: {
        chain_name: chain,
        kind: "asset",
        limit: 30,
        trust_all: false,
        start_after: cursor,
      },
    })
    signal.throwIfAborted()
    const { rows, next } = parsePage(response, chain, false, 30)
    for (const row of rows) {
      if (result.has(row.denom)) throw Error("Duplicate verified asset.")
      if (row.inlineIcon) {
        const file = new File([row.inlineIcon], "xluna.png", { type: "image/png" })
        const pixels = await thumbnail(file).catch(() => undefined)
        signal.throwIfAborted()
        result.set(row.denom, { ...row, pixels })
      } else result.set(row.denom, row)
    }
    if (!next) return result
    if (cursors.has(next)) throw Error("Repeated page.")
    cursors.add(next)
    cursor = next
  }
  throw Error("Too many registry pages.")
}

const bundled = {
  LUNA: ["Luna", "terra2/images/luna.png"],
  "USDC.inj": ["USDC via Injective", "_non-cosmos/ethereum/images/usdc.png"],
  WBTC: ["Wrapped Bitcoin via Axelar", ""],
  "USDC.n": ["USDC", "_non-cosmos/ethereum/images/usdc.png"],
  ASTRO: ["Astroport", "neutron/images/astro.png"],
  stLUNA: ["Stride Staked Luna", "stride/images/stluna.png"],
} as const
const prefix = "https://raw.githubusercontent.com/cosmos/chain-registry/master/"

export function bankMetadata(
  chain: Profile,
  denom: string,
  local: Token[],
  directory?: Directory,
) {
  const { slug, network: n } = chain
  const token = local.find((t) => t.chain === n.id && t.denom === denom)
  const approved = directory?.get(denom)
  if (slug === "pledge-2" && denom === "uxluna" && !token && !approved)
    return {
      symbol: "xLUNA",
      name: "Liquid staked LUNA",
      decimals: 6,
      icon: -1,
      xluna: true,
      pixels: undefined,
      source: "Built-in",
    }
  const native = denom === n.denom
  const known =
    slug === "pledge-2" || slug === "terra2"
      ? (Object.keys(denoms) as (keyof typeof denoms)[]).find(
          (k) => denoms[k] === denom,
        )
      : undefined
  const symbol =
    token?.symbol ??
    approved?.symbol ??
    known ??
    (native ? n.stakeCurrency.coinDenom : undefined)
  if (!symbol) return
  const decimals =
    token?.decimals ??
    approved?.decimals ??
    (known ? builtinDecimals(denom) : n.stakeCurrency.coinDecimals)
  const name = token?.name ?? approved?.name ?? (known ? bundled[known][0] : symbol)
  // Match submitted files by digest. Directory imports have only a canonical
  // PNG reference, resolved against the static, commit-pinned thumbnail set.
  const path = approved?.png?.startsWith(prefix)
    ? approved.png.slice(prefix.length)
    : known
      ? bundled[known][1]
      : undefined
  const icon = logos.findIndex(([url, digest]) =>
    approved?.image ? digest === approved.image.sha256 : url === path,
  )
  return {
    symbol,
    name,
    decimals,
    icon,
    pixels: token?.pixels ?? approved?.pixels,
    source: token ? "Local" : approved ? "Registry" : "Built-in",
  }
}
