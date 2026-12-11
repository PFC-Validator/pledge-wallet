import { build } from "esbuild"
import { resolve } from "node:path"

// Resolve the shared Station helpers using only the isolated wallet dependencies.
await build({
  entryPoints: ["test/wallet.test.mjs"],
  alias: { bech32: resolve("node_modules/bech32") },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: "dist/wallet.test.mjs",
})
