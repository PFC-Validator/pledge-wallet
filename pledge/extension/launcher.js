// Keep the signer alive in a small independent window when focus moves back to a dApp.
let opening
function openWallet() {
  if (!opening)
    opening = showWallet().finally(() => {
      opening = undefined
    })
  return opening
}

async function showWallet() {
  const url = chrome.runtime.getURL("wallet.html")
  const [wallet] = await chrome.runtime.getContexts({
    contextTypes: ["TAB"],
    documentUrls: [url],
  })
  if (wallet) {
    await chrome.tabs.update(wallet.tabId, { active: true })
    await chrome.windows.update(wallet.windowId, { focused: true })
    return wallet.tabId
  }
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
  return win.tabs[0].id
}

chrome.action.onClicked.addListener(openWallet)
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") return openWallet()
})
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    message !== "open-pledge" ||
    sender.id !== chrome.runtime.id ||
    !sender.tab ||
    sender.frameId !== 0
  )
    return
  openWallet().then(
    (tabId) => reply({ tabId }),
    () => reply({ error: "Could not open Pledge Wallet." }),
  )
  return true
})
