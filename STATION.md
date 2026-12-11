# Station source in Pledge Wallet

This fork retains the original [Station](https://github.com/stationmoney/station/tree/fded3bb475bfb9839cbf9998a0275c686f2e7bbb) sources, assets and [MIT license](LICENSE). Pledge Wallet uses Station's [address formatter](src/utils/addressBytes.ts), [memo validation](src/txs/memo.ts), [timeout hook](src/utils/hooks/useTimeout.ts) and [shuffle helper](src/utils/shuffle.ts).

## Build Pledge Wallet

The maintained application and its only dependency tree live in [pledge/](pledge/). The [root npm scripts](package.json) forward to that directory. With Node.js 24 or newer, run these commands from the repository root.

```sh
npm run setup
npm test
npm run build
```

See [the wallet instructions](README.md) to open the extension, standalone page or website demo.

## Revisit upstream Station

The old Terra web application required its own Create React App toolchain, Node.js 16 containers, development services and installation hooks. Pledge Wallet does not use that stack. Its build and deployment configuration have been retired from this branch.

To review the original application with its exact npm manifest, lockfile, Docker configuration and instructions, check out the upstream snapshot in a separate directory. The following command leaves this checkout unchanged.

```sh
git worktree add --detach ../station-upstream fded3bb475bfb9839cbf9998a0275c686f2e7bbb
```

The [original Station README](https://github.com/stationmoney/station/blob/fded3bb475bfb9839cbf9998a0275c686f2e7bbb/README.md) is also available in that directory. Treat this snapshot as historical source. Its dependencies are outdated. Keep it isolated from live wallets and credentials.
