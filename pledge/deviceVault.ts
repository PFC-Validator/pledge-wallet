import {
  easyBook,
  openWords,
  sealWords,
  validateSeal,
  words,
  type SealedWords,
} from "./easyRecovery.ts"
import {
  encryptCollection,
  decryptCollection,
  lockAll,
  maxBackupSize,
  restoreCollection,
  saveCollection,
  type Collection,
} from "./account.ts"
import { passwordKey } from "./vault.ts"
import {
  encode,
  decode,
  credentialKey,
  fresh,
  register,
  evaluate,
  type Method,
  type CredentialInfo,
} from "./passkeys.ts"

const format = "pledge-wallet/device/v3"
export { format as deviceFormat }
export function protectedCopy(file: string | null | undefined) {
  if (file == null) return false
  try {
    return JSON.parse(file)?.format === format
  } catch {
    return false
  }
}

const easyRoots = new WeakSet<object>()
export function hasEasyRoot(book?: Collection) {
  const root = book?.groups[0]?.root
  return !!root && easyRoots.has(root)
}
// Legacy Easy Wallet records omit access. Their first slot is the platform
// passkey. Explicit hardware policies contain only external credentials.
type HardwareAccess = "key" | "password-key"
export type EasyAccess = "passkey" | HardwareAccess
type Slot = CredentialInfo & { wrapped: string }
type Policy = { format: typeof format; salt: string; slots: Slot[] } & (
  | { method: Method }
  | { method: "quick"; passwordWrapped: string }
  | { method: "easy"; recovery: SealedWords; access?: HardwareAccess }
)
type Copy = Policy & { dataKey: string; iv: string; encrypted: string }
type Entry = { info: CredentialInfo; key: CryptoKey }

function parse(file: string): Copy {
  if (file.length > maxBackupSize) throw Error()
  const copy = JSON.parse(file)
  if (
    copy.format !== format ||
    !["passkey", "security-key", "easy", "quick"].includes(copy.method) ||
    (copy.access !== undefined &&
      (copy.method !== "easy" || !["key", "password-key"].includes(copy.access))) ||
    !Array.isArray(copy.slots) ||
    copy.slots.length < 1 ||
    copy.slots.length >
      (copy.method === "easy"
        ? copy.access
          ? 2
          : 3
        : copy.method === "security-key"
          ? 2
          : 1) ||
    typeof copy.iv !== "string" ||
    typeof copy.encrypted !== "string"
  )
    throw Error()
  decode(copy.salt, 32)
  decode(copy.dataKey, 40)
  const seen = new Set()
  for (const slot of copy.slots) {
    decode(slot.id)
    credentialKey(slot.publicKey)
    decode(slot.user, 32)
    decode(slot.input, 32)
    decode(slot.wrapped, 40)
    if (seen.has(slot.id) || seen.has(slot.publicKey)) throw Error()
    seen.add(slot.id)
    seen.add(slot.publicKey)
  }
  const {
    method,
    salt,
    slots,
    recovery,
    access,
    passwordWrapped,
    dataKey,
    iv,
    encrypted,
  } = copy
  if (method === "easy") validateSeal(recovery)
  if (method === "quick") decode(passwordWrapped, 40)
  const policy =
    method === "easy"
      ? { format, method, salt, slots, recovery, access }
      : method === "quick"
        ? { format, method, salt, slots, passwordWrapped }
        : { format, method, salt, slots }
  if (JSON.stringify({ ...policy, dataKey, iv, encrypted }) !== file) throw Error()
  return copy
}
export function protection(file: string | null | undefined) {
  if (!file || !protectedCopy(file)) return
  try {
    const copy = parse(file)
    return {
      method: copy.method,
      access: copy.method === "easy" ? copy.access : undefined,
      count: copy.slots.length,
      label: copy.slots[0].user.slice(0, 6),
    }
  } catch {
    return { method: "invalid" as const, count: 0 }
  }
}

