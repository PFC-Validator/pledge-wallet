// Display preferences only. No wallet keys, grants or signing metadata in this store.
export type Token = {
  account: string
  chain: string
  denom: string
  name: string
  symbol: string
  decimals: number
  pixels?: Uint8ClampedArray<ArrayBuffer>
  version: string
}

const size = 80
const maxTokens = 64

export async function thumbnail(file: File) {
  if (file.size > 1024 * 1024) throw Error("Choose an image up to 1 MB.")
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const matches = (s: string, offset = 0) =>
    Array.from(s).every((v, i) => v.charCodeAt(0) === b[i + offset])
  if (
    !matches("\x89PNG\r\n\x1a\n") &&
    !matches("\xff\xd8\xff") &&
    !(matches("RIFF") && matches("WEBP", 8))
  )
    throw Error("Choose a PNG, JPEG or WebP image.")
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error("Could not read that image.")
  })
  try {
    if (Math.max(bitmap.width, bitmap.height) > 4096)
      throw Error("Choose an image up to 4096 pixels on each side.")
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = size
    const ctx = canvas.getContext("2d")!
    const scale = size / Math.max(bitmap.width, bitmap.height)
    const w = scale * bitmap.width,
      h = scale * bitmap.height
    ctx.drawImage(bitmap, (size - w) / 2, (size - h) / 2, w, h)
    return ctx.getImageData(0, 0, size, size).data
  } finally {
    bitmap.close()
  }
}

function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("pledge.local-tokens", 1)
    r.onupgradeneeded = () => {
      const table = r.result.createObjectStore("tokens", {
        keyPath: ["account", "chain", "denom"],
      })
      table.createIndex("account", "account")
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(Error("Local token storage is unavailable."))
  })
}

// Compare and update in one transaction so two windows can't silently overwrite edits.
export async function tokens(
  account: string,
  edit?: { before?: Token; after?: Token },
) {
  const db = await openStore()
  try {
    return await new Promise<Token[]>((resolve, reject) => {
      const tx = db.transaction("tokens", edit ? "readwrite" : "readonly")
      const table = tx.objectStore("tokens")
      let rows: Token[] = []
      const read = table.index("account").getAll(account, maxTokens)
      tx.oncomplete = () => resolve(rows)
      tx.onabort = () => reject(Error("Could not update local token storage."))
      read.onsuccess = () => {
        rows = read.result
        if (!edit) return
        const { before, after } = edit
        const entry = before ?? after!
        const index = rows.findIndex(
          (v) => v.chain === entry.chain && v.denom === entry.denom,
        )
        if (rows[index]?.version !== before?.version) {
          reject(
            Error(
              before
                ? "This token changed. Reopen My tokens and try again."
                : "This token is already saved. Edit the existing entry.",
            ),
          )
          return
        }
        if (after) {
          if (index < 0 && rows.length >= maxTokens) {
            reject(
              Error(
                "Remove a token before adding another. This account has 64 tokens.",
              ),
            )
            return
          }
          table.put(after)
          if (index < 0) rows.push(after)
          else rows[index] = after
        } else {
          table.delete([account, entry.chain, entry.denom])
          rows.splice(index, 1)
        }
      }
    })
  } finally {
    db.close()
  }
}

export function tokenFields(data: FormData) {
  const field = (k: string) => String(data.get(k) ?? "").trim()
  const chain = field("chain"),
    denom = field("denom"),
    name = field("name"),
    symbol = field("symbol")
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(chain))
    throw Error("Check the chain ID.")
  if (!/^[a-zA-Z][a-zA-Z0-9/:._-]{2,511}$/.test(denom))
    throw Error("Check the base denomination or contract address.")
  if (!name || name.length > 64 || /[\p{Cc}\p{Cf}]/u.test(name))
    throw Error("Check the token name.")
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,19}$/.test(symbol))
    throw Error("Use a short token symbol such as LUNA.")
  if (!/^(0|[1-9]|[12][0-9]|30)$/.test(field("decimals")))
    throw Error("Decimals must be a whole number from 0 to 30.")
  return { chain, denom, name, symbol, decimals: Number(field("decimals")) }
}
