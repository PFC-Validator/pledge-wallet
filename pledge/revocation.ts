type Port = chrome.runtime.Port
export type Grants = Map<Port, Map<string, "read" | "review">>

// Chrome may have closed the port before it delivers onDisconnect.
export function postToPort(port: Port, message: unknown) {
  try {
    port.postMessage(message)
    return true
  } catch {
    return false
  }
}

export function revokeAll(
  grants: Grants,
  pending?: { decide: (accept: boolean) => void },
) {
  // Remove every grant before delivering any rejection or change notification.
  const ports = [...grants.keys()]
  grants.clear()
  pending?.decide(false)
  for (const port of ports) postToPort(port, { changed: true })
}

export type SiteGrant = {
  origin: string
  chainId: string
  pages: number
  readOnly?: true
}

export function listGrants(grants: Grants) {
  const entries = new Map<string, SiteGrant>()
  for (const [port, ids] of grants) {
    const origin = port.sender!.origin!
    for (const [chainId, access] of ids) {
      const key = origin + " " + chainId
      const grant = entries.get(key)
      if (grant) {
        grant.pages++
        if (access === "review") delete grant.readOnly
      } else
        entries.set(key, {
          origin,
          chainId,
          pages: 1,
          ...(access === "read" ? { readOnly: true } : {}),
        })
    }
  }
  return [...entries.values()]
}

// One row represents all open pages on this origin with this chain grant.
export function revokeSite(
  grants: Grants,
  { origin, chainId }: Pick<SiteGrant, "origin" | "chainId">,
  pending?: { origin: string; chainId: string; decide: (accept: boolean) => void },
) {
  const removed: Port[] = []
  for (const [port, ids] of grants) {
    if (port.sender?.origin !== origin || !ids.delete(chainId)) continue
    if (!ids.size) grants.delete(port)
    removed.push(port)
  }
  if (pending?.origin === origin && pending.chainId === chainId) pending.decide(false)
  for (const port of removed) postToPort(port, { changed: true })
}
