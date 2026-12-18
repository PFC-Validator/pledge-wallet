import { argon2idAsync } from "@noble/hashes/argon2.js"

// RFC 9106 section 4, second profile. No work factor is supplied by storage.
export async function passwordKey(password: string, salt: Uint8Array, hkdf = false) {
  if (password.length < 12 || password.length > 1024 || /\p{Cs}/u.test(password))
    throw Error("Use a wallet password of 12 to 1024 characters.")
  const input = new TextEncoder().encode(password)
  try {
    const bytes = await argon2idAsync(input, salt, { m: 65536, p: 4, t: 3, dkLen: 32 })
    try {
      if (hkdf)
        return await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveKey"])
      return await crypto.subtle.importKey("raw", bytes, "AES-KW", false, [
        "wrapKey",
        "unwrapKey",
      ])
    } finally {
      bytes.fill(0)
    }
  } finally {
    input.fill(0)
  }
}

// A fresh random data key for every save. Only the wrapped key leaves Web Crypto.
export async function newVaultKey(password: string, salt: Uint8Array) {
  const wrapping = await passwordKey(password, salt)
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
  ])
  const wrapped = await crypto.subtle.wrapKey("raw", key, wrapping, "AES-KW")
  return { key, wrapped: new Uint8Array(wrapped) }
}

export async function openVaultKey(
  password: string,
  salt: Uint8Array,
  wrapped: Uint8Array<ArrayBuffer>,
) {
  if (wrapped.length !== 40) throw Error("Invalid wrapped key.")
  return crypto.subtle.unwrapKey(
    "raw",
    wrapped,
    await passwordKey(password, salt),
    "AES-KW",
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  )
}
