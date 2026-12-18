// The random 32 bytes behind a BIP39 phrase are independent of WebAuthn.
// The last byte records the initial account preset. No BIP39 passphrase.
import { entropyToMnemonic } from "@scure/bip39"
import { wordlist } from "@scure/bip39/wordlists/english.js"
import { addAccount, lockAll, rootFromPhrase, type Selection } from "./account.ts"
import { decode, encode } from "./passkeys.ts"
import { passwordKey } from "./vault.ts"

export const presets = [
  { name: "Terra · secp256k1", algo: "secp256k1", coin: 330 },
  { name: "Cosmos Hub · secp256k1", algo: "secp256k1", coin: 118, hub: true },
  { name: "Pledge · ML-DSA-65", algo: "ml_dsa_65", coin: 330 },
] as const satisfies readonly (Selection & { name: string })[]
const recoveryFormat = "pledge-wallet/easy-recovery/v1"
const localFormat = "pledge-wallet/easy-words/v1"
export type SealedWords = { wrapped: string; iv: string; data: string }
const random = (length: number) => crypto.getRandomValues(new Uint8Array(length))
const aad = (local: boolean) =>
  new TextEncoder().encode(local ? localFormat : recoveryFormat)

export function words(bytes: Uint8Array) {
  if (bytes.length !== 33 || !presets[bytes[32]])
    throw Error("Invalid Easy Wallet recovery data.")
  return entropyToMnemonic(bytes.subarray(0, 32), wordlist)
}

export async function easyBook(bytes: Uint8Array) {
  const root = await rootFromPhrase(words(bytes))
  try {
    return addAccount(
      undefined,
      root.derive(0, presets[bytes[32]]),
      root,
      "Easy Wallet",
    )
  } catch (error) {
    root.lock()
    throw error
  }
}

export function validateSeal(seal: SealedWords) {
  decode(seal.wrapped, 40)
  decode(seal.iv, 12)
  decode(seal.data, 49)
}
export async function sealWords(
  bytes: Uint8Array<ArrayBuffer>,
  by: CryptoKey,
  local = true,
): Promise<SealedWords> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
  ])
  const iv = random(12)
  return {
    wrapped: encode(
      new Uint8Array(await crypto.subtle.wrapKey("raw", key, by, "AES-KW")),
    ),
    iv: encode(iv),
    data: encode(
      new Uint8Array(
        await crypto.subtle.encrypt(
          { name: "AES-GCM", iv, additionalData: aad(local) },
          key,
          bytes,
        ),
      ),
    ),
  }
}
// The caller owns and wipes the returned buffer. Ordinary unlock never opens it.
export async function openWords(seal: SealedWords, by: CryptoKey, local = true) {
  validateSeal(seal)
  const key = await crypto.subtle.unwrapKey(
    "raw",
    decode(seal.wrapped, 40),
    by,
    "AES-KW",
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  )
  const bytes = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: decode(seal.iv, 12), additionalData: aad(local) },
      key,
      decode(seal.data, 49),
    ),
  )
  if (!presets[bytes[32]]) {
    bytes.fill(0)
    throw Error("Invalid account preset.")
  }
  return bytes
}

export const recoveryMinimum = 12

// Ten independent uniform 11-bit choices. This is a file password, not a
// mnemonic or a derivative of the wallet seed. The English list has 2048 words.
export function generateRecoveryPassword() {
  const indices = crypto.getRandomValues(new Uint16Array(10))
  try {
    return Array.from(indices, (n) => wordlist[n & 0x7ff]).join("-")
  } finally {
    indices.fill(0)
  }
}

// Creation only. Keep the original password bytes and rules for existing files.
export function checkRecoveryPassword(password: string) {
  if (password.length > 1024 || Array.from(password.trim()).length < recoveryMinimum)
    throw Error(
      "Use a unique recovery password of 12 to 1024 characters. We recommend 20 or more.",
    )
  const compact = password.toLowerCase().replace(/[\s._-]/gu, "")
  if (
    compact.length < 2 ||
    /^(.+)\1+$/u.test(compact) ||
    /^(?:password|qwerty|letmein|pledgewallet|correcthorsebatterystaple)[0-9!]*$/u.test(
      compact,
    )
  )
    throw Error(
      "That password is easy to guess. Generate a passphrase or use a unique random password.",
    )
}

export async function createRecovery(password: string, preset: number) {
  checkRecoveryPassword(password)
  if (!Number.isInteger(preset) || !presets[preset])
    throw Error("Choose a supported network.")
  const salt = random(16)
  const by = await passwordKey(password, salt)
  const bytes = random(33)
  bytes[32] = preset
  try {
    const file = JSON.stringify({
      format: recoveryFormat,
      salt: encode(salt),
      seal: await sealWords(bytes, by, false),
    })
    const book = await easyBook(bytes)
    try {
      return {
        file,
        name: "pledge-easy-recovery-" + book.active.address.slice(-8) + ".json",
      }
    } finally {
      lockAll(book)
    }
  } finally {
    bytes.fill(0)
  }
}

export async function readRecovery(file: string, password: string) {
  try {
    if (file.length > 1024) throw Error()
    const { format, salt, seal } = JSON.parse(file)
    if (format !== recoveryFormat) throw Error()
    validateSeal(seal)
    return await openWords(seal, await passwordKey(password, decode(salt, 16)), false)
  } catch {
    throw Error("Check the Easy Wallet recovery file and its password.")
  }
}
