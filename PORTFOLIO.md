# Watch-only portfolio

Run `npm run build` from `pledge/` and open `dist/portfolio.html`. To use a local web server, run `npm run portfolio` and open [the portfolio](http://127.0.0.1:4174/). Port 4174 keeps the dashboard on a separate origin from the standalone wallet on port 4173. The dashboard is separate from both browser extensions.

**Offline** opens first. The PF Vault figures illustrate the available views. No RPC calls or transaction exports are available in this mode.

## Watch a public address

Choose **Terra** for mainnet or **Pledge-2** for the rehearsal network. The selected RPC sees your IP address. **Choose address** accepts a public `terra1…` address and shares it with that RPC for account queries. On Terra, **Watch PF Vault** selects the public vault. **Change address** lets you replace or clear the address. Switching networks discards the selection and any open reviews.

The dashboard never requests a recovery phrase, connects to a wallet, signs or broadcasts. It does not save addresses. **Overview** shows total bank LUNA and, where supported, xLUNA. A total balance can include coins unavailable for spending.

## Read a snapshot

- **Positions** on Terra shows Creda supply, debt, liquid vcaluna receipts and market liquidity. The estimated withdrawal limit is the smallest of supply, receipt value and contract cash. Debt or disabled withdrawals block review. For PF Vault, **Maximum** followed by **Review LUNA withdrawal** previews the unsigned CosmosMsg and DAO DAO custom action. Check liquidity and contract details independently before proposing anything to the DAO.
- **Rewards** on Terra shows TLA gauge allocations. Watching an address adds pending rewards as reported by the staking contracts. A failed lookup appears as unavailable.
- **Governance** shows up to twelve recent proposals. Expand one to inspect the vote shares, message types and affected contracts. The shares include abstentions. The Terra view also shows the Phoenix treasury’s native balance.
- **xLUNA** appears after a compatible pool and its parameters respond. A missing or failed probe hides this view. A paused or disabled pool prevents review. Watch an address, enter LUNA and choose **Review deposit**. The unsigned message uses that address for both signer and recipient. Its minimum rounds up after a 0.5% tolerance, and its deadline is 20 blocks after the displayed snapshot. Check current rates, spendable funds and fees independently.

Reviews expire after one minute. Refresh to read a new block. The page does not track changes between reads.

## Data sources

Both profiles use [the wallet’s network pins](pledge/registry-pin.ts) and [RPC reader](pledge/registry-rpc.ts). Each view checks chain ID, block freshness, the anchor hash, registry contract and code checksum before reading at a single block. The RPC remains a trusted data source. The browser needs CORS access to the endpoint.

The dashboard has its own fixed set of read-only views. It leaves the extension’s registry menu, permissions and packaging unchanged. Run `npm test` for mocked RPC and calculation checks, and `npm run test:portfolio` for the offline Chromium walkthrough.
