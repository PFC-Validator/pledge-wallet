import { newVaultKey, openVaultKey } from "./vault.ts"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { ripemd160 } from "@noble/hashes/legacy.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { HDKey } from "@scure/bip32"
import {
  generateMnemonic,
  mnemonicToSeedWebcrypto,
  validateMnemonic,
} from "@scure/bip39"
import { wordlist } from "@scure/bip39/wordlists/english.js"
import {
  algorithms,
  derivationPath,
  parsePath,
  type Algorithm,
  type CoinType,
} from "./algorithms.ts"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { addressFromBytes } from "../src/utils/addressBytes.ts"

export const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const decode = (text: string) =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
const originalFormat = "pledge-wallet/mldsa65/v1"
const utf8 = new TextEncoder()

// Fixed parameters for account backups. Never accept arbitrary work factors from a file.
async function backupKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 12)
    throw new Error("Use at least 12 characters for your password.")
  const material = await crypto.subtle.importKey(
    "raw",
    utf8.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  )
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  )
}

const random = (length: number) => crypto.getRandomValues(new Uint8Array(length))

function getPublicKey(seed: Uint8Array, algo: Algorithm) {
  if (algo === "secp256k1") return secp256k1.getPublicKey(seed, true)
  const { publicKey, secretKey } = ml_dsa65.keygen(seed)
  secretKey.fill(0)
  return publicKey
}

// Only encrypted collection exports need the underlying bytes. Keep them off the
// objects used by the UI and provider. Locking removes and wipes each entry.
const secrets = new WeakMap<object, Uint8Array<ArrayBuffer>>()
function secret(owner: object) {
  const bytes = secrets.get(owner)
  if (!bytes) throw Error("Unlock the wallet again.")
  return bytes
}
function wipe(owner: object) {
  secrets.get(owner)?.fill(0)
  secrets.delete(owner)
}

function openAccount(
  seed: Uint8Array<ArrayBuffer>,
  algo: Algorithm,
  path?: string,
  hub = false,
) {
  const coinType = path === undefined ? undefined : parsePath(path).coin
  const custom = coinType !== undefined && coinType !== 118 && coinType !== 330
  if (custom && algo !== "secp256k1")
    throw Error("A custom Cosmos path requires secp256k1.")
  if (hub && (algo !== "secp256k1" || coinType !== 118))
    throw Error("Cosmos Hub requires secp256k1 and coin type 118.")
  if (!Object.hasOwn(algorithms, algo)) throw Error("Unsupported account type.")
  const publicKey = getPublicKey(seed, algo)
  const digest = sha256(publicKey)
  const address = addressFromBytes(
    algo === "secp256k1" ? ripemd160(digest) : digest.subarray(0, 20),
    hub || custom ? "cosmos" : "terra",
  )
  // Legacy backups predate mnemonic accounts. New backups authenticate the algorithm and path.
  const format = hub
    ? "pledge-wallet/hub/v1/" + path
    : path
      ? "pledge-wallet/v2/" + algo + "/" + path
      : originalFormat
  let locked = false
  function requireOpen() {
    if (locked) throw new Error("Unlock the wallet again.")
  }
  const account = {
    address,
    hub,
    custom,
    coinType,
    pathLabel: hub
      ? "Cosmos Hub 118"
      : custom
        ? "Cosmos · coin " + coinType
        : coinType === 118
          ? "Terra legacy 118"
          : "Terra 330",
    publicKey,
    algo,
    path,
    label: algorithms[algo].label,
    lock() {
      locked = true
      wipe(account)
    },
    sign(bytes: Uint8Array) {
      requireOpen()
      if (algo === "secp256k1") {
        const signature = secp256k1.sign(bytes, seed, {
          format: "compact",
          prehash: true,
          lowS: true,
        })
        if (
          !secp256k1.verify(signature, bytes, publicKey, {
            format: "compact",
            prehash: true,
            lowS: true,
          })
        )
          throw Error("Signature verification failed.")
        return signature
      }
      const { secretKey } = ml_dsa65.keygen(seed)
      try {
        const signature = ml_dsa65.sign(bytes, secretKey)
        if (!ml_dsa65.verify(signature, bytes, publicKey))
          throw new Error("Signature verification failed.")
        return signature
      } finally {
        secretKey.fill(0)
      }
    },
    async backup(password: string) {
      const salt = random(16),
        iv = random(12)
      const key = await backupKey(password, salt)
      requireOpen()
      const encrypted = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: utf8.encode(format) },
        key,
        seed,
      )
      return JSON.stringify({
        format,
        salt: base64(salt),
        iv: base64(iv),
        encrypted: base64(new Uint8Array(encrypted)),
      })
    },
  }
  secrets.set(account, seed)
  return account
}
export type Account = Awaited<ReturnType<typeof openAccount>> & { keystone?: never }
export function generatePhrase(length: 12 | 24) {
  if (length !== 12 && length !== 24) throw Error("Choose 12 or 24 words.")
  return generateMnemonic(wordlist, length === 12 ? 128 : 256)
}

