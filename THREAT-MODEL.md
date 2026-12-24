# Pledge Wallet threat model

## Production requirements

Pledge Wallet must protect real users and their funds, including on Terra
mainnet (`phoenix-1`). Any HTTPS dApp may request
Keplr-compatible signing on non-EVM Cosmos chains. Every script on the requesting
page is untrusted, including third-party scripts and scripts on localhost.
The recommendation to use disposable accounts during testing does not limit
these production requirements.

The wallet must protect recovery material, private keys, account privacy and
the user's authority to decide what to sign. The browser and extension runtime
provide isolation and identify the requesting document. The wallet must use
that identity for approvals. Page-supplied names, chain details, transaction
fields and messages are untrusted inputs.

## Approval boundaries

- **Prompt availability.** A site must not monopolize the review window.
  The isolated bridge reads browser interaction state. The wallet limits
  displayed reviews by the browser-provided origin across tabs and chains.
  Rejection or expiry pauses further prompts for that site. The permission
  to ask for a follow-up review never authorizes a signature. Private tasks
  take precedence over new website reviews. The swap quote form permits
  connection prompts and separate Astroport site swap reviews. From the funds check through swap review and
  submission, new prompts are blocked. A declined request must never
  appear later as a queued approval.

- **Network selection.** A suggested network requires its own approval.
  The user needs the chain ID, address and validator prefixes, coin type,
  staking currency and fee details to compare with independent records.
  A site cannot establish network identity by supplying a name or endpoint.
  Approval saves an editable Bank profile with balance reads off. Existing
  profiles retain their settings. On unlock, a directory correction turns off
  balance reads for the changed route. Profiles cannot authorize site signing.
- **Account sharing.** In the regular extension, a connected HTTPS page can
  read the selected public account for any valid chain ID. A site can correlate
  addresses by public key. A known address prefix changes only the encoding.
  Reads never derive a different account, register a network or enable signing.
  Signing requests require their own network connection and review. Revoking
  one network ends that connection across the origin’s tabs. The page can still
  read the public account while another connection remains. Navigation ends
  that page’s connections. Account
  changes, locking and wallet closure end live connections and pending approvals.
  An explicit **Switch account** in a connection review preserves only that
  pending enable request and its original deadline. The wallet loads the new
  account’s permissions and requires a fresh **Connect** decision. No signing
  review or message approval can move to another account.
  **Just this page** and the session-only policy require approval on each new
  page. Cold mode and Keystone also revoke all grants 30 minutes after the
  first grant. The timer uses wall and monotonic clocks and is checked before
  a request and approval. Cold mode alone cannot isolate a key from the device.
  Hot mode defaults to **Until revoked** on HTTPS. It trusts unencrypted local
  extension storage for public-account access by account, exact origin and
  chain. Each page must still call enable. Suggested networks require separate
  per-page approval and matching network details. Reconnecting after unlock
  can reveal the selected address without another prompt. A profile compromise
  or rollback can change or restore permissions. Revoking a saved grant removes
  it from storage and disconnects matching pages. If the write fails, the wallet
  stops live access and blocks reconnection for that account in this window.
  Retry before closing the wallet because old grants can return on restart.
  No stored permission authorizes a signature.
- **Keystone.** Treat every QR as untrusted input. A pairing fingerprint
  selects a key and cannot authenticate the device. The user must compare
  the locally derived address and every transaction detail on the device.
  Pairing retains one public account in memory. It has no software signing
  fallback and uses the cold connection deadline. An open local collection
  remains unlocked during pairing. Camera processing stays local and stops
  on hide, timeout or exit. The response must match the pending UUID, key
  and original sign bytes. A UUID is correlation metadata outside the signed
  bytes. The wallet cannot revoke a signature that has already left the device.
  The watch-only screen validates a 20-byte Terra or Cosmos Hub address.
  It never creates a signer or a site grant. A balance check shares the
  address with rpc.cosmos.directory only on explicit request.
  See [hardware validation limits](KEYSTONE.md).
