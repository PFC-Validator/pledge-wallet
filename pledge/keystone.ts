import { bech32 } from "bech32"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { ripemd160 } from "@noble/hashes/legacy.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { hexToBytes, bytesToHex } from "@noble/hashes/utils.js"
import { encode, Tagged } from "cborg"
import { addressFromBytes } from "../src/utils/addressBytes.ts"
import { derivationPath, parsePath } from "./algorithms.ts"
import { hubChain, terraChain } from "./networks.ts"
import { frames, readCBOR } from "./ur.ts"
import type { Account } from "./account.ts"

// Hardware accounts are session-only public records. They cannot enter a
// Collection, derive sibling keys, export backups or sign software requests.
export type KeystoneAccount = {
  keystone: { fingerprint: number; chainId: typeof hubChain | typeof terraChain }
  algo: "secp256k1"
  address: string
  publicKey: Uint8Array<ArrayBuffer>
  path: string
  coinType: 118 | 330
  label: string
  hub: boolean
  custom: false
}
export type Signer = Account | KeystoneAccount

function map(value: unknown, tag?: number): Map<number, unknown> {
  if (tag !== undefined) {
    if (!(value instanceof Tagged) || value.tag !== tag)
      throw Error("Wrong Keystone tag.")
    value = value.value
  }
  if (
    !(value instanceof Map) ||
    [...value.keys()].some((k) => !Number.isInteger(k) || k < 1 || k > 16)
  )
    throw Error("Invalid Keystone record.")
  return value
}
function address(key: Uint8Array, coin: number) {
  return addressFromBytes(ripemd160(sha256(key)), coin === 118 ? "cosmos" : "terra")
}

// A receive QR is never a Signer. Only accept a bare wallet address or a
// matching scheme without payment instructions, memo or other parameters.
export type ReceiveAddress = {
  address: string
  chainId: typeof hubChain | typeof terraChain
}
export function receiveAddress(text: string): ReceiveAddress | undefined {
  if (text.length > 128) return
  const match = /^(?:(terra|cosmos):(?:\/\/)?)?((?:terra|cosmos)1[a-z0-9]+)$/i.exec(
    text.trim(),
  )
  if (!match) return
  const decoded = bech32.decodeUnsafe(match[2])
  if (!decoded || (match[1] && decoded.prefix !== match[1].toLowerCase())) return
  if (bech32.fromWordsUnsafe(decoded.words)?.length !== 20) return
  return {
    address: match[2].toLowerCase(),
    chainId: decoded.prefix === "cosmos" ? hubChain : terraChain,
  }
}

export class UnsupportedKeystonePath extends Error {}

export function pairAccounts(payload: Uint8Array): KeystoneAccount[] {
  const data = map(readCBOR(payload))
  const fingerprint = data.get(1),
    keys = data.get(2)
  if (
    typeof fingerprint !== "number" ||
    !Number.isInteger(fingerprint) ||
    fingerprint < 0 ||
    fingerprint > 0xffffffff ||
    !Array.isArray(keys) ||
    !keys.length ||
    keys.length > 64
  )
    throw Error("Invalid public account export.")
  const accounts: KeystoneAccount[] = []
  for (const item of keys) {
    const hd = map(item, 303)
    if ((hd.has(1) && hd.get(1) !== false) || (hd.has(2) && hd.get(2) !== false))
      throw Error("Only public keys can be paired.")
    if (!hd.has(6)) continue
    const origin = map(hd.get(6), 304)
    const path = origin.get(1)
    if (!Array.isArray(path) || path.length !== 10) continue
    const coin = path[2],
      index = path[8]
    if (
      (coin !== 118 && coin !== 330) ||
      path[0] !== 44 ||
      path[4] !== 0 ||
      path[6] !== 0 ||
      path[1] !== true ||
      path[3] !== true ||
      path[5] !== true ||
      path[7] !== false ||
      path[9] !== false
    )
      continue
    const key = hd.get(3)
    if (
      (origin.has(2) && origin.get(2) !== fingerprint) ||
      (origin.has(3) && origin.get(3) !== 5) ||
      !(key instanceof Uint8Array) ||
      key.length !== 33 ||
      !secp256k1.utils.isValidPublicKey(key, true)
    )
      throw Error("Invalid Keystone public key or origin.")
    const hub = coin === 118
    const account: KeystoneAccount = {
      keystone: { fingerprint, chainId: hub ? hubChain : terraChain },
      algo: "secp256k1",
      coinType: coin,
      path: derivationPath(coin, index),
      publicKey: key.slice(),
      address: address(key, coin),
      hub,
      custom: false,
      label: "Keystone · secp256k1",
    }
    if (accounts.some((a) => a.address === account.address || a.path === account.path))
      throw Error("Duplicate Keystone account.")
    accounts.push(account)
  }
  if (!accounts.length) throw new UnsupportedKeystonePath("No supported account.")
  return accounts
}

// Cosmos UR registry fields from @keystonehq/bc-ur-registry-cosmos.
// Only the checked document from a typed review can reach this exchange.
export function deviceReview(
  account: Signer,
  chain: string,
  action: string,
  bytes: Uint8Array,
  mode: "direct" | "amino",
) {
  if (!account.keystone) return
  const { coin, index } = parsePath(account.path)
  const key = account.publicKey.slice()
  const { fingerprint, chainId } = account.keystone
  if (
    chain !== chainId ||
    coin !== account.coinType ||
    chain !== (coin === 118 ? hubChain : terraChain) ||
    account.address !== address(key, coin) ||
    !["Send", "Delegate", "Vote"].includes(action)
  )
    throw Error(
      "Keystone supports only sends, delegations and votes on the paired network.",
    )
  const original = bytes.slice()
  const id = hexToBytes(crypto.randomUUID().replaceAll("-", ""))
  const path = new Map<number, unknown>([
    [1, [44, true, coin, true, 0, true, 0, false, index, false]],
    [2, fingerprint],
  ])
  const message = encode(
    new Map<number, unknown>([
      [1, new Tagged(37, id)],
      [2, original],
      [3, mode === "direct" ? 2 : 1],
      [4, [new Tagged(304, path)]],
      [5, [account.address]],
      [6, "Pledge Wallet"],
    ]),
  )
  const codes = frames("cosmos-sign-request", message)
  let used = false
  function check(response: Uint8Array) {
    if (used || response.length > 256) throw Error("Invalid signature response.")
    const record = map(readCBOR(response))
    const request = record.get(1),
      signature = record.get(2),
      pub = record.get(3)
    if (
      record.size !== 3 ||
      !(request instanceof Tagged) ||
      request.tag !== 37 ||
      !(request.value instanceof Uint8Array) ||
      bytesToHex(request.value) !== bytesToHex(id) ||
      !(pub instanceof Uint8Array) ||
      bytesToHex(pub) !== bytesToHex(key) ||
      !(signature instanceof Uint8Array) ||
      signature.length !== 64 ||
      !secp256k1.verify(signature, original, key, {
        prehash: true,
        format: "compact",
        lowS: true,
      })
    )
      throw Error("Signature does not match this request.")
    return signature
  }
  return {
    codes,
    check,
    finish(response?: Uint8Array) {
      if (!response) throw Error("Scan the Keystone signature.")
      const signature = check(response)
      used = true
      return signature
    },
  }
}
export type DeviceReview = NonNullable<ReturnType<typeof deviceReview>>
