import { profile, type ChainFields } from "./balances.ts"

// Use only display fields for supported public RPC routes. Directory metadata
// never chooses an endpoint, key, signing algorithm or provider permission.
export function directoryProfiles(rows: unknown) {
  if (!Array.isArray(rows) || rows.length > 2000)
    throw Error("Unexpected Cosmos Directory response.")
  const options: ChainFields[] = []
  const seen = new Set<string>()
  for (const r of rows) {
    if (
      !r ||
      r.status !== "live" ||
      r.network_type !== "mainnet" ||
      r.proxy_status?.rpc !== true ||
      r.evm ||
      r.evm_chain_id ||
      r.slip44 === 60
    )
      continue
    const f: ChainFields = {
      name: r.pretty_name ?? r.chain_name,
      id: r.chain_id,
      slug: r.chain_name,
      prefix: r.bech32_prefix,
      coin: r.slip44,
      denom: r.denom,
      symbol: r.symbol,
      decimals: r.decimals,
    }
    try {
      profile(f)
    } catch {
      continue
    }
    if (seen.has(f.id) || seen.has(f.slug)) continue
    seen.add(f.id)
    seen.add(f.slug)
    options.push(f)
  }
  return options.sort((a, b) => a.name.localeCompare(b.name))
}