export interface Selection {
  algo: Algorithm
  coin: CoinType
  hub?: boolean
}

// Hub and legacy Terra use the same 118 path with different address prefixes.
const choices: Selection[] = [
  { algo: "ml_dsa_65", coin: 330 },
  { algo: "secp256k1", coin: 330 },
  { algo: "secp256k1", coin: 118, hub: true },
  { algo: "secp256k1", coin: 118 },
  { algo: "ml_dsa_65", coin: 118 },
]

function openRoot(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length !== 64) throw Error("Invalid wallet.")
  const root = {
    id: base64(sha256(bytes)),
    derive(index: number, { algo, coin, hub }: Selection) {
      const path = derivationPath(coin, index)
      const master = HDKey.fromMasterSeed(secret(root))
      try {
        const child = master.derive(path)
        try {
          const key = child.privateKey
          if (!key) throw Error("Unable to derive an account.")
          try {
            return openAccount(key.slice(), algo, path, hub)
          } finally {
            key.fill(0)
          }
        } finally {
          child.wipePrivateData()
        }
      } finally {
        master.wipePrivateData()
      }
    },
    lock() {
      wipe(root)
    },
  }
  secrets.set(root, bytes)
  return root
}
export type WalletRoot = ReturnType<typeof openRoot>

export async function rootFromPhrase(input: string, passphrase = "") {
  const words = input.normalize("NFKD").trim().toLowerCase().split(/\s+/)
  if (![12, 24].includes(words.length)) throw Error("Enter 12 or 24 words.")
  const phrase = words.join(" ")
  if (!validateMnemonic(phrase, wordlist))
    throw Error("Invalid seed phrase. Check the English words and their order.")
  return openRoot(await mnemonicToSeedWebcrypto(phrase, passphrase))
}

export function candidatesFor(root: WalletRoot, index: number, selection?: Selection) {
  const opened: Account[] = []
  try {
    for (const option of selection ? [selection] : choices)
      opened.push(root.derive(index, option))
    return opened
  } catch (error) {
    opened.forEach((a) => a.lock())
    throw error
  }
}

export async function recoverAccounts(
  input: string,
  index = 0,
  passphrase = "",
  selection?: Selection,
) {
  const root = await rootFromPhrase(input, passphrase)
  try {
    return candidatesFor(root, index, selection)
  } finally {
    root.lock()
  }
}

export async function restoreAccount(file: string, password: string) {
  try {
    if (file.length > 2048) throw Error()
    const record = JSON.parse(file)
    const format = record.format
    if (typeof format !== "string") throw Error()
    const match = /^pledge-wallet\/v2\/(ml_dsa_65|secp256k1)\/(.+)$/.exec(format)
    const hub = /^pledge-wallet\/hub\/v1\/(.+)$/.exec(format)
    const path = hub?.[1] ?? match?.[2]
    if (path) parsePath(path)
    else if (format !== originalFormat) throw Error()
    const salt = decode(record.salt),
      iv = decode(record.iv),
      encrypted = decode(record.encrypted)
    if (salt.length !== 16 || iv.length !== 12 || encrypted.length !== 48) throw Error()
    const key = await backupKey(password, salt)
    const seed = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: utf8.encode(format) },
      key,
      encrypted,
    )
    return openAccount(
      new Uint8Array(seed),
      hub ? "secp256k1" : match ? (match[1] as Algorithm) : "ml_dsa_65",
      path,
      !!hub,
    )
  } catch {
    throw new Error("Check your password and Pledge Wallet backup file.")
  }
}

