# Pledge Wallet

Review and sign supported Cosmos transactions in Chrome or a temporary Firefox extension. Terra (`phoenix-1`), Cosmos Hub (`cosmoshub-4`) and Verona (`xion-mainnet-1`) are built in. HTTPS dApps can suggest other non-EVM Cosmos networks. The provider signs offline and returns signatures to the requesting site. Pledge-2 and Terra each supply a wallet menu from their own registry. The standalone page supports account management and, when configured, manual Pledge transactions.

**Use disposable accounts while testing.** The wallet can sign real transactions. Keep funded recovery phrases and validator consensus keys out of test profiles.

## Easy Wallet

**Keep only small amounts here. Think coffee or dinner. Never use Easy Wallet for a house deposit or other significant funds.** Use disposable accounts while testing.

In a Chromium extension profile without saved wallets, choose **Create Easy Wallet**. You can start without seeing or writing down any seed words. Choose **Generate and show passphrase** for ten random words generated on this device, or enter a unique password. **We recommend 20 or more characters. The minimum is 12.** Anyone who obtains your recovery file can try guesses offline. Download the encrypted file, select it again and re-enter its password to check it. Choose **Native passkey**, **YubiKey** or **Password + YubiKey** for day-to-day access. You can restore an existing recovery file with any of these choices. Keep the file and its unique password separate. Anyone with both can recover the wallet. A synced passkey alone cannot restore deleted wallet data.

With a native passkey or YubiKey alone, an enrolled key and its PIN or biometric check can unlock the whole device copy and reveal the seed. **Password + YubiKey** also requires your separate wallet password with either key. To enroll a spare after starting with a YubiKey, choose **Easy Wallet recovery → Add a backup key**. Test both keys separately. Keep the encrypted recovery file and its password apart. They can restore the wallet without the device or a security key.

