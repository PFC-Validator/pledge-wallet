// WebAuthn is invoked only from the extension's wallet page. The credential
// signs an assertion and supplies PRF output. It never signs a Cosmos message.
import { p256 } from "@noble/curves/nist.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { concatBytes } from "@noble/hashes/utils.js"
import { base64urlnopad } from "@scure/base"

function equalBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}
export type Method = "passkey" | "security-key"
export type CredentialInfo = {
  id: string
  publicKey: string
  user: string
  input: string
}
const text = new TextEncoder()
export const encode = (bytes: Uint8Array) => base64urlnopad.encode(bytes)
export function decode(value: string, length?: number) {
  if (typeof value !== "string" || !value || value.length > 1400)
    throw Error("Invalid credential.")
  const bytes = Uint8Array.from(base64urlnopad.decode(value))
  if (
    bytes.length > 1023 ||
    (length !== undefined && bytes.length !== length) ||
    encode(bytes) !== value
  )
    throw Error("Invalid credential.")
  return bytes
}
export const fresh = () => crypto.getRandomValues(new Uint8Array(32))

function origin() {
  if (
    __EXTENSION_PROTOCOL__ !== "chrome-extension:" ||
    window.top !== window ||
    location.protocol !== __EXTENSION_PROTOCOL__ ||
    location.origin !== chrome.runtime.getURL("").replace(/\/$/, "") ||
    !window.PublicKeyCredential ||
    !navigator.credentials
  ) {
    throw Error("Open this wallet in a browser that supports extension passkeys.")
  }
  return location.origin
}

function attachment(mode: Method) {
  return mode === "passkey" ? "platform" : "cross-platform"
}
function descriptor(c: CredentialInfo, mode: Method): PublicKeyCredentialDescriptor {
  return {
    type: "public-key",
    id: decode(c.id),
    transports: mode === "passkey" ? ["internal"] : ["usb", "nfc"],
  }
}

// Chromium scopes the default extension RP ID to the complete origin.
// Accept no parent domain, dApp-supplied RP ID or cross-origin ceremony.
export function verifyContext(
  expected: string,
  challenge: Uint8Array,
  type: "webauthn.create" | "webauthn.get",
  mode: Method,
  client: ArrayBuffer,
  data: Uint8Array,
) {
  const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(client))
  const flags = data[32]
  if (
    parsed.type !== type ||
    parsed.origin !== expected ||
    parsed.challenge !== encode(challenge) ||
    parsed.crossOrigin !== false ||
    parsed.topOrigin !== undefined ||
    data.length < 37 ||
    !equalBytes(data.subarray(0, 32), sha256(text.encode(expected))) ||
    (flags & 5) !== 5 ||
    Boolean(flags & 64) !== (type === "webauthn.create") ||
    (flags & 16 && !(flags & 8)) ||
    (mode === "security-key" && flags & 24)
  )
    throw Error("Could not verify the credential, origin or user verification.")
}

// A browser timeout is a hint. Callers also check their deadline at commit.
const limits = new WeakMap<AbortSignal, () => number>()
export function limitPrompts(signal: AbortSignal, remaining: () => number) {
  limits.set(signal, remaining)
}
function promptTimeout(signal: AbortSignal) {
  const ms = Math.floor(limits.get(signal)?.() ?? 90000)
  if (ms <= 0) throw Error("Verification expired. Try again.")
  return Math.min(90000, ms)
}

const ES256 = -7
const RS256 = -257
const rsaPrefix = "rs256:"
const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }

// Preserve the raw uncompressed ES256 key used by existing v3 wallets.
// The tag is outside the base64url alphabet and bound into the wrapping key.
export function credentialKey(value: string) {
  if (typeof value !== "string") throw Error("Invalid credential key.")
  if (value.startsWith(rsaPrefix)) {
    const bytes = decode(value.slice(rsaPrefix.length))
    if (bytes.length < 256 || bytes.length > 600 || bytes[0] !== 0x30)
      throw Error("Invalid RSA credential key.")
    return { algorithm: RS256, bytes }
  }
  const bytes = decode(value, 65)
  if (bytes[0] !== 4) throw Error("Invalid EC credential key.")
  return { algorithm: ES256, bytes }
}

async function rsaKey(spki: ArrayBuffer) {
  const key = await crypto.subtle.importKey("spki", spki, rsa, true, ["verify"])
  const { modulusLength } = key.algorithm as RsaHashedKeyAlgorithm
  if (modulusLength < 2048 || modulusLength > 4096)
    throw Error("Unsupported RSA credential size.")
  return key
}

export async function registrationKey(algorithm: number, spki: ArrayBuffer) {
  if (algorithm === RS256) {
    const key = await rsaKey(spki)
    const canonical = await crypto.subtle.exportKey("spki", key)
    return rsaPrefix + encode(new Uint8Array(canonical))
  }
  if (algorithm !== ES256) throw Error("Unsupported credential algorithm.")
  const key = await crypto.subtle.importKey(
    "spki",
    spki,
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  )
  return encode(new Uint8Array(await crypto.subtle.exportKey("raw", key)))
}

