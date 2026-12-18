import {
  encryptCollection,
  decryptCollection,
  lockAll,
  maxBackupSize,
  restoreCollection,
  type Collection,
} from "./account.ts"
import { passwordKey } from "./vault.ts"
import {
  encode,
  decode,
  fresh,
  register,
  evaluate,
  type Method,
  type CredentialInfo,
} from "./passkeys.ts"

const format = "pledge-wallet/device/v3"
type Slot = CredentialInfo & { wrapped: string }
type Policy = { format: typeof format; method: Method; salt: string; slots: Slot[] }
type Copy = Policy & { dataKey: string; iv: string; encrypted: string }
type Entry = { info: CredentialInfo; key: CryptoKey }

export function protectedCopy(file: string | null | undefined) {
  if (file == null) return false
  try {
    return JSON.parse(file)?.format === format
  } catch {
    return false
  }
}

function parse(file: string): Copy {
  if (file.length > maxBackupSize) throw Error()
  const copy = JSON.parse(file)
  if (
    copy.format !== format ||
    !["passkey", "security-key"].includes(copy.method) ||
    !Array.isArray(copy.slots) ||
    copy.slots.length < 1 ||
    copy.slots.length > (copy.method === "security-key" ? 2 : 1) ||
    typeof copy.iv !== "string" ||
    typeof copy.encrypted !== "string"
  )
    throw Error()
  decode(copy.salt, 32)
  decode(copy.dataKey, 40)
  const seen = new Set()
  for (const slot of copy.slots) {
    decode(slot.id)
    decode(slot.publicKey, 65)
    decode(slot.user, 32)
    decode(slot.input, 32)
    decode(slot.wrapped, 40)
    if (seen.has(slot.id) || seen.has(slot.publicKey)) throw Error()
    seen.add(slot.id)
    seen.add(slot.publicKey)
  }
  const { method, salt, slots, dataKey, iv, encrypted } = copy
  if (JSON.stringify({ format, method, salt, slots, dataKey, iv, encrypted }) !== file)
    throw Error()
  return copy
}
export function protection(file: string | null | undefined) {
  if (!file || !protectedCopy(file)) return
  try {
    const copy = parse(file)
    return { method: copy.method, count: copy.slots.length }
  } catch {
    return { method: "invalid" as const, count: 0 }
  }
}

// For a security key the non-extractable HKDF input is Argon2id(password).
// The independent, secret PRF output supplies HKDF-Extract's HMAC key.
// A native passkey instead supplies the input, with a random public salt.
async function wrapping(
  method: Method,
  salt: string,
  info: CredentialInfo,
  password: CryptoKey | undefined,
  signal: AbortSignal,
) {
  if ((method === "security-key") !== !!password) throw Error("Missing unlock factor.")
  const secret = await evaluate(method, info, signal)
  try {
    const base =
      password ??
      (await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]))
    return await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: password ? secret : decode(salt, 32),
        info: new TextEncoder().encode(
          JSON.stringify([
            format,
            method,
            salt,
            info.id,
            info.publicKey,
            info.user,
            info.input,
          ]),
        ),
      },
      base,
      { name: "AES-KW", length: 256 },
      false,
      ["wrapKey", "unwrapKey"],
    )
  } finally {
    secret.fill(0)
  }
}
async function wrap(key: CryptoKey, by: CryptoKey) {
  return encode(new Uint8Array(await crypto.subtle.wrapKey("raw", key, by, "AES-KW")))
}
function unwrap(wrapped: string, by: CryptoKey) {
  return crypto.subtle.unwrapKey(
    "raw",
    decode(wrapped, 40),
    by,
    "AES-KW",
    { name: "AES-KW", length: 256 },
    false,
    ["unwrapKey", "wrapKey"],
  )
}
function dataKey(wrapped: string, by: CryptoKey) {
  return crypto.subtle.unwrapKey(
    "raw",
    decode(wrapped, 40),
    by,
    "AES-KW",
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  )
}
async function read(copy: Copy, root: CryptoKey) {
  const { iv, encrypted, ...header } = copy
  return decryptCollection(
    { iv, encrypted },
    await dataKey(copy.dataKey, root),
    JSON.stringify(header),
  )
}

