# Keystone balances and QR signing in Pledge Wallet

**Experimental. Use a disposable account for validation.** The extension has passed simulated tests. A physical Keystone and its firmware still need testing. Do not transfer funds to an account until you have confirmed that you can verify the address and sign on that network.

## Watch only

Open **Pair Keystone → Watch only** in the extension. On Keystone, choose Terra or Cosmos Hub, open **Receive** and show the address QR. You can also enter the public address. If you scan a receive code in **Pair to sign**, choose **Watch this address** to continue without scanning twice.

Check the full address and network before choosing **Check balance**. This sends the address to rpc.cosmos.directory for Terra mainnet or Cosmos Hub. The result shows spendable bank tokens at the indicated block. Staked balances and contract tokens are excluded. This view cannot sign or connect the watched address to a site. **Close watch view** forgets it. The wallet never adds it to saved contacts.

## Pair and sign

1. Choose **Pair Keystone** on the locked extension screen or under **Wallets**. Choose **Pair to sign**. Starting from the locked screen keeps software wallets closed. If you pair from an open collection, its sites disconnect and the collection stays unlocked.
2. On Keystone, choose **… → Connect Software Wallet → Keplr**. Use the linking QR from this menu for both Terra and Cosmos Hub. If [your model shows an asset list](https://www.keystone3.com/en/docs/gen2/getting-started-with-m-10.0-or-newer-for-beginners/), select the assets and tap **Confirm** to show the linking QR. Stay on that screen while scanning. A coin’s Receive QR contains an address and cannot pair a signing device. Follow the [Keystone pairing guide](https://guide.keyst.one/docs/keplr). Click **Start camera** in Pledge Wallet and present the public account QR. Keep the whole animation in view until the account list appears. A frame with a bad Bytewords checksum is skipped. If you change exports, reset the scan before continuing. For a reader without camera access, **Enter QR text** accepts one UR frame at a time. Never type recovery words.
3. Select one account. Verify the entire address and network on the device before confirming. Cancel if the device cannot display them. A QR and a fingerprint alone cannot prove which device produced them.
4. Open **New transaction** to export a signed Direct transaction, or connect to a site and review a Direct or Amino request. Check the sender, network, action, fee, memo and all payment or vote details. Choose **Sign with Keystone** and scan the animated request with Keystone. Use **Pause** and **Next frame** to step manually. Reduced motion starts paused.
5. Confirm each field again on the device. Reject any opaque or incomplete review. After signing, choose **Get signature** in the extension and scan the returned QR. Choose **Finish signed export** to obtain TxRaw or **Return signature to site** to release it to the requesting page. A site can broadcast immediately. The wallet does not broadcast a manual export.

The review expires after two minutes, including scanning. If it expires, start a new review. Expiry, cancellation and disconnect prevent further release by this wallet. They cannot invalidate a transaction already signed on the device. Treat the response QR and exported transaction as sensitive.

### Why the linking QR matters

A receive address is enough for a balance lookup. For signing, Pledge checks the address derived from the public key and verifies the returned signature against the exact transaction you reviewed. The [Keystone Cosmos signing request](https://dev.keyst.one/docs/integration-tutorial-advanced/cosmos) includes the wallet fingerprint and account path so the device can select the signing key. An address alone does not specify either field. The private key stays on Keystone. Treat the linking QR as private because it can associate multiple accounts with the same wallet.

## Scope

| Account | Supported path and actions |
| --- | --- |
| Cosmos Hub, `cosmoshub-4` | secp256k1 at `m/44'/118'/0'/0/i`. One bank send, delegation or governance vote. |
| Terra, `phoenix-1` | Experimental secp256k1 at `m/44'/330'/0'/0/i` with the same three actions. Only available if the device exports that full path. |
| Other networks and keys | No prefix conversion, legacy 118 Terra signing, user-suggested networks, Pledge-2 or ML-DSA. |

The [Keystone Cosmos documentation](https://dev.keyst.one/docs/integration-tutorial-advanced/cosmos) shows a Hub export at index 0 and describes the QR envelopes. The [firmware key table](https://github.com/KeystoneHQ/keystone3-firmware/blob/master/src/crypto/account_public_info.c) includes coin type 330. That leaves both Terra export availability and on-device Phoenix review unconfirmed. The wallet accepts indices 0 through 1,000,000.

Hardware sessions have no software backup, key import, sibling derivation, arbitrary message signing, custom actions, swaps, bridges or built-in portfolio and governance panels. All sites disconnect 30 minutes after the first grant. The wallet forgets the pairing on disconnect, closure or 15 minutes of wallet inactivity. Hardware grants are never remembered.

## Integration and verification

- [KeystonePanel.tsx](pledge/KeystonePanel.tsx) reads video locally on explicit request, stops on hiding the document or leaving the scanner and times out after 90 seconds. It grants no camera access to sites. [ur.ts](pledge/ur.ts) verifies Bytewords and multipart checksums, supports mixed fountain fragments and bounds frame size, count and total bytes.
- [keystone.ts](pledge/keystone.ts) accepts a public `crypto-multi-accounts` export, derives addresses locally and keeps one selected public record in memory. A fresh UUID links a `cosmos-sign-request` to its `cosmos-signature`. The UUID is routing metadata. The signature authenticates the exact original sign bytes. The wallet verifies the paired public key, compact low-S signature and request ID before release, and consumes each review once.
- [Direct](pledge/direct.ts) and [Amino](pledge/amino.ts) reviews use the existing transaction checks. [Site approvals](pledge/connections.tsx) recheck the requesting page, signer, grant and deadlines before release. A site gets the selected public key and address through the usual provider with `isKeystone` set. It receives no fingerprint or other accounts.
- From `pledge/`, run `npm test`, then `npm run build && node test/keystone-browser.mjs`. The [test vectors](pledge/test/keystone-fixtures.json) use synthetic data encoded by Keystone's registry packages. The browser test feeds a simulated video stream, decodes the rendered QR paths and exercises a manual export, a site vote, a bad response, replay, cancellation, expiry and disconnect. No real keys or node are required.

### Physical validation still required

Record device model, multi-coin firmware version, browser and exported path. Start with a disposable Hub account. Verify the full address and check the device's display for each action in both formats. For votes check proposal number and choice. For sends and delegations check the recipient or validator, amount and denomination. Verify fees and memo. Independently verify each signature offline. Repeat on Terra only if the export includes 330. Test cancellation, missing frames, permission denial and sleep. Keep unsupported firmware and blind signing out of production use.

See also [local passkeys and YubiKeys](PASSKEYS.md) for protecting software wallets.
