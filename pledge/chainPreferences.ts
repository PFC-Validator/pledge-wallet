import { useSyncExternalStore } from "react"
import { directoryRoutes, directorySlug } from "./chainDirectory.ts"
import { defaults, profile, type ChainFields, type Profile } from "./balances.ts"
import type { Network } from "./networks.ts"

export const chainStore = "pledge-wallet.balance-chains.v1"
export type Preferences = { enabled: string[]; custom: ChainFields[] }
function checked(p: Preferences) {
  if (!Array.isArray(p.custom) || p.custom.length > 16 || !Array.isArray(p.enabled))
    throw Error("Keep up to 16 custom chains.")
  const all = [...defaults, ...p.custom.map((c) => profile(c, true))]
  const names = new Set(all.map((c) => c.slug))
  if (
    names.size !== all.length ||
    new Set(all.map((c) => c.network.id)).size !== all.length ||
    p.enabled.some((s) => !all.some((p) => p.slug === s && !p.unlisted))
  )
    throw Error("Each chain needs a unique ID and directory name.")
  return { prefs: p, profiles: all }
}

const unavailable = { prefs: null, profiles: defaults }
function parse(raw: string | null) {
  try {
    const saved: Preferences =
      raw === null ? { enabled: [], custom: [] } : JSON.parse(raw)
    // A new built-in supersedes a custom entry. Only carry over balance
    // consent for the same directory route, chain and account parameters.
    saved.custom = saved.custom.filter((c) => {
      const existing = defaults.find((p) => p.slug === c.slug || p.network.id === c.id)
      if (!existing) return true
      const n = existing.network
      if (
        c.slug !== existing.slug ||
        c.id !== n.id ||
        c.prefix !== n.prefix ||
        c.coin !== n.coin ||
        c.denom !== n.denom ||
        c.decimals !== n.stakeCurrency.coinDecimals
      )
        saved.enabled = saved.enabled.filter((slug) => slug !== c.slug)
      return false
    })
    return checked(saved)
  } catch {
    return unavailable
  }
}

let last: string | null | undefined
let cached: { prefs: Preferences | null; profiles: Profile[] } = unavailable
export function chains() {
  try {
    const raw = localStorage.getItem(chainStore)
    if (last !== raw) {
      cached = parse(raw)
      last = raw
    }
    return cached
  } catch {
    return unavailable
  }
}

// Native storage events reach other windows only.
const listeners = new Set<() => void>()
function subscribe(sync: () => void) {
  const changed = (e: StorageEvent) => {
    if (!e.key || e.key === chainStore) sync()
  }
  listeners.add(sync)
  window.addEventListener("storage", changed)
  return () => {
    listeners.delete(sync)
    window.removeEventListener("storage", changed)
  }
}
export function useChains() {
  return useSyncExternalStore(subscribe, chains)
}
export function saveChains(prefs: Preferences) {
  const snapshot = checked(prefs)
  localStorage.setItem(chainStore, JSON.stringify(prefs))
  for (const sync of listeners) sync()
  return snapshot.profiles
}

// Reconcile a single directory snapshot against the profiles present at unlock.
// An edit during the lookup wins. Never transfer an opt-in to a different RPC.
export async function repairSavedRoutes() {
  const before = chains().prefs
  if (!before?.custom.length) return
  const routes = await directoryRoutes()
  const { prefs, profiles } = chains()
  if (!prefs) return
  const changes = new Map<string, string>()
  for (const c of prefs.custom) {
    const slug = routes.get(c.id)
    if (
      slug &&
      slug !== c.slug &&
      before.custom.some((old) => old.id === c.id && old.slug === c.slug)
    )
      changes.set(c.id, slug)
  }
  // Allow swaps, but keep names held by unmatched or concurrently edited chains.
  let size
  do {
    size = changes.size
    for (const [id, slug] of changes)
      if (profiles.some((p) => p.slug === slug && !changes.has(p.network.id)))
        changes.delete(id)
  } while (size !== changes.size)
  if (!changes.size) return
  const renamed = new Map<string, string>()
  for (const p of profiles) {
    const slug = changes.get(p.network.id)
    if (slug) renamed.set(p.slug, slug)
  }
  const custom = prefs.custom.map((c) => ({ ...c, slug: changes.get(c.id) ?? c.slug }))
  saveChains({ custom, enabled: prefs.enabled.filter((s) => !renamed.has(s)) })
  return renamed
}

export async function suggestedRoute(id: string) {
  const existing = chains().profiles.find((p) => p.network.id === id)
  return existing && !existing.unlisted ? existing.slug : directorySlug(id)
}

export function saveSuggestedChain(network: Network, route: string) {
  const { prefs, profiles } = chains()
  if (!prefs) throw Error("Cannot read saved chains. Check Manage chains.")
  const existing = profiles.find((p) => p.network.id === network.id)
  const slug = profiles.some((p) => p.slug === route) ? "" : route
  if (existing) {
    if (existing.unlisted && slug) {
      const custom = prefs.custom.map((c) => (c.id === network.id ? { ...c, slug } : c))
      saveChains({ ...prefs, custom })
    }
    return
  }
  const { id, name, prefix, coin, denom, stakeCurrency } = network
  const entry = {
    id,
    name,
    prefix,
    coin,
    denom,
    slug,
    symbol: stakeCurrency.coinDenom,
    decimals: stakeCurrency.coinDecimals,
  }
  saveChains({ ...prefs, custom: [...prefs.custom, entry] })
}
