import { build } from "esbuild"
import { createHash } from "node:crypto"
import { cp, mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const result = await build({
  entryPoints: ["main.tsx"],
  bundle: true,
  minify: true,
  write: false,
  jsx: "automatic",
  target: "es2022",
  alias: { react: resolve("node_modules/react"), bech32: resolve("node_modules/bech32") },
  define: { "process.env.NODE_ENV": '"production"' },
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
await mkdir("dist", { recursive: true })
await writeFile(
  "dist/pledge-wallet.html",
  `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${hash(js)}; style-src ${hash(css)}; base-uri 'none'; form-action 'none'; connect-src 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pledge Wallet · Pledge-3</title><style>${css}</style></head>
<body><!--
${notices.join("\n").replaceAll("--", "- -")}
--><div id="root"></div><script>${js}</script></body></html>`,
)

// Manifest V3 loads the same signer as a packaged script. No localhost dependency.
await cp("extension", "dist/extension", { recursive: true })
await Promise.all([
  writeFile("dist/extension/wallet.js", result.outputFiles[0].contents),
  writeFile("dist/extension/wallet.css", css),
  writeFile("dist/extension/NOTICE.txt", notices.join("\n")),
])

await build({
  entryPoints: ["demo.ts"],
  bundle: true,
  minify: true,
  outfile: "dist/demo.js",
  target: "es2022",
  alias: { bech32: resolve("node_modules/bech32") },
})