Choose **Easy Wallet recovery → Reveal seed phrase** and verify again to move to a compatible wallet. See [Easy Wallet recovery and security keys](PASSKEYS.md#easy-wallet) for supported paths, independent backups and device loss.

## Save on this device

Create or recover a wallet in the extension. Save with **Wallet password** or choose **Use this session only**. In Chromium, choose **Quick unlock** on Home after saving with a password. A compatible Windows Hello or Touch ID passkey can then unlock the same saved wallets, with your password still available independently. Chromium also offers **Native passkey** and **Password + YubiKey**. See [unlock methods, backup keys and Bitwarden](PASSKEYS.md). The encrypted copy includes the BIP39-derived seed, imported account keys, names and current selection. Keep the original words and any BIP39 passphrase separately. After a site connection flow, choose **Save in extension** on the home screen. Choose **Update saved wallets** after changing your collection. Saving replaces the previous snapshot with the open wallets. Use **Change wallet password** on Home to update access to the saved collection without saving unrelated edits. In Chromium you can also choose **Unlock method → Native passkey** here. Separate backup files keep their existing passwords. Use **Unlock saved wallets** after locking or reopening. Never rely on extension storage as your only backup.

Password-only collections use a fresh random AES-256-GCM key wrapped with AES-256-KW. Argon2id derives the wrapping key from the password and a fresh 16-byte salt using the [second RFC 9106 profile](https://www.rfc-editor.org/rfc/rfc9106.html#section-4) with 64 MiB, three passes and four lanes. Password guessing is still possible. A short or predictable password cannot provide 256 bits of protection. Earlier collections remain readable. Unlock and save again to upgrade an existing snapshot. Single-account exports retain their separate format.

## Pair Keystone

Choose **Pair Keystone** from the locked extension or **Wallets**.

- **Watch only** accepts a Terra or Cosmos Hub Receive QR or public wallet address. Confirm the address and choose **Check balance** to share it with rpc.cosmos.directory and view spendable bank tokens. Closing the view forgets the address.
- **Pair to sign** uses **Connect Software Wallet → Keplr**. Scan the device’s Keplr public account QR and verify the full address on the device. Use **New transaction** for a signed export, or approve a connected site’s Direct or Amino request. The extension supports secp256k1 sends, delegations and votes on Cosmos Hub and experimental Terra. **Simulated tests only.** See [Keystone setup and hardware checks](KEYSTONE.md) before use. [Passkey and YubiKey unlock](PASSKEYS.md) protects the local software wallet copy.

## Pledge-2 home and spendable balances

When you open an account, the extension checks the public Pledge-2 contract menu through its pinned RPC. The node sees your IP. The tab lookup sends no account address. **Bank** shows spendable bank coins, and **Vote** shows proposals in pages of 20. The contract chooses the order. A saved menu appears if the live read fails. Only installed wallet actions can request a signing review. Other modules need support in the installed build.

The active chain selector above Bank starts on **Pledge-2** when you open the wallet. Select **Terra** to use Vote or Swap on mainnet. The selected network moves to the first Bank row. Switching networks in Swap also updates the home screen. **Bridge via Skip** also follows Terra, Cosmos Hub and Osmosis. The network block comes from the selected RPC. On Terra, the wallet reads tab order and metadata from the [Phoenix-1 contract](registry/deployments/phoenix-1-instantiate2.json). Pledge-2 keeps its own contract. Other networks use the Pledge-2 directory when registered. Public registry and Add token open on the selected network.

Under **Manage chains**, enable Pledge-2, Terra, Cosmos Hub, Osmosis or Verona. You can also add, edit and remove non-EVM profiles routed through Cosmos Directory. Choose **Add chain** to search live Cosmos Directory networks and review the suggested fields, or choose **Enter manually**. Use **Save and enable** to request balances or **Save only** to keep the chain visible but off. For coin type 118, the selector reuses or derives the matching secp256k1 account from the current wallet at the same index. Switching back restores the previous account. A standalone key cannot derive a different path. Verify the displayed address before receiving funds. These settings are local to this profile, separate from wallet backups, token images and dApp permissions.

On first unlock in each extension window, the wallet checks saved custom networks against one public Cosmos Directory listing. It matches exact chain IDs locally. A unique match can fill a missing directory name or correct an old one. If the route changes, re-enable balance checks in **Manage chains** after reviewing the new RPC. Unmatched or conflicting entries keep their settings.

Balance requests are off by default. Bridge and Swap show the selected token’s spendable balance before fees for enabled chains. **Check balance** reads it once for this panel without enabling automatic balance requests. The network RPC receives your public address and IP. Enabling a chain shares each compatible selected address and your IP with the corresponding RPC. Bank loads automatically for enabled chains. Expand a chain to see the query height and other spendable assets. Balances exclude staking positions and contract tokens. The wallet retries transient read errors up to twice. Expand an unavailable balance to see the reason and retry only that chain. Check network identity and current state independently before making decisions.

### How Bank labels tokens

Bank reads verified assets from each network’s registry at a pinned block. Enabled Terra rows use Phoenix-1 even when Pledge-2 is selected. If Terra metadata is unavailable, the wallet uses local and built-in labels. The metadata query contains the chain name without any account address or list of holdings. **Refresh balances** checks the menu and metadata again. Only approved records for the exact chain and denomination apply. **Trust All** affects registry browsing only.

Local entries for this account take priority for names, symbols, decimal places and saved images. Verified metadata comes next, then built-in labels for the native coin and known Astroport assets. A token verified on Terra is not automatically verified on Pledge-2. For example, USDC.n has a six-decimal built-in fallback on both. Unlisted assets show the exact denomination and balance in base units. Choose **Add details** to save a local label, decimals and optional image for this account. Recognized balances hide the raw units and long denomination. Transaction reviews continue to show signing details.

The extension ships small thumbnails for known bank coins from the [Cosmos Chain Registry](https://github.com/cosmos/chain-registry/tree/e9e9013ad0a1cc7cd9f1d2c85da9079324c9f4cf). The wallet matches a verified image digest or the imported PNG reference locally. A missing image uses a generic icon. A new image needs a thumbnail update or a local image. To refresh the bundled set, review a JSON array of verified asset listings, then run `node scripts/registry-logos.mjs <listings.json>` from `pledge/` with Playwright Chromium installed. Commit the generated index and image together.

## Send tokens in the extension

Expand a network under **Bank → Spendable balances** and choose the arrow beside a token to open Send with that network and token selected. Send shows the same token names and icons as Bank. If the token is no longer spendable, choose another token or refresh. You can also choose the active chain, then **Bank → Send tokens**. This checks the active signing account with the selected RPC even when automatic balance reads are off. Watched balances are excluded. The regular extension supports same-chain bank sends on Pledge-2, Terra, Cosmos Hub, Osmosis and Verona, including IBC coins already held on that chain. For cross-chain transfers use **Bridge via Skip**. Custom chains and Keystone sessions keep their existing behavior.

Choose the token and compare its full denomination. The transfer screen uses built-in precision for recognized bank coins and whole base units for others. Local labels and decimals do not control transfers. **Max** reserves the network fee for native sends. Enter the recipient on the same network and any required public memo. Check the full address, amount, base units and fee before choosing **Sign and send**. A valid address alone cannot distinguish Terra from Pledge-2. The rehearsal chain ID is shared with other test networks.

On Terra, select **CW20**, paste a trusted token contract and choose **Load token**. The contract supplies the symbol, decimals and balance. Verify its address independently. A CW20 transfer calls only `transfer` with no attached LUNA. A new review checks token details and spendable fees again. Keep the transaction hash until the result is confirmed. Check it before retrying if confirmation is unavailable.

## Bond LUNA and redeem xLUNA on Pledge-2

The blue wave and gold X identify xLUNA. Bank checks the PNG embedded in the [verified Pledge-2 listing](registry/assets/pledge-2/README.md) against the reviewed image digest. The staking screens and offline Bank view use an identical bundled copy. Check the network and `uxluna` denomination before sending.

Use a test account. Select **Pledge-2 → Bank → Stake xLUNA**. This checks the active software account and liquid staking pool with the Pledge-2 RPC. Each action pays the same account.

- **Bond** exchanges LUNA for xLUNA. Review the estimated receipt, the minimum after 0.5% tolerance and the network fee. When the pool is empty, the screen shows the minimum first bond and how much xLUNA stays locked permanently. **Max** also leaves enough LUNA for one redemption and claim at the displayed fee schedule.
- **Redeem** places xLUNA into a batch. The LUNA estimate can change with rewards and losses. There is no minimum payout or instant withdrawal.
- **Check redemptions** shows unpaid requests. When a batch is ready, review and sign a separate claim to receive LUNA. Keep enough LUNA available for fees. Check the hash before repeating any unconfirmed action.

## Convert ampLUNA or bLUNA to xLUNA on Pledge-2

Select **Pledge-2 → Bank → Convert to xLUNA**, choose a token, enter an amount and choose **Get quote**. The [converter](https://github.com/PFC-developer/steak-contracts/tree/main/contracts/lst-to-xluna) sells the token for LUNA on Astroport and stakes the proceeds as xLUNA in one transaction. It keeps 0.5% of the input and 0.5% of the sale. The network fee is separate.

The review compares the sale with the token's redemption value and shows the minimum xLUNA you can receive. If the price moves too far, the transaction fails and only the network fee is spent. The converter refuses sales more than 5% below redemption value. bLUNA is often below that limit. Redemption through the token's issuer is not available here. Use a test account.

## Vote on Pledge-2 or Terra

Check the active chain, open **Vote**, choose a proposal, browse **All proposals** or enter a proposal number. Each tally shows voting power in LUNA and the share of all votes, including abstentions, at the indicated block. Refresh to check a newer block. The countdown follows your device clock. The live estimate compares turnout with quorum, then checks veto power and the Yes share of non-abstaining votes. Expand the estimate to see the thresholds, including expedited rules. The chain determines the final result.

Expand a live tally row to see bonded validators who voted that way. A split ballot appears under each choice with its weight. Delegators can vote independently, so the validator list alone cannot reproduce the tally. Closed proposals retain the final tally. The wallet links to recognized Phoenix Forum and Terra Agora discussion URLs in proposal metadata or text when present. The link opens an external site.

**Check my vote** and **Review vote** share your public address with the selected network RPC even when Bank reads are off. On Terra, the wallet reads the proposal, current vote, account and fee balance at one block through `https://terra-rpc.publicnode.com`. It uses Cosmos Directory for closed vote history, submission and confirmation. Open proposals show your direct vote, including any weighted choices. Closed proposals use the most recent matching vote in retained transaction history. Missing indexed history cannot prove you never voted.

On Pledge-2 use a Pledge ML-DSA-65 or secp256k1 account with test funds. Terra requires a secp256k1 account and spends real funds. Choose **Yes**, **No**, **Abstain** or **No with veto**. Review the proposal, previous vote, address and 0.0125 LUNA fee. **Sign and vote** on the displayed network submits a public, single-choice vote that replaces any previous vote in full. The gas limit is 500,000. The transaction times out 25 blocks after the review block. Other rehearsals share the Pledge-2 chain ID and may accept a Pledge-2 signature. If confirmation is missing, check the transaction hash before trying again.

## Bridge via Skip

Choose **Bridge** beside Swap, or **Bridge via Skip** in the chain dropdown. Use **Panels** or **Add panel** to remove or restore the tab. The dropdown stays available. **From** changes the active network. Signing requires a secp256k1 account on the source network. All bridge routes use real funds. Pledge-2 has no supported Skip route.

Skip routes with a swap include a **0.50% affiliate fee**. Skip allocates 0.38% to PFC and 0.12% to Skip. The contract calculates each share on the swap minimum, rounding down in the output token. The quote already accounts for the fee. Slippage, network and bridge costs are separate. Transfers without a swap and direct Astroport swaps carry no affiliate fee.

The review shows both recipients. PFC receives fees on the swap chain, either Terra (`terra1hr7svdp2rga9vf3ry95sx7g5wyspgwmg94qac8`) or Osmosis (`osmo1cfwegal63c4ff0qga42e933t6sepn9sp25gkjd`). The wallet rejects a different split or destination.

| Source | Send | Destination | Receive |
| --- | --- | --- | --- |
| Terra | ATOM | Cosmos Hub | ATOM |
| Terra | LUNA or OSMO | Osmosis | OSMO |
| Cosmos Hub | ATOM | Terra or Osmosis | ATOM on Terra or OSMO on Osmosis |
| Osmosis | OSMO or LUNA | Terra | LUNA |
| Osmosis | OSMO or ATOM | Cosmos Hub | ATOM |
| Terra | LUNA, USDC.n or USDC.inj | Noble, Ethereum, Base or Solana | USDC |
| Cosmos Hub | ATOM via Osmosis | Noble, Ethereum, Base or Solana | USDC |
| Osmosis | OSMO or USDC.n | Noble, Ethereum, Base or Solana | USDC |

1. Pick the destination and enter an amount. **Get route** sends networks, denominations, amount and your IP to [Skip Go](https://docs.skip.build/go). Route availability varies by amount and liquidity. The wallet accepts only supported single-transaction routes. Quotes expire after 60 seconds.
2. Paste a receiving wallet address or choose **Contacts**. On Solana enter a wallet address so the wallet can verify its USDC associated token account. Contacts are network-specific, editable, unencrypted and shared across accounts in this browser profile. They stay outside wallet backups.
3. **Review bridge** sends the sender and recipient to Skip for the unsigned transaction and checks funds and fees on the source network. For Cosmos Hub to USDC, review also shares and displays your Osmosis recovery address derived from the same coin type 118 key. Check the full recipient, asset, chain and estimated deductions. A swap uses 0.5% slippage. The swap minimum applies before any bridge deductions. The Terra fee is 0.025 LUNA for an IBC transfer or 0.1 LUNA for a Terra swap with transfer. Cosmos Hub uses 0.025 ATOM. Osmosis uses 0.1 OSMO for a transfer or 0.4 OSMO for a swap with transfer.
4. **Sign and bridge** signs locally and sends the transaction to Skip for broadcast and tracking. Keep the hash. Use **Check status** and independently check the destination. A confirmed source transaction can still encounter a later failure or require recovery. Never resubmit solely because a response was lost.

## Astroport swaps and home panels

**Swap** appears alongside Bank, Vote and Portfolio by default. Pledge-2 opens first. Select **Terra** for Phoenix mainnet (`phoenix-1`). Saved panel choices are preserved when updating. If Swap is hidden, choose **Panels** or **Add panel**, then **Add Swap**. **Panels** also lets you remove Swap or move **My tokens** into the tabs. Only bundled panels can be added. These browser preferences apply across accounts, stay outside backups and leave the public registry unchanged.

1. Open **Swap**. Pledge-2 is the default. The regular Chrome and Firefox extensions can quote, sign and submit Pledge-2 swaps with an ML-DSA-65 or secp256k1 Pledge account. Use test funds only. Other rehearsal networks share the chain ID and may accept the same signature. Terra uses real funds on `phoenix-1` and requires a secp256k1 Terra account.
2. Choose a pair such as LUNA and USDC.inj. Swap reads paginated pools from the selected Astroport factory at one block and matches native bank denominations to verified registry entries or built-in labels. Public bank token pairs are cached in this browser separately for each chain. Swap checks the factory again on the first open after seven days. It still loads approved labels and obtains a fresh price for every quote. Use **Refresh pools** for a new list. Local labels, unverified assets and CW20 contracts are excluded. Choose 0.1%, 0.5% or 1% slippage and enter the amount. The wallet requests a quote after you stop typing for half a second. Choose **Get quote** to request one immediately. Quotes share your IP, pair and amount with the selected RPC. Terra uses `https://terra-rpc.publicnode.com` for pool discovery, quotes and review. The wallet calls [Astroport Router 2.0](https://docs.astroport.fi/docs/develop/smart-contracts/router) for a direct pair or a two-hop route, preferring LUNA as the intermediate. It does not compare prices across routes. The quoted rate excludes the network fee.
3. Check the token denominations, route, rate and minimum against an independent source. The minimum limits deterioration from the quoted output. It cannot correct a poor initial price. Quotes expire after 60 seconds. **Review swap** shares the address for spendable balance and account checks, even if bank reads are off.
4. Check the network, amounts, destination, timeout and fee. The selected account receives the output by default. To route the full output directly to a saved address on the same network, choose **Send swap output to** and verify the full address on the receiving wallet. Astroport pays the chosen recipient within the signed swap. This setting only applies to the built-in Swap panel. Website requests and bridges keep their existing recipient rules. A single hop has a 1,500,000 gas limit and a 0.0375 LUNA fee. Two hops have a 2,500,000 limit and a 0.0625 LUNA fee. These are fixed allowances. A failed swap can cost the fee.
5. Only **Sign and swap** submits the transaction. The timeout is 15 blocks after the quote block. Keep the transaction hash until confirmed. If the wallet closes or confirmation is unavailable, check the chain before trying again. The extension never repeats a submission automatically.

### Featured and deprecated Astroport pools

On both Terra and Pledge-2, **Swap** opens with **LUNA / USDC.inj** when available. **LUNA / WBTC** uses [Axelar WBTC](https://docs.terra.money/learn/ibc/) with eight decimals. Check the quoted rate carefully because liquidity can be thin. Selecting a featured pool clears the quote. Changing the pay token also clears the amount.

All Astroport pairs involving **USDC.n** are deprecated in the wallet. Existing balances stay visible. To exit a deprecated pool, choose both tokens explicitly in **Swap**. Check the warning and minimum received before signing. The wallet excludes deprecated pairs from automatic selection and both legs of two-hop routes. This policy only affects Astroport, leaving Skip and transfers unchanged.

#### Change the list for a network

1. Open the [registry](https://wallet.pledge.pfc.zone/registry.html). Select the **Contract network**, click **Refresh from network**, and select the matching **Metadata network**. Use the Terra contract for Terra and the Pledge-2 contract for Pledge-2.
2. Find the verified LUNA asset with base denomination `uluna` and choose **Edit metadata**. Merge this example into the complete **Document JSON**. Keep the source and existing asset fields. The editor replaces the entire record, including any separate image reference, so check the existing image before proceeding.

```json
{
  "pledge_wallet": {
    "astroport_v1": {
      "featured": [
        ["uluna", "ibc/E8481AD838C31D4FC12A504B10F9B4E2F830F8818D2735C2FFC707579B5FA60B"],
        ["uluna", "ibc/05D299885B07905B6886F554B39346EA6761246076A1120B1950049B92B922DD"]
      ],
      "deprecated": [
        ["uluna", "ibc/2C962DAB9F57FE0921435426AE75196009FAA1981BF86991203C8411F8980FDB"]
      ]
    }
  }
}
```

3. Choose **Review unsigned update**. Check the network, contract, revision and decoded full asset. A maintainer, admin or owner can sign and publish externally. Reopen **Swap** to reload the policy. Use **Refresh pools** if the factory added a pool since the last scan.

List both arrays, with at most eight featured pairs in display order and 64 deprecated pairs. Each pair uses two distinct, exact bank denominations. The first denomination is the pay token for the shortcut. Reversed duplicates count once. Deprecation applies in both directions and takes precedence. An empty featured list hides the shortcuts. The first available featured pair is the default, followed by an active direct pair if necessary.

Only a verified LUNA entry on the selected network can supply a policy. The wallet matches shortcuts to supported direct pairs from the Astroport factory. The list cannot set a router, recipient, price, symbol or decimal precision. Missing, malformed or unavailable policies fall back to the built-in pairs and USDC.n deprecation. Treat registry deprecation as guidance, since users can still choose a direct swap and a registry outage can hide custom warnings. Preserve the policy when replacing LUNA metadata during a directory import.

## Personal tokens and images

Open an account, select **My tokens → Add token**, and enter the chain ID, base denomination or contract address, name, symbol and decimals. Optionally choose a PNG, JPEG or WebP image up to 1 MB and 4096 pixels per side. Select **Save locally**. Open a saved row to edit the label, replace or remove the image, or remove the entry. Each address can have up to 64 entries, keyed by chain ID and denomination or contract address. Networks that share an ID also share that namespace.

These are display preferences in My tokens. They do not create a token, fetch balances, alter signing details or publish anything. The browser profile keeps unencrypted IndexedDB records and 80 × 80 thumbnails. Anyone with access to the profile may be able to read them. Locking the wallet or forgetting a saved wallet leaves them in place. They are excluded from wallet backups. Clearing browser data can erase them.

## Public registries

Open **My tokens → Public registry**, select **Pledge-2** or **Terra**, then **Load listings**. The extension reads the [Pledge-2 deployment](registry/deployments/pledge-2-r7.json) through `https://rpc.pledge-v2.pfc.zone` and the [Terra deployment](registry/deployments/phoenix-1-instantiate2.json) through `https://terra-rpc.publicnode.com`. The RPC can see your IP address. Browsing does not transmit your wallet address. Each page uses the same block until you change filters or refresh. Open a row to inspect the publisher, revision, reviewer and any submitted image reference. The public token registry view does not fetch remote images.

Only verified entries appear by default. **Trust All** includes basic contributions for this visit. The same symbol or denomination can appear under different publishers. Metadata review makes no guarantees about an asset's value or issuer. Registry names and decimals never replace signing details.

To propose a token, save it locally first using `phoenix-1` for Terra or `pledgeway-rehearsal-1` for Pledge-2. Several rehearsal networks use that ID. Check the selected lane. Open **Submit a saved token**, choose the matching entry and optionally supply a public HTTPS or IPFS URL and SHA-256 of the referenced file. The saved thumbnail stays private. Review sends the account address and asset identifier to the RPC to obtain current state. Publication permanently records the address, token details and any supplied image reference. Owners, admins and maintainers publish verified revisions directly. Other users submit basic entries.

For registry submissions, the release extension exports unsigned execute messages. Terra submissions always use unsigned messages. Only the rehearsal extension offers **Sign and publish on Pledge-2** with a funded test account. Its review expires after two minutes. It signs a single registry execution with no attached funds, a 37,500 uluna fee, a gas limit of 1,500,000 and a timeout 25 blocks after the lookup. If confirmation is unavailable, check the displayed transaction hash before retrying. Paid registry submissions are disabled. The standalone wallet remains offline.

The [CosmWasm registry guide](registry/README.md) covers administration, ownership transfer and maintainer approval.

## Open the wallet

Use Node.js 24 or newer. The root package only forwards commands. Run `npm run setup` from the root to install from `pledge/package-lock.json`, then `npm run build`. For a direct install and build, use the wallet directory.

```sh
cd pledge
npm ci --ignore-scripts
npm run build
```

Both builds package a fixed set of extension files. Each build checks the manifest version, extension policy, page script dependencies and output bytes. If the build reports an unexpected file in the output directory, inspect it and rebuild in a clean directory. The build leaves unexpected files untouched.

The regular extension supports Pledge-2 staking and sends, votes and swaps on Pledge-2 and Terra in the built-in panels. Manual and site-requested Pledge signing stay disabled by default. Enable production Pledge signing only after the chain operator has confirmed a unique production chain ID and the deployment enforces it. Set `PLEDGE_CHAIN_ID` for the build. A string alone cannot establish network uniqueness.

For the shared test network, run `npm run build:rehearsal` in `pledge/`. This creates separate outputs in `dist/rehearsal/`. The rehearsal extension also runs on local HTTP demo pages. Use the rehearsal outputs for the Pledge demo and manual signing walkthrough below.

### Chrome extension

1. Open `chrome://extensions` in Chrome. Enable **Developer mode** and choose **Load unpacked**.
2. Select `pledge/dist/extension` from the build above. The source directory `pledge/extension` does not include the bundled signer.
3. Chrome opens the wallet on first install. Pin **Pledge Wallet** from Chrome's Extensions menu. The toolbar button opens or focuses the wallet. Website requests bring an existing wallet forward only when a review starts. If you already loaded an older build, save your encrypted backup, reload the extension at `chrome://extensions` and refresh the site.

### Firefox desktop preview

Run `npm run build:firefox`. In Firefox 140 or later, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `pledge/dist/firefox/manifest.json` or the [Firefox test ZIP](https://wallet.pledge.pfc.zone/pledge-wallet-firefox.zip). Check site access under **Manage Extension → Permissions**, then reload the dApp. This build shares approved account details and signatures with requesting sites. Use a clean test profile and disposable accounts. Keep an encrypted file backup before closing Firefox. The temporary add-on is removed at restart, and profile data may remain. Permanent installation needs Mozilla signing.

The separate `npm run build:firefox:rehearsal` command inside `pledge/` outputs `dist/rehearsal/firefox` for local demos with a distinct add-on ID. The regular ZIP supports Pledge-2 staking and sends, votes and swaps on Pledge-2 and Terra and excludes localhost and site-requested rehearsal signatures.

From `pledge/`, run `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 FIREFOX_BIN=/path/to/firefox node test/firefox.mjs` to exercise the release build using WebDriver BiDi, Node and OpenSSL. The variable enables temporary add-on installation for the test process. Supply a ZIP path as an argument to test a packaged copy. Set `PLEDGE_TEST_RPC=1` to check governance, the public registry and a disposable account balance.

### Locking and backups

The popup holds unlocked wallets in memory. **Save your collection before stepping away.** The wallet locks after 15 minutes without input inside the wallet, with a warning during the last minute. A website request or a change of focus does not reset the timer. Locking closes every wallet, rejects pending requests and disconnects sites. Unsaved changes are lost. The standalone page has its own timer. Closing or refreshing either window also locks its wallets.

The inactivity timer also covers wallet creation, phrase recovery and unlocking from a file. Visible words and quiz choices hide after one minute or when the wallet loses focus. Use **Show words** or **Resume word check** to continue. Backup passwords clear when you submit. If you need to retry recovery, re-enter the words and any BIP39 passphrase. The print layout hides wallet contents.

### Website prompts

If a site asks to connect on a network that needs a different key or address path, choose **Switch account**. The wallet offers a compatible account at the same index in your current wallet and lists other compatible accounts you already have. A seed wallet can derive a missing account when you switch. A standalone key cannot. Switching ends active site connections and keeps this request open with its original expiry. Check the new address, path and connection duration, then choose **Connect** or **Reject**. A signing request always stays with its original account.

Start a connection from a click or keyboard action on the site. Automatic connection requests on page load are declined. After you approve a request, that page can ask for the next review within 30 seconds without another click. Each signature still requires your approval.

In the regular extension, an enabled HTTPS page can read the selected account’s public address and key for **any chain**. A site can link the same public key across networks. A read never selects another wallet or grants permission to sign. Choose how long the page can stay connected.

- **Just this page** ends access when you leave or reload the page, lock or close the wallet, or switch accounts.
- **Until revoked** is selected by default in Hot mode. It saves the exact HTTPS origin (including any nonstandard port), account and network in this browser profile. The site can reconnect after you unlock that account, even after a browser restart. A suggested network still needs approval on each page, and its details must match.

Open **Home → Site permissions** to see saved and temporary permissions for the active account, including sites with no open pages. **Revoke** removes one network across all tabs, **Revoke this site** removes all its networks, and **Revoke all sites** clears the account's list. A site with another active connection can still read the account across chains. Revoke all of that site’s connections to end those reads. If storage fails, retry revocation before closing the wallet. Clearing extension data also removes saved permissions and may erase the wallet.

Use **Site connections** on that screen to change the policy for this account. **Hot · remember sites** offers both durations. **Ask each session** requires approval for every page and network. **Cold · 30 minutes** also ends all connections 30 minutes after the first approval. Additional connections cannot extend that limit. The 15-minute idle lock can end access sooner. Changing policy removes all permissions for the account.

Saved sites, network details and the account address are stored unencrypted in this browser profile, separately from the wallet and its backups. Forgetting the saved wallet leaves those preferences in place. Revoke access first if you plan to restore the same account on this device. HTTP demos only support temporary connections.

The wallet allows up to 12 reviews per minute for each site across its tabs and chains. Rejecting a request or letting it expire pauses new prompts from that site for 30 seconds. Blocked retries do not extend the pause. Other sites can still request review, and existing connections can still read their approved account or disconnect. When the pause ends, retry from the site. If you close the wallet, the same page must wait five seconds before reopening it.

Finish setup, recovery, wallet management, backup, the receive screen or manual transaction entry before starting a new website review. While these screens are open, new prompts are declined immediately. No request is queued for later.

Approval becomes available 750 milliseconds after a review opens. You can always reject immediately. Website and manual reviews expire after two minutes. If the manual review expires, your draft stays available for another review while the wallet remains unlocked. Leaving a flagged ADR-36 message or a custom transaction clears its confirmation checkbox.

### Create or recover an account

- **Create test account** defaults to ML-DSA-65, Terra 330, index 0 and 24 words. You can choose legacy secp256k1, the legacy Terra 118 path or 12 words. Choosing Cosmos Hub sets secp256k1 and coin type 118. Choose **Generate and show seed phrase** on a private screen. Write down the numbered words in order, the key type and the path. Confirm two randomly selected positions as in Station. You can review the words again during setup only.
- **Recover from seed phrase** takes 12 or 24 English BIP39 words and checks the checksum. Enter the original wallet index and any original BIP39 passphrase. The latter is separate from a backup file password. As in Station, compare the Terra path `m/44'/330'/0'/0/index` with the legacy Terra and Cosmos Hub path `m/44'/118'/0'/0/index`. For an existing Station software wallet, look for **secp256k1** and match the full address. The same words also give separate ML-DSA-65 addresses. Selecting one does not transfer funds. The recovery preview makes no balance queries.
- **Save encrypted backup** creates an optional password-protected file for the selected account only. Use **Restore from file** to unlock it. The file does not contain the phrase or restore sibling accounts. Earlier Pledge Wallet files remain usable. Those keys were created without a mnemonic, so keep the original files and passwords.

When you switch away, the wallet hides the generated words, conceals any visible recovery input and pauses a word check. Return to a private screen before choosing **Show words** or **Resume word check**.

Enter words only in the wallet. A requesting website receives the public account details after connection approval and can request individual signatures. It has no seed phrase API.

### Choose a Cosmos Hub address

Choose **Cosmos Hub · 118** when creating a wallet or adding an account, or select the **Cosmos Hub 118** row when recovering. This uses secp256k1 with `m/44'/118'/0'/0/index` and displays a `cosmos1…` address for copying or receiving. **Terra legacy · 118** with secp256k1 gives a `terra1…` address for the same key at that index. Both can appear in the same wallet. **Terra · 330** derives a different key.

For Hub signing, select a secp256k1 account on coin type 118. For other Cosmos chains choose the matching coin type, using **Custom Cosmos** if needed. A custom path preview uses the cosmos prefix. Verify the actual chain address in the connection prompt. Existing backups keep their original paths.

### Account settings, watched addresses and swap destinations

Open **Wallets → Account settings** in the extension. Names and public addresses are saved unencrypted on this device for the selected account, separately from wallet backups. To receive into cold storage, save only its verified public address. Keep its key offline.

Choose a compatible built-in network and enter a name and public address, or pick another open wallet. Select **Watch balance in Bank**, **Allow as a swap destination**, or both. Save up to 16 addresses per account. Swap destinations are available on Terra and Pledge-2. Check the network even when both addresses start with `terra1`.

Enable the network under **Bank → Manage chains** for automatic reads. Expand its combined spendable balance and choose an asset to see each wallet’s amount and percentage at one block. The RPC can associate all queried addresses. Each network and denomination has its own total. Staked positions, contract tokens and fiat conversions are excluded. Only the signer’s own funds are available to spend.

### Manage multiple wallets and accounts

Open **Wallets** from the active account. Each named wallet groups accounts from one phrase and optional BIP39 passphrase.

- **Add wallet** creates or recovers another wallet, or imports a single-account backup. Reusing the same phrase and BIP39 passphrase adds an account to the existing group. A different BIP39 passphrase creates a separate wallet.
- **Add account** under a wallet uses its unlocked seed. Choose ML-DSA-65 or secp256k1, Terra 330, Terra legacy 118 or Cosmos Hub 118, and an index from 0 to 1,000,000. For example, one phrase can hold ML-DSA-65 at index 0, secp256k1 at index 0, and ML-DSA-65 at index 7. Check the preview address before choosing **Add and switch**. Selecting a combination you already have switches to that account.
- Select a row to switch. The check mark identifies the current signer. Switching clears the previous transaction and disconnects sites. Reconnect to share the new public account. During a request, **Reject and switch account** rejects the request first. A connected site never receives the list of your other wallets.
- Single-account files do not contain a wallet seed. If you have the original phrase, recover the matching address to enable additional accounts. An old key created without a phrase cannot derive sibling accounts.

### Keep the collection

Choose **Wallets → Save all wallets** to download an encrypted snapshot of every wallet, account, name and the active selection. The snapshot can derive new accounts for all included seed wallets. Protect it like the original phrases. It contains derived seed material and imported keys, and it cannot show the original words. Keep the words and any BIP39 passphrases separately.

For password-only wallets you can also **Keep an encrypted copy in this extension** when you save. For credential-protected wallets use **Update saved wallets** on Home instead. File backups always use their own password. Use **Unlock saved wallets** after reopening or **Restore from file** in either version. **Forget saved wallets** removes the extension copy. No collection is stored automatically. Save again after changing the collection to update the snapshot.

If another extension window changes the saved copy while you have a save, unlock or forget screen open, reopen that screen to review the latest copy. A file download can still start when the extension copy fails to update. Check your downloads before closing the wallet.

### Check a backup before locking

Choose **Wallets → Check backup**, select your encrypted JSON file and enter its password. The wallet opens a temporary copy locally, compares it with the current accounts and discards it. Your open wallets and selected account stay unchanged.

Review missing addresses, which account would be selected on restore and which seeds can derive more accounts. A single-account backup cannot derive other accounts. If anything is missing, use **Save all wallets** and check the new file. This check does not verify the original recovery words or compare wallet names.

### Try a website request

Run `npm run demo` from `pledge/`, load `pledge/dist/rehearsal/extension`, and open [the local demo](http://127.0.0.1:4174/) in Chrome with the extension loaded. Choose **Connect wallet**, create or restore a test account in the popup, then approve sharing its address and public key. Choose **Request signature** on the page. The wallet shows the requesting origin, transaction, fee and signer. Reject the request or choose **Approve & sign**. The demo displays the signed transaction and never submits it.

### Connect Astroport

In [Astroport](https://app.astroport.fi/swap?chain=terra), choose **Connect Wallet**, select **Terra** and **Keplr**, then press **Connect Wallet** in the picker. Pledge provides the Keplr interface when another extension hasn't claimed it. If you see **Install Wallet**, check Firefox site access for Pledge and reload the page.

The wallet can show **Connect to site?** while you enter a swap amount or view a quote. Check the origin `https://app.astroport.fi` and network `phoenix-1` before sharing your account. Finish or exit swap review before starting a new connection. Use the wallet home screen for site signature requests.

### Connect validator.tools

1. Load the extension in a Chrome profile where it can provide the Keplr globals. If another wallet already owns them, use a separate test profile.
2. On [validator.tools](https://validator.tools/dashboard), select **Set wallet** and then **Keplr**. Check the popup for `https://validator.tools` and **Terra mainnet** (`phoenix-1`). If an ML-DSA account is open, reject the request and lock the wallet before reconnecting with a disposable legacy secp256k1 account.
3. Choose **Connect** to share the address and public key for that network. The dashboard can show **Pledge Wallet** even when the account has no associated validator. Each signature needs another explicit approval. **Terra is a live network.** A website can submit a signed transaction. Keep real funds and validator keys out of this prototype.

On [Governance](https://validator.tools/governance), the site requests accounts for all of the operator's networks in a single call. For mixed requests from `https://validator.tools` that include Terra, the extension uses separate approvals for the supported networks and reports empty account lists for unsupported ones. This lets the site show **Vote** on active Terra proposals. An existing vote may be labeled **Voted Yes**, **Voted No**, **Abstained** or **Vetoed**. Unsupported networks cannot retrieve a key or request signatures.

On **Edit profile**, **Save & sign** sends a single `/cosmos.staking.v1beta1.MsgEditValidator`. Check that the popup shows **Edit validator**, the intended network and operator address, all five public profile fields, the commission rate and the fee. **Unchanged** means the field will be preserved. **Clear field** means an empty value will be written. The wallet quotes supplied text and displays an explicit zero commission as **0%**. It rejects an operator address unrelated to the signer and edits to minimum self-delegation. Node limits on commission changes still apply.

The dashboard currently builds secp256k1 transactions on Terra. A site must explicitly request the Pledge rehearsal chain and construct ML-DSA signer information to use an ML-DSA account. The manual transaction form is available only for the configured Pledge network.

### Keplr-style API

The release extension installs its provider on top-level HTTPS pages. Use `window.pledgeWallet` when another wallet owns the Keplr globals. Otherwise, `window.keplr` and the offline signer helpers are also available.

For public account reads in the regular extension, call `enable` once on the page. For example, after `await wallet.enable("phoenix-1")`, call `await wallet.getKey("pledgeway-rehearsal-1")` directly. A known prefix changes only the address formatting. An unknown chain ID returns the selected address unchanged. Neither result establishes that the account can sign or receive funds on the requested network. Enabling an unregistered ID first creates a read-only connection.

On HTTPS pages, `await wallet.getChainInfoWithoutEndpoints("pledgeway-rehearsal-1")` reports the wallet’s pinned lane, Pledge v2 (Core upgrade), even before connecting. All rehearsal lanes share this ID. Opening a different explorer page leaves the wallet’s lane unchanged. The regular extension keeps this ID out of `getChainInfosWithoutEndpoints()` and does not offer website signing for it.

For signing on an eligible network outside the built-in list, call `await wallet.experimentalSuggestChain(chainInfo)` before `enable`. If you already connected read-only for that ID, disconnect it first. Check the site, chain ID, address and validator prefixes, BIP44 coin type, staking currency and fees against independent network records. Approval adds the network to **Active chain** and **Manage chains** on this device. New profiles start with balance checks off. The wallet ignores site endpoints and looks up the exact chain ID in Cosmos Directory. If no unique supported route is available, the network stays listed with balance requests disabled. Suggest it again after reconnecting or use **Manage chains → Edit chain** to enter the directory name. Adding a network does not share an account. Site signing metadata applies only to this page connection. After navigation or wallet closure, suggest the chain again.

```js
const wallet = window.pledgeWallet ?? window.keplr
const chainId = "cosmoshub-4"
await wallet.enable(chainId)
const signer = await wallet.getOfflineSignerAuto(chainId)
const [account] = await signer.getAccounts()
// Build a protobuf SignDoc for this account and chain.
const { signed, signature } = await signer.signDirect(account.address, signDoc)
```

The [demo source](pledge/demo.ts) builds a vote using [buildSignDoc](pledge/transaction.ts). A page can also call `getKey(chainId)`, `getOfflineSigner(chainId)`, `signDirect(chainId, address, signDoc)` and `disable(chainId)`. Each new page must call `enable(chainId)` even when [site access](#website-prompts) is saved. Calling `disable(chainId)` on a connected site also removes its saved permission for that network. The provider also supports `ping()`, `experimentalSuggestChain`, `getChainInfoWithoutEndpoints`, `getChainInfosWithoutEndpoints`, and the `keplr_keystorechange` event. Concurrent connection requests for the same chain share a prompt. Each website request that needs approval has a two-minute countdown beside the requesting origin. The timer turns amber in the final 30 seconds. If it expires, start a fresh request from the site. Review the chain ID, signer address, key type, derivation path and exact memo. The wallet labels site-suggested networks separately from built-in ones.

During transaction or message review, **Reject and disconnect this site** cancels the pending request and revokes that chain permission across all tabs for the site. **Reject** alone leaves the connection open. Other chains and sites stay connected. The extension accepts up to 32 outstanding requests per page, including requests waiting for the popup to open. A site that receives a signature can broadcast it.

Use the connected account’s `algo` to choose the public key type in the single direct signer info. Use `/cosmos.crypto.mldsa65.PubKey` for `ml_dsa_65` and `/cosmos.crypto.secp256k1.PubKey` for `secp256k1`. The provider returns the original signing fields and a Base64 signature. Clients hard-coded to compressed secp256k1 keys need explicit ML-DSA support. Direct signing accepts canonical single-message native transfers, delegations, validator profile edits and v1 or v1beta1 governance votes. A paired claim must contain exactly a validator commission withdrawal followed by a delegator reward withdrawal, both for the connected operator. With secp256k1, `signAmino` and `getOfflineSignerOnlyAmino` support single native transfers, delegations and simple governance votes. Both modes require a supported fee currency. The site receives the signature and handles submission.

### Custom transactions

On **Wallet**, a connected site can request a single chain-specific message using Direct or Amino. The review shows the type and exact protobuf value in Base64 for Direct or the JSON value for Amino. A Direct `/cosmwasm.wasm.v1.MsgExecuteContract` also shows the contract address, attached funds in base units and JSON payload. Strings with non-ASCII characters use Unicode escapes. Check the network, signer, payload, memo and fee. Decode binary data independently before confirming. A message can authorize future spending even if it attaches no funds. Reject any request you cannot verify. Each custom signature requires a fresh checkbox confirmation.

The wallet still checks the transaction envelope, key, fee currency, gas and sequence. A malformed recognized action cannot fall back to custom signing. The existing paired reward claim remains the only supported multi-message transaction.

### Astroport site swaps

On [Astroport](https://app.astroport.fi/swap?chain=terra), connect via **Keplr** and choose Terra. The wallet can review supported LUNA/USDC.inj requests while the quote form is open. The wallet checks the router, factory and route against Terra RPC data before enabling approval. Review the offer, minimum, fee, recipient, deadline and pools. Check the price independently. A site route can include deprecated USDC.n. If verification fails, reject and request a fresh quote. The site can submit a signed swap.

### Off-chain messages (ADR-36)

After connecting a secp256k1 account with `enable(chainId)`, use [Keplr’s ADR-36 methods](https://docs.keplr.app/api/guide/sign-arbitrary) to sign a login challenge or prove account ownership.

```js
const { bech32Address } = await wallet.getKey(chainId)
const proof = await wallet.signArbitrary(chainId, bech32Address, challenge)
const valid = await wallet.verifyArbitrary(chainId, bech32Address, challenge, proof)
```

Pass a UTF-8 string or a `Uint8Array` of 1–8,192 bytes. Verification checks the connected account without another prompt. An ADR-36 document passed to `signAmino` uses the same approval and returns the signed document alongside the signature.

Check the site, requested chain, signer and entire message before choosing **Sign message**. The wallet quotes UTF-8 text and escapes control characters. Expand **Exact bytes** to see Base64. Binary messages that cannot be decoded as UTF-8 appear directly in Base64. Binary data, whitespace-only messages and text with hidden formatting or unusual control characters require an extra confirmation for each request. Check the exact bytes against a trusted source. Reject any message you cannot interpret.

ADR-36 signs the address and message in a fixed envelope with an empty chain ID. The site and requested chain shown in the review are context only. For login, include the expected domain, chain ID, a one-time server challenge and an expiry in the message. Verify these fields and the signature on the server before accepting the proof.

### Standalone page

Open `pledge/dist/pledge-wallet.html` directly in a modern browser. You can copy that one file to an offline machine. If the browser restricts local files, run `npm start` in the same directory and visit [localhost](http://127.0.0.1:4173/).

### Watch-only portfolio

Choose **Portfolio → Overview → NFTs** on Terra or Pledge-2 to browse verified collections or check direct holdings with **My NFTs**. Choose **Show artwork** for optional IPFS previews through Filebase. The [NFT guide](PORTFOLIO.md#browse-nfts) covers the separate unverified Station list, artwork and coverage limits.

In the Chrome or Firefox extension, select **Terra** or **Pledge-2** and choose **Portfolio → Overview**. On networks that publish them, **Creda**, **TLA** and **xLUNA** also open their portfolio pages directly. The overview chart compares wallet LUNA and LUNA supplied to Creda at one block. Borrowed LUNA and xLUNA are separate. The dashboard starts with your current public address when compatible. Account queries share that address with the network’s RPC. **Change address** affects only the watch view. Choose **Wallet** to return. The network’s wallet registry sets the available pages and unsigned reviews.

For the standalone dashboard, open `pledge/dist/portfolio.html` or run `npm run portfolio` from `pledge/` and visit [the dashboard](http://127.0.0.1:4174/). Start with the offline example. Choosing Terra or Pledge-2 connects to that network’s RPC. Watch a public address to see its balances, then explore [positions, rewards, governance and unsigned reviews](PORTFOLIO.md). The standalone dashboard has no access to your wallet accounts or signing controls.

## Sign a Pledge rehearsal transaction

1. Create or restore an account. Verify that you can recover the same address before sending it test tokens.
2. Expand the account row, then use **Receive** or **Copy address** to get the `terra1…` account address. For a live rehearsal, fund it with test tokens and look up its account number and sequence on the intended Pledge-2 node. For example, read `GET /cosmos/auth/v1beta1/accounts/{address}` from the node's REST API. Use the exact decimal strings under `account_number` and `sequence`. The wallet does no network lookups.
3. Select **Send**, **Delegate** or **Vote**. Amounts and fees are in whole `uluna`. A delegation needs a `terravaloper1…` address. A vote needs a proposal ID and vote choice. Confirm the gas limit and fee with the node. The prefilled values are examples.
4. Review the full signer, destination or vote, amount, public memo, account data and fee. Choose **Sign with ML-DSA-65** or **Sign with secp256k1**. The page checks the signature locally.
5. Copy the Base64 protobuf `TxRaw` or download the REST request JSON containing `tx_bytes` and `mode`. The file is ready for the Cosmos `/cosmos/tx/v1beta1/txs` endpoint. Keep the signed transaction private until ready to submit. Refresh the sequence after a transaction is included.

**Use test funds only.** The rehearsal build signs for `pledgeway-rehearsal-1`, which several networks share. The signing document cannot distinguish those networks. The regular extension only signs for this ID in its built-in Bank, Stake xLUNA, Governance and Swap panels. Manual signing, site requests and chain suggestions for this ID stay disabled.

## Integration and tests

This MIT-licensed fork of [Station](https://github.com/stationmoney/station/tree/fded3bb475bfb9839cbf9998a0275c686f2e7bbb) keeps the maintained wallet in [pledge/](pledge/). Four shared helpers remain in `src/`: memo checks, Bech32 address formatting, phrase-check shuffling and timeouts. The retired Station application, including its wallet storage, network clients and assets, was removed. Its source remains available at the linked upstream revision and in this repository's Git history. The root npm scripts build the maintained wallet without the retired Terra app toolchain.

[Transaction construction](pledge/transaction.ts) uses Cosmos protobuf messages and `SIGN_MODE_DIRECT`. The signer uses [the account key types registered by Pledge v3](https://github.com/PFC-Validator/pledge/tree/df8e1972cd2d7df500c050fd5e84bd713517adf3) with `@noble/post-quantum`, `@noble/curves`, `@scure/bip39` and `@scure/bip32`. Backups are password-encrypted locally with Web Crypto. The page does not import Station keystore files, node keyrings or validator files.

Run the tests from `pledge/` after installing dependencies.

```sh
npm test
npx playwright install chromium
npm run browser
npm run extension
```

Recovery tests use public test data exported by wallet commit `1b1ec8c`. They check that older files still restore and can be saved again.

Run `npm run --silent verify:release > release.json` from `pledge/` to compare two builds in separate temporary directories. The JSON lists the version, configured Pledge chain ID (`null` by default) and SHA-256 hashes for the extension files and standalone wallet. Both builds use the same installed dependencies and machine. Compare the hashes with the files you plan to distribute. This check does not sign the files or verify an independent build.

The [offline dashboard test](pledge/test/validator-tools.mjs) intercepts the dashboard URL in an isolated Chrome profile. It checks Keplr discovery, mixed-network governance account lookup, independent chain permissions, a Terra governance vote, a paired reward claim and profile edits with and without a commission change. It never broadcasts.

For a cross-check with the actual Go SDK, set `PLEDGE_V3` to a separate checkout of [Pledge v3](https://github.com/PFC-Validator/pledge/tree/v3) with its Go toolchain available. The verifier runs locally and requires no node or credentials. Use `CHROME_CHANNEL=chrome` with the browser test to use an installed Chrome instead of Playwright Chromium.

```sh
wallet_dir="$PWD"
(cd "$PLEDGE_V3" && scripts/prepare-deps && \
  go build -mod=readonly -o "$wallet_dir/dist/verify" "$wallet_dir/test/verify.go")
PLEDGE_VERIFY="$wallet_dir/dist/verify" npm run browser
PLEDGE_VERIFY="$wallet_dir/dist/verify" npm run extension
```

The [Go fixture generator](pledge/test/recovery/main.go) produces public reference addresses for synthetic 12-word and 24-word inputs on both paths with both account types. Browser tests create disposable wallets, confirm the words, recover the same addresses from the phrases and encrypted files, and download all three transaction types. The SDK decodes each export, matches the signer to the public key, verifies its signature and rejects a changed chain ID. These checks do not cover balances, current sequence, fees, proposal state, validator status or live network acceptance.
