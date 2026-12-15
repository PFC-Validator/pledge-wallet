import { bech32 } from "bech32"
import { base58 } from "@scure/base"
import { keccak_256 } from "@noble/hashes/sha3.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { ed25519 } from "@noble/curves/ed25519.js"
import { denoms } from "./bankAssets.ts"

export const terraAssets = {
  LUNA: "uluna",
  "USDC.n": denoms["USDC.n"],
  "USDC.inj": "ibc/E8481AD838C31D4FC12A504B10F9B4E2F830F8818D2735C2FFC707579B5FA60B",
  ATOM: "ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2",
  OSMO: "ibc/0471F1C4E7AFD3F07702BEF6DC365268D64570F7C1FDC98EA6098DD6DE59817B",
}
export type Coin = keyof typeof terraAssets
export type Destination = {
  id: string
  name: string
  prefix: string
  symbol: string
  denom: string
  channel: string
  domain?: number
}
const usdc = (
  id: string,
  name: string,
  denom: string,
  domain: number,
): Destination => ({
  id,
  name,
  denom,
  domain,
  channel: "channel-253",
  symbol: "USDC",
  prefix: id === "solana" ? "solana" : "0x",
})
// Each entry binds a reviewed ICS-20 channel or CCTP domain and destination mint.
export const destinations: Destination[] = [
  {
    id: "osmosis-1",
    name: "Osmosis",
    prefix: "osmo",
    symbol: "OSMO",
    denom: "uosmo",
    channel: "channel-1",
  },
  {
    id: "cosmoshub-4",
    name: "Cosmos Hub",
    prefix: "cosmos",
    symbol: "ATOM",
    denom: "uatom",
    channel: "channel-0",
  },
  {
    id: "noble-1",
    name: "Noble",
    prefix: "noble",
    symbol: "USDC.n",
    denom: "uusdc",
    channel: "channel-253",
  },
  usdc("8453", "Base", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", 6),
  usdc("1", "Ethereum", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 0),
  usdc("solana", "Solana", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", 5),
]
export const sources = {
  terra2: {
    id: "phoenix-1",
    name: "Terra",
    prefix: "terra",
    symbol: "LUNA",
    denom: "uluna",
  },
  cosmoshub: {
    id: "cosmoshub-4",
    name: "Cosmos Hub",
    prefix: "cosmos",
    symbol: "ATOM",
    denom: "uatom",
  },
  osmosis: {
    id: "osmosis-1",
    name: "Osmosis",
    prefix: "osmo",
    symbol: "OSMO",
    denom: "uosmo",
  },
} as const
export type Source = keyof typeof sources
export const isSource = (slug: string): slug is Source => Object.hasOwn(sources, slug)
export const osmoLuna =
  "ibc/785AFEC6B3741100D15E7AF01374E3C4C36F24888E96479B1C33F5C71F364EF9"
export const osmoUsdc =
  "ibc/498A0751C798A0D9A389AA3691123DADA57DAA4FE165D5C75894505B876BA6E4"
export const originAssets: Record<Source, Partial<Record<Coin, string>>> = {
  terra2: terraAssets,
  cosmoshub: { ATOM: "uatom" },
  osmosis: {
    OSMO: "uosmo",
    ATOM: terraAssets.ATOM,
    LUNA: osmoLuna,
    "USDC.n": osmoUsdc,
  },
}
export const targets: Record<Source, Destination[]> = {
  terra2: destinations,
  cosmoshub: [
    { ...destinations[0], channel: "channel-141" },
    {
      ...sources.terra2,
      channel: "channel-339",
      denom: terraAssets.ATOM,
      symbol: "ATOM",
    },
    ...destinations.slice(2).map((d) => ({ ...d, channel: "channel-141" })),
  ],
  osmosis: [
    { ...sources.terra2, channel: "channel-251" },
    ...destinations.slice(1).map((d) => ({
      ...d,
      channel: d.id === "cosmoshub-4" ? "channel-0" : "channel-750",
    })),
  ],
}
export function coinsFor(source: Source, d: Destination): Coin[] {
  if (source === "cosmoshub") return ["ATOM"]
  if (source === "osmosis")
    return [
      "OSMO",
      d.id === "phoenix-1" ? "LUNA" : d.id === "cosmoshub-4" ? "ATOM" : "USDC.n",
    ]
  return d.id === "cosmoshub-4"
    ? ["ATOM"]
    : d.id === "osmosis-1"
      ? ["LUNA", "OSMO"]
      : ["LUNA", "USDC.n", "USDC.inj"]
}
const utf8 = (s: string) => new TextEncoder().encode(s)
export function recipient(d: Destination, s: string) {
  const a = s.trim()
  if (d.prefix === "0x") {
    if (/^0x[0-9a-fA-F]{40}$/.test(a) && !/^0x0+$/.test(a)) {
      const low = a.slice(2).toLowerCase(),
        hash = keccak_256(utf8(low))
      const checked = [...low]
        .map((c, i) =>
          (i % 2 ? hash[i >> 1] & 15 : hash[i >> 1] >> 4) >= 8 ? c.toUpperCase() : c,
        )
        .join("")
      if ([low, low.toUpperCase(), checked].includes(a.slice(2))) return "0x" + checked
    }
  } else if (d.prefix === "solana") {
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) {
      const bytes = base58.decode(a)
      if (
        bytes.length === 32 &&
        bytes.some(Boolean) &&
        ed25519.utils.isValidPublicKey(bytes) &&
        !ed25519.Point.fromBytes(bytes).isSmallOrder()
      )
        return a
    }
  } else {
    const v = bech32.decodeUnsafe(a)
    const raw = v && bech32.fromWordsUnsafe(v.words)
    if (
      v?.prefix === d.prefix &&
      raw?.length === 20 &&
      raw.some(Boolean) &&
      a === a.toLowerCase()
    )
      return a
  }
  throw Error("Enter a valid " + d.name + " wallet address.")
}

// CCTP mints to a 32-byte recipient. Verify the associated token account
// independently from the recipient's Solana wallet and the USDC mint.
export function mintRecipient(d: Destination, wallet: string) {
  const addr = recipient(d, wallet)
  if (d.prefix === "0x")
    return btoa(
      String.fromCharCode(
        ...new Uint8Array(12),
        ...addr
          .slice(2)
          .match(/../g)!
          .map((x) => parseInt(x, 16)),
      ),
    )
  if (d.prefix === "solana") {
    const prefix = [
      ...base58.decode(addr),
      ...base58.decode("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
      ...base58.decode(d.denom),
    ]
    const suffix = [
      ...base58.decode("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
      ...utf8("ProgramDerivedAddress"),
    ]
    for (let bump = 255; bump >= 0; bump--) {
      const bytes = sha256(Uint8Array.of(...prefix, bump, ...suffix))
      if (!ed25519.utils.isValidPublicKey(bytes))
        return btoa(String.fromCharCode(...bytes))
    }
  }
  throw Error("Unsupported mint destination.")
}

export type Contact = { name: string; address: string; chain: string }
const key = "pledge-wallet.contacts.v1"
function checked(c: Contact) {
  const d = Object.values(targets)
    .flat()
    .find((d) => d.id === c.chain)
  if (
    !d ||
    typeof c.name !== "string" ||
    !c.name.trim() ||
    c.name.length > 48 ||
    /[\p{Cc}\p{Cf}]/u.test(c.name)
  )
    throw Error("Check the contact name and network.")
  return { name: c.name.trim(), address: recipient(d, c.address), chain: d.id }
}
export function contacts(): Contact[] {
  const rows = JSON.parse(localStorage.getItem(key) ?? "[]")
  if (!Array.isArray(rows) || rows.length > 100) throw Error("Cannot read contacts.")
  return rows.map(checked)
}
export function saveContact(before: Contact | undefined, next?: Contact) {
  const rows = contacts()
  const i = before
    ? rows.findIndex(
        (c) =>
          c.chain === before.chain &&
          c.address === before.address &&
          c.name === before.name,
      )
    : rows.length
  if (i < 0) throw Error("Contact changed. Reopen the list.")
  if (next) {
    const entry = checked(next)
    if (
      rows.some(
        (r, j) => j !== i && r.chain === entry.chain && r.address === entry.address,
      )
    )
      throw Error("That address is already saved.")
    rows[i] = entry
  } else rows.splice(i, 1)
  if (rows.length > 100) throw Error("Keep up to 100 contacts.")
  localStorage.setItem(key, JSON.stringify(rows))
  return rows
}
