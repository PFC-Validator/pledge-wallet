import { build } from "esbuild"
import { createHash } from "node:crypto"
import { cp, mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const rehearsal = process.argv.includes("--rehearsal")
const id = rehearsal ? "pledgeway-rehearsal-1" : (process.env.PLEDGE_CHAIN_ID ?? "")
if (
  id &&
  !rehearsal &&
  (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id) ||
    /rehe(a)?rsal/i.test(id) ||
    ["phoenix-1", "cosmoshub-4"].includes(id))
)
  throw Error("Set a unique production Pledge chain ID or leave it unset.")
const define = {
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
      "@noble/post-quantum",
      "@noble/hashes",
      "@noble/curves",
      "@scure/bip32",
      "@scure/bip39",
      "@scure/base",
    ].map((name) => "node_modules/" + name),
  ].map(async (dir) => dir + "\n" + (await readFile(dir + "/LICENSE", "utf8"))),
)
const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")
const css = await readFile("style.css", "utf8")
const hash = (value) =>
  "'sha256-" + createHash("sha256").update(value).digest("base64") + "'"
await mkdir(out, { recursive: true })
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

// Manifest V3 loads the same signer as a packaged script. No localhost dependency.
await cp("extension", out + "/extension", { recursive: true })
const manifest = JSON.parse(await readFile("extension/manifest.json", "utf8"))
if (rehearsal) manifest.name += " (Rehearsal)"
else for (const script of manifest.content_scripts) script.matches = ["https://*/*"]
await Promise.all([
  writeFile(out + "/extension/manifest.json", JSON.stringify(manifest, null, 2)),
  build({
    // Retain the classic service worker's top-level toolbar listener.
    entryPoints: ["extension/launcher.js"],
    format: "esm",
    bundle: true,
    define,
    target: "es2022",
    outdir: out + "/extension",
  }),
  build({
    entryPoints: ["extension/provider.js", "extension/bridge.js"],
    bundle: true,
    define,
    target: "es2022",
    outdir: out + "/extension",
  }),
  writeFile(out + "/extension/wallet.js", result.outputFiles[0].contents),
  writeFile(out + "/extension/wallet.css", css),
  writeFile(out + "/extension/NOTICE.txt", notices.join("\n")),
])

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
