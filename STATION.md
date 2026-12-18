# Station source in Pledge Wallet

This MIT-licensed fork retains four small Station helpers used by the maintained Pledge Wallet: [address formatting](src/utils/addressBytes.ts), [memo validation](src/txs/memo.ts), [phrase-check shuffling](src/utils/shuffle.ts) and [timeouts](src/utils/hooks/useTimeout.ts). The retired Station application and its assets have been removed from the current tree. They remain available in this repository's Git history and at [the upstream Station revision](https://github.com/stationmoney/station/tree/fded3bb475bfb9839cbf9998a0275c686f2e7bbb).

The maintained application and its dependency tree live in [pledge/](pledge/). The [root npm scripts](package.json) forward to that directory. With Node.js 24 or newer, run:

```sh
npm run setup
npm test
npm run build
```

The removed application used a retired toolchain and wallet storage format. Use the upstream revision only for historical review; do not use it with live wallets or credentials.