// Rotate the data key on every save. Keeping a separate wrapping key lets
// a user update a collection without retrieving their off-site backup key.
async function save(
  book: Collection,
  policy: Policy,
  root: CryptoKey,
  verify: CryptoKey[],
) {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
  ])
  const header = { ...policy, dataKey: await wrap(key, root) }
  const file = await encryptCollection(book, key, header, JSON.stringify(header))
  const copy = parse(file)
  for (const check of verify) lockAll(await read(copy, check))
  return file
}

// Replacing a key rotates the wrapping key as well. Verify every slot
// through decryption before allowing a change to the one saved snapshot.
async function rotate(
  book: Collection,
  method: Method,
  salt: string,
  entries: Entry[],
) {
  const root = await crypto.subtle.generateKey({ name: "AES-KW", length: 256 }, true, [
    "wrapKey",
    "unwrapKey",
  ])
  const slots: Slot[] = [],
    checks: CryptoKey[] = []
  for (const { info, key } of entries) {
    const wrapped = await wrap(root, key)
    slots.push({ ...info, wrapped })
    checks.push(await unwrap(wrapped, key))
  }
  return save(book, { format, method, salt, slots }, root, checks)
}
async function authenticate(
  file: string,
  password: string,
  index: number,
  signal: AbortSignal,
) {
  const copy = parse(file)
  const { method, salt, slots } = copy
  const slot = slots[index]
  if (!slot) throw Error("Choose an enrolled credential.")
  const { wrapped, ...info } = slot
  const base =
    method === "security-key"
      ? await passwordKey(password, decode(salt), true)
      : undefined
  const key = await wrapping(method, salt, info, base, signal)
  try {
    const root = await unwrap(wrapped, key)
    const book = await read(copy, root)
    return {
      book,
      root,
      entry: { info, key },
      base,
      policy: { format, method, salt, slots } as Policy,
    }
  } catch {
    throw Error(
      "Could not unlock the saved copy. Check your credential and any required password.",
    )
  }
}
export async function unlockDevice(
  file: string,
  password: string,
  index: number,
  signal: AbortSignal,
) {
  return (await authenticate(file, password, index, signal)).book
}
export async function enrollDevice(
  book: Collection,
  previous: string | null,
  method: Method,
  password: string,
  signal: AbortSignal,
) {
  if (previous !== null) {
    if (protectedCopy(previous))
      throw Error("Unlock with the enrolled credential first.")
    lockAll(await restoreCollection(previous, password))
  }
  const salt = encode(fresh())
  const base =
    method === "security-key"
      ? await passwordKey(password, decode(salt), true)
      : undefined
  const info = await register(method, [], signal)
  const key = await wrapping(method, salt, info, base, signal)
  return rotate(book, method, salt, [{ info, key }])
}
export async function updateDevice(
  book: Collection,
  file: string,
  password: string,
  index: number,
  signal: AbortSignal,
) {
  const auth = await authenticate(file, password, index, signal)
  lockAll(auth.book)
  return save(book, auth.policy, auth.root, [auth.root])
}
export async function changeBackup(
  book: Collection,
  file: string,
  password: string,
  index: number,
  signal: AbortSignal,
) {
  const {
    book: old,
    entry,
    policy,
    base,
  } = await authenticate(file, password, index, signal)
  lockAll(old)
  const { method, salt, slots } = policy
  if (method !== "security-key") throw Error("Expected a security key.")
  // Only CryptoKeys and public metadata span the physical key swap.
  return async () => {
    const info = await register(method, slots, signal)
    const key = await wrapping(method, salt, info, base, signal)
    return rotate(book, method, salt, [entry, { info, key }])
  }
}
