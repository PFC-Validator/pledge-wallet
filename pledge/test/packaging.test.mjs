import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import source from "../extension/manifest.json" with { type: "json" }
import { checkManifest, checkPublicBundles, writeExtension } from "../packaging.mjs"

function manifest(rehearsal) {
  const m = structuredClone(source)
  if (rehearsal) m.name = "Pledge Wallet (Rehearsal)"
  else m.content_scripts.forEach((s) => (s.matches = ["https://*/*"]))
  return m
}

test("extension policy distinguishes release and rehearsal and pins both script worlds", () => {
  for (const rehearsal of [true, false]) {
    checkManifest(manifest(rehearsal), rehearsal)
    for (const edit of [
      (m) => (m.version = "0.0.0"),
      (m) => (m.permissions = ["tabs"]),
      (m) => (m.content_scripts[0].world = "MAIN"),
      (m) => (m.content_scripts[1].all_frames = true),
      (m) =>
        (m.content_scripts[0].matches =
          manifest(!rehearsal).content_scripts[0].matches),
      (m) => (m.content_security_policy.extension_pages = "script-src 'self'"),
    ]) {
      const m = manifest(rehearsal)
      edit(m)
      assert.throws(() => checkManifest(m, rehearsal), String(edit))
    }
  }
})

test("public extension bundles only include approved dependencies", () => {
  const output = { entryPoint: "extension/provider.js", imports: [] }
  const inputs = { "extension/provider.js": {}, "networks.ts": {}, "package.json": {} }
  const check = () =>
    checkPublicBundles({ inputs, outputs: { "dist/extension/provider.js": output } })
  check()
  output.imports = [{ path: "extra.js" }]
  assert.throws(check, /self-contained/)
  output.imports = []
  for (const name of [
    "account.ts",
    "passkeys.ts",
    "easyRecovery.ts",
    "vault.ts",
    "deviceVault.ts",
    "savedCopy.ts",
  ]) {
    inputs[name] = {}
    assert.throws(check, /Unexpected extension script dependency/)
    delete inputs[name]
  }
})

test("package output excludes unlisted files and refuses stale artifacts before writing", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pledge-package-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const contents = Object.fromEntries(
    [
      "wallet.html",
      "asset-icons.webp",
      "xluna.png",
      "icon16.png",
      "icon32.png",
      "icon48.png",
      "icon128.png",
      "wallet.js",
      "wallet.css",
      "NOTICE.txt",
      "provider.js",
      "bridge.js",
      "launcher.js",
    ].map((name) => [name, "fixture"]),
  )
  contents["manifest.json"] = JSON.stringify(manifest(false))
  const html = await readFile(
    new URL("../extension/wallet.html", import.meta.url),
    "utf8",
  )
  contents["wallet.html"] = html.replace("connect-src 'none'", "connect-src https:")
  await assert.rejects(writeExtension(dir, contents, false), /network policy/)
  contents["wallet.html"] = html
  await assert.rejects(
    writeExtension(dir, { ...contents, "extra.js": "stale" }, false),
    /file list/,
  )
  assert.deepEqual(await readdir(dir), [])
  await writeExtension(dir, contents, false)
  await writeExtension(dir, contents, false)
  assert.deepEqual((await readdir(dir)).sort(), Object.keys(contents).sort())
  await writeFile(join(dir, "stale.map"), "old")
  contents["wallet.js"] = "changed"
  await assert.rejects(writeExtension(dir, contents, false), /stale\.map/)
  assert.equal(await readFile(join(dir, "wallet.js"), "utf8"), "fixture")
})

test("Firefox packages pin the event page, signing scope and distinct IDs", () => {
  for (const rehearsal of [true, false]) {
    const m = manifest(rehearsal)
    delete m.minimum_chrome_version
    m.background = { scripts: ["launcher.js"] }
    m.browser_specific_settings = {
      gecko: {
        id: rehearsal ? "wallet-rehearsal@pledge.pfc.zone" : "wallet@pledge.pfc.zone",
        strict_min_version: "140.0",
        data_collection_permissions: { required: ["financialAndPaymentInfo"] },
      },
    }
    checkManifest(m, rehearsal, true)
    assert.throws(() => checkManifest(m, rehearsal))
    assert.throws(() => checkManifest(manifest(rehearsal), rehearsal, true))
    for (const change of [
      (c) => (c.browser_specific_settings.gecko.id = "other@example.org"),
      (c) => (c.background.service_worker = "launcher.js"),
      (c) => (c.permissions = ["tabs"]),
      (c) => (c.content_scripts[0].matches = ["<all_urls>"]),
    ]) {
      const copy = structuredClone(m)
      change(copy)
      assert.throws(() => checkManifest(copy, rehearsal, true))
    }
  }
})
