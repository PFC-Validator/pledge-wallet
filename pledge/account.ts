import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { addressFromBytes } from "../src/utils/addressBytes.ts"

export const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const decode = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
const format = "pledge-wallet/mldsa65/v1"
const utf8 = new TextEncoder()

// Fixed parameters for v1 backups. Never accept arbitrary work factors from a file.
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

async function openAccount(seed: Uint8Array<ArrayBuffer>) {
  const { publicKey, secretKey } = ml_dsa65.keygen(seed)
  secretKey.fill(0)
  const digest = await crypto.subtle.digest("SHA-256", publicKey)
  const address = addressFromBytes(new Uint8Array(digest, 0, 20))
  let locked = false
  function requireOpen() {
    if (locked) throw new Error("Unlock the wallet again.")
  }
  return {
    address,
    publicKey,
    lock() {
      locked = true
      seed.fill(0)
    },
    sign(bytes: Uint8Array) {
      requireOpen()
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
export const createAccount = () => openAccount(random(32))
export async function restoreAccount(file: string, password: string) {
  try {
    if (file.length > 2048) throw Error()
    const record = JSON.parse(file)
    if (record.format !== format) throw Error()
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
    return await openAccount(new Uint8Array(seed))
  } catch {
    throw new Error("Check your password and Pledge Wallet backup file.")
  }
}