- **Signing.** Each signature requires fresh approval in the wallet. Manual
  and site reviews expire after two minutes, including time asleep. Website
  requests must show the requesting origin, network, signer, key type and path.
  For transactions, the signed data must match the reviewed chain, actions,
  destinations, amounts, denominations, fees, gas, account number, sequence
  and memo as applicable. Unsupported chains, keys, modes and envelopes must
  be rejected without falling back to another account or network.
- **Custom transactions.** The wallet can bind an unknown message type and
  value to one review, but cannot interpret its authority, recipients or
  effects. A user must independently decode opaque bytes, check the type
  and confirm this request. Attached CosmWasm funds do not bound the total
  potential loss. The confirmation expires on blur or a change of review.
  Recognized message validation errors do not enter the custom path.
- **Off-chain proofs.** The user must be able to review the entire message,
  including its exact bytes. ADR-36 signs the address and message in an
  envelope with an empty chain ID. The displayed site and requested chain
  are context only. A relying service that needs those restrictions must
  include and verify them in the message along with a one-time challenge
  and expiry.

## Documented capabilities

The [README](README.md) describes the following scope. Keplr compatibility
covers a subset of methods and transaction types.

| Build | Website access and signing |
| --- | --- |
| Release | The extension provides access on top-level HTTPS pages. Terra, Cosmos Hub (`cosmoshub-4`) and Verona (`xion-mainnet-1`) are built in. Other eligible non-EVM Cosmos networks can be suggested for the current page connection. Supplied endpoints are ignored. |
| Rehearsal | The separate rehearsal extension also runs on local HTTP demo pages. Multiple networks share the rehearsal chain ID `pledgeway-rehearsal-1`, so that ID cannot identify a unique destination network. Use test funds only. |

The regular extension permits Pledge-2 signing only in the built-in Bank, Stake xLUNA, Governance and Swap panels.
Sites can read the public account for the shared rehearsal ID. That ID remains disabled for site signing requests, chain suggestions,
manual signing and registry publication. Production Pledge signing requires
a build with `PLEDGE_CHAIN_ID` set to a unique ID that the operator confirms
and the deployment enforces. The standalone page supports account management and manual transaction export for the
configured Pledge network.

The wallet supports typed and custom Direct and secp256k1 Amino transactions, plus secp256k1 ADR-36 messages. The extension can query spendable balances. Website and manual signatures are returned for external
submission. The rehearsal extension can also broadcast a registry submission
after the user reviews and approves it in My tokens.

## Accounts and backups

One phrase and its optional BIP39 passphrase define a seed wallet. Key type,
derivation path and index determine the signing key. Different address prefixes
can represent the same key. Recovery words, passphrases, derived seeds and
imported private keys must remain private to the wallet.

Treat incoming files and saved copies as untrusted. A password-encrypted
single-account file restores only that key. An encrypted collection includes
derived seeds, imported keys, account names and the active selection. It can
derive sibling accounts for included seed wallets without revealing the
original words. The backup password is separate from the BIP39 passphrase.

Saving a collection and keeping an encrypted extension copy are explicit
choices. Checking a backup must leave open wallets and the selected account
unchanged. The wallet locks after 15 minutes without user input in the
wallet, including during setup and recovery. Site requests do not restart
the timer. Locking closes all wallets
and discards unsaved changes.

Password-only collection snapshots use a fresh random AES-256-GCM key and nonce for each save. Argon2id (64 MiB, three passes, four lanes) derives an AES-256-KW wrapping key. Only the wrapped key, salt, nonce, format and ciphertext persist. Password strength limits resistance to offline guesses. The version is authenticated with the payload. Version 1 collections remain readable with their original parameters.

### Extension credential protection

The [device vault](pledge/deviceVault.ts) uses one platform passkey or one or two external security keys. No social login, remote share or reset service can supply an unlock key. The credential only unlocks an encrypted local collection. The existing seed generation, transaction review and site permission rules apply independently.

