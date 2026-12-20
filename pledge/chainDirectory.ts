import { profile, type ChainFields } from "./balances.ts"

// Use only display fields for supported public RPC routes. Directory metadata
// never chooses an endpoint, key, signing algorithm or provider permission.
function candidates(rows: unknown) {
  if (!Array.isArray(rows) || rows.length > 2000)
    throw Error("Unexpected Cosmos Directory response.")
  const options: ChainFields[] = []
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
    options.push(f)
  }
  return options
}

async function directoryRows() {
  const response = await chrome.runtime.sendMessage({ kind: "directory" })
  return response?.result
}

export async function loadDirectory() {
  return directoryProfiles(await directoryRows())
}

// Only use a unique, supported route. A site cannot supply an RPC URL.
export async function directoryRoutes() {
  const routes = new Map<string, string>()
  const owners = new Map<string, string>()
  for (const { id, slug } of candidates(await directoryRows())) {
    routes.set(id, routes.has(id) && routes.get(id) !== slug ? "" : slug)
    owners.set(slug, owners.has(slug) && owners.get(slug) !== id ? "" : id)
  }
  for (const [id, slug] of routes)
    if (!slug || owners.get(slug) !== id) routes.delete(id)
  return routes
}

export async function directorySlug(id: string) {
  try {
    return (await directoryRoutes()).get(id) ?? ""
  } catch {
    return ""
  }
}

export function directoryProfiles(rows: unknown) {
  const options: ChainFields[] = []
  const seen = new Set<string>()
  for (const f of candidates(rows)) {
    if (seen.has(f.id) || seen.has(f.slug)) continue
    seen.add(f.id)
    seen.add(f.slug)
    options.push(f)
  }
  return options.sort((a, b) => a.name.localeCompare(b.name))
}