export interface WalletGroup {
  name: string
  root?: WalletRoot
  accounts: Account[]
}
export interface Collection {
  groups: WalletGroup[]
  active: Account
}

export function lockAll(book: Collection) {
  for (const group of book.groups) {
    group.root?.lock()
    group.accounts.forEach((a) => a.lock())
  }
}

export function walletName(input: string) {
  const name = input.trim()
  if (!name || name.length > 36 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(name))
    throw Error("Use a wallet name of 1 to 36 visible characters.")
  return name
}

// Takes ownership of the new account and, on import, the new root. A repeated
// phrase can extend the same group without retaining a second copy of its key.
export function addAccount(
  book: Collection | undefined,
  account: Account,
  root?: WalletRoot,
  name = "",
): Collection {
  const groups = book?.groups ?? []
  if (groups.some((g) => g.accounts.includes(account)))
    return { groups, active: account }
  const existing = root && groups.find((g) => g.root?.id === root.id)
  if (existing && existing.root !== root) root?.lock()
  const duplicate = groups.find((g) =>
    g.accounts.some((a) => a.address === account.address),
  )
  if (duplicate) {
    // Recovering a phrase for a previously imported single-account file enables derivation.
    if (root && !existing && !duplicate.root) {
      duplicate.accounts[0].lock()
      return {
        groups: groups.map((g) =>
          g === duplicate ? { name: g.name, root, accounts: [account] } : g,
        ),
        active: account,
      }
    }
    account.lock()
    if (!existing) root?.lock()
    throw Error(
      "This account already exists in " + duplicate.name + ". Select it from Wallets.",
    )
  }
  if (existing)
    return {
      groups: groups.map((g) =>
        g === existing ? { ...g, accounts: [...g.accounts, account] } : g,
      ),
      active: account,
    }
  const base = name.trim() ? walletName(name) : "Wallet"
  let title = name.trim() ? base : "Wallet 1"
  for (let i = 2; groups.some((g) => g.name === title); i++) {
    title = base.length <= 28 ? base + " " + i : "Wallet " + i
  }
  return {
    groups: [...groups, { name: title, root, accounts: [account] }],
    active: account,
  }
}

const legacyCollection = "pledge-wallet/collection/v1"
const collectionFormat = "pledge-wallet/collection/v2"
export const maxBackupSize = 1024 * 1024
// A collection holds one BIP39-derived root per wallet, or a single old file key.
// Unlike individual backups this grants access to every index of each saved root.
export async function saveCollection(book: Collection, password: string) {
  const salt = random(16)
  const { key, wrapped } = await newVaultKey(password, salt)
  return encryptCollection(
    book,
    key,
    { format: collectionFormat, wrapped: base64(wrapped), salt: base64(salt) },
    collectionFormat,
  )
}

export async function encryptCollection(
  book: Collection,
  key: CryptoKey,
  header: object,
  aad: string,
) {
  const iv = random(12)
  const bytes = utf8.encode(
    JSON.stringify({
      active: book.active.address,
      groups: book.groups.map((g) => ({
        name: g.name,
        source: base64(secret(g.root ?? g.accounts[0])),
        accounts: g.accounts.map(({ address, algo, path }) => ({
          address,
          algo,
          path,
        })),
      })),
    }),
  )
  try {
    const encrypted = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: utf8.encode(aad) },
        key,
        bytes,
      ),
    )
    let encoded = ""
    for (let i = 0; i < encrypted.length; i += 24576)
      encoded += base64(encrypted.subarray(i, i + 24576))
    const file = JSON.stringify({
      ...header,
      iv: base64(iv),
      encrypted: encoded,
    })
    if (file.length > maxBackupSize)
      throw Error("Collection too large. Save individual backups instead.")
    return file
  } finally {
    bytes.fill(0)
  }
}

