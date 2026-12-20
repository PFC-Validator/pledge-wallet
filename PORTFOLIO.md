# Watch-only portfolio

## Open in the wallet

In the unlocked Chrome or Firefox extension, select **Terra** or **Pledge-2**, then choose **Open portfolio**. The overview starts with your current public address when compatible. Opening a portfolio page shares that address with the selected RPC for account queries, even if Bank balance lookups are off.

On networks that publish them, **Creda**, **TLA** and **xLUNA** in the wallet open those portfolio views directly. The chart compares bank LUNA with LUNA supplied to Creda at one block. It excludes debt, receipt tokens and xLUNA. If the Creda lookup fails, you can still view bank LUNA without an allocation chart.

Changing the watched address leaves the active wallet unchanged. Choose **Change address → Use wallet address** to return to it. Choose **Wallet** to close the view. To change networks, return to the wallet first.

## Open the standalone page

Run `npm run build` from `pledge/` and open `dist/portfolio.html`. To use a local web server, run `npm run portfolio` and open [the portfolio](http://127.0.0.1:4174/). Port 4174 keeps the dashboard on a separate origin from the standalone wallet on port 4173.

**Offline** opens first. Choose **Explore NFTs** on the overview, then **Terra mainnet** or **Pledge-2 rehearsal** to go straight to the live gallery. The PF Vault figures illustrate the available views. No RPC calls or transaction exports are available in this mode.

## Watch a public address

Choose **Terra** for mainnet or **Pledge-2** for the rehearsal network. The selected RPC sees your IP address. **Choose address** accepts a public `terra1…` address and shares it with that RPC for account queries. **Watch PF Vault** selects the public vault on the chosen network. **Change address** lets you replace or clear the address. Switching networks discards the selection and any open reviews.

Neither view requests a recovery phrase, signs or broadcasts. It does not save addresses. **Overview** shows total bank LUNA and, where supported, xLUNA. A total balance can include coins unavailable for spending.

## Browse NFTs

On Terra or Pledge-2, choose **NFTs → Explore**. Search the current page by name or contract and open a collection to see its full address, token IDs and available traits. **My NFTs** asks the network RPC which tokens the watched address holds in the selected collections. A count of **6+** means the first page filled up. Open the collection to page through the rest. Collections held in escrow or staking contracts may be missing.

**Verified on chain** uses the selected registry’s approved CW721 profiles. The separate **Station list · Unverified** option checks a bundled shortlist against that network. It excludes contracts with any listing history, including revoked or blocked entries. Neither list covers every collection. A failed lookup is different from a zero balance.

Turn on **Show artwork** to load IPFS PNGs for this visit. The collection list uses the first available token as a preview when a cover is missing. Open a collection and select a tile for a larger view. **Retry images** retries failed downloads. Leaving the NFT tab resets the switch.

Filebase sees your IP and requested image paths, which could reveal holdings. Browser requests omit cookies and referrers. Only local PNGs and supported on-chain pixel art appear automatically in the gallery. Unsupported or unavailable artwork uses a pattern. The NFT view has no signing, sending or approval controls.

## Read a snapshot

- **Positions** on Terra and Pledge-2 shows Creda supply, debt, liquid vcaluna receipts and market liquidity. The estimated withdrawal limit is the smallest of supply, receipt value and contract cash. Debt or disabled withdrawals block review. For PF Vault, **Maximum** followed by **Review LUNA withdrawal** previews the unsigned CosmosMsg and DAO DAO custom action. Check liquidity and contract details independently before proposing anything to the DAO.
- **Rewards** on Terra and Pledge-2 shows TLA gauge allocations. Watching an address adds pending rewards as reported by the staking contracts. A failed lookup appears as unavailable.
- **Governance** shows up to twelve recent proposals. Expand one to inspect the vote shares, message types and affected contracts. The shares include abstentions. The Terra view also shows the Phoenix treasury’s native balance.
- **xLUNA** appears after a compatible pool and its parameters respond. A missing or failed probe hides this view. A paused or disabled pool prevents review. Watch an address, enter LUNA and choose **Review deposit**. The unsigned message uses that address for both signer and recipient. Its minimum rounds up after a 0.5% tolerance, and its deadline is 20 blocks after the displayed snapshot. Check current rates, spendable funds and fees independently.

Reviews expire after one minute. Refresh to read a new block. The page does not track changes between reads.

## Data sources

Both profiles use [the wallet’s network pins](pledge/registry-pin.ts) and [RPC reader](pledge/registry-rpc.ts). Each view checks chain ID, block freshness, the anchor hash, registry contract and code checksum before reading at a single block. The RPC remains a trusted data source. The browser needs CORS access to the endpoint.

## Control pages through the registry

Both live views read `{"wallet":{}}` from the pinned registry at the snapshot height. The footer shows the menu revision. A missing or invalid menu displays a retry option. Only the standalone offline example has a fixed menu.

The [registry owner or chain authority](registry/README.md#permission-review) can publish an ordered list of installed pages. This same menu controls the wallet’s on-chain home tabs. Publishing replaces the full list. Read the current revision, verify the network and preserve any pages you still want before publishing. Refresh the dashboard to see changes.

| Query | Portfolio page | Optional unsigned review |
| --- | --- | --- |
| `bank.v1` | Overview | None |
| `gov.v1` | Governance | None |
| `creda.v1` | Positions on Terra and Pledge-2 | `withdraw-dao.v1` for PF Vault |
| `tla.v1` | Rewards on Terra and Pledge-2 | None |
| `xluna.v1` | xLUNA with a compatible pool | `deposit.v1` |

Omit the action to keep a page view-only. Unavailable modules are skipped. These actions grant no signing rights. The wallet’s separate **Stake xLUNA** flow is unchanged.

The messages below produced Terra revision 2 and Pledge-2 revision 3. Each publication affects the home tabs and portfolio together. Pledge-2 reads its own contracts even when they share addresses with Terra. Check the network before using an unsigned action.

### [Terra mainnet publication](registry/deployments/phoenix-1-menu.json)

```json
{"publish":{"expected_revision":1,"tabs":[
  {"query":"bank.v1"},
  {"query":"creda.v1","action":"withdraw-dao.v1"},
  {"query":"tla.v1"},
  {"query":"gov.v1"}
]}}
```

### [Pledge-2 publication](registry/deployments/pledge-2-menu-v3.json)

```json
{"publish":{"expected_revision":2,"tabs":[
  {"query":"bank.v1"},
  {"query":"creda.v1","action":"withdraw-dao.v1"},
  {"query":"tla.v1"},
  {"query":"xluna.v1","action":"deposit.v1"},
  {"query":"gov.v1"}
]}}
```

## Verification

Run `npm test` for mocked RPC and calculation checks, and `npm run test:portfolio` for the standalone and extension Chromium walkthroughs.
