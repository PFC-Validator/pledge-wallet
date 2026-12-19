import { sha256 } from "@noble/hashes/sha2.js"
import { decode, encode, Tagged } from "cborg"

// Blockchain Commons UR v2. Bytewords (minimal alphabet) and fountain
// selection follow bc-ur and Keystone alias-sampling. See UR-NOTICE.txt.
const alphabet =
  "aeadaoaxaaahamatayasbkbdbnbtbabsbebybgbwbbbzcmchcscfcycwcecackctcxclcpcndkdadsdidedtdrdndwdpdmdldyeheyeoeeecenemetesftfrfnfsfmfhfzfpfwfxfyfefgflfdgagegrgsgtglgwgdgygmgughgohfhghdhkhthphhhlhyhehnhsidiaieihiyioisinimjejzjnjtjljojsjpjkjykpkoktkskkknkgkekikblblalylflslrlplnltloldlelulklgmnmymhmemomumwmdmtmsmknlnyndnsntnnnenboyoeotoxonolospdptpkpypspmplpepfpaprqdqzrerprlrorhrdrkrfryrnrsrtsesasrssskswstspsosgsbsfsntotktitttdtetytltbtstptatnuyuoutueurvtvyvovlvevwvavdvswlwdwmwpwewywswtwnwzwfwkykynylyaytzszoztzczezm".match(
    /../g,
  )!
const digits = new Map(alphabet.map((pair, i) => [pair, i]))
export const maxPayload = 16384
const maxParts = 128
export function readCBOR(data: Uint8Array): unknown {
  if (!data.length || data.length > maxPayload) throw Error("Invalid QR size.")
  return decode(data, {
    strict: true,
    useMaps: true,
    allowBigInt: false,
    allowIndefinite: false,
    allowUndefined: false,
    allowInfinity: false,
    allowNaN: false,
    rejectDuplicateMapKeys: true,
    rejectInvalidUtf8: true,
    tags: Tagged.preserve(37, 303, 304, 305),
  })
}
function crc(data: Uint8Array) {
  let n = -1
  for (const b of data) {
    n ^= b
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  }
  return ~n >>> 0
}
function uint(n: number) {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, n)
  return bytes
}
function words(data: Uint8Array) {
  return [...data, ...uint(crc(data))].map((n) => alphabet[n]).join("")
}
// A failed Bytewords check occurs before any fragments have been mixed.
// Scanners can discard just this frame and keep verified fragments.
export class DamagedFrame extends Error {}
export class MixedCodes extends Error {}
function unpack(text: string) {
  if (text.length % 2 || text.length < 10) throw new DamagedFrame("Incomplete QR.")
  const bytes = Uint8Array.from(text.match(/../g)!, (s) => {
    const digit = digits.get(s)
    if (digit === undefined) throw new DamagedFrame("Invalid Bytewords.")
    return digit
  })
  const data = bytes.subarray(0, -4)
  if (crc(data) !== new DataView(bytes.buffer).getUint32(data.length))
    throw new DamagedFrame("QR checksum mismatch.")
  return data
}

// Emit the systematic frames in a loop so a device can recover missing ones.
export function frames(type: string, data: Uint8Array) {
  if (!data.length || data.length > maxPayload) throw Error("Invalid QR size.")
  const count = Math.ceil(data.length / 140)
  const prefix = "ur:" + type + "/"
  if (count === 1) return [(prefix + words(data)).toUpperCase()]
  const checksum = crc(data)
  const size = Math.ceil(data.length / count)
  return Array.from({ length: count }, (_, i) => {
    const part = new Uint8Array(size)
    part.set(data.subarray(i * size, (i + 1) * size))
    return (
      prefix +
      (i + 1) +
      "-" +
      count +
      "/" +
      words(encode([i + 1, count, data.length, checksum, part]))
    ).toUpperCase()
  })
}