export async function restoreCollection(
  file: string,
  password: string,
): Promise<Collection> {
  try {
    if (file.length > maxBackupSize) throw Error()
    const record = JSON.parse(file)
    if (record.format !== collectionFormat && record.format !== legacyCollection)
      return addAccount(undefined, await restoreAccount(file, password))
    const salt = decode(record.salt),
      iv = decode(record.iv)
    if (salt.length !== 16 || iv.length !== 12) throw Error()
    const key =
      record.format === legacyCollection
        ? await backupKey(password, salt)
        : await openVaultKey(password, salt, decode(record.wrapped))
    return await decryptCollection(record, key, record.format)
  } catch {
    throw Error("Check your password and Pledge Wallet backup file.")
  }
}

export async function decryptCollection(
  record: { iv: string; encrypted: string },
  key: CryptoKey,
  aad: string,
): Promise<Collection> {
  const groups: WalletGroup[] = []
  try {
    const iv = decode(record.iv)
    if (iv.length !== 12) throw Error()
    const bytes = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: utf8.encode(aad) },
        key,
        decode(record.encrypted),
      ),
    )
    let data
    try {
      data = JSON.parse(new TextDecoder().decode(bytes))
    } finally {
      bytes.fill(0)
    }
    const seen = new Set<string>()
    let active: Account | undefined
    for (const entry of data.groups) {
      const group: WalletGroup = { name: walletName(entry.name), accounts: [] }
      groups.push(group)
      const raw = decode(entry.source)
      if (raw.length === 64) group.root = openRoot(raw)
      try {
        if (
          !entry.accounts.length ||
          (!group.root && (raw.length !== 32 || entry.accounts.length !== 1))
        )
          throw Error()
        for (const item of entry.accounts) {
          const { path, algo, address } = item
          const parsed = typeof path === "string" ? parsePath(path) : undefined
          if (!parsed && (group.root || path !== undefined || algo !== "ml_dsa_65"))
            throw Error()
          if (seen.has(address)) throw Error()
          const hub = parsed?.coin === 118 && address.startsWith("cosmos1")
          const a =
            group.root && parsed
              ? group.root.derive(parsed.index, { algo, hub, coin: parsed.coin })
              : openAccount(raw.slice(), algo, path, hub)
          group.accounts.push(a)
          if (a.address !== address) throw Error()
          seen.add(address)
          if (address === data.active) active = a
        }
      } finally {
        if (!group.root) raw.fill(0)
      }
    }
    if (!active) throw Error()
    return { groups, active }
  } catch {
    for (const g of groups) {
      g.root?.lock()
      g.accounts.forEach((a) => a.lock())
    }
    throw Error("Check your password and Pledge Wallet backup file.")
  }
}

// A chain selector may choose a sibling only within the current wallet and
// address index. Standalone key imports cannot derive a different path.
export function selectCosmos118(book: Collection): Collection {
  const a = book.active
  if (a.algo === "secp256k1" && a.coinType === 118) return book
  const sibling = siblingAccount(book, 118)
  if (!sibling)
    throw Error(
      "This account file has no wallet seed. Select a Cosmos 118 account in Wallets.",
    )
  return sibling.select()
}

// Describe a matching path without deriving a key until the user selects it.
export function siblingAccount(book: Collection, coin: number) {
  const group = book.groups.find((g) => g.accounts.includes(book.active))
  const root = group?.root
  if (!root || !book.active.path) return
  const { index } = parsePath(book.active.path)
  const path = derivationPath(coin, index)
  const hub = coin === 118
  const found = group.accounts.find((a) => a.path === path && a.algo === "secp256k1")
  return {
    name: group.name,
    path,
    found,
    select: () =>
      found
        ? { ...book, active: found }
        : addAccount(book, root.derive(index, { algo: "secp256k1", coin, hub }), root),
  }
}
