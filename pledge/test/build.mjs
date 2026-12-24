import { build } from "esbuild"
import { resolve } from "node:path"

for (const [name, id] of [
  ["provider", "pledgeway-rehearsal-1"],
  ["release", ""],
]) {
  await build({
    entryPoints: ["extension/provider.js"],
    bundle: true,
    define: { __PLEDGE_ID__: JSON.stringify(id) },
    outfile: "dist/test/" + name + ".js",
  })
}
await build({
  entryPoints: ["extension/bridge.js"],
  bundle: true,
  define: { __PLEDGE_ID__: JSON.stringify("pledgeway-rehearsal-1") },
  outfile: "dist/test/bridge.js",
})
// Resolve the shared Station helpers using only the isolated wallet dependencies.
await build({
  entryPoints: [
    "test/wallet.test.mjs",
    "test/passkeys.test.mjs",
    "test/quick-unlock.test.mjs",
    "test/easy.test.mjs",
    "test/coin.test.mjs",
    "test/keystone.test.mjs",
    "test/amino.test.mjs",
    "test/networks.test.mjs",
    "test/sender.test.mjs",
    "test/home.test.mjs",
    "test/skip.test.mjs",
    "test/send.test.mjs",
    "test/stake.test.mjs",
    "test/convert.test.mjs",
    "test/portfolio.test.mjs",
  ],
  define: { __PLEDGE_ID__: JSON.stringify("pledgeway-rehearsal-1") },
  alias: { bech32: resolve("node_modules/bech32") },
  bundle: true,
  platform: "node",
  format: "esm",
  outdir: "dist/test",
})
