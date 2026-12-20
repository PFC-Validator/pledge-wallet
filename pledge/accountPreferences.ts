import type { Account } from "./account.ts"
import {
  builtins,
  canRequestAccount,
  suggestion,
  suggestionInfo,
  type Network,
  type SiteNetwork,
} from "./networks.ts"

export type Mode = "session" | "cold" | "hot"
export type Permission = {
  origin: string
  chainId: string
  network?: Network
  readOnly?: true
}
export type Policy = { mode: Mode; remembered: Permission[] }
export const sessionOnly: Policy = { mode: "session", remembered: [] }
export const policyKey = (account: Account) =>
  "pledge-wallet.connections.v1." + account.address

export function sameSite(a: Permission, b: Permission) {
  return a.origin === b.origin && a.chainId === b.chainId
}

// Suggested networks are approved separately for each page. A chain ID
// alone cannot carry an old connection over to different network details.
export function remembers(policy: Policy, origin: string, network: SiteNetwork) {
  return (
    policy.mode === "hot" &&
    policy.remembered.some(
      (row) =>
        row.origin === origin &&
        row.chainId === network.id &&
        !!row.readOnly === !!network.readOnly &&
        (network.custom
          ? JSON.stringify(row.network) === JSON.stringify(network)
          : !row.network),
    )
  )
}
function validated(row: Permission): Permission {
  const { origin, chainId, network } = row
  if (
    typeof origin !== "string" ||
    !origin.startsWith("https://") ||
    new URL(origin).origin !== origin
  )
    throw Error()
  // A read-only approval must never become a signing grant, even if a
  // later build registers the same ID or the site suggests that network.
  if (row.readOnly !== undefined) {
    if (
      row.readOnly !== true ||
      network ||
      !canRequestAccount(origin, chainId) ||
      builtins.has(chainId)
    )
      throw Error()
    return { origin, chainId, readOnly: true }
  }
  if (network === undefined && builtins.has(chainId)) return { origin, chainId }
  if (
    !network ||
    !network.custom ||
    network.id !== chainId ||
    !Array.isArray(network.feeCurrencies)
  )
    throw Error()
  const checked = suggestion(chainId, suggestionInfo(network))
  if (JSON.stringify(checked) !== JSON.stringify(network)) throw Error()
  return { origin, chainId, network: checked }
}
export function policyFor(account: Account): Policy {
  try {
    const data = localStorage.getItem(policyKey(account))
    if (data === null) return { mode: "hot", remembered: [] }
    const { mode, remembered }: Policy = JSON.parse(data)
    if (mode === "cold" || mode === "session") return { mode, remembered: [] }
    if (mode === "hot" && Array.isArray(remembered) && remembered.length <= 64) {
      // Discard obsolete suggestions and read-only grants when a network
      // becomes built in. Never promote them to signing permissions.
      const rows = remembered
        .filter(
          (row) =>
            !(
              builtins.has(row.chainId) &&
              (row.readOnly === true || row.network?.custom === true)
            ),
        )
        .map(validated)
      if (
        !rows.some((row, i) => rows.slice(0, i).some((other) => sameSite(row, other)))
      )
        return { mode, remembered: rows }
    }
  } catch {
    /* Never restore grants from unreadable preferences. */
  }
  return sessionOnly
}

export function savePolicy(account: Account, policy: Policy) {
  // An explicit session-only choice must survive a restart too.
  localStorage.setItem(policyKey(account), JSON.stringify(policy))
}
