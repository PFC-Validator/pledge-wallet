import assert from "node:assert/strict"
import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import metadata from "./package.json" with { type: "json" }

const icons = {
  16: "icon16.png",
  32: "icon32.png",
  48: "icon48.png",
  128: "icon128.png",
}
export const staticAssets = [
  "wallet.html",
  "asset-icons.webp",
  "xluna.png",
  ...Object.values(icons),
]
const files = new Set([
  ...staticAssets,
  "manifest.json",
  "NOTICE.txt",
  "wallet.css",
  "wallet.js",
  "provider.js",
  "bridge.js",
  "launcher.js",
])

// Check the actual manifest independently of the build's source-to-output edits.
export function checkManifest(manifest, rehearsal, firefox = false) {
  const { description, content_scripts, ...policy } = manifest
  assert.deepEqual(
    policy,
    {
      manifest_version: 3,
      name: rehearsal ? "Pledge Wallet (Rehearsal)" : "Pledge Wallet",
      version: metadata.version,
      icons,
      action: { default_title: "Open Pledge Wallet" },
      ...(firefox
        ? {
            background: { scripts: ["launcher.js"] },
            browser_specific_settings: {
              gecko: {
                id: rehearsal
                  ? "wallet-rehearsal@pledge.pfc.zone"
                  : "wallet@pledge.pfc.zone",
                strict_min_version: "140.0",
                data_collection_permissions: { required: ["financialAndPaymentInfo"] },
              },
            },
          }
        : {
            minimum_chrome_version: "116",
            background: { service_worker: "launcher.js" },
          }),
      content_security_policy: {
        extension_pages:
          "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; connect-src https://rpc.pledge-v2.pfc.zone https://terra-rpc.publicnode.com https://rpc.cosmos.directory https://chains.cosmos.directory https://api.skip.build https://ipfs.filebase.io/ipfs/; frame-ancestors 'none'",
      },
    },
    "Extension manifest or version differs from the approved package policy.",
  )
  const matches = rehearsal
    ? ["https://*/*", "http://localhost/*", "http://127.0.0.1/*"]
    : ["https://*/*"]
  assert.deepEqual(
    content_scripts,
    [
      { matches, world: "ISOLATED", run_at: "document_start", js: ["bridge.js"] },
      { matches, world: "MAIN", run_at: "document_start", js: ["provider.js"] },
    ],
    "Unexpected extension script, frame or origin policy.",
  )
}

// Only public helpers belong in the launcher or page-facing bundles.
export function checkPublicBundles({ inputs, outputs }) {
  const shared = new Set([
    "adr36.ts",
    "algorithms.ts",
    "networks.ts",
    "sender.ts",
    "registry-relay.ts",
    "portfolio/artwork.ts",
    "balance-route.ts",
    "registry-pin.ts",
    "package.json",
  ])
  const entries = new Set(Object.values(outputs).map((output) => output.entryPoint))
  for (const input of Object.keys(inputs)) {
    if (!shared.has(input) && !entries.has(input))
      throw Error("Unexpected extension script dependency: " + input)
  }
  for (const [path, output] of Object.entries(outputs)) {
    if (output.imports.length || output.entryPoint !== "extension/" + basename(path))
      throw Error("Expected a self-contained extension script: " + path)
  }
}

async function inspect(directory) {
  if (!(await lstat(directory)).isDirectory())
    throw Error("Expected a regular extension output directory: " + directory)
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile() || !files.has(entry.name))
      throw Error(
        "Unexpected extension output: " +
          join(directory, entry.name) +
          ". Build in a clean directory.",
      )
  }
  return entries.length
}

export async function writeExtension(directory, contents, rehearsal, firefox = false) {
  assert.deepEqual(
    new Set(Object.keys(contents)),
    files,
    "Unexpected extension file list.",
  )
  checkManifest(JSON.parse(contents["manifest.json"]), rehearsal, firefox)
  const wallet = String(contents["wallet.html"])
  const networkBlock = wallet.indexOf(
    `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'" />`,
  )
  assert.ok(
    networkBlock >= 0 && networkBlock < wallet.indexOf("<script"),
    "Missing wallet network policy.",
  )
  await mkdir(directory, { recursive: true })
  // Never silently carry old artifacts forward or delete unrecognized files.
  await inspect(directory)
  await Promise.all(
    [...files].map((file) => writeFile(join(directory, file), contents[file])),
  )
  assert.equal(await inspect(directory), files.size, "Incomplete extension output.")
  for (const file of files) {
    const actual = await readFile(join(directory, file))
    if (!actual.length || !actual.equals(Buffer.from(contents[file])))
      throw Error("Extension output did not match build: " + file)
  }
}