export async function verifyAssertion(
  publicKey: string,
  signature: ArrayBuffer,
  data: Uint8Array<ArrayBuffer>,
  clientDataJSON: ArrayBuffer,
) {
  const key = credentialKey(publicKey)
  const signed = concatBytes(data, sha256(new Uint8Array(clientDataJSON)))
  if (key.algorithm === RS256) {
    const rsaPublicKey = await rsaKey(key.bytes.buffer)
    return crypto.subtle.verify(rsa.name, rsaPublicKey, signature, signed)
  }
  return p256.verify(new Uint8Array(signature), signed, key.bytes, {
    format: "der",
    lowS: false,
    prehash: true,
  })
}

export class PrfUnavailable extends Error {}

export async function register(
  mode: Method,
  exclude: CredentialInfo[],
  signal: AbortSignal,
) {
  const expected = origin()
  const challenge = fresh(),
    user = fresh()
  const name =
    "Pledge Wallet " +
    new Date().toISOString().slice(0, 10) +
    " · " +
    encode(user).slice(0, 6)
  signal.throwIfAborted()
  const c = await navigator.credentials.create({
    signal,
    publicKey: {
      challenge,
      timeout: promptTimeout(signal),
      rp: { name: "Pledge Wallet" },
      user: {
        id: user,
        name,
        displayName: name,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: ES256 },
        { type: "public-key", alg: RS256 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: attachment(mode),
        userVerification: "required",
        residentKey: mode === "passkey" ? "required" : "discouraged",
      },
      excludeCredentials: exclude.map((c) => descriptor(c, mode)),
      attestation: "none",
      // Windows Hello may report PRF disabled without an input on create.
      // Discard this probe. Only a verified assertion with a separate input
      // can supply the secret for the vault. Keep USB/NFC enrollment unchanged.
      extensions: { prf: mode === "passkey" ? { eval: { first: fresh() } } : {} },
    },
  })
  signal.throwIfAborted()
  if (
    !(c instanceof PublicKeyCredential) ||
    !(c.response instanceof AuthenticatorAttestationResponse) ||
    c.authenticatorAttachment !== attachment(mode) ||
    exclude.some((old) => old.id === c.id)
  )
    throw Error("Choose a compatible, different authenticator.")
  // Stop before a second prompt when the authenticator reports no PRF.
  // The unusable credential may remain on the authenticator.
  if (c.getClientExtensionResults().prf?.enabled === false)
    throw new PrfUnavailable(
      "This credential doesn’t support WebAuthn PRF, which the wallet needs for encryption. No changes were saved.",
    )
  const data = new Uint8Array(c.response.getAuthenticatorData())
  verifyContext(
    expected,
    challenge,
    "webauthn.create",
    mode,
    c.response.clientDataJSON,
    data,
  )
  const key = c.response.getPublicKey()
  const length = data[53] * 256 + data[54]
  if (
    !key ||
    !length ||
    length > 1023 ||
    data.length <= 55 + length ||
    !equalBytes(new Uint8Array(c.rawId), data.subarray(55, 55 + length))
  )
    throw Error("Invalid credential registration.")
  const publicKey = await registrationKey(c.response.getPublicKeyAlgorithm(), key)
  signal.throwIfAborted()
  if (exclude.some((old) => old.publicKey === publicKey))
    throw Error("Use a different key for backup.")
  return {
    id: encode(new Uint8Array(c.rawId)),
    publicKey,
    user: encode(user),
    input: encode(fresh()),
  }
}

// Match the returned raw ID before checking the assertion and using its PRF.
// A single candidate also covers enrollment and operations tied to one key.
export async function evaluate<T extends CredentialInfo>(
  mode: Method,
  candidates: T[],
  signal: AbortSignal,
) {
  const expected = origin()
  const challenge = fresh()
  signal.throwIfAborted()
  if (!candidates.length) throw Error("Choose an enrolled credential.")
  const input = (info: CredentialInfo) => ({ first: decode(info.input, 32) })
  const prf =
    candidates.length === 1
      ? { eval: input(candidates[0]) }
      : {
          evalByCredential: Object.fromEntries(candidates.map((c) => [c.id, input(c)])),
        }
  const c = await navigator.credentials.get({
    signal,
    publicKey: {
      challenge,
      timeout: promptTimeout(signal),
      userVerification: "required",
      allowCredentials: candidates.map((info) => descriptor(info, mode)),
      extensions: { prf },
    },
  })
  signal.throwIfAborted()
  if (
    !(c instanceof PublicKeyCredential) ||
    !(c.response instanceof AuthenticatorAssertionResponse) ||
    c.authenticatorAttachment !== attachment(mode)
  )
    throw Error("Use the enrolled credential.")
  const id = encode(new Uint8Array(c.rawId))
  const info = candidates.find((c) => c.id === id)
  if (!info) throw Error("Use the enrolled credential.")
  const { authenticatorData, clientDataJSON, signature, userHandle } = c.response
  const data = new Uint8Array(authenticatorData)
  verifyContext(expected, challenge, "webauthn.get", mode, clientDataJSON, data)
  if (
    (userHandle !== null && encode(new Uint8Array(userHandle)) !== info.user) ||
    !(await verifyAssertion(info.publicKey, signature, data, clientDataJSON))
  )
    throw Error("Invalid passkey assertion.")
  signal.throwIfAborted()
  const result = c.getClientExtensionResults().prf?.results?.first
  if (!(result instanceof ArrayBuffer) || result.byteLength !== 32)
    throw new PrfUnavailable(
      "Verification did not return the WebAuthn PRF value needed for decryption. No changes were saved.",
    )
  return { info, secret: new Uint8Array(result) }
}
