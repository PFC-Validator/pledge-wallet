# Pledge Wallet

Sign a transfer, delegation or governance vote in your browser with an ML-DSA-65 **account** on the Pledge-3 rehearsal network. The Chrome extension and standalone page both work offline. Both let you inspect and export signed Cosmos transactions without broadcasting them.

**Use disposable rehearsal accounts only.** This prototype has not been audited. Never load a validator consensus key into a web page. The wallet accepts only its own encrypted backups. Validator enrollment and block signing stay on the node.

## Open the wallet

Use Node.js 24 or newer. From this repository run

```sh
cd pledge
npm ci --ignore-scripts
npm run build
```

### Chrome extension

1. Open `chrome://extensions` in Chrome. Enable **Developer mode** and choose **Load unpacked**.
2. Select `pledge/dist/extension` from the build above. The source directory `pledge/extension` does not include the bundled signer.
3. Chrome opens the wallet on first install. Pin **Pledge Wallet** from Chrome's Extensions menu. The toolbar button and site requests open or focus a compact wallet window. If you already loaded an older build, save your encrypted backup, reload the extension at `chrome://extensions` and refresh the site.

The extension keeps its account in the wallet window. Save an encrypted backup before closing, locking or refreshing it. The standalone page has a separate session. Use **Restore from file** to move an account between them.

### Try a website request

Run `npm run demo` from `pledge/` and open [the local demo](http://127.0.0.1:4174/) in Chrome with the extension loaded. Choose **Connect wallet**, create or restore a test account in the popup, then approve sharing its address and public key. Choose **Request signature** on the page. The wallet shows the requesting origin, transaction, fee and signer. Reject the request or choose **Approve & sign**. The demo displays the signed transaction and never submits it.

### Keplr-style API

The extension installs its provider on top-level HTTPS pages under `pledge.pfc.zone` and HTTP or HTTPS pages on `localhost` or `127.0.0.1`. Additional origins require updating both match lists in [the manifest](pledge/extension/manifest.json) and rebuilding. Select `window.pledgeWallet` explicitly when another wallet is installed. The extension also provides `window.keplr`, `window.getOfflineSigner` and `window.getOfflineSignerAuto` if Keplr is absent at injection time.

```js
const wallet = window.pledgeWallet ?? window.keplr
const chainId = "pledgeway-rehearsal-1"
await wallet.enable(chainId)
const signer = await wallet.getOfflineSignerAuto(chainId)
const [account] = await signer.getAccounts()
// Build the protobuf SignDoc for this account. See pledge/demo.ts.
const { signed, signature } = await signer.signDirect(account.address, signDoc)
```

The [demo source](pledge/demo.ts) builds a vote using [buildSignDoc](pledge/transaction.ts). A page can also call `getKey(chainId)`, `getOfflineSigner(chainId)`, `signDirect(chainId, address, signDoc)` and `disable(chainId)`. Connection approval lasts for this page until navigation, disconnect, lock or wallet closure. Each signature requires approval and expires after two minutes. A site that receives a signature can broadcast it.

The account algorithm is `ml_dsa_65`. Use `/cosmos.crypto.mldsa65.PubKey` in the single direct signer info. The provider returns the original signing fields and a Base64 signature. Clients hard-coded to compressed secp256k1 keys need explicit ML-DSA support. Only canonical single-message native transfers, delegations and v1 governance votes with the fields below are accepted. No Amino, arbitrary data signing, network switching or automatic broadcast. Chain suggestions only check the built-in chain ID and cannot change endpoints.

### Standalone page

Open `pledge/dist/pledge-wallet.html` directly in a modern browser. You can copy that one file to an offline machine. If the browser restricts local files, run `npm start` in the same directory and visit [localhost](http://127.0.0.1:4173/).

## Sign a transaction

1. Choose **Create test account** and **Save encrypted backup**. Keep the downloaded file and password. Check that you can restore the same address before funding it. Locking or refreshing the page clears the active account.
2. Use **Receive** or **Copy address** to get the `terra1…` account address. For a live rehearsal, fund it with test tokens and look up its account number and sequence on the intended Pledge-3 node. For example, read `GET /cosmos/auth/v1beta1/accounts/{address}` from the node's REST API. Use the exact decimal strings under `account_number` and `sequence`. The wallet does no network lookups.
3. Select **Send**, **Delegate** or **Vote**. Amounts and fees are in whole `uluna`. A delegation needs a `terravaloper1…` address. A vote needs a proposal ID and vote choice. Confirm the gas limit and fee with the node. The prefilled values are examples.
4. Review the full signer, destination or vote, amount, public memo, account data and fee. Choose **Sign with ML-DSA-65**. The page checks the signature locally.
5. Copy the Base64 protobuf `TxRaw` or download the REST request JSON containing `tx_bytes` and `mode`. The file is ready for the Cosmos `/cosmos/tx/v1beta1/txs` endpoint. Keep the signed transaction private until ready to submit. Refresh the sequence after a transaction is included.

**Check the destination node independently.** The signing chain ID is fixed to `pledgeway-rehearsal-1`. Several rehearsal networks use this ID. If account state matches, the same transaction could be valid on another network. The Pledge-3 label alone cannot distinguish them.

## Integration and tests

This MIT-licensed fork of [Station](https://github.com/stationmoney/station/tree/fded3bb475bfb9839cbf9998a0275c686f2e7bbb) adds a separate [Pledge entry point](pledge/main.tsx). It reuses Station's memo checks, Bech32 address formatting and timeout hook. Its isolated build excludes the legacy wallet's network clients, analytics and key storage. The original Station application and [upstream instructions](STATION.md) remain at the repository root.

[Transaction construction](pledge/transaction.ts) uses Cosmos protobuf messages and `SIGN_MODE_DIRECT`. The signer uses [the account key type registered by Pledge v3](https://github.com/PFC-Validator/pledge/tree/df8e1972cd2d7df500c050fd5e84bd713517adf3) and the existing ML-DSA-65 API from `@noble/post-quantum`. The public key type URL is `/cosmos.crypto.mldsa65.PubKey`. Backups are password-encrypted locally with Web Crypto. The page does not import Station seed phrases, node keyrings or validator files.

Run the tests from `pledge/` after installing dependencies.

```sh
npm test
npx playwright install chromium
npm run browser
npm run extension
```

For a cross-check with the actual Go SDK, set `PLEDGE_V3` to a separate checkout of [Pledge v3](https://github.com/PFC-Validator/pledge/tree/v3) with its Go toolchain available. The verifier runs locally and requires no node or credentials. Use `CHROME_CHANNEL=chrome` with the browser test to use an installed Chrome instead of Playwright Chromium.

```sh
wallet_dir="$PWD"
(cd "$PLEDGE_V3" && scripts/prepare-deps && \
  go build -mod=readonly -o "$wallet_dir/dist/verify" "$wallet_dir/test/verify.go")
PLEDGE_VERIFY="$wallet_dir/dist/verify" npm run browser
PLEDGE_VERIFY="$wallet_dir/dist/verify" npm run extension
```

The test creates a disposable wallet, saves and restores it, and downloads all three transaction types. The SDK decodes each export, matches the signer to the public key, verifies its signature and rejects a changed chain ID. These checks do not cover balances, current sequence, fees, proposal state, validator status or live network acceptance.
