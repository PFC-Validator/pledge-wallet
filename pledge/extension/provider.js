// Main world. No account material or extension privileges live here.
;(() => {
  const chain = "pledgeway-rehearsal-1"
  const name = "Pledge v3 · Hybrid consensus"
  const pending = new Map()
  const origin = location.origin
  const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
  function encode(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length > 12288)
      throw Error("Expected protobuf transaction bytes.")
    return btoa(String.fromCharCode(...bytes))
  }
  function check(id) {
    if (id !== chain) throw Error("Pledge Wallet supports only " + chain + ".")
  }
  function rpc(method, data = {}) {
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(Error("Wallet request expired."))
      }, 135000)
      pending.set(id, { resolve, reject, timer })
      window.postMessage(
        { channel: "pledge-request", id, method, chainId: chain, ...data },
        origin,
      )
    })
  }
  window.addEventListener("message", (event) => {
    if (
      event.source !== window ||
      event.origin !== origin ||
      event.data?.channel !== "pledge-response"
    )
      return
    const { id, result, error, changed } = event.data
    if (changed) {
      window.dispatchEvent(new Event("pledge_keystorechange"))
      if (window.keplr === provider)
        window.dispatchEvent(new Event("keplr_keystorechange"))
      return
    }
    const job = pending.get(id)
    if (!job) return
    pending.delete(id)
    clearTimeout(job.timer)
    if (error) job.reject(Error(error))
    else job.resolve(result)
  })
  async function getKey(id) {
    check(id)
    const key = await rpc("key")
    return { ...key, pubKey: decode(key.pubKey), address: decode(key.address) }
  }
  async function signDirect(id, signer, doc) {
    check(id)
    check(doc.chainId)
    const { accountNumber } = doc
    if (typeof accountNumber === "number" && !Number.isSafeInteger(accountNumber))
      throw Error("Use an exact account number.")
    const bodyBytes = encode(doc.bodyBytes),
      authInfoBytes = encode(doc.authInfoBytes)
    const signature = await rpc("sign", {
      signer,
      bodyBytes,
      authInfoBytes,
      accountNumber: String(accountNumber),
    })
    return {
      signed: {
        bodyBytes: decode(bodyBytes),
        authInfoBytes: decode(authInfoBytes),
        accountNumber,
        chainId: chain,
      },
      signature,
    }
  }
  function getOfflineSigner(id) {
    check(id)
    return {
      async getAccounts() {
        const key = await getKey(id)
        return [{ address: key.bech32Address, algo: key.algo, pubkey: key.pubKey }]
      },
      signDirect: (address, doc) => signDirect(id, address, doc),
    }
  }
  function checkIds(ids) {
    const list = Array.isArray(ids) ? ids : [ids]
    if (!list.length) throw Error("Specify a chain.")
    list.forEach(check)
  }
  const provider = Object.freeze({
    version: "0.3.0",
    mode: "extension",
    isPledgeWallet: true,
    async enable(ids) {
      checkIds(ids)
      await rpc("enable")
    },
    async disable(ids) {
      if (ids !== undefined) checkIds(ids)
      await rpc("disable")
    },
    getKey,
    signDirect,
    getOfflineSigner,
    async getOfflineSignerAuto(id) {
      return getOfflineSigner(id)
    },
    async getChainInfoWithoutEndpoints(id) {
      check(id)
      return { chainId: chain, chainName: name }
    },
    async experimentalSuggestChain(info) {
      check(info.chainId)
    },
  })
  window.pledgeWallet = provider
  // Let an installed Keplr keep its globals. Pledge-aware sites can select us explicitly.
  if (!window.keplr) {
    window.keplr = provider
    window.getOfflineSigner ??= getOfflineSigner
    window.getOfflineSignerAuto ??= provider.getOfflineSignerAuto
  }
})()