Each save uses a fresh AES-256-GCM data key and nonce. AES-KW wraps that key under a random collection wrapping key. Each enrolled credential has a separate AES-KW wrapper for the collection key. Native mode derives the credential wrapping key via HKDF-SHA-256 from the PRF result with a random public salt. Security key mode uses Argon2id(password) as HKDF input with the secret PRF result as HKDF-Extract's HMAC key. The derivation binds the version, method, salt, credential ID, public key, user handle and per-credential PRF input. These public fields and wrapped keys are authenticated with the ciphertext. Changing key membership rotates the collection wrapping key and checks that each slot decrypts the result. The assertion verifies possession against a public key stored in the same snapshot. Storage integrity depends on successful PRF-derived unwrap and authenticated decryption. For two security keys, the [WebAuthn PRF extension](https://www.w3.org/TR/webauthn-3/#prf-extension) supplies per-credential inputs. The returned credential ID selects the corresponding public key and wrapper. Pledge does not track signature counters, so it cannot flag counter regressions that might indicate a cloned authenticator. Local state can be rolled back, and counters may be zero. Native passkey-only and Password + YubiKey policies have no password-only slot. Snapshot comparison under a Web Lock prevents stale concurrent writes. Storage rollback, deletion and exposure of previously saved backups remain possible.

**Quick unlock** is an opt-in alternative for a password-protected standard collection. A verified platform PRF and the existing Argon2id password derivation separately wrap the same fresh collection key. Both wrappers are authenticated in the header and tested before enrollment commits. Either factor suffices to decrypt the entire local copy. This preserves exposure to offline password guessing and adds exposure to anyone able to use the passkey, including through a synced provider or device PIN. The extension does not retain the password. A password check is required to enroll, update, disable or rotate protection. Removal and password change re-encrypt the saved snapshot with fresh password-only protection. Neither revokes access to previous copies or removes credentials from a provider.

### Easy Wallet

[Easy Wallet](pledge/EasyWallet.tsx) generates 256 independent random bits with Web Crypto. [Recovery](pledge/easyRecovery.ts) uses these bits for a 24-word English BIP39 mnemonic with an empty BIP39 passphrase. The last byte of the encrypted 33-byte record specifies the first account preset. The recovery file and local record each use a separate AES-GCM key, nonce and authenticated format label. The file uses a password-derived Argon2id wrapping key. Anyone with both file and password can recover the words without the extension copy. Theft of the file permits offline password guessing. Argon2id slows guesses but cannot protect a predictable password.

The optional file password generator uses ten independent Web Crypto draws from the bundled 2,048-word English list (110 bits before formatting). It joins the words with hyphens. Wallet entropy is generated separately. The wallet never automatically copies this password to the clipboard. A user can choose a password of at least 12 characters, with 20 or more recommended. Creation rejects some obvious patterns. The wallet cannot detect reuse elsewhere. Existing recovery files retain their original password rules.

The device policy uses a separate HKDF context for Easy Wallet. For native mode, slot zero is the native passkey. Up to two user-verified external keys are independent alternatives. Each unlocks the entire collection without a wallet password. Adding or removing external keys requires the native passkey. An external key can authorize replacement of a lost native passkey after user verification and successful enrollment and verification of a new platform credential. A stolen key and its PIN with a profile copy therefore grant authority to change credentials as well as spend. Removing a key or replacing the passkey rotates the collection wrapping key and reseals the entropy. Each remaining credential must verify and decrypt the rotated copy before it can be written. Only the previously saved collection is re-encrypted. Rollback can restore old access.

