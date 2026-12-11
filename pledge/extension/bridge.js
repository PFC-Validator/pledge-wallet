// Isolated world. One port per top-level document, addressed to the wallet window.
;(() => {
  const origin = location.origin
  let port, opening
  const send = (data) =>
    window.postMessage({ ...data, channel: "pledge-response" }, origin)
  const pending = new Set()
  async function connect() {
    const { tabId, error } = await chrome.runtime.sendMessage("open-pledge")
    if (error) throw Error(error)
    // Chrome creates the popup before React has registered the wallet's port listener.
    for (let i = 0; i < 60; i++) {
      const candidate = chrome.runtime.connect({ name: "pledge:" + tabId })
      const ready = await new Promise((resolve) => {
        const timeout = setTimeout(() => {
          candidate.disconnect()
          resolve(false)
        }, 500)
        candidate.onDisconnect.addListener(() => {
          clearTimeout(timeout)
          void chrome.runtime.lastError
          resolve(false)
        })
        candidate.onMessage.addListener((msg) => {
          if (msg.ready) {
            clearTimeout(timeout)
            resolve(true)
          } else if (msg.changed || pending.delete(msg.id)) send(msg)
        })
      })
      if (ready) {
        port = candidate
        candidate.onDisconnect.addListener(() => {
          if (port !== candidate) return
          port = undefined
          for (const id of pending)
            send({ id, error: "Wallet closed. Request rejected." })
          pending.clear()
          send({ changed: true })
        })
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 75))
    }
    throw Error("Pledge Wallet did not open.")
  }
  window.addEventListener("message", async (event) => {
    if (
      event.source !== window ||
      event.origin !== origin ||
      event.data?.channel !== "pledge-request"
    )
      return
    const { id, method, chainId, bodyBytes, authInfoBytes, signer, accountNumber } =
      event.data
    if (typeof id !== "string" || id.length > 64 || pending.has(id)) return
    try {
      if (
        !["pledgeway-rehearsal-1", "phoenix-1"].includes(chainId) ||
        !["enable", "key", "sign", "disable", "ping"].includes(method)
      )
        throw Error("Unsupported request.")
      if (method === "ping") {
        if (!chrome.runtime.id) throw Error("Reload the page to reconnect Pledge Wallet.")
        return send({ id })
      }
      if (!port) {
        if (method === "disable") return send({ id })
        if (method !== "enable") throw Error("Connect with enable() first.")
        opening ??= connect().finally(() => {
          opening = undefined
        })
        await opening
      }
      const request = {
        id,
        method,
        chainId,
        bodyBytes,
        authInfoBytes,
        signer,
        accountNumber,
      }
      if (JSON.stringify(request).length > 35000) throw Error("Request too large.")
      pending.add(id)
      port.postMessage(request)
    } catch (e) {
      pending.delete(id)
      send({ id, error: e.message })
    }
  })
  window.addEventListener("pagehide", () => {
    port?.disconnect()
    port = undefined
    pending.clear()
  })
})()
