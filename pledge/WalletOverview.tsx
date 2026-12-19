import { ChevronRight, Coins, FolderOpen, Landmark } from "lucide-react"
import { CoinLogo } from "./BalancePanel"
import { bankMetadata } from "./bankMetadata.ts"
import { defaults } from "./balances.ts"
import { decimal, type Kind } from "./portfolio/model.ts"
import { Load, type Context } from "./portfolio/shared.tsx"

// Only compare like units from one pinned block. Receipt shares represent
// supplied LUNA, and xLUNA has its own exchange rate. Neither is added again.
export function WalletOverview({
  api,
  a,
  c,
  refresh,
  choose,
}: Context & {
  choose: (k: Kind) => void
}) {
  const chain = defaults.find((p) => p.slug === c.home)!
  const positions = api.tabs.includes("creda.v1")
  const staking = api.tabs.includes("xluna.v1")
  return (
    <Load
      retry={refresh}
      read={async () => {
        const [bank, position] = await Promise.all([
          api.balances(a, staking),
          positions ? api.position(a).catch(() => undefined) : undefined,
        ])
        return { bank, position }
      }}
    >
      {({ bank, position }) => {
        const total = bank.luna + (position?.supplied ?? 0n)
        const share =
          total && position
            ? Number((bank.luna * 10000n + total / 2n) / total) / 100
            : undefined
        return (
          <>
            <section className="holdings" aria-label="LUNA balances">
              <div>
                <span>Wallet balance</span>
                <strong>
                  {decimal(bank.luna)} <small>LUNA</small>
                </strong>
              </div>
              <div className="allocation">
                {share !== undefined && (
                  <svg
                    viewBox="0 0 100 100"
                    role="img"
                    aria-label={
                      share +
                      "% in wallet, " +
                      (100 - share).toFixed(2) +
                      "% supplied to Creda"
                    }
                  >
                    <circle cx="50" cy="50" r="43" fill="none" stroke="#5ce0c4" />
                    <circle
                      cx="50"
                      cy="50"
                      r="43"
                      fill="none"
                      stroke="#a5b6ff"
                      pathLength="100"
                      strokeDasharray={share + " 100"}
                      transform="rotate(-90 50 50)"
                    />
                  </svg>
                )}
                <CoinLogo coin={bankMetadata(chain, chain.network.denom, [])} />
              </div>
              {share !== undefined && (
                <div className="split">
                  <span>Wallet {share}%</span>
                  <span>Creda {Number((100 - share).toFixed(2))}%</span>
                </div>
              )}
            </section>
            {position && (
              <small className="basis">
                Wallet and supplied LUNA only. Borrowed LUNA is shown separately.
              </small>
            )}
            <div className="holdingsLinks">
              {api.tabs.map((tab) => {
                if (tab === "bank.v1") return null
                const [name, icon, detail] = {
                  "creda.v1": [
                    "Creda positions",
                    <FolderOpen />,
                    position
                      ? decimal(position.supplied) +
                        " LUNA supplied · " +
                        decimal(position.borrowed) +
                        " borrowed"
                      : "Position unavailable · View details",
                  ],
                  "xluna.v1": [
                    "xLUNA balances and pool",
                    <img alt="" src="xluna.png" />,
                    decimal(bank.xluna) + " xLUNA held",
                  ],
                  "tla.v1": [
                    "TLA pools and rewards",
                    <Coins />,
                    "Gauges and pending rewards",
                  ],
                  "gov.v1": ["Recent proposals", <Landmark />, "View vote totals"],
                }[tab]
                return (
                  <button key={tab} onClick={() => choose(tab)}>
                    <span className={"token " + tab.split(".")[0]}>{icon}</span>
                    <span>
                      <b>{name}</b>
                      <small>{detail}</small>
                    </span>
                    <ChevronRight />
                  </button>
                )
              })}
            </div>
          </>
        )
      }}
    </Load>
  )
}
