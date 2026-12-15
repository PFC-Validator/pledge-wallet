import { suggestion, suggestionInfo } from "../networks.ts"
// Isolated world. One port per top-level document, addressed to the wallet window.
;(() => {
  const origin = location.origin
  // A restored document starts a new session. Async work keeps its original
  // session so that it cannot install a port or send requests after navigation.
  const newSession = () => ({ pending: new Set() })
  let active = newSession()
  const send = (data) =>
    window.postMessage({ ...data, channel: "pledge-response" }, origin)
  // Bound the page-facing transport before opening the popup. The wallet
  // independently validates chain policy and reviews the signed document.
  function text(value, max) {
    if (typeof value !== "string" || !value || value.length > max)
      throw Error("Invalid wallet request field.")
    return value
  }
  function project(data) {
    const { id, method, chainId } = data
    // Read activation in the isolated world before awaiting popup startup.
    const request = {
      id,
      method,
      chainId,
      activated: navigator.userActivation.isActive,
    }
    if (method === "suggest")
      request.info = suggestionInfo(suggestion(chainId, data.info))
    const amino = method === "amino" || method === "message" || method === "verify"
    if (method === "sign" || amino) request.signer = text(data.signer, 90)
    if (method === "sign") {
      request.accountNumber = text(data.accountNumber, 20)
      if (
        !/^(0|[1-9][0-9]*)$/.test(request.accountNumber) ||
        BigInt(request.accountNumber) > 18446744073709551615n
      )
        throw Error("Invalid account number.")
      request.bodyBytes = text(data.bodyBytes, 16384)
      request.authInfoBytes = text(data.authInfoBytes, 16384)
    }
    if (amino) request.amino = text(data.amino, 16384)
    if (method === "verify") {
      const key = data.proof?.pub_key
      request.proof = {
        pub_key: { type: text(key?.type, 64), value: text(key?.value, 44) },
        signature: text(data.proof?.signature, 88),
      }
    }
    if (JSON.stringify(request).length > 35000) throw Error("Request too large.")
    return request
  }
  function disconnected(session, port) {
    if (session !== active || session.port !== port) return
    session.port = undefined
    // Closing the wallet must not immediately reopen it on the same gesture.
    session.reopenAfter = performance.now() + 5_000
    for (const id of session.pending)
      send({ id, error: "Wallet closed. Request rejected." })
    session.pending.clear()
    send({ changed: true, disconnected: true })
  }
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
            (msg.changed || session.pending.delete(msg.id))
          )
            send(msg)
        })
      })
      if (session !== active) return
      session.cancel = undefined
      if (ready) {
        session.port = candidate
        candidate.onDisconnect.addListener(() => disconnected(session, candidate))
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
    const { id, method, chainId } = event.data
    const { pending } = session
    if (typeof id !== "string" || !id || id.length > 64 || pending.has(id)) return
    try {
      if (
        typeof chainId !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(chainId) ||
        ![
          "enable",
          "key",
          "sign",
          "disable",
          "ping",
          "suggest",
          "amino",
          "message",
          "verify",
        ].includes(method)
      )
        throw Error("Unsupported request.")
      if (method === "ping") {
        if (!chrome.runtime.id)
          throw Error("Reload the page to reconnect Pledge Wallet.")
        return send({ id })
      }
      if (pending.size >= 32) throw Error("Too many pending wallet requests.")
      const request = project(event.data)
      // Reserve the id before waiting for a shared popup startup.
      pending.add(id)
      if (!session.port) {
        if (method === "disable") {
          pending.delete(id)
          return send({ id })
        }
        if (method !== "enable" && method !== "suggest")
          throw Error("Connect with enable() first.")
        if (performance.now() < (session.reopenAfter ?? 0))
          throw Error("Wallet closed. Wait five seconds before reconnecting.")
        if (!request.activated)
          throw Error("Interact with the site to open Pledge Wallet.")
        session.opening ??= connect(session).finally(() => {
          session.opening = undefined
        })
        await session.opening
        if (session !== active || !pending.has(id)) return
      }
      const port = session.port
      try {
        port.postMessage(request)
      } catch {
        disconnected(session, port)
        port.disconnect()
      }
    } catch (e) {
      if (session !== active) return
      pending.delete(id)
      send({ id, error: e.message })
    }
  })
  window.addEventListener("pagehide", () => {
    const session = active
    active = undefined
    session?.pending.clear()
    session?.cancel?.()
    session?.port?.disconnect()
  })
  window.addEventListener("pageshow", () => {
    active ??= newSession()
  })
})()
