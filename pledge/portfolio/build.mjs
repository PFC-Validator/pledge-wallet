import { registry, terraRegistry } from "../registry-pin.ts"
import { build } from "esbuild"
import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

export async function buildPortfolio({ out, define, hash, notices }) {
  const chains = [registry, terraRegistry]
  const allowed = chains
    .map(({ rpc }) => {
      if (new URL(rpc).protocol !== "https:" || new URL(rpc).origin !== rpc)
        throw Error("Expected HTTPS RPC origin")
      return rpc
    })
    .join(" ")
  const result = await build({
    entryPoints: ["portfolio/standalone.tsx"],
    bundle: true,
    write: false,
    metafile: true,
    define,
    minify: true,
    jsx: "automatic",
    target: "es2022",
    alias: {
      react: resolve("node_modules/react"),
      bech32: resolve("node_modules/bech32"),
    },
  })
  for (const input of Object.keys(result.metafile.inputs)) {
    if (
      !input.startsWith("portfolio/") &&
      !["registry-rpc.ts", "registry-pin.ts", "walletTabs.ts"].includes(input) &&
      !/(^|\/)node_modules\/(react|react-dom|scheduler|bech32|lucide-react|cosmjs-types)\//.test(
        input,
      )
    )
      throw Error("Unexpected portfolio dependency: " + input)
  }
  const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")
  const css = await readFile("portfolio/style.css", "utf8")
  const policy = `default-src 'none'; script-src ${hash(js)}; style-src ${hash(css)}; connect-src ${allowed} https://ipfs.filebase.io/ipfs/; base-uri 'none'; form-action 'none'`
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Portfolio · Pledge Wallet</title><style>${css}</style></head>
<body><!--${notices.join("\n").replaceAll("--", "- -")}--><div id="root"></div><script>${js}</script></body></html>`
  await writeFile(out + "/portfolio.html", html)
}
