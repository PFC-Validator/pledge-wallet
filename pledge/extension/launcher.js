// The key lives only in the wallet tab. Keep it available when the toolbar loses focus.
async function openWallet() {
  const url = chrome.runtime.getURL("wallet.html")
  const [wallet] = await chrome.runtime.getContexts({
    contextTypes: ["TAB"],
    documentUrls: [url],
  })
  if (!wallet) {
    await chrome.tabs.create({ url })
    return
  }
  await chrome.tabs.update(wallet.tabId, { active: true })
  await chrome.windows.update(wallet.windowId, { focused: true })
}

chrome.action.onClicked.addListener(openWallet)
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") return openWallet()
})