// Password + security key combines a non-extractable Argon2id key with the
// credential PRF. Other credentials use the PRF as input with a public salt.
function needsPassword(method: Method, easy?: EasyAccess) {
  return easy ? easy === "password-key" : method === "security-key"
}
async function wrapping(
  method: Method,
  salt: string,
  info: CredentialInfo,
  password: CryptoKey | undefined,
  signal: AbortSignal,
  easy?: EasyAccess,
) {
  const { secret } = await evaluate(method, [info], signal)
  try {
    return await deriveWrapping(method, salt, info, password, secret, easy)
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
  easy?: EasyAccess,
) {
  if (
    needsPassword(method, easy) !== !!password ||
    (easy && easy !== "passkey" && method !== "security-key")
  )
    throw Error("Incorrect unlock factors.")
  const context = !easy
    ? format
    : easy === "passkey"
      ? "pledge-wallet/easy-unlock/v1"
      : "pledge-wallet/easy-unlock/v1/" + easy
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
          context,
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
function unwrap(wrapped: string, by: CryptoKey, allowRewrap = false) {
  return crypto.subtle.unwrapKey(
    "raw",
    decode(wrapped, 40),
    by,
    "AES-KW",
    { name: "AES-KW", length: 256 },
    allowRewrap,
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
  method: Method | { password: CryptoKey },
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
  if (typeof method === "string")
    return save(book, { format, method, salt, slots }, root, checks)
  // Quick unlock is an alternative to the password. Neither wrapping key
  // depends on the other. Authenticate both wrappers in the same GCM header.
  const passwordWrapped = await wrap(root, method.password)
  checks.push(await unwrap(passwordWrapped, method.password))
  return save(
    book,
    { format, method: "quick", salt, slots, passwordWrapped },
    root,
    checks,
  )
}
async function authenticate(
  file: string,
  password: string,
  index: number,
  signal: AbortSignal,
  renewal?: { salt: string; base: CryptoKey },
) {
  const copy = parse(file)
  if (copy.method === "quick")
    throw Error("Choose quick unlock or your wallet password.")
  const { method, salt, slots } = copy
  const candidates = method === "security-key" ? slots : [slots[index]]
  if (!candidates[0]) throw Error("Choose an enrolled credential.")
  const easy = copy.method === "easy" ? (copy.access ?? "passkey") : undefined
  const kind =
    method === "easy"
      ? easy === "passkey" && index === 0
        ? "passkey"
        : "security-key"
      : method
  const base = needsPassword(kind, easy)
    ? await passwordKey(password, decode(salt), true)
    : undefined
  const { info: slot, secret } = await evaluate(kind, candidates, signal)
  const { wrapped, ...info } = slot
  try {
    const key = await deriveWrapping(kind, salt, info, base, secret, easy)
    const root = await unwrap(wrapped, key)
    const renewed =
      renewal &&
      (await deriveWrapping(kind, renewal.salt, info, renewal.base, secret, easy))
    const book = await read(copy, root)
    return {
      book,
      root,
      entry: { info, key },
      renewed,
      base,
      policy:
        method === "easy"
          ? ({
              format,
              method,
              salt,
              slots,
              recovery: copy.recovery,
              access: copy.access,
            } as Policy)
          : ({ format, method, salt, slots } as Policy),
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
  const auth = await authenticate(file, password, index, signal)
  if (auth.policy.method === "easy" && auth.book.groups[0]?.root)
    easyRoots.add(auth.book.groups[0].root)
  return auth.book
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

// Enable only on a password-protected snapshot. Authenticate it before any
// prompt and keep the extra decrypted collection closed during WebAuthn.
export async function enableQuickUnlock(
  file: string,
  password: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (protectedCopy(file)) throw Error("Expected a password-only saved copy.")
  lockAll(await restoreCollection(file, password))
  signal.throwIfAborted()
  const salt = encode(fresh())
  const base = await passwordKey(password, decode(salt, 32))
  const info = await register("passkey", [], signal)
  const key = await wrapping("passkey", salt, info, undefined, signal)
  signal.throwIfAborted()
  const saved = await restoreCollection(file, password)
  try {
    signal.throwIfAborted()
    const next = await rotate(saved, { password: base }, salt, [{ info, key }])
    signal.throwIfAborted()
    return next
  } finally {
    lockAll(saved)
  }
}

// Only unlock may choose the credential path. Every write uses the password,
// including when the user initially opened this wallet via quick unlock.
async function authenticateQuick(
  file: string,
  factor: { password: string } | "passkey",
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const copy = parse(file)
  if (copy.method !== "quick") throw Error("Expected quick unlock.")
  const { method, salt, slots, passwordWrapped } = copy
  const slot = slots[0]
  const key =
    factor === "passkey"
      ? await wrapping("passkey", salt, slot, undefined, signal)
      : await passwordKey(factor.password, decode(salt, 32))
  signal.throwIfAborted()
  try {
    const root = await unwrap(
      factor === "passkey" ? slot.wrapped : passwordWrapped,
      key,
    )
    const book = await read(copy, root)
    if (signal.aborted) lockAll(book)
    signal.throwIfAborted()
    return {
      book,
      root,
      policy: { format, method, salt, slots, passwordWrapped } as Policy,
    }
  } catch {
    signal.throwIfAborted()
    throw Error(
      "Could not unlock the saved copy. Check your wallet password or passkey.",
    )
  }
}

export async function unlockQuick(
  file: string,
  password: string | undefined,
  signal: AbortSignal,
) {
  const factor = password === undefined ? "passkey" : { password }
  return (await authenticateQuick(file, factor, signal)).book
}

export async function updateQuick(
  book: Collection,
  file: string,
  password: string,
  signal: AbortSignal,
) {
  const auth = await authenticateQuick(file, { password }, signal)
  lockAll(auth.book)
  const next = await save(book, auth.policy, auth.root, [auth.root])
  signal.throwIfAborted()
  return next
}

async function verifiedPasswordCopy(
  book: Collection,
  password: string,
  signal: AbortSignal,
) {
  const encrypted = await saveCollection(book, password)
  signal.throwIfAborted()
  lockAll(await restoreCollection(encrypted, password))
  signal.throwIfAborted()
  return encrypted
}

// Removal and password changes discard both old wrappers and rotate the
// encryption key. They never persist unrelated edits from the open session.
export async function disableQuickUnlock(
  file: string,
  currentPassword: string,
  nextPassword: string | undefined,
  signal: AbortSignal,
) {
  if (nextPassword === currentPassword)
    throw Error("Choose a different wallet password.")
  const { book } = await authenticateQuick(file, { password: currentPassword }, signal)
  try {
    return await verifiedPasswordCopy(book, nextPassword ?? currentPassword, signal)
  } finally {
    lockAll(book)
  }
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
  if (auth.policy.method === "easy") checkEasyRoot(book, auth.book)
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
  const copy = parse(file)
  const saved = await read(copy, root)
  try {
    signal.throwIfAborted()
    if (copy.method === "easy") {
      const bytes = await openWords(copy.recovery, root)
      try {
        return await saveEasy(
          saved,
          salt,
          entries,
          bytes,
          method === "passkey" ? undefined : "password-key",
        )
      } finally {
        bytes.fill(0)
      }
    }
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

// Only the authenticated saved snapshot belongs in a credential change.
export async function changePasswordCopy(
  file: string,
  current: string,
  next: string | undefined,
  signal: AbortSignal,
) {
  if (protectedCopy(file)) throw Error("Use the enrolled credential.")
  if (next === current) throw Error("Choose a different wallet password.")
  const saved = await restoreCollection(file, current)
  try {
    signal.throwIfAborted()
    if (next === undefined)
      return await enrollDevice(saved, null, "passkey", "", signal)
    return await verifiedPasswordCopy(saved, next, signal)
  } finally {
    lockAll(saved)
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
  const policy = protection(file)
  const easy = policy?.method === "easy" && policy.access === "password-key"
  const current = easy ? "security-key" : policy?.method
  if (current !== "passkey" && current !== "security-key")
    throw Error("Expected a credential-protected copy.")
  if (method !== current) {
    const { root, book } = await authenticate(file, password, 0, signal)
    lockAll(book)
    if (easy) {
      const salt = encode(fresh())
      const info = await register("passkey", [], signal)
      const key = await wrapping("passkey", salt, info, undefined, signal, "passkey")
      return rotateSaved(file, root, "passkey", salt, [{ info, key }], signal)
    }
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
    const key = await wrapping(
      method,
      salt,
      info,
      base,
      signal,
      easy ? "password-key" : undefined,
    )
    return rotateSaved(file, root, method, salt, [first, { info, key }], signal)
  }
}

// Easy Wallet is the first group in its saved collection. Saving extra
// accounts must never reassign the sealed phrase to another wallet.
function checkEasyRoot(book: Collection, previous: Collection) {
  if (!book.groups[0]?.root || book.groups[0].root.id !== previous.groups[0]?.root?.id)
    throw Error("Reopen the original Easy Wallet to continue.")
}

async function saveEasy(
  book: Collection,
  salt: string,
  entries: Entry[],
  bytes: Uint8Array<ArrayBuffer>,
  access?: HardwareAccess,
) {
  const root = await crypto.subtle.generateKey({ name: "AES-KW", length: 256 }, true, [
    "wrapKey",
    "unwrapKey",
  ])
  const recovery = await sealWords(bytes, root)
  const slots: Slot[] = [],
    checks: CryptoKey[] = []
  for (const { info, key } of entries) {
    const wrapped = await wrap(root, key)
    const check = await unwrap(wrapped, key)
    const verified = await openWords(recovery, check)
    try {
      if (!verified.every((b, i) => b === bytes[i]))
        throw Error("Recovery verification failed.")
    } finally {
      verified.fill(0)
    }
    slots.push({ ...info, wrapped })
    checks.push(check)
  }
  return save(
    book,
    { format, method: "easy", salt, slots, recovery, access },
    root,
    checks,
  )
}

export async function enrollEasy(
  bytes: Uint8Array<ArrayBuffer>,
  signal: AbortSignal,
  access: EasyAccess,
  password: string,
) {
  if (!["passkey", "key", "password-key"].includes(access))
    throw Error("Choose an unlock method.")
  const book = await easyBook(bytes)
  try {
    const salt = encode(fresh())
    const method = access === "passkey" ? "passkey" : "security-key"
    const base = needsPassword(method, access)
      ? await passwordKey(password, decode(salt), true)
      : undefined
    const info = await register(method, [], signal)
    const key = await wrapping(method, salt, info, base, signal, access)
    const file = await saveEasy(
      book,
      salt,
      [{ info, key }],
      bytes,
      access === "passkey" ? undefined : access,
    )
    easyRoots.add(book.groups[0].root!)
    return { file, book }
  } catch (error) {
    lockAll(book)
    throw error
  }
}

// Only re-encrypt the previously saved collection. Keep no extra decrypted
// collection open during additional prompts. Rotation requires fresh PRF
// output from each credential that will survive the change.
type KeyChange =
  | { action: "add" }
  | { action: "remove"; keep: number }
  | { action: "replace"; keep: number }
export async function editEasyKeys(
  book: Collection,
  file: string,
  change: KeyChange,
  signal: AbortSignal,
) {
  const keep = change.action === "add" ? 0 : change.keep
  const copy = parse(file)
  if (
    copy.method !== "easy" ||
    copy.access !== undefined ||
    !copy.slots[keep] ||
    (change.action === "replace" && keep === 0) ||
    (change.action === "remove" && copy.slots.length <= (keep ? 2 : 1))
  )
    throw Error("Choose an enrolled security key.")
  const auth = await authenticate(
    file,
    "",
    change.action === "replace" ? keep : 0,
    signal,
  )
  lockAll(auth.book)
  checkEasyRoot(book, auth.book)
  const { policy, entry } = auth
  if (policy.method !== "easy") throw Error("Expected an Easy Wallet.")
  const { slots, salt, recovery } = policy
  const enroll = async (method: Method) => {
    const info = await register(method, slots, signal)
    const key = await wrapping(method, salt, info, undefined, signal, "passkey")
    return { info, key }
  }
  let entries: Entry[] = [entry]
  if (change.action === "add") {
    if (slots.length >= 3) throw Error("Two security keys already enrolled.")
    const { info, key } = await enroll("security-key")
    // Rewrap inside Web Crypto only after verifying the existing snapshot.
    const wrapped = await wrap(await unwrap(slots[0].wrapped, entry.key, true), key)
    const saved = await read(copy, auth.root)
    try {
      return await save(
        saved,
        { ...policy, slots: [...slots, { ...info, wrapped }] },
        auth.root,
        [auth.root, await unwrap(wrapped, key)],
      )
    } finally {
      lockAll(saved)
    }
  }
  if (change.action === "replace") {
    entries = [await enroll("passkey"), entry]
  } else if (keep) {
    const survivor = await authenticate(file, "", keep, signal)
    lockAll(survivor.book)
    entries.push(survivor.entry)
  }
  signal.throwIfAborted()
  const saved = await read(copy, auth.root)
  try {
    const bytes = await openWords(recovery, auth.root)
    try {
      return await saveEasy(saved, salt, entries, bytes)
    } finally {
      bytes.fill(0)
    }
  } finally {
    lockAll(saved)
  }
}

// A hardware-only policy has no platform credential to fall back to.
// Verify the retained key before a swap, and never hold an open collection,
// password or plaintext recovery words in the continuation.
export async function prepareEasyHardwareChange(
  book: Collection,
  file: string,
  action: "add" | "replace" | "remove",
  keep: number,
  password: string,
  signal: AbortSignal,
) {
  const copy = parse(file)
  if (
    copy.method !== "easy" ||
    !copy.access ||
    !copy.slots[keep] ||
    copy.slots.length !== (action === "add" ? 1 : 2)
  )
    throw Error("Choose an enrolled security key.")
  const {
    book: previous,
    root,
    entry,
    base,
  } = await authenticate(file, password, keep, signal)
  lockAll(previous)
  checkEasyRoot(book, previous)
  signal.throwIfAborted()
  const { access, salt, slots, recovery } = copy
  const rotateKeys = async (entries: Entry[]) => {
    signal.throwIfAborted()
    const saved = await read(copy, root)
    try {
      const bytes = await openWords(recovery, root)
      try {
        return await saveEasy(saved, salt, entries, bytes, access)
      } finally {
        bytes.fill(0)
      }
    } finally {
      lockAll(saved)
    }
  }
  if (action === "remove") return rotateKeys([entry])
  return async () => {
    const info = await register("security-key", slots, signal)
    const key = await wrapping("security-key", salt, info, base, signal, access)
    return rotateKeys([entry, { info, key }])
  }
}

export async function revealEasy(
  book: Collection,
  file: string,
  index: number,
  signal: AbortSignal,
  password: string,
) {
  const auth = await authenticate(file, password, index, signal)
  lockAll(auth.book)
  checkEasyRoot(book, auth.book)
  if (auth.policy.method !== "easy") throw Error("Expected an Easy Wallet.")
  const bytes = await openWords(auth.policy.recovery, auth.root)
  try {
    const recreated = await easyBook(bytes)
    try {
      checkEasyRoot(book, recreated)
    } finally {
      lockAll(recreated)
    }
    signal.throwIfAborted()
    return words(bytes)
  } finally {
    bytes.fill(0)
  }
}
