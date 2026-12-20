import {
  skipRelay,
  bridgeRead,
  directory,
  terraGovernance,
  voteRelay,
  voteHistory,
  relay,
  balances,
  relayReason,
  swapRelay,
  portfolioRelay,
  sendRelay,
} from "../registry-relay.ts"
import { fetchArtwork } from "../portfolio/artwork.ts"
import { senderOrigin } from "../sender.ts"

// Keep the signer alive in a small independent window when focus moves back to a dApp.
let opening
function ensureWallet() {
  if (!opening)
    opening = findOrCreateWallet().finally(() => {
      opening = undefined
    })
  return opening
}

// Share startup with site requests, but keep focus tied to the user's action.
async function openWallet() {
  const wallet = await ensureWallet()
  if (wallet.created) return
  await chrome.tabs.update(wallet.tabId, { active: true })
  await chrome.windows.update(wallet.windowId, { focused: true })
}

async function findOrCreateWallet() {
  const url = chrome.runtime.getURL("wallet.html")
  const [wallet] = await chrome.runtime.getContexts({
    contextTypes: ["TAB"],
    documentUrls: [url],
  })
  if (wallet) return wallet
  const owner = await chrome.windows
    .getLastFocused({ windowTypes: ["normal"] })
    .catch(() => null)
  const width = 416
  const win = await chrome.windows
    .create({
      type: "popup",
      url,
      width,
      height: Math.min(780, owner?.height || 780),
      focused: true,
      ...(owner && {
        left: Math.max(0, owner.left + owner.width - width - 12),
        top: owner.top + 12,
      }),
    })
    .catch(() =>
      chrome.windows.create({ type: "popup", url, width, height: 720, focused: true }),
    )
  return { tabId: win.tabs[0].id, created: true }
}

chrome.action.onClicked.addListener(openWallet)
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") return openWallet()
})
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    (message?.kind === "skip" ||
      message?.kind === "bridge-rpc" ||
      message?.kind === "directory" ||
      message?.kind === "terra-governance" ||
      message?.kind === "vote" ||
      message?.kind === "vote-history" ||
      message?.kind === "registry" ||
      message?.kind === "balances" ||
      message?.kind === "portfolio" ||
      message?.kind === "nft-art" ||
      message?.kind === "send" ||
      message?.kind === "swap") &&
    sender.id === chrome.runtime.id &&
    sender.frameId === 0 &&
    sender.url === chrome.runtime.getURL("wallet.html")
  ) {
    const response =
      message.kind === "skip"
        ? skipRelay(message.path, message.data)
        : message.kind === "bridge-rpc"
          ? bridgeRead(message.slug, message.path)
          : message.kind === "directory"
            ? directory()
            : message.kind === "terra-governance"
              ? terraGovernance(message.path)
              : message.kind === "vote"
                ? voteRelay(message.slug, message.path, message.tx)
                : message.kind === "vote-history"
                  ? voteHistory(message.slug, message.proposal, message.voter)
                  : message.kind === "balances"
                    ? balances(message.slug, message.path)
                    : message.kind === "swap"
                      ? swapRelay(message.slug, message.path, message.tx)
                      : message.kind === "send"
                        ? sendRelay(message.slug, message.path, message.tx)
                        : message.kind === "portfolio"
                          ? portfolioRelay(message.slug, message.path)
                          : message.kind === "nft-art"
                            ? fetchArtwork(message.reference)
                            : relay(message.path, message.tx, message.slug)
    response.then(
      (result) => reply({ result }),
      (e) =>
        reply({
          error:
            message.kind === "balances" || message.kind === "skip"
              ? relayReason(e)
              : true,
        }),
    )
    return true
  }
  if (message !== "open-pledge" || !senderOrigin(sender, chrome.runtime.id)) return
  ensureWallet().then(
    ({ tabId }) => reply({ tabId }),
    () => reply({ error: "Could not open Pledge Wallet." }),
  )
  return true
})
