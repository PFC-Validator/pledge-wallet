// Never use a contract-provided origin. Accept only a CID and simple path segments.
export const gateway = "https://ipfs.filebase.io/ipfs/"
export function ipfsImage(value: unknown) {
  if (typeof value !== "string" || value.length > 512) return
  const path = value.startsWith("ipfs://")
    ? value.slice(7)
    : value.startsWith(gateway)
      ? value.slice(gateway.length)
      : ""
  if (
    !/^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{58})(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}){0,8}$/.test(
      path,
    )
  )
    return
  return "ipfs://" + path
}

const maxBytes = 3 * 1024 * 1024
export function validPNG(bytes: Uint8Array, maxSide: number) {
  if (bytes.length < 33 || bytes.length > maxBytes) return false
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return (
    v.getUint32(0) === 0x89504e47 &&
    v.getUint32(4) === 0x0d0a1a0a &&
    v.getUint32(8) === 13 &&
    v.getUint32(12) === 0x49484452 &&
    [v.getUint32(16), v.getUint32(20)].every((n) => n > 0 && n <= maxSide)
  )
}

export type ReadArt = (reference: string, signal: AbortSignal) => Promise<string>
export async function fetchArtwork(reference: string, signal?: AbortSignal) {
  const cid = ipfsImage(reference)
  if (!cid) throw Error("Unsupported artwork reference.")
  const timeout = AbortSignal.timeout(16000)
  const res = await fetch(gateway + cid.slice(7), {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  const invalid = Error("Artwork unavailable.")
  if (!res.body) throw invalid
  if (
    res.status !== 200 ||
    Number(res.headers.get("content-length")) > maxBytes ||
    !["image/png", "application/octet-stream"].includes(
      res.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "",
    )
  ) {
    await res.body.cancel()
    throw invalid
  }
  const reader = res.body.getReader()
  const bytes = new Uint8Array(maxBytes)
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    if (size + value.length > maxBytes) {
      await reader.cancel()
      throw invalid
    }
    bytes.set(value, size)
    size += value.length
  }
  if (!validPNG(bytes.subarray(0, size), 3072)) throw invalid
  // Chrome runtime messages need JSON-safe bytes.
  let text = ""
  for (let i = 0; i < size; i += 16384)
    text += String.fromCharCode(...bytes.subarray(i, Math.min(size, i + 16384)))
  return "data:image/png;base64," + btoa(text)
}

// LunaPunks stores 24×24 pixel art in image_data. Parse only bounded rectangle
// coordinates and RGB channels. Never load SVG markup into an image or the DOM.
export function pixelArt(input: unknown) {
  const prefix = "data:image/svg+xml;base64,"
  if (typeof input !== "string" || input.length > 180000 || !input.startsWith(prefix))
    return
  let text: string
  try {
    text = atob(input.slice(prefix.length))
  } catch {
    return
  }
  const head = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'>"
  if (!text.startsWith(head) || !text.endsWith("</svg>")) return
  const rect =
    /<rect width='(\d{1,2})' height='(\d{1,2})' x='(\d{1,2})' y='(\d{1,2})' fill='rgba?\((\d{1,3}), *(\d{1,3}), *(\d{1,3})\)' fill-opacity='(1|0(?:\.\d{1,4})?)' \/>/y
  const pixels = []
  let pos = head.length
  while (pos < text.length - 6) {
    rect.lastIndex = pos
    const m = rect.exec(text)
    if (!m || pixels.length >= 1024) return
    const [w, h, x, y, r, g, b, alpha] = m.slice(1).map(Number)
    if (!w || !h || x + w > 24 || y + h > 24 || Math.max(r, g, b) > 255) return
    pixels.push({ w, h, x, y, color: "rgba(" + [r, g, b, alpha].join(",") + ")" })
    pos = rect.lastIndex
  }
  return pixels.length ? pixels : undefined
}
