import { version } from "../package.json"
import { maxMessageBytes, messageDoc } from "../adr36.ts"
import {
  builtins,
  canRequestAccount,
  terraChain as terra,
  rehearsalId,
  rehearsalInfo,
  suggestion,
  suggestionInfo,
} from "../networks.ts"
// Main world. No account material or extension privileges live here.
;(() => {
  const networks = new Map(builtins)
  function chainInfo(chainId) {
    const n = chainId === rehearsalId ? rehearsalInfo : networks.get(chainId)
    const prefix = n.prefix
    return {
      chainId,
      chainName: n.name,
      isTestnet: chainId === rehearsalId,
      bip44: { coinType: n.coin },
      alternativeBIP44s: n.prefix === "terra" && !n.custom ? [{ coinType: 118 }] : [],
      bech32Config: {
        bech32PrefixAccAddr: prefix,
        bech32PrefixAccPub: prefix + "pub",
        bech32PrefixValAddr: n.validatorPrefix,
        bech32PrefixValPub: n.validatorPrefix + "pub",
        bech32PrefixConsAddr: prefix + "valcons",
        bech32PrefixConsPub: prefix + "valconspub",
      },
      currencies: [
        { ...n.stakeCurrency },
        ...n.feeCurrencies
          .filter((c) => c.coinMinimalDenom !== n.denom)
          .map((c) => ({ ...c })),
      ],
      feeCurrencies: n.feeCurrencies.map((c) => ({ ...c })),
      stakeCurrency: { ...n.stakeCurrency },
      features: [],
    }
  }
  const reads = new Set()
  function clearSuggestions() {
    reads.clear()
    for (const id of networks.keys()) if (!builtins.has(id)) networks.delete(id)
  }
  const pending = new Map()
  // Dashboard widgets can request the same connection concurrently at startup.
  // Share only the outstanding prompt on this page for the same chain.
  const connecting = new Map()
  function enableChain(id) {
    if (!connecting.has(id)) {
      const request = rpc("enable", id).finally(() => {
        if (connecting.get(id) === request) connecting.delete(id)
      })
      connecting.set(id, request)
    }
    return connecting.get(id)
  }
  const origin = location.origin
  const unavailable = new Set()
  const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
  function encode(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length > 12288)
      throw Error("Expected protobuf transaction bytes.")
    return btoa(String.fromCharCode(...bytes))
  }
  function check(id) {
    if (!networks.has(id))
      throw Error("Enable only a registered Cosmos chain. Suggest the chain first.")
  }
  let active = true
  function rpc(method, chainId, data = {}) {
    if (!active) return Promise.reject(Error("Wallet disconnected."))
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
      try {
        window.postMessage(
          { channel: "pledge-request", id, method, chainId, ...data },
          origin,
        )
      } catch (error) {
        clearTimeout(timer)
        pending.delete(id)
        reject(error)
      }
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
      if (event.data.disconnected) clearSuggestions()
      unavailable.clear()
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
    active = false
    connecting.clear()
    clearSuggestions()
    for (const job of pending.values()) {
      clearTimeout(job.timer)
      job.reject(Error("Wallet disconnected."))
    }
    pending.clear()
    unavailable.clear()
  })
  window.addEventListener("pageshow", () => {
    active = true
  })
  async function getKey(id) {
    if (!canRequestAccount(origin, id)) check(id)
    const key = await rpc("key", id)
    if (!canRequestAccount(origin, id) && id === terra && key.algo !== "secp256k1")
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
  async function signAmino(id, signer, doc) {
    check(id)
    const amino = JSON.stringify(doc)
    if (!amino || amino.length > 16384 || typeof signer !== "string" || !signer)
      throw Error("Invalid Amino request.")
    const signed = JSON.parse(amino)
    const message = signed?.chain_id === ""
    if (!message && signed?.chain_id !== id)
      throw Error("Signer and transaction chains differ.")
    const signature = await rpc(message ? "message" : "amino", id, { signer, amino })
    return { signed, signature }
  }
  function arbitrary(id, signer, data) {
    check(id)
    if (typeof signer !== "string" || !signer || signer.length > 90)
      throw Error("Specify a signer.")
    if (typeof data === "string") {
      if (data.length > maxMessageBytes || /[\ud800-\udfff]/u.test(data))
        throw Error("Invalid message text.")
      data = new TextEncoder().encode(data)
    }
    if (!(data instanceof Uint8Array) || !data.length || data.length > maxMessageBytes)
      throw Error("Expected 1 to 8192 message bytes.")
    return { signer, amino: JSON.stringify(messageDoc(signer, encode(data))) }
  }
  async function signArbitrary(id, signer, data) {
    return rpc("message", id, arbitrary(id, signer, data))
  }
  async function verifyArbitrary(id, signer, data, proof) {
    const request = arbitrary(id, signer, data)
    const { type, value } = proof?.pub_key ?? {}
    const signature = proof?.signature
    if (
      typeof type !== "string" ||
      !type ||
      type.length > 64 ||
      typeof value !== "string" ||
      value.length !== 44 ||
      typeof signature !== "string" ||
      signature.length !== 88
    )
      return false
    return rpc("verify", id, {
      ...request,
      proof: { pub_key: { type, value }, signature },
    })
  }
  function getOfflineSignerOnlyAmino(id) {
    const { getAccounts, signAmino } = getOfflineSigner(id)
    return { getAccounts, signAmino }
  }
  // Some connectors add their own methods and metadata to each signer.
  function getOfflineSigner(id) {
    if (unavailable.has(id)) {
      // The dashboard iterates every chain in its original list, including
      // networks without a matching wallet. Never send these to the extension.
      return {
        async getAccounts() {
          return []
        },
        async signAmino() {
          check(id)
        },
        async signDirect() {
          check(id)
        },
      }
    }
    check(id)
    return {
      async getAccounts() {
        const key = await getKey(id)
        return [{ address: key.bech32Address, algo: key.algo, pubkey: key.pubKey }]
      },
      signAmino: (address, doc) => signAmino(id, address, doc),
      signDirect: (address, doc) => signDirect(id, address, doc),
    }
  }
  // Validate the full list before prompting. Each network needs a separate grant.
  function checkIds(ids) {
    const unique = new Set(Array.isArray(ids) ? ids : [ids])
    if (!unique.size) throw Error("Specify a chain.")
    // validator.tools discards every account if one chain in a batch fails.
    // Limit partial discovery to its Terra dashboard. All real grants are
    // still made separately and only for supported networks.
    const skipped = []
    if (origin === "https://validator.tools" && unique.has(terra)) {
      for (const id of unique) {
        if (
          !networks.has(id) &&
          typeof id === "string" &&
          /^[a-zA-Z0-9._-]{1,64}$/.test(id)
        ) {
          skipped.push(id)
          unique.delete(id)
        }
      }
    }
    for (const id of unique) if (!canRequestAccount(origin, id)) check(id)
    return { supported: unique, skipped }
  }
  // Keplr clients may replace defaultOptions or write its nested sign preferences.
  // Pledge always retains the supplied fee and memo and never skips user approval.
  let defaultOptions = { sign: {} }
  const provider = Object.freeze({
    version,
    get defaultOptions() {
      return defaultOptions
    },
    set defaultOptions(value) {
      defaultOptions = value ?? { sign: {} }
    },
    async ping() {
      await rpc("ping", terra)
    },
    mode: "extension",
    isPledgeWallet: true,
    async enable(ids) {
      const { supported, skipped } = checkIds(ids)
      for (const id of supported) {
        await enableChain(id)
        if (!networks.has(id)) reads.add(id)
      }
      if (skipped.length) {
        unavailable.clear()
        for (const id of skipped) unavailable.add(id)
      }
    },
    async disable(ids) {
      if (ids === undefined) {
        // Disconnect temporary reads too, without advertising a signing network.
        ids = [...reads, ...connecting.keys(), ...networks.keys()]
      }
      const { supported } = checkIds(ids)
      if (supported.has(terra)) unavailable.clear()
      for (const id of supported) {
        await rpc("disable", id)
        reads.delete(id)
      }
    },
    getKey,
    signDirect,
    signAmino,
    signArbitrary,
    verifyArbitrary,
    getOfflineSignerOnlyAmino,
    getOfflineSigner,
    async getOfflineSignerAuto(id) {
      return getOfflineSigner(id)
    },
    async getChainInfoWithoutEndpoints(id) {
      // Restored explorer sessions can ask before enable. Public metadata
      // never adds a network to discovery or changes the signer checks.
      if (id !== rehearsalId || !canRequestAccount(origin, id)) check(id)
      return chainInfo(id)
    },
    async getChainInfosWithoutEndpoints() {
      return [...networks.keys()].map(chainInfo)
    },
    async experimentalSuggestChain(info) {
      const id = info?.chainId
      if (builtins.has(id)) return
      if (!info?.bip44) check(id)
      const network = suggestion(id, info)
      if (
        networks.has(id) &&
        JSON.stringify(networks.get(id)) !== JSON.stringify(network)
      )
        throw Error("Conflicting metadata for this chain.")
      await rpc("suggest", id, { info: suggestionInfo(network) })
      networks.set(id, network)
      unavailable.delete(id)
    },
  })
  window.pledgeWallet = provider
  // Let an installed Keplr keep its globals. Pledge-aware sites can select us explicitly.
  if (!window.keplr) {
    window.keplr = provider
    // A second wallet may take over window.keplr after document_start.
    // Keep the aliases paired with the active provider in that case.
    window.getOfflineSigner ??= (...args) => window.keplr.getOfflineSigner(...args)
    window.getOfflineSignerOnlyAmino ??= (...args) =>
      window.keplr.getOfflineSignerOnlyAmino(...args)
    window.getOfflineSignerAuto ??= (...args) =>
      window.keplr.getOfflineSignerAuto(...args)
  }
})()
