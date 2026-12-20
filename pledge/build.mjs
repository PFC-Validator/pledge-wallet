import { bankNetwork, rehearsalId } from "./networks.ts"
import { buildPortfolio } from "./portfolio/build.mjs"
import { build } from "esbuild"
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { basename, resolve } from "node:path"
import { checkPublicBundles, staticAssets, writeExtension } from "./packaging.mjs"

const firefox = process.argv.includes("--firefox")
const rehearsal = process.argv.includes("--rehearsal")
const id = rehearsal ? rehearsalId : (process.env.PLEDGE_CHAIN_ID ?? "")
if (
  id &&
  !rehearsal &&
  (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id) ||
    /rehe(a)?rsal/i.test(id) ||
    bankNetwork(id))
)
  throw Error("Set a unique production Pledge chain ID or leave it unset.")
const define = {
  __PORTFOLIO_CSS__: JSON.stringify(await readFile("portfolio/style.css", "utf8")),
  __EXTENSION_PROTOCOL__: JSON.stringify(
    firefox ? "moz-extension:" : "chrome-extension:",
  ),
  // Firefox's browser namespace is promise-based, as are our Chrome MV3 calls.
  ...(firefox && { chrome: "browser" }),
  "process.env.NODE_ENV": '"production"',
  __PLEDGE_ID__: JSON.stringify(id),
}
const out = rehearsal ? "dist/rehearsal" : "dist"
const result = await build({
  entryPoints: ["main.tsx"],
  bundle: true,
  minify: true,
  write: false,
  jsx: "automatic",
  target: "es2022",
  alias: {
    react: resolve("node_modules/react"),
    bech32: resolve("node_modules/bech32"),
  },
  define,
  legalComments: "inline",
})
const notices = await Promise.all(
  [
    "..",
    ...[
      "react",
      "react-dom",
      "scheduler",
      "lucide-react",
      "cosmjs-types",
      "bech32",
      "qrcode.react",
      "jsqr",
      "cborg",
      "@noble/post-quantum",
      "@noble/hashes",
      "@noble/curves",
      "@scure/bip32",
      "@scure/bip39",
      "@scure/base",
    ].map((name) => "node_modules/" + name),
  ].map(async (dir) => dir + "\n" + (await readFile(dir + "/LICENSE", "utf8"))),
)
notices.push(await readFile("UR-NOTICE.txt", "utf8"))
notices.push(
  "Token icons: Cosmos Chain Registry contributors, resized and packed as WebP thumbnails. " +
    "xLUNA adapts terra2/images/luna.png with a blue wave and an X in the negative space. " +
    "https://github.com/cosmos/chain-registry/tree/e9e9013ad0a1cc7cd9f1d2c85da9079324c9f4cf " +
    "CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ . Project marks belong to their respective owners.",
)
const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")
const css = await readFile("style.css", "utf8")
const hash = (value) =>
  "'sha256-" + createHash("sha256").update(value).digest("base64") + "'"
await mkdir(out, { recursive: true })
if (!firefox)
  await writeFile(
    out + "/pledge-wallet.html",
    `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${hash(js)}; style-src ${hash(css)}; base-uri 'none'; form-action 'none'; connect-src 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pledge Wallet</title><style>${css}</style></head>
<body><!--
${notices.join("\n").replaceAll("--", "- -")}
--><div id="root"></div><script>${js}</script></body></html>`,
  )

if (!firefox) await buildPortfolio({ out, define, hash, notices })

// Manifest V3 loads the same signer as a packaged script. No localhost dependency.
const manifest = JSON.parse(await readFile("extension/manifest.json", "utf8"))
if (rehearsal) manifest.name += " (Rehearsal)"
else for (const script of manifest.content_scripts) script.matches = ["https://*/*"]

if (firefox) {
  delete manifest.minimum_chrome_version
  manifest.background = { scripts: ["launcher.js"] }
  manifest.browser_specific_settings = {
    gecko: {
      id: rehearsal ? "wallet-rehearsal@pledge.pfc.zone" : "wallet@pledge.pfc.zone",
      strict_min_version: "140.0",
      data_collection_permissions: { required: ["financialAndPaymentInfo"] },
    },
  }
}
const directory = out + (firefox ? "/firefox" : "/extension")
async function scripts(entryPoints, format) {
  const bundle = await build({
    entryPoints,
    minify: format === "iife",
    format,
    bundle: true,
    define,
    target: "es2022",
    outdir: directory,
    write: false,
    metafile: true,
  })
  checkPublicBundles(bundle.metafile)
  return Object.fromEntries(
    bundle.outputFiles.map((f) => [basename(f.path), f.contents]),
  )
}

const [launcher, page, assets] = await Promise.all([
  // Retain the classic service worker's top-level toolbar listener.
  scripts(["extension/launcher.js"], "esm"),
  scripts(["extension/provider.js", "extension/bridge.js"], "iife"),
  Promise.all(
    staticAssets.map(async (file) => [file, await readFile("extension/" + file)]),
  ),
])
await writeExtension(
  directory,
  {
    ...Object.fromEntries(assets),
    ...launcher,
    ...page,
    "manifest.json": JSON.stringify(manifest, null, 2),
    "wallet.js": result.outputFiles[0].contents,
    "wallet.css": css,
    "NOTICE.txt": notices.join("\n"),
  },
  rehearsal,
  firefox,
)

if (rehearsal)
  await build({
    define,
    entryPoints: ["demo.ts"],
    bundle: true,
    minify: true,
    outfile: out + "/demo.js",
    target: "es2022",
    alias: { bech32: resolve("node_modules/bech32") },
  })