Hardware-first Easy Wallet policies contain one or two external keys. Every slot uses the same policy. The authenticated header and separate HKDF contexts bind the mode. Key-only uses the verified PRF output. Password + YubiKey combines that output with the Argon2id-derived wallet password for every slot. The wallet password is required for unlock, collection updates, seed reveal and key changes in that mode. A retained key must authenticate before adding, replacing or removing a backup. These changes rotate the wrapping key and seal the original entropy again. A second key protects against loss. WebAuthn credential exclusions help reject duplicate enrollment but cannot prove physical independence. The original encrypted recovery file remains a separate recovery path in all modes.

Ordinary unlock reads the signing collection without decrypting the entropy record. Revealing from the device requires fresh WebAuthn verification, a matching saved snapshot and a check that the entropy recreates the original root. Revealing from a recovery file requires its password. The wallet clears the display on blur, hide, Escape, timeout or exit. Screenshots, accessibility tools, compromised browser code and memory copies remain risks. Existing wallets and regular exports do not acquire revealable words.

### Incident-informed safeguards

| Incident | Controls and residual risk |
| --- | --- |
| [Web3Auth social-login incident](https://web3auth.io/updates/security-incident-report.html) and [LastPass backup theft](https://blog.lastpass.com/posts/security-incident-update-recommended-actions) | Keep recovery independent of remote login. Do not retain a weaker password wrapper during migration. Separate offline backups can still expose the same keys. |
| [Slope telemetry](https://solana.com/news/8-2-2022-application-wallet-incident) and [MetaMask browser caching](https://metamask.io/news/metamask-security-monthly-june-2022) | Keep telemetry out of the signer. Packaging checks require its local connection policy. The recovery field stays masked even during temporary word preview. Hiding or editing removes the preview. JavaScript cannot guarantee erasure of browser or OS copies. |
| [Bybit and Safe](https://www.bybit.com/en/learn/this-week-in-bybit/bybit-security-incident-timeline) and [address poisoning](https://www.chainalysis.com/blog/address-poisoning-scam/) | Unlock alone grants no site permission or signature. Review the full address, chain, fees and action at approval. A compromised signer UI can lie. A security key touch cannot independently display a Cosmos transaction. |
| [Ledger Connect Kit](https://www.ledger.com/blog/security-incident-report) and [Trust Wallet extension 2.68](https://trustwallet.com/blog/company/trust-wallet-browser-extension-v268-incident-community-update) | Bundle code locally and isolate signer dependencies from public scripts. A malicious extension release can still access unlocked keys. Independently reproduce the reviewed build with clean locked dependencies, compare distributed files and separate publication from build access. Consider [Verified CRX Uploads](https://developer.chrome.com/docs/webstore/update#protect-your-package-updates) with an independently held signing key. Store settings are outside the repository. |

## Public registry boundary

Token preferences are unencrypted browser data, separate from backups and signing inputs. An unlocked home screen queries the public Pledge-2 menu without a wallet address. Token browsing is optional. The signer document and standalone file keep direct networking disabled. The extension worker accepts registry requests only from the top-level wallet document. Registry and governance reads use a fixed HTTPS RPC, omit credentials and reject redirects. The selected node remains a trust assumption. The pinned block, Wasm checksum, code ID, address, chain and lane checks do not independently prove consensus. The registry cannot set network permissions or change signing displays.

Browsing exposes the client IP to the RPC. A submission lookup also exposes the publisher and subject. Only the rehearsal build may sign and broadcast the explicit listing action. This operation is unavailable to sites. A listing references public image bytes by URI and digest. Clients must treat remote media and metadata as untrusted. Basic contributions stay hidden unless the user opts in. Blocking and removal cannot erase public history.

The extension portfolio receives a public address and a read function. Opening it allows address queries to the selected Terra or Pledge-2 RPC independently of Bank balance preferences. The dashboard runs as bundled wallet UI. Its shadow root isolates styles only. The wallet document keeps direct connections disabled. The worker accepts portfolio reads only from the top-level wallet, restricts endpoints and query methods, and has no portfolio broadcast path. Changing the watched address leaves the signing account unchanged. The standalone portfolio uses a separate bundle and direct reads against the same pinned RPCs.

NFT artwork is untrusted. Remote previews require an explicit choice on the NFT tab. The extension worker accepts these requests only from the top-level wallet. The standalone portfolio can fetch them directly. Each uses a fixed HTTPS path on ipfs.filebase.io with strict CID and path character checks, no cookies, no referrer and no redirects. Filebase sees the client IP and requested content paths and may correlate the images with holdings. No wallet address is added to these requests. A gateway response is display-only and is not verified against the IPFS DAG. Do not rely on artwork for asset identity. Remote PNGs are limited to 3 MiB and 3072 pixels per side. Inline LunaPunks data is parsed as numeric rectangles for canvas, with no SVG execution or external references. Switching off suppresses further requests, though worker requests already in flight can finish.

Portfolio pages and unsigned exports require the live wallet menu at the verified snapshot height. An unavailable or invalid menu stops that view. A registry action can enable an unsigned review only for its matching installed reader. Exported messages are snapshots and can become stale. Verify them independently before use.

The menu selects bundled readers in contract order. A tab cannot provide code, signing rights or a destination. The saved menu is labeled and contains no balance data. Opening Add chain fetches a public index from chains.cosmos.directory without an account identifier. Search runs locally. Directory data can mislabel a network. A public status request reveals the IP to the selected network provider. The user explicitly enables address-based balance reads per chain. Selecting a coin type 118 network can activate a secp256k1 account in the same wallet at the same index. This can change the active signer and disconnect sites. It grants no site permission. Chain preferences are local, unencrypted profile data. Enabled balance queries send compatible public addresses to the pinned Pledge-2 RPC or a Cosmos Directory route. A device user must opt in per chain. RPCs can associate the addresses with one another and with a client IP. The relay restricts those queries to status, the Pledge checkpoint and spendable bank balances. Balance readings are display data and never authorize transactions.

Bank shows locally saved labels, decimals and icons only for matching account, chain ID and bank denomination. For a matching directory name and consensus ID it also queries verified registry pages at the menu block, without sending account addresses or held denominations in those queries. It ignores basic records and approvals for other revisions. Unsupported assets keep a generic icon and the copy action provides the exact denomination. Unlisted assets display the raw amount and denomination and link to a local form with those identifiers fixed. The extension resolves external image references to packaged thumbnails and never requests an image from a publisher. For the verified Pledge-2 uxluna asset, Bank also accepts one inline PNG after checking its exact size and SHA-256 against the reviewed icon. The wallet draws the verified bytes to a canvas. It never navigates to a data URI. Registry metadata and local edits can misrepresent an amount or issuer. Local names and images convey no proof of token identity and cannot supply signing metadata or swap routes.

## Sending tokens

**Bank → Stake xLUNA** shares the active software account address with the anchored Pledge-2 RPC. Pool data, balances, batch state and account sequence come from that RPC. They are not independently proven. A review signs one self-directed liquid staking message with a 19-block timeout. Bonds set a minimum share count and a unique operation ID. Redemptions have no on-chain minimum and can incur losses. Claims recheck an unpaid recipient record and its batch allocation. The fixed gas limits may be insufficient if chain costs change. A shared rehearsal chain ID permits signature replay on other compatible test networks. Use only test funds.

**Bank → Convert to xLUNA** uses the same anchored RPC. It checks the converter's code ID and checksum against values built into the wallet and queries only the built-in ampLUNA and bLUNA contracts. A review signs one CW20 `send` to that converter with no attached funds, a 19-block timeout, the quoted sale value and a minimum xLUNA amount. The wallet recomputes both converter fees and rejects a quote below 95% of redemption value or with a minimum more than 0.1% below its estimate. A malicious RPC can still misreport balances, code, prices and redemption value. The converter was deployed without a migration admin. Its owner can pause it and change its market limits, which advances the terms version and invalidates an earlier review.

**Bank → Send tokens** sends the active software account address to the selected built-in RPC. Terra queries use PublicNode. Terra, Cosmos Hub, Osmosis and Verona broadcast and look up receipts through Cosmos Directory. Pledge-2 checks its rehearsal anchor and uses the pinned RPC. The relay restricts callers to the extension wallet and never accepts an endpoint from the form. A site cannot initiate this flow. Approval signs one MsgSend or a Terra CW20 transfer with no attached funds. Watched accounts, custom profiles and saved display overrides cannot supply signing parameters.

The token contract can misreport its metadata or balances, change its behavior or fail to transfer. Compare the full contract address and exact amount. A successful receipt reports transaction execution, not a guarantee of the token’s value or the recipient’s credit. A fee can be spent on failure. An unconfirmed hash must be checked before another transfer.

## Governance panel

Browsing proposals and tallies sends no voter address. Checking a personal vote or preparing a review discloses the account to the selected Pledge-2 or Terra RPC. Votes are public. Proposal text, tallies, account state and indexed history depend on the node. The search covers up to ten recent matching transactions and may miss pruned events. A missing index result does not imply the account abstained.

A new review rechecks the deployment, proposal, previous vote, account and spendable fee balance. The built-in action constructs a single direct v1 MsgVote for the selected signer. One choice replaces the entire prior vote. Review lasts up to two minutes or the voting deadline, whichever arrives first. The signed transaction binds the selected chain ID and a 25-block timeout. Terra mainnet requires secp256k1 and uses real funds. Pledge-2 uses a shared rehearsal ID. The checkpoint cannot prevent another rehearsal lane from accepting the signature. The extension submits once, checks the locally computed hash and waits for a successful receipt before reporting confirmation. A lost response leaves the outcome uncertain.

## Astroport site requests

On `https://app.astroport.fi`, Direct Terra LUNA/USDC.inj routes on the pinned Skip entry point or Astroport router receive a separate review. The wallet reconstructs the message with the connected account as recipient, a positive minimum and no affiliate fees. Terra RPC reads reveal the route and IP. Pool checks use factory pairs or one specific earlier XYK pool with pinned address, code checksum and matching assets. Verification depends on RPC honesty and does not guarantee price or execution. Approval returns a signature to the site. Other contracts can request custom review from Wallet.

## Swap panel

The browser stores optional panel IDs locally. The wallet only opens installed components. Neither the public menu nor the dApp provider can construct a swap, set a recipient or request a contract execution through this panel. Only the top-level extension wallet can call the swap relay. That relay uses fixed Pledge-2 or Terra endpoints. Both release and rehearsal builds can submit swaps. The pinned Pledge-2 checkpoint helps identify the intended RPC lane. It is outside the signed transaction. Another rehearsal lane with the same chain ID and compatible account state may accept the signature before its timeout. Use test funds only.

A valid amount triggers a quote after 500 ms without an edit. Quote queries disclose the chosen pair, amount and IP to the RPC. Terra uses PublicNode for these reads and review, and Cosmos Directory for submission and receipt lookup. Review adds the public address for balance and sequence checks. A quote uses one block, checks the network and pinned router and factory code identities, and checks the Pledge-2 checkpoint on that lane. The RPC can still misreport state, quotes and receipts. Contract upgrades and liquidity changes between review and execution remain possible. The wallet paginates the selected factory at a single block and caches only public denomination pairs and their provenance in browser storage by chain for seven days, with an in-memory fallback. It accepts native bank coins with bundled or approved metadata. A misleading approval can misrepresent a symbol or decimal scale. Check exact denominations in the review. A fresh router simulation prices the direct or two-hop path. It may have poor liquidity and is not optimized for best execution. The minimum output is relative to the quoted price and cannot establish a fair price.

The wallet signs one local router execution with the reviewed offer coin, a positive minimum output, a fixed fee, a 15-block timeout and the signer as recipient. Quotes expire within 60 seconds. A changed input discards the quote. The wallet checks the transaction hash locally and polls for inclusion without retrying submission. An interrupted connection can leave the transaction outcome unknown. Never assume a failed or missing confirmation means no fee or swap occurred.

## Bridge via Skip

Skip Go routes start on Terra mainnet, Osmosis or Cosmos Hub and use a separate review. The extension worker permits specific Skip endpoints for quotes, unsigned templates, submission and status. No API key is embedded. Quotes identify the pair, amount and client IP. Review discloses public addresses. A Cosmos Hub transfer to USDC requires the Osmosis recovery address. The wallet derives that address from the source key and verifies the nested transfer through Noble, including both IBC channels. Contacts are local, readable browser preferences. An address checksum cannot establish ownership. A contact name is never proof of a recipient.

Only a single exact-input source transaction is supported. The signer rebuilds the transfer or contract execution with a fixed channel, explicit receiver, fixed fee and short review. It checks the appropriate entry contract identity for swaps and compares Terra pool addresses with the Astroport factory. CCTP checks include the domain, fee recipient, relayer and recipient bytes, including the derived Solana USDC token account. Unknown route shapes are rejected. Changes to contract deployments or bridge infrastructure may make routes unavailable.

The user still depends on Skip, Cosmos RPCs, relayers, liquidity pools, Circle and the destination networks. A price quote is not a price guarantee. Swap limits precede bridge deductions. Source inclusion does not ensure delivery. The wallet submits once and checks the returned hash against the signed bytes. Status is a report from Skip and must be checked against destination balances.

## Implementation boundaries

| Responsibility | Components |
| --- | --- |
| Page interaction and browser identity | `pledge/extension/provider.js`, `pledge/extension/bridge.js`, `pledge/extension/launcher.js`, `pledge/sender.ts` |
| Network policy and review | `pledge/networks.ts`, `pledge/connections.tsx`, `pledge/promptLimits.ts`, `pledge/revocation.ts` |
| Transaction and message signing | `pledge/custom.ts`, `pledge/siteSwap.ts`, `pledge/direct.ts`, `pledge/amino.ts`, `pledge/transaction.ts`, `pledge/validatorEdit.ts` |
| Key material and recovery | `pledge/VaultForm.tsx`, `pledge/deviceVault.ts`, `pledge/passkeys.ts`, `pledge/vault.ts`, `pledge/account.ts`, `pledge/algorithms.ts`, `pledge/Wallets.tsx`, `pledge/CheckBackup.tsx`, `pledge/savedCopy.ts` |
| Public registry, relay and rehearsal submissions | `pledge/RegistryPanel.tsx`, `pledge/publicRegistry.ts`, `pledge/registry-rpc.ts`, `pledge/registry-pin.ts`, `pledge/registry-relay.ts`, `pledge/registrySigning.ts` |
| Governance | `pledge/GovernancePanel.tsx`, `pledge/governance.ts`, `pledge/contractTx.ts`, `pledge/registry-relay.ts` |
| Bridge and contacts | `pledge/BridgePanel.tsx`, `pledge/bridgeNetworks.ts`, `pledge/skip.ts`, `pledge/contractTx.ts`, `pledge/registry-relay.ts` |
| Optional panels and swaps | `pledge/HomeTabs.tsx`, `pledge/SwapPanel.tsx`, `pledge/astroport.ts`, `pledge/contractTx.ts` |
| Manual exports, locking and release packaging | `pledge/main.tsx`, `pledge/packaging.mjs`, `pledge/build.mjs`, `pledge/extension/manifest.json` |

The extension and standalone builds must keep signing code and secrets separate
from page scripts. Only the reviewed public account data and signed results may
cross that boundary. The browser profile may hold an encrypted collection.
A reader of the profile still needs the configured unlock factors.
A downloaded backup requires its own password. The browser, OS and wallet distribution
channel are trusted to deliver and isolate the intended code.
