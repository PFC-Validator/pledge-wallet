import { chainId, rehearsalId } from "./networks.ts"

// Apply the same build policy in the launcher and the wallet. Use the sender
// metadata provided by Chrome, never an origin supplied in the request body.
export function senderOrigin(
  sender: chrome.runtime.MessageSender | undefined,
  extensionId: string,
  rehearsal = chainId === rehearsalId,
): string | undefined {
  if (
    !extensionId ||
    sender?.id !== extensionId ||
    sender.frameId !== 0 ||
    sender.tab?.id === undefined ||
    !Number.isInteger(sender.tab.id) ||
    sender.tab.id < 0 ||
    !sender.origin ||
    !sender.url
  )
    return

  let url: URL
  try {
    url = new URL(sender.url)
  } catch {
    return
  }
  if (url.origin !== sender.origin) return
  if (url.protocol === "https:") return url.origin
  if (
    rehearsal &&
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  )
    return url.origin
}
