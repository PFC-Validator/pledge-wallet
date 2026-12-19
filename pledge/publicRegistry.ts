import { sha256 } from "@noble/hashes/sha2.js"
import { bytesToHex } from "@noble/hashes/utils.js"
import { bech32 } from "bech32"
import { QueryClientImpl as Auth } from "cosmjs-types/cosmos/auth/v1beta1/query"
import { registryFor } from "./registry-pin.ts"
import { rpc } from "./registry-rpc.ts"
import { chainId, rehearsalId, terraChain } from "./networks.ts"
import { tokenFields, type Token } from "./tokenStore.ts"

export const canBroadcast = chainId === rehearsalId
export const chains = {
  "pledge-2": { name: "Pledge-2", id: rehearsalId },
  terra2: { name: "Terra", id: terraChain },
}
export type Chain = keyof typeof chains

export async function request(path: string, tx?: string, slug: Chain = "pledge-2") {
  const response = await chrome.runtime.sendMessage({
    kind: "registry",
    slug,
    path,
    tx,
  })
  if (!response?.result)
    throw Error("Could not reach the " + chains[slug].name + " registry. Try again.")
  return response.result
}
const invalid = "Unexpected registry response."
function number(value: unknown) {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 4294967295
  )
    throw Error(invalid)
  return value
}
function text(value: unknown, max = 128) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    !value.trim() ||
    /[\p{Cc}\p{Cf}]/u.test(value)
  )
    throw Error(invalid)
  return value
}
export function imageRef(uri: string, sha256: string) {
  if (!uri && !sha256) return undefined
  if (
    !/^(https|ipfs):\/\/[^/@\s][^@\s]*$/.test(uri) ||
    uri.length > 512 ||
    /[\p{Cc}\p{Cf}\\]/u.test(uri) ||
    !URL.canParse(uri) ||
    !new URL(uri).hostname ||
    !/^[0-9a-fA-F]{64}$/.test(sha256)
  )
    throw Error(
      "Provide both a public HTTPS or IPFS image URL and its 64-digit SHA-256 hex digest.",
    )
  return { uri, sha256: sha256.toLowerCase() }
}
// The registry stores this PNG in logo_URIs.png inside the asset document.
// Only hand the reviewed bytes to the bitmap decoder. No network requests or
// changes to extension CSP are needed, and a bad icon never hides the asset.
function xlunaIcon(png: unknown) {
  const prefix = "data:image/png;base64,"
  if (typeof png !== "string" || png.length !== 6190 || !png.startsWith(prefix)) return
  try {
    const data = Uint8Array.from(atob(png.slice(prefix.length)), (c) => c.charCodeAt(0))
    if (
      bytesToHex(sha256(data)) ===
      "296eeb2529079c9df9894a37b9aa84639b3b3becc69623460aecee11fe75bcea"
    )
      return data
  } catch {
    return
  }
}

