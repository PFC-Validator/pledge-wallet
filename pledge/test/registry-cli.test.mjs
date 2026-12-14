import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pack, exportChain } from "../registry.mjs"

test("pack keeps original JSON numbers and splits by both count and bytes", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pledge-registry-test-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const write = (file, s) => writeFile(join(dir, file + ".json"), s)
  await write(
    "chain",
    '{"chain_name":"terra2","price":0.01234567890123456789,"height":9007199254740993}',
  )
  const assets = Array.from({ length: 60 }, (_, n) => ({
    base: "asset" + n,
    description: "a".repeat(n < 32 ? 10 : 1600),
  }))
  await write("assetlist", JSON.stringify({ chain_name: "terra2", assets }))
  const batches = await pack(dir, 7)
  assert.ok(batches.length >= 3)
  assert.match(
    Buffer.from(batches[0].publish_metadata.chain, "base64").toString(),
    /0\.01234567890123456789,"height":9007199254740993/,
  )
  let count = 0
  for (const [n, { publish_metadata: m }] of batches.entries()) {
    assert.equal(m.expected_revision, 7 + n)
    const entries = [m.chain, ...m.assets].filter(Boolean)
    assert.ok(entries.length <= 32)
    assert.ok(
      entries.reduce((sum, b) => sum + Buffer.from(b, "base64").length, 0) <= 24576,
    )
    count += m.assets.length
  }
  assert.equal(count, 60)
  await write(
    "assetlist",
    JSON.stringify({ chain_name: "terra2", assets: [assets[0], assets[0]] }),
  )
  await assert.rejects(pack(dir, 0), /duplicate/)
})

test("export reconstructs paged files and rejects incomplete responses", async () => {
  const assets = Array.from({ length: 7 }, (_, n) => ({ base: "asset" + n }))
  const query = async (msg) => {
    if (msg.metadata)
      return JSON.stringify({ chain_name: "terra2", assets: 7, versions: 0, ibc: [] })
    if (msg.chain)
      return JSON.stringify({ chain_name: "terra2", chain_id: "phoenix-1" })
    const { offset, limit } = msg.assetlist
    return JSON.stringify({
      chain_name: "terra2",
      assets: assets.slice(offset, offset + limit),
    })
  }
  const result = await exportChain(query, "terra2")
  assert.deepEqual(result.get("terra2/assetlist.json").assets, assets)
  await assert.rejects(
    exportChain(
      (m) => (m.assetlist ? '{"chain_name":"terra2","assets":[]}' : query(m)),
      "terra2",
    ),
    /Incomplete/,
  )
})
