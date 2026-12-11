import { secp256k1 } from "@noble/curves/secp256k1.js"
import { ripemd160 } from "@noble/hashes/legacy.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { HDKey } from "@scure/bip32"
import { generateMnemonic, mnemonicToSeedWebcrypto, validateMnemonic } from "@scure/bip39"
import { wordlist } from "@scure/bip39/wordlists/english.js"
import {
  algorithms,
  derivationPath,
  type Algorithm,
  type CoinType,
} from "./algorithms.ts"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { addressFromBytes } from "../src/utils/addressBytes.ts"

export const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const decode = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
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

function openAccount(seed: Uint8Array<ArrayBuffer>, algo: Algorithm, path?: string) {
  if (!Object.hasOwn(algorithms, algo)) throw Error("Unsupported account type.")
  const publicKey = getPublicKey(seed, algo)
  const digest = sha256(publicKey)
  const address = addressFromBytes(
    algo === "secp256k1" ? ripemd160(digest) : digest.subarray(0, 20),
  )
  // Legacy backups predate mnemonic accounts. New backups authenticate the algorithm and path.
  const format = path ? "pledge-wallet/v2/" + algo + "/" + path : originalFormat
  let locked = false
  function requireOpen() {
    if (locked) throw new Error("Unlock the wallet again.")
  }
  return {
    address,
    publicKey,
    algo,
    path,
    label: algorithms[algo].label,
    lock() {
      locked = true
      seed.fill(0)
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
}
export type Account = Awaited<ReturnType<typeof openAccount>>
export function generatePhrase(length: 12 | 24) {
  if (length !== 12 && length !== 24) throw Error("Choose 12 or 24 words.")
  return generateMnemonic(wordlist, length === 12 ? 128 : 256)
}

export interface Selection {
  algo: Algorithm
  coin: CoinType
}

// Station offers Terra (330) and the older Cosmos (118) address at a chosen index.
const choices: Selection[] = [
  { algo: "ml_dsa_65", coin: 330 },
  { algo: "secp256k1", coin: 330 },
  { algo: "secp256k1", coin: 118 },
  { algo: "ml_dsa_65", coin: 118 },
]

export async function recoverAccounts(
  input: string,
  index = 0,
  passphrase = "",
  selection?: Selection,
): Promise<Account[]> {
  const words = input.normalize("NFKD").trim().toLowerCase().split(/\s+/)
  if (![12, 24].includes(words.length)) throw Error("Enter 12 or 24 words.")
  const phrase = words.join(" ")
  if (!validateMnemonic(phrase, wordlist))
    throw Error("Invalid seed phrase. Check the English words and their order.")
  const seed = await mnemonicToSeedWebcrypto(phrase, passphrase)
  const opened: Account[] = []
  let root: HDKey | undefined
  try {
    root = HDKey.fromMasterSeed(seed)
    for (const { algo, coin } of selection ? [selection] : choices) {
      const path = derivationPath(coin, index)
      const child = root.derive(path)
      try {
        const key = child.privateKey
        if (!key) throw Error("Unable to derive an account.")
        opened.push(openAccount(key.slice(), algo, path))
        key.fill(0)
      } finally {
        child.wipePrivateData()
      }
    }
    return opened
  } catch (error) {
    opened.forEach((account) => account.lock())
    throw error
  } finally {
    root?.wipePrivateData()
    seed.fill(0)
  }
}

export async function restoreAccount(file: string, password: string) {
  try {
    if (file.length > 2048) throw Error()
    const record = JSON.parse(file)
    const format = record.format
    if (typeof format !== "string") throw Error()
    const match =
      /^pledge-wallet\/v2\/(ml_dsa_65|secp256k1)\/(m\/44'\/(330|118)'\/0'\/0\/(0|[1-9][0-9]{0,6}))$/.exec(
        format,
      )
    if (format !== originalFormat && (!match || Number(match[4]) > 1000000)) throw Error()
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
      match ? (match[1] as Algorithm) : "ml_dsa_65",
      match?.[2],
    )
  } catch {
    throw new Error("Check your password and Pledge Wallet backup file.")
  }
}
