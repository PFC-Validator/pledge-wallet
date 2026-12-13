type Port = chrome.runtime.Port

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
  grants: Map<Port, Set<string>>,
  pending?: { decide: (accept: boolean) => void },
) {
  // Remove every grant before delivering any rejection or change notification.
  const ports = [...grants.keys()]
  grants.clear()
  pending?.decide(false)
  for (const port of ports) postToPort(port, { changed: true })
}
