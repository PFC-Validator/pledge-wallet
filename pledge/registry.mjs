// Offline message builder and read-only RPC exporter. No signing or publishing.
import { readFile, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { rpc } from "./registry-rpc.ts"

// Keep arbitrary numeric JSON tokens intact across the JS boundary.
const parse = (source) =>
  JSON.parse(source, (_k, v, ctx) =>
    typeof v === "number" ? JSON.rawJSON(ctx.source) : v,
  )
const read = async (file) => parse(await readFile(file, "utf8"))
const printable = (value) => JSON.stringify(value, null, 2) + "\n"
const validName = (value) => {
  if (typeof value !== "string" || !/^[a-z0-9_-]{1,64}$/.test(value))
    throw Error("Invalid chain name")
  return value
}

export async function pack(folder, revision, extras = []) {
  if (!Number.isSafeInteger(revision) || revision < 0)
    throw Error("Supply the current metadata revision.")
  const chain = await read(join(folder, "chain.json"))
  const chain_name = validName(chain.chain_name)
  const batches = []
  let update,
    bytes = 0,
    count = 0
  const keys = new Set()
  function add(kind, entry, key) {
    if (typeof key !== "string" || !key || keys.has(kind + ":" + key))
      throw Error("Missing or duplicate " + kind + " key")
    keys.add(kind + ":" + key)
    const json = Buffer.from(JSON.stringify(entry))
    if (json.length > 24576) throw Error("Single record exceeds 24 KiB: " + key)
    if (!update || count === 32 || bytes + json.length > 24576) {
      if (revision >= 4294967295) throw Error("Revision exhausted")
      update = { chain_name, expected_revision: revision++ }
      batches.push({ publish_metadata: update })
      count = bytes = 0
    }
    const encoded = json.toString("base64")
    if (kind === "chain" || kind === "memo_keys") update[kind] = encoded
    else (update[kind] ??= []).push(encoded)
    bytes += json.length
    count++
  }
  add("chain", chain, chain_name)
  for (const [file, field, key] of [
    ["assetlist", "assets", "base"],
    ["versions", "versions", "name"],
  ]) {
    const doc = await read(join(folder, file + ".json")).catch((e) => {
      if (e.code !== "ENOENT") throw e
    })
    if (doc === undefined) continue
    if (doc.chain_name !== chain_name || !Array.isArray(doc[field]))
      throw Error("Mismatched " + file)
    for (const record of doc[field]) add(field, record, record[key])
  }
  for (const path of extras) {
    const doc = await read(path)
    if (Array.isArray(doc.memo_keys)) {
      add("memo_keys", doc, "global")
      continue
    }
    const names = [doc.chain_1?.chain_name, doc.chain_2?.chain_name]
    if (!names.includes(chain_name)) throw Error("Unrelated IBC document")
    add("ibc", doc, validName(names.find((n) => n !== chain_name)))
  }
  return batches
}

export async function exportChain(readQuery, name) {
  const chain_name = validName(name)
  const meta = JSON.parse(await readQuery({ metadata: { chain_name } }))
  const files = new Map()
  files.set(
    chain_name + "/chain.json",
    parse(await readQuery({ chain: { chain_name } })),
  )
  for (const [query, field] of [
    ["assetlist", "assets"],
    ["versions", "versions"],
  ]) {
    if (!Number.isSafeInteger(meta[field]) || meta[field] < 0 || meta[field] > 131072)
      throw Error("Bad record count")
    const doc = { $schema: "../" + query + ".schema.json", chain_name, [field]: [] }
    for (let offset = 0; offset < meta[field];) {
      // Three full-sized records fit within one bounded query.
      const answer = parse(
        await readQuery({ [query]: { chain_name, offset, limit: 3 } }),
      )
      if (
        answer.chain_name !== chain_name ||
        !Array.isArray(answer[field]) ||
        answer[field].length !== Math.min(3, meta[field] - offset)
      )
        throw Error("Incomplete " + field + " page")
      doc[field].push(...answer[field])
      offset += answer[field].length
    }
    if (meta[field]) files.set(chain_name + "/" + query + ".json", doc)
  }
  for (const counterparty of meta.ibc) {
    validName(counterparty)
    const pair = parse(await readQuery({ ibc: { chain_name, counterparty } }))
    const left = validName(pair.chain_1.chain_name),
      right = validName(pair.chain_2.chain_name)
    if (![left, right].includes(chain_name) || ![left, right].includes(counterparty))
      throw Error("IBC endpoint mismatch")
    files.set("_IBC/" + left + "-" + right + ".json", pair)
  }
  return files
}

async function main([mode, ...args]) {
  if (mode === "pack" && args.length >= 2) {
    const [folder, revision, ...extras] = args
    for (const batch of await pack(folder, Number(revision), extras))
      console.log(JSON.stringify(batch))
    return
  }
  if (mode === "export" && args.length === 6) {
    const [origin, id, address, codeId, chainName, out] = args
    if (!origin.startsWith("https://") || new URL(origin).origin !== origin)
      throw Error("Use an HTTPS RPC origin.")
    const node = rpc({ id, rpc: origin }, new AbortController().signal)
    const height = await node.head()
    await node.check(address, codeId)
    const query = (msg) => node.smartText(address, msg)
    const files = await exportChain(query, chainName)
    const directory = JSON.parse(await query({ directory: {} }))
    if (directory.has_memo_keys)
      files.set(
        "_memo_keys/ICS20_memo_keys.json",
        parse(await query({ memo_keys: {} })),
      )
    await mkdir(out)
    for (const [file, doc] of files) {
      await mkdir(join(out, file.split("/")[0]), { recursive: true })
      await writeFile(join(out, file), printable(doc), { flag: "wx" })
    }
    console.log(
      "Exported",
      files.size,
      "files at block",
      String(height),
      "revision",
      directory.revision,
    )
    return
  }
  throw Error(
    "Use pack FOLDER REVISION [IBC_OR_MEMO_FILE ...] or export RPC CHAIN_ID CONTRACT CODE_ID CHAIN_NAME NEW_OUTPUT_DIR",
  )
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv.slice(2))