export function parsePage(
  raw: string,
  chain: string,
  all: boolean,
  limit: 10 | 30 = 10,
) {
  const { listings, next } = JSON.parse(raw)
  if (
    !Array.isArray(listings) ||
    listings.length > limit ||
    !(
      next === null ||
      (typeof next === "string" &&
        next.length <= 1400 &&
        /^[a-zA-Z0-9+/]+=*$/.test(next))
    )
  )
    throw Error(invalid)
  let skipped = 0
  const rows = listings.flatMap((listing) => {
    try {
      const { trust, entry, approval } = listing
      const { subject, publisher, revision, image } = entry
      if (
        subject.chain_name !== chain ||
        subject.kind !== "asset" ||
        !number(revision) ||
        !(trust === "verified"
          ? approval?.revision === revision &&
            approval.publisher === publisher &&
            text(approval.verified_by)
          : all && trust === "basic" && approval === null)
      )
        throw Error(invalid)
      const bytes = Uint8Array.from(atob(text(entry.document, 32768)), (v) =>
        v.charCodeAt(0),
      )
      const doc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
      const decimals = number(
        doc.denom_units.find((v: { denom: string }) => v.denom === doc.display)
          ?.exponent,
      )
      if (
        doc.base !== subject.id ||
        decimals > 30 ||
        !doc.denom_units.some(
          (u: { denom: string; exponent: number }) =>
            u.denom === doc.base && u.exponent === 0,
        )
      )
        throw Error(invalid)
      const png =
        doc.logo_URIs?.png ??
        (Array.isArray(doc.images) &&
          doc.images.find((item: { png?: string }) => item?.png)?.png)
      return [
        {
          inlineIcon:
            trust === "verified" &&
            chain === "pledge-2" &&
            doc.base === "uxluna" &&
            doc.type_asset === "sdk.coin" &&
            doc.symbol === "xLUNA" &&
            decimals === 6
              ? xlunaIcon(png)
              : undefined,
          png: typeof png === "string" && png.length <= 512 ? png : undefined,
          name: text(doc.name),
          symbol: text(doc.symbol, 40),
          denom: text(doc.base, 512),
          decimals,
          revision,
          publisher: text(publisher),
          verified: trust === "verified",
          ...(trust === "verified" &&
          doc.base === "uluna" &&
          doc.pledge_wallet?.astroport_v1
            ? { poolPolicy: doc.pledge_wallet.astroport_v1 as unknown }
            : {}),
          reviewer: approval?.verified_by as string | undefined,
          image: image
            ? imageRef(text(image.uri, 512), text(image.sha256, 64))
            : undefined,
        },
      ]
    } catch {
      skipped++
      return []
    }
  })
  return { rows, next: next as string | null, skipped }
}
// A registry block belongs to its host. Only use a named directory for a
// network whose consensus ID also matches the published chain.json.
export function directoryReader(
  query: (q: object) => Promise<string>,
  home: Chain = "pledge-2",
) {
  let directory: Promise<{ chains: string[]; revision: number }> | undefined
  const records = new Map<string, Promise<{ id: string; assets: number }>>()
  return async (slug: string, id: string) => {
    directory ??= query({ directory: {} }).then((raw) => {
      const d = JSON.parse(raw)
      if (d.home !== home || !Array.isArray(d.chains) || !d.chains.includes(d.home))
        throw Error(invalid)
      return { chains: d.chains, revision: number(d.revision) }
    })
    const d = await directory
    if (!d.chains.includes(slug)) return null
    let row = records.get(slug)
    if (!row) {
      row = Promise.all([
        query({ chain: { chain_name: slug } }),
        query({ metadata: { chain_name: slug } }),
      ]).then(([chain, meta]) => {
        const c = JSON.parse(chain),
          m = JSON.parse(meta)
        if (c.chain_name !== slug || m.chain_name !== slug || m.revision !== d.revision)
          throw Error(invalid)
        return { id: text(c.chain_id), assets: number(m.assets) }
      })
      records.set(slug, row)
    }
    const r = await row
    if (r.id !== id) throw Error("The registry chain ID does not match this network.")
    return r
  }
}
export async function openRegistry(signal: AbortSignal, host: Chain = "pledge-2") {
  const p = registryFor(host)
  const reader = rpc(p, signal, (path) => request(path, undefined, host))
  const height = await reader.pin(p.address, p.code, p.checksum, p.anchor, p.hash)
  const query = (q: object) => reader.smartText(p.address, q)
  const wallet = JSON.parse(await query({ wallet: {} }))
  if (wallet.lane !== p.lane || wallet.chain_id !== p.id) throw Error(invalid)
  return {
    height,
    query,
    host,
    directory: directoryReader(query, host),
    wallet: wallet as unknown,
    transport: reader.transport,
    auth: new Auth(reader.transport),
  }
}
export type Session = Awaited<ReturnType<typeof openRegistry>>
export async function browse(
  session: Session,
  chain: string,
  all: boolean,
  cursor?: string,
) {
  const response = await session.query({
    listings: {
      chain_name: chain,
      kind: "asset",
      limit: 10,
      trust_all: all,
      start_after: cursor,
    },
  })
  return parsePage(response, chain, all)
}
export function asset(token: Token, chain: Chain) {
  if (token.chain !== chains[chain].id) throw Error("Check the token chain ID.")
  const data = new FormData()
  for (const k of ["name", "chain", "symbol", "decimals", "denom"] as const)
    data.set(k, String(token[k]))
  const { name, symbol, denom, decimals } = tokenFields(data)
  const cw = denom.startsWith("cw20:") || denom.startsWith("terra1")
  const address = denom.replace(/^cw20:/, "")
  if (cw) {
    const d = bech32.decodeUnsafe(address)
    if (
      !d ||
      d.prefix !== "terra" ||
      ![20, 32].includes(bech32.fromWordsUnsafe(d.words)?.length ?? 0) ||
      address !== address.toLowerCase()
    )
      throw Error("Check the CW20 contract address.")
  }
  const base = cw ? "cw20:" + address : denom
  const display =
    decimals === 0
      ? base
      : symbol.toLowerCase() === base
        ? base + ".display"
        : symbol.toLowerCase()
  if (base.length > 512) throw Error("Token identifier too long.")
  return {
    name,
    symbol,
    base,
    display,
    type_asset: cw ? "cw20" : base.startsWith("ibc/") ? "ics20" : "sdk.coin",
    ...(cw ? { address } : {}),
    denom_units: [
      { denom: base, exponent: 0 },
      ...(decimals ? [{ denom: display, exponent: decimals }] : []),
    ],
  }
}
export async function proposal(
  session: Session,
  chain: Chain,
  token: Token,
  image?: ReturnType<typeof imageRef>,
) {
  const doc = asset(token, chain)
  const sender = token.account
  if (!sender.startsWith("terra1")) throw Error("Select a Pledge account.")
  const subject = { kind: "asset", chain_name: chain, id: doc.base }
  const [status, policy, owner] = await Promise.all([
    session.query({ listing_status: { subject, publisher: sender } }),
    session.query({ policy: {} }),
    session.query({ config: {} }),
  ]).then((arr) => arr.map((x) => JSON.parse(x)))
  if (status.state.blocked !== false)
    throw Error("This token is blocked by the registry.")
  const verified =
    owner.owner === sender ||
    policy.admins.includes(sender) ||
    policy.maintainers.includes(sender)
  if (!verified && policy.submission_fee !== null)
    throw Error(
      "This registry now requires a submission fee. Paid submissions are unavailable.",
    )
  const message = {
    submit_listing: {
      subject,
      expected_revision: number(status.publisher_revision),
      expected_decision: verified ? number(status.state.decision) : undefined,
      document: btoa(
        String.fromCharCode(...new TextEncoder().encode(JSON.stringify(doc))),
      ),
      image,
    },
  }
  return { message, doc, verified, sender, chain }
}
export type Proposal = Awaited<ReturnType<typeof proposal>>
