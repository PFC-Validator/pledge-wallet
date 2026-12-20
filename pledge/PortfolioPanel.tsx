import { useState } from "react"
import { createPortal } from "react-dom"
import { ChevronLeft } from "lucide-react"
import { WalletOverview } from "./WalletOverview"
import { Dashboard } from "./portfolio/app"
import { profiles } from "./portfolio/data.ts"
import type { Kind, Chain } from "./portfolio/model.ts"

declare const __PORTFOLIO_CSS__: string

async function readArt(reference: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const response = await chrome.runtime.sendMessage({ kind: "nft-art", reference })
  signal.throwIfAborted()
  if (typeof response?.result !== "string") throw Error("Artwork unavailable.")
  return response.result
}

// Isolate the dashboard's responsive layout from wallet form styles.
// Only a public address and a read-only transport enter the dashboard.
export function PortfolioPanel({
  network,
  address,
  tab,
  back,
}: {
  network: Chain["home"]
  address?: string
  tab?: Kind
  back: () => void
}) {
  const [root, mount] = useState<ShadowRoot>()
  const chain = profiles.find((c) => c.home === network)!
  async function read(path: string) {
    const response = await chrome.runtime.sendMessage({
      kind: "portfolio",
      slug: network,
      path,
    })
    if (!response?.result)
      throw Error("Could not read the " + chain.name + " portfolio. Try again.")
    return response.result
  }
  return (
    <section className="walletPortfolio" aria-label="Watch-only portfolio">
      <div className="row">
        <button className="sub" onClick={back} autoFocus>
          <ChevronLeft /> Wallet
        </button>
        <strong>{network === "terra2" ? "Terra mainnet" : "Pledge-2 rehearsal"}</strong>
      </div>
      <div
        className="portfolioDashboard"
        ref={(node) => {
          if (!node || node.shadowRoot) return
          const shadow = node.attachShadow({ mode: "open" })
          const sheet = new CSSStyleSheet()
          sheet.replaceSync(__PORTFOLIO_CSS__)
          shadow.adoptedStyleSheets = [sheet]
          mount(shadow)
        }}
      />
      {root &&
        createPortal(
          <div className="app embedded">
            <Dashboard
              walletOverview={WalletOverview}
              readArt={readArt}
              c={chain}
              initialAddress={address}
              initialTab={tab}
              read={read}
            />
          </div>,
          root,
        )}
    </section>
  )
}
