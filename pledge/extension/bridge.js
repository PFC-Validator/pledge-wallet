// Isolated world. One port per top-level document, addressed to the wallet window.
;(() => {
  const origin = location.origin
  // A restored document starts a new session. Async work keeps its original
  // session so that it cannot install a port or send requests after navigation.
  let active = {}
  const send = (data) =>
    window.postMessage({ ...data, channel: "pledge-response" }, origin)
  const pending = new Set()
  async function connect(session) {
    const { tabId, error } = await chrome.runtime.sendMessage("open-pledge")
    if (error) throw Error(error)
    // Chrome creates the popup before React has registered the wallet's port listener.
    for (let i = 0; i < 60 && session === active; i++) {
      const candidate = chrome.runtime.connect({ name: "pledge:" + tabId })
      const ready = await new Promise((resolve) => {
        session.cancel = () => {
          clearTimeout(timeout)
          candidate.disconnect()
          resolve(false)
        }
        const timeout = setTimeout(session.cancel, 500)
        candidate.onDisconnect.addListener(() => {
          clearTimeout(timeout)
          void chrome.runtime.lastError
          resolve(false)
        })
        candidate.onMessage.addListener((msg) => {
          if (session !== active) return
          if (msg.ready) {
            clearTimeout(timeout)
            resolve(true)
          } else if (
            session.port === candidate &&
            (msg.changed || pending.delete(msg.id))
          )
            send(msg)
        })
      })
      if (session !== active) return
      session.cancel = undefined
      if (ready) {
        session.port = candidate
        candidate.onDisconnect.addListener(() => {
          if (session !== active || session.port !== candidate) return
          session.port = undefined
          for (const id of pending)
            send({ id, error: "Wallet closed. Request rejected." })
          pending.clear()
          send({ changed: true, disconnected: true })
        })
        return
      }
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 75)
        session.cancel = () => {
          clearTimeout(timer)
          resolve()
        }
      })
    }
    if (session === active) throw Error("Pledge Wallet did not open.")
  }
  window.addEventListener("message", async (event) => {
    const session = active
    if (
      !session ||
      event.source !== window ||
      event.origin !== origin ||
      event.data?.channel !== "pledge-request"
    )
      return
    const {
      id,
      method,
      chainId,
      bodyBytes,
      authInfoBytes,
      signer,
      accountNumber,
      amino,
      info,
    } = event.data
    if (typeof id !== "string" || id.length > 64 || pending.has(id)) return
    try {
      if (
        typeof chainId !== "string" ||
        !/^[a-zA-Z0-9._-]{1,64}$/.test(chainId) ||
        !["enable", "key", "sign", "disable", "ping", "suggest", "amino"].includes(
          method,
        )
      )
        throw Error("Unsupported request.")
      if (method === "ping") {
        if (!chrome.runtime.id)
          throw Error("Reload the page to reconnect Pledge Wallet.")
        return send({ id })
      }
      if (!session.port) {
        if (method === "disable") return send({ id })
        if (method !== "enable" && method !== "suggest")
          throw Error("Connect with enable() first.")
        session.opening ??= connect(session).finally(() => {
          session.opening = undefined
        })
        await session.opening
        if (session !== active) return
      }
      const request = {
        id,
        method,
        chainId,
        bodyBytes,
        authInfoBytes,
        signer,
        accountNumber,
        amino,
        info,
      }
      if (JSON.stringify(request).length > 35000) throw Error("Request too large.")
      pending.add(id)
      session.port.postMessage(request)
    } catch (e) {
      if (session !== active) return
      pending.delete(id)
      send({ id, error: e.message })
    }
  })
  window.addEventListener("pagehide", () => {
    const session = active
    active = undefined
    pending.clear()
    session?.cancel?.()
    session?.port?.disconnect()
  })
  window.addEventListener("pageshow", () => {
    active ??= {}
  })
})()
