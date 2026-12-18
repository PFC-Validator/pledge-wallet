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

import { deviceFormat as format, protectedCopy } from "./savedCopy.ts"
type Slot = CredentialInfo & { wrapped: string }
type Policy = {
  format: typeof format
  method: Method
  salt: string
  slots: Slot[]
}
type Copy = Policy & { dataKey: string; iv: string; encrypted: string }
type Entry = { info: CredentialInfo; key: CryptoKey }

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
    return {
      method: copy.method,
      count: copy.slots.length,
      label: copy.slots[0].user.slice(0, 6),
    }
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
  const { secret } = await evaluate(method, [info], signal)
  try {
    return await deriveWrapping(method, salt, info, password, secret)
  } finally {
    secret.fill(0)
  }
}
async function deriveWrapping(
  method: Method,
  salt: string,
  info: CredentialInfo,
  password: CryptoKey | undefined,
  secret: Uint8Array<ArrayBuffer>,
) {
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
  renewal?: { salt: string; base: CryptoKey },
) {
  const copy = parse(file)
  const { method, salt, slots } = copy
  const candidates = method === "security-key" ? slots : [slots[index]]
  if (!candidates[0]) throw Error("Choose an enrolled credential.")
  const base =
    method === "security-key"
      ? await passwordKey(password, decode(salt), true)
      : undefined
  const { info: slot, secret } = await evaluate(method, candidates, signal)
  const { wrapped, ...info } = slot
  try {
    const key = await deriveWrapping(method, salt, info, base, secret)
    const root = await unwrap(wrapped, key)
    const renewed =
      renewal &&
      (await deriveWrapping(method, renewal.salt, info, renewal.base, secret))
    const book = await read(copy, root)
    return {
      book,
      root,
      entry: { info, key },
      renewed,
      base,
      policy: { format, method, salt, slots } as Policy,
    }
  } catch {
    throw Error(
      "Could not unlock the saved copy. Check your credential and any required password.",
    )
  } finally {
    secret.fill(0)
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
  const { salt, entry } = await enrollCredential(method, password, signal)
  return rotate(book, method, salt, [entry])
}
async function enrollCredential(method: Method, password: string, signal: AbortSignal) {
  const salt = encode(fresh())
  const base =
    method === "security-key"
      ? await passwordKey(password, decode(salt), true)
      : undefined
  const info = await register(method, [], signal)
  const key = await wrapping(method, salt, info, base, signal)
  return { salt, entry: { info, key } }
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
// Credential management never commits unrelated session edits. Reopen the
// authenticated snapshot only after all prompts, then lock it even on error.
async function rotateSaved(
  file: string,
  root: CryptoKey,
  method: Method,
  salt: string,
  entries: Entry[],
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const saved = await read(parse(file), root)
  try {
    signal.throwIfAborted()
    return await rotate(saved, method, salt, entries)
  } finally {
    lockAll(saved)
  }
}
export async function changeBackup(
  file: string,
  password: string,
  index: number,
  signal: AbortSignal,
) {
  const {
    book: old,
    root,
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
    return rotateSaved(file, root, method, salt, [entry, { info, key }], signal)
  }
}

// A password change keeps every enrolled key. Derive a fresh wrapper from
// the verified first assertion, then require the other credential if present.
// No plaintext password or PRF output is needed during the physical key swap.
export async function changeProtection(
  file: string,
  password: string,
  method: Method,
  nextPassword: string,
  signal: AbortSignal,
) {
  const current = protection(file)?.method
  if (current !== "passkey" && current !== "security-key")
    throw Error("Expected a credential-protected copy.")
  if (method !== current) {
    const { root, book } = await authenticate(file, password, 0, signal)
    lockAll(book)
    const { salt, entry } = await enrollCredential(method, nextPassword, signal)
    return rotateSaved(file, root, method, salt, [entry], signal)
  }
  if (method !== "security-key") throw Error("Choose a different unlock method.")
  if (password === nextPassword) throw Error("Choose a different wallet password.")
  const salt = encode(fresh())
  const base = await passwordKey(nextPassword, decode(salt), true)
  const auth = await authenticate(file, password, 0, signal, { salt, base })
  lockAll(auth.book)
  if (!auth.renewed) throw Error("Password change failed.")
  const first = { info: auth.entry.info, key: auth.renewed }
  const other = auth.policy.slots.find((slot) => slot.id !== first.info.id)
  const root = auth.root
  if (!other) return rotateSaved(file, root, method, salt, [first], signal)
  const { wrapped: _, ...info } = other
  return async () => {
    const key = await wrapping(method, salt, info, base, signal)
    return rotateSaved(file, root, method, salt, [first, { info, key }], signal)
  }
}
