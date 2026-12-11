// Main world. No account material or extension privileges live here.
;(() => {
  const pledge = "pledgeway-rehearsal-1"
  const terra = "phoenix-1"
  const chains = [pledge, terra]
  // Static chain metadata. Suggestions never change the signing network or endpoints.
  function chainInfo(chainId) {
    const currency = { coinDenom: "LUNA", coinMinimalDenom: "uluna", coinDecimals: 6 }
    return {
      chainId,
      chainName: chainId === pledge ? "Pledge v3 · Hybrid consensus" : "Terra",
      isTestnet: chainId === pledge,
      bip44: { coinType: 330 },
      alternativeBIP44s: [{ coinType: 118 }],
      bech32Config: {
        bech32PrefixAccAddr: "terra",
        bech32PrefixAccPub: "terrapub",
        bech32PrefixValAddr: "terravaloper",
        bech32PrefixValPub: "terravaloperpub",
        bech32PrefixConsAddr: "terravalcons",
        bech32PrefixConsPub: "terravalconspub",
      },
      currencies: [currency],
      feeCurrencies: [{ ...currency }],
      stakeCurrency: { ...currency },
      features: ["ibc-go", "ibc-transfer", "no-legacy-stdTx"],
    }
  }
  const pending = new Map()
  // Dashboard widgets can request the same connection concurrently at startup.
  // Share only the outstanding prompt on this page for the same chain.
  const connecting = new Map()
  function enableChain(id) {
    if (!connecting.has(id))
      connecting.set(
        id,
        rpc("enable", id).finally(() => connecting.delete(id)),
      )
    return connecting.get(id)
  }
  const origin = location.origin
  const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
  function encode(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length > 12288)
      throw Error("Expected protobuf transaction bytes.")
    return btoa(String.fromCharCode(...bytes))
  }
  function check(id) {
    if (!chains.includes(id))
      throw Error("Pledge Wallet supports only " + pledge + " and " + terra + ".")
  }
  function rpc(method, chainId, data = {}) {
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          pending.delete(id)
          reject(Error("Wallet request expired."))
        },
        method === "ping" ? 3000 : 135000,
      )
      pending.set(id, { resolve, reject, timer })
      window.postMessage(
        { channel: "pledge-request", id, method, chainId, ...data },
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
  window.addEventListener("pagehide", () => {
    for (const job of pending.values()) {
      clearTimeout(job.timer)
      job.reject(Error("Wallet disconnected."))
    }
    pending.clear()
  })
  async function getKey(id) {
    check(id)
    const key = await rpc("key", id)
    if (id === terra && key.algo !== "secp256k1")
      throw Error("Terra requires a secp256k1 account.")
    return {
      ...key,
      pubKey: decode(key.pubKey),
      address: decode(key.address),
      ethereumHexAddress: "",
    }
  }
  async function signDirect(id, signer, doc) {
    check(id)
    check(doc?.chainId)
    if (id !== doc.chainId) throw Error("Signer and transaction chains differ.")
    if (typeof signer !== "string" || !signer) throw Error("Specify a signer.")
    // CosmJS callers use bigint or Long. Preserve their type and transport exact digits.
    const accountNumber = doc.accountNumber ?? 0n
    const digits = String(accountNumber)
    if (
      (typeof accountNumber === "number" && !Number.isSafeInteger(accountNumber)) ||
      !/^(0|[1-9][0-9]{0,19})$/.test(digits) ||
      BigInt(digits) > 18446744073709551615n
    )
      throw Error("Use an exact account number.")
    const bodyBytes = encode(doc.bodyBytes),
      authInfoBytes = encode(doc.authInfoBytes)
    const signature = await rpc("sign", id, {
      signer,
      bodyBytes,
      authInfoBytes,
      accountNumber: digits,
    })
    return {
      signed: {
        bodyBytes: decode(bodyBytes),
        authInfoBytes: decode(authInfoBytes),
        accountNumber,
        chainId: id,
      },
      signature,
    }
  }
  // Some connectors add their own methods and metadata to each signer.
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
  // Validate the full list before prompting. Each network needs a separate grant.
  function checkIds(ids) {
    const unique = new Set(Array.isArray(ids) ? ids : [ids])
    if (!unique.size) throw Error("Specify a chain.")
    unique.forEach(check)
    return unique
  }
  // Keplr clients may replace defaultOptions or write its nested sign preferences.
  // Pledge always retains the supplied fee and memo and never skips user approval.
  let defaultOptions = { sign: {} }
  const provider = Object.freeze({
    version: "0.5.2",
    get defaultOptions() {
      return defaultOptions
    },
    set defaultOptions(value) {
      defaultOptions = value ?? { sign: {} }
    },
    async ping() {
      await rpc("ping", pledge)
    },
    mode: "extension",
    isPledgeWallet: true,
    async enable(ids) {
      for (const id of checkIds(ids)) await enableChain(id)
    },
    async disable(ids = chains) {
      for (const id of checkIds(ids)) await rpc("disable", id)
    },
    getKey,
    signDirect,
    getOfflineSigner,
    async getOfflineSignerAuto(id) {
      return getOfflineSigner(id)
    },
    async getChainInfoWithoutEndpoints(id) {
      check(id)
      return chainInfo(id)
    },
    async getChainInfosWithoutEndpoints() {
      return chains.map(chainInfo)
    },
    async experimentalSuggestChain(info) {
      check(info?.chainId)
    },
  })
  window.pledgeWallet = provider
  // Let an installed Keplr keep its globals. Pledge-aware sites can select us explicitly.
  if (!window.keplr) {
    window.keplr = provider
    // A second wallet may take over window.keplr after document_start.
    // Keep the aliases paired with the active provider in that case.
    window.getOfflineSigner ??= (...args) => window.keplr.getOfflineSigner(...args)
    window.getOfflineSignerAuto ??= (...args) =>
      window.keplr.getOfflineSignerAuto(...args)
  }
})()
