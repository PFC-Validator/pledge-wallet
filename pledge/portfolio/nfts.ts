import { address, type Chain } from "./model.ts"
import type { rpc } from "./rpc.ts"
import { stationCollections } from "./stationCollections.ts"

type Smart = ReturnType<typeof rpc>["smart"]
export type Collection = { id: string; name: string; verified: boolean; cover?: string }
type Listing = {
  trust: string
  approval: { revision: number; publisher: string; verified_by: string }
  entry: {
    subject: { chain_name: string; kind: string; id: string }
    document: string
    publisher: string
    revision: number
  }
}
function label(s: unknown, size = 128): s is string {
  return (
    typeof s === "string" &&
    !!s.trim() &&
    s.length <= size &&
    !/[\p{Cc}\p{Cf}]/u.test(s)
  )
}
export function collectionProfile(id: string, name: string, cover?: string) {
  if (!label(name) || new TextEncoder().encode(name).length > 128)
    throw Error("Invalid collection name.")
  return { id: address(id), standard: "cw721", name: name.trim(), cover }
}
function profile(row: Listing, chain: string): Collection {
  const { entry, approval } = row
  const { subject, revision, publisher, document } = entry
  if (
    row.trust !== "verified" ||
    subject.chain_name !== chain ||
    subject.kind !== "collection" ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    approval.revision !== revision ||
    approval.publisher !== address(publisher) ||
    !address(approval.verified_by) ||
    typeof document !== "string" ||
    document.length > 32768
  )
    throw Error("Invalid collection approval.")
  const bytes = Uint8Array.from(atob(document), (s) => s.charCodeAt(0))
  const doc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  if (doc.id !== subject.id || doc.standard !== "cw721")
    throw Error("Unsupported collection.")
  return { ...collectionProfile(doc.id, doc.name, png(doc.cover)), verified: true }
}

// Only bounded, inline PNGs can become bitmaps. Never resolve a URI from a contract.
export function png(value: unknown) {
  const prefix = "data:image/png;base64,"
  if (typeof value !== "string" || !value.startsWith(prefix) || value.length > 180000)
    return
  try {
    const data = Uint8Array.from(atob(value.slice(prefix.length)), (s) =>
      s.charCodeAt(0),
    )
    const view = new DataView(data.buffer)
    if (
      view.getUint32(0) !== 0x89504e47 ||
      view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 ||
      view.getUint32(12) !== 0x49484452
    )
      return
    if ([view.getUint32(16), view.getUint32(20)].every((n) => n > 0 && n <= 1024))
      return value
  } catch {
    return
  }
}

export async function boundedMap<T, R>(
  items: T[],
  signal: AbortSignal,
  read: (item: T) => Promise<R>,
) {
  const result: R[] = []
  let pos = 0
  async function worker() {
    while (pos < items.length) {
      signal.throwIfAborted()
      const i = pos++
      result[i] = await read(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, 3) }, worker))
  return result
}

export function nftReader(c: Chain, smart: Smart) {
  async function collections(start_after?: string) {
    const { listings, next } = await smart<{
      listings: Listing[]
      next: string | null
    }>(c.address, {
      listings: {
        chain_name: c.home,
        kind: "collection",
        trust_all: false,
        limit: 12,
        start_after,
      },
    })
    if (
      !Array.isArray(listings) ||
      listings.length > 12 ||
      !(
        next === null ||
        (typeof next === "string" &&
          next.length <= 1400 &&
          /^[A-Za-z0-9+/]+={0,2}$/.test(next) &&
          next !== start_after)
      )
    )
      throw Error("Invalid collection page.")
    const rows: Collection[] = []
    for (const listing of listings) {
      try {
        const row = profile(listing, c.home)
        if (!rows.some((r) => r.id === row.id)) rows.push(row)
      } catch {
        /* Skip incompatible profiles independently. */
      }
    }
    return { rows, skipped: listings.length - rows.length, next }
  }

  // A Station candidate is eligible only if the local registry has never acted on it.
  async function candidates(
    signal: AbortSignal,
  ): Promise<{ rows: Collection[]; skipped: number; next: null }> {
    const entries = await boundedMap(stationCollections, signal, async (item) => {
      const subject = { chain_name: c.home, kind: "collection", id: item.id }
      const status = await smart<{ state: { sequence: number; blocked: boolean } }>(
        c.address,
        { listing_status: { subject } },
      ).catch(() => null)
      if (!status) return null
      if (status.state?.blocked !== false || status.state.sequence !== 0) return
      return { ...item, verified: false }
    })
    return {
      rows: entries.filter((x) => !!x),
      skipped: entries.filter((x) => x === null).length,
      next: null,
    }
  }
  async function supply(id: string) {
    const { count } = await smart<{ count: number }>(address(id), { num_tokens: {} })
    if (!Number.isSafeInteger(count) || count < 0) throw Error("Invalid supply.")
    return count
  }
  async function tokens(id: string, owner: string, start_after?: string) {
    const page = { limit: 6, start_after }
    const query = owner
      ? { tokens: { ...page, owner: address(owner) } }
      : { all_tokens: page }
    const { tokens } = await smart<{ tokens: string[] }>(address(id), query)
    if (
      !Array.isArray(tokens) ||
      tokens.length > page.limit ||
      new Set(tokens).size !== tokens.length ||
      tokens.some((t) => !label(t, 256) || t === start_after)
    )
      throw Error("Invalid NFT page.")
    return tokens
  }
  async function info(id: string, token_id: string) {
    const { extension } = await smart<{
      extension?: {
        name?: string
        image?: string
        attributes?: { trait_type: string; value: string }[]
      }
    }>(address(id), { nft_info: { token_id } })
    const image = png(extension?.image)
    const attributes = Array.isArray(extension?.attributes)
      ? extension.attributes
          .slice(0, 24)
          .filter((v) => label(v?.trait_type, 64) && label(v?.value))
      : []
    return {
      name: label(extension?.name) ? extension.name : undefined,
      image,
      attributes,
    }
  }
  return { collections, candidates, supply, tokens, info }
}