// Later frames can be XOR mixtures. UR seeds xoshiro256** from the
// sequence number and checksum, then samples the degree by Walker's method.
// This generator is only for reconstructing the public transport.
function maskFor(seq: number, count: number, checksum: number) {
  if (seq <= count) return 1n << BigInt(seq - 1)
  const hash = sha256(new Uint8Array([...uint(seq), ...uint(checksum)]))
  const view = new DataView(hash.buffer, hash.byteOffset)
  const s = [0, 8, 16, 24].map((i) => view.getBigUint64(i))
  const u = (n: bigint) => BigInt.asUintN(64, n)
  const rot = (n: bigint, k: bigint) => u(n << k) | (n >> (64n - k))
  function random() {
    const value = u(rot(u(s[1] * 5n), 7n) * 9n)
    const t = u(s[1] << 17n)
    s[2] ^= s[0]
    s[3] ^= s[1]
    s[1] ^= s[2]
    s[0] ^= s[3]
    s[2] ^= t
    s[3] = rot(s[3], 45n)
    return Number(value) / 2 ** 64
  }
  const indexes = Array.from({ length: count }, (_, i) => i)
  const sum = indexes.reduce((v, i) => v + 1 / (i + 1), 0)
  const prob = indexes.map((i) => ((1 / (i + 1)) * count) / sum)
  const aliases = [...indexes]
  const low: number[] = [],
    high: number[] = []
  const classify = (i: number) => (prob[i] < 1 ? low : high).push(i)
  for (let i = count - 1; i >= 0; i--) classify(i)
  while (low.length && high.length) {
    const a = low.pop()!,
      b = high.pop()!
    aliases[a] = b
    prob[b] += prob[a]
    prob[b] -= 1
    classify(b)
  }
  const pick = (length: number) => Math.min(length - 1, Math.floor(random() * length))
  const column = pick(count)
  const degree = (random() < prob[column] ? column : aliases[column]) + 1
  let mask = 0n
  for (let i = 0; i < degree; i++)
    mask |= 1n << BigInt(indexes.splice(pick(indexes.length), 1)[0])
  return mask
}

export function reader(
  expected: "crypto-multi-accounts" | "cosmos-signature" | "cosmos-sign-request",
) {
  const rows = new Map<bigint, { mask: bigint; bytes: Uint8Array }>()
  let identity = "",
    received = 0
  function xor(a: Uint8Array, b: Uint8Array) {
    for (let i = 0; i < a.length; i++) a[i] ^= b[i]
  }
  return (text: string) => {
    if (text.length > 4096 || ++received > 1024) throw Error("QR scan limit.")
    const match = /^ur:([a-z-]+)\/(?:(\d{1,10})-(\d{1,3})\/)?([a-z]+)$/.exec(
      text.trim().toLowerCase(),
    )
    if (!match || match[1] !== expected) throw Error("Wrong QR type.")
    const data = unpack(match[4])
    if (!match[2]) {
      if (identity) throw new MixedCodes("Mixed QR codes.")
      return { data, progress: 1 }
    }
    const part = readCBOR(data)
    if (!Array.isArray(part) || part.length !== 5) throw Error("Unexpected QR frame.")
    const [seq, count, length, checksum, bytes] = part
    if (
      ![seq, count, length, checksum].every(
        (n) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff,
      ) ||
      seq !== Number(match[2]) ||
      count !== Number(match[3]) ||
      seq < 1 ||
      count < 1 ||
      count > maxParts ||
      length < 1 ||
      length > maxPayload ||
      !(bytes instanceof Uint8Array) ||
      !bytes.length ||
      Math.ceil(length / bytes.length) !== count
    )
      throw Error("Invalid QR frame.")
    const id = [count, length, checksum, bytes.length].join("/")
    if (identity && identity !== id) throw new MixedCodes("Mixed QR codes.")
    identity = id
    // Eliminate known pivots, then remove this pivot from every other row.
    // At most one row per source fragment is retained.
    let mask = maskFor(seq, count, checksum)
    for (const [pivot, row] of rows)
      if (mask & pivot) {
        mask ^= row.mask
        xor(bytes, row.bytes)
      }
    if (mask) {
      const pivot = mask & -mask
      for (const row of rows.values())
        if (row.mask & pivot) {
          row.mask ^= mask
          xor(row.bytes, bytes)
        }
      rows.set(pivot, { mask, bytes })
    } else if (bytes.some(Boolean)) throw Error("Inconsistent frame.")
    if (rows.size < count) return { progress: rows.size / count }
    const result = new Uint8Array(count * bytes.length)
    for (let i = 0; i < count; i++)
      result.set(rows.get(1n << BigInt(i))!.bytes, i * bytes.length)
    const message = result.slice(0, length)
    if (crc(message) !== checksum) throw Error("Incomplete QR message.")
    return { data: message, progress: 1 }
  }
}
