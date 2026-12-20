import { fetchArtwork, type ReadArt } from "./artwork.ts"
import { Nfts } from "./Nfts.tsx"
import type { Read } from "./rpc.ts"
import { useState, useRef, type ComponentType } from "react"
import {
  Images,
  Layers,
  Wallet,
  RefreshCw,
  Sun,
  Moon,
  Coins,
  Landmark,
  Droplets,
  FolderOpen,
  Eye,
  Check,
  Copy,
  ChevronRight,
} from "lucide-react"
import { snapshot, profiles, sample } from "./data.ts"
import { Creda, Liquid } from "./positions.tsx"
import { address, decimal, vault, type Chain, type Kind } from "./model.ts"
import { Amount, Info, Load, message, type Context } from "./shared.tsx"
type Page = Kind | "nfts"
const pages = {
  nfts: ["NFTs", "NFTs", Images],
  "bank.v1": ["Overview", "Portfolio", Wallet],
  "creda.v1": ["Positions", "Creda", FolderOpen],
  "xluna.v1": ["xLUNA", "Liquid staking", Droplets],
  "tla.v1": ["Rewards", "TLA rewards", Coins],
  "gov.v1": ["Governance", "Governance", Landmark],
} as const
const walletLabels: Record<Page, string> = {
  nfts: "NFTs",
  "bank.v1": "Overview",
  "creda.v1": "Creda",
  "tla.v1": "TLA",
  "xluna.v1": "xLUNA",
  "gov.v1": "Votes",
}
const choices = [sample, ...profiles]
const short = (s: string) => (s.length > 21 ? s.slice(0, 11) + "…" + s.slice(-7) : s)

function Overview({
  api,
  a,
  c,
  refresh,
  choose,
}: Context & { choose: (k: Page) => void }) {
  const has = (id: Kind) => api.tabs.includes(id)
  return (
    <>
      {a ? (
        <Load retry={refresh} read={() => api.balances(a, has("xluna.v1"))}>
          {(b) => (
            <>
              <Amount label="Wallet balance" value={decimal(b.luna)} />
              {has("xluna.v1") && (
                <Info name="Liquid staking">{decimal(b.xluna)} xLUNA</Info>
              )}
            </>
          )}
        </Load>
      ) : (
        <p>Enter a public address to view balances. No recovery phrase is needed.</p>
      )}
      <div className="links">
        {(c.demo || api.nfts) && (
          <button onClick={() => choose("nfts")}>
            <Images /> Explore NFTs <ChevronRight />
          </button>
        )}
        {api.tabs.map((tab) => {
          if (tab === "bank.v1") return null
          const Icon = pages[tab][2]
          const label = {
            "creda.v1": "Creda positions",
            "xluna.v1": "xLUNA balances and pool",
            "tla.v1": "TLA pools and rewards",
            "gov.v1": "Recent proposals",
          }[tab]
          return (
            <button key={tab} onClick={() => choose(tab)}>
              <Icon />
              {label}
              <ChevronRight />
            </button>
          )
        })}
      </div>
    </>
  )
}
function Governance({ c, refresh, api }: Context) {
  const [expanded, show] = useState("")
  const treasury = "terra16st8yfprkdl06kccktshd3p2vccq93xcn9mkhjl8s4jumyjtd4kqye0me5"
  const [filter, set] = useState("")
  return (
    <Load retry={refresh} read={api.gov}>
      {(ps) => {
        const list = ps.filter((p) =>
          (p.title + " " + p.id).toLowerCase().includes(filter.toLowerCase()),
        )
        return (
          <>
            {c.home === "terra2" && !c.demo && (
              <details
                name="governance"
                onToggle={(e) => {
                  if (e.currentTarget.open) show("treasury")
                }}
              >
                <summary>Phoenix treasury</summary>
                <code>{treasury}</code>
                {expanded === "treasury" && (
                  <Load retry={refresh} read={() => api.balance(treasury)}>
                    {(n) => <Info name="Native balance">{decimal(n)} LUNA</Info>}
                  </Load>
                )}
              </details>
            )}
            <input
              aria-label="Filter recent proposals"
              placeholder="Find a recent proposal"
              value={filter}
              onChange={(e) => set(e.target.value)}
            />
            {!list.length && <p>No recent proposals match.</p>}
            {list.map((p) => (
              <details
                key={p.id}
                name="governance"
                onToggle={(e) => {
                  if (e.currentTarget.open) show(p.id)
                }}
              >
                <summary>
                  <span className="status">
                    #{p.id} · {p.status}
                  </span>
                  <bdi>{p.title}</bdi>
                </summary>
                {p.voting_end_time && <p>Voting deadline · {p.voting_end_time}</p>}
                <p>{p.summary}</p>
                {!c.demo && expanded === p.id && (
                  <Load retry={refresh} read={() => api.tally(p.id)}>
                    {(tally) => (
                      <section>
                        <b>Share of votes cast</b>
                        {tally.map((row) => (
                          <div key={row.name} className="distribution">
                            <Info name={row.name}>{row.share}</Info>
                            {row.percent !== undefined && (
                              <progress
                                aria-label={row.name + " share"}
                                value={row.percent}
                                max={100}
                              />
                            )}
                          </div>
                        ))}
                      </section>
                    )}
                  </Load>
                )}
                <b>
                  {p.messages.length} {p.messages.length === 1 ? "message" : "messages"}
                </b>
                {p.messages.map((m, i) => (
                  <code key={i}>
                    {m["@type"]} {m.contract}
                  </code>
                ))}
              </details>
            ))}
          </>
        )
      }}
    </Load>
  )
}
function Rewards({ a, refresh, api }: Context) {
  return (
    <Load retry={refresh} read={() => api.rewards(a)}>
      {(gs) => {
        const count = gs.reduce((sum, g) => sum + g.assets.length, 0)
        return (
          <>
            <Amount
              label={
                gs.length +
                (gs.length === 1 ? " gauge" : " gauges") +
                " · Epoch " +
                (gs[0]?.period ?? "—")
              }
              value={String(count)}
              unit={count === 1 ? "pool" : "pools"}
            />
            <p>
              {a
                ? "Pending rewards and gauge allocations for this epoch."
                : "Watch an address to see pending rewards."}
            </p>
            {gs.map((g) => (
              <details key={g.gauge}>
                <summary className="gauge">
                  {g.gauge} · {g.assets.length}{" "}
                  {g.assets.length === 1 ? "pool" : "pools"}
                </summary>
                {a &&
                  (g.pending === undefined ? (
                    <p>Rewards unavailable for this gauge.</p>
                  ) : g.pending.length ? (
                    <>
                      <b>Pending rewards by asset</b>
                      <details>
                        <summary>
                          View {g.pending.length} reward{" "}
                          {g.pending.length === 1 ? "record" : "records"}
                        </summary>
                        <pre tabIndex={0}>{JSON.stringify(g.pending, null, 2)}</pre>
                      </details>
                    </>
                  ) : (
                    <p>No pending rewards reported.</p>
                  ))}
                {g.assets.map((item, i) => (
                  <div className="distribution" key={i}>
                    <Info name={item.asset.native || item.asset.cw20 || "Asset"}>
                      {(Number(item.distribution) * 100).toFixed(2)}%
                    </Info>
                    <progress
                      aria-label={
                        (item.asset.native || item.asset.cw20 || "Asset") +
                        " allocation"
                      }
                      max={1}
                      value={Number(item.distribution)}
                    />
                  </div>
                ))}
              </details>
            ))}
          </>
        )
      }}
    </Load>
  )
}
export function Dashboard({
  c,
  initialAddress = "",
  initialTab,
  exploreNetwork,
  readArt,
  walletOverview: WalletOverview,
  read,
}: {
  c: Chain
  initialAddress?: string
  initialTab?: Page
  readArt: ReadArt
  exploreNetwork?: (chain: Chain) => void
  walletOverview?: ComponentType<Context & { choose: (k: Kind) => void }>
  read?: Read
}) {
  const [a, watch] = useState(c.demo ? vault : initialAddress),
    [input, set] = useState(""),
    [error, fail] = useState("")
  const [selected, select] = useState<Page | undefined>(initialTab),
    [tick, update] = useState(0),
    [copied, copy] = useState(false)
  const editor = useRef<HTMLDetailsElement>(null)
  const moveFocus = useRef(false)
  function title(node: HTMLHeadingElement | null) {
    if (node && moveFocus.current) {
      moveFocus.current = false
      node.focus({ preventScroll: true })
    }
  }
  function refresh() {
    moveFocus.current = true
    update((t) => t + 1)
  }
  function change(value: string) {
    try {
      if (value) address(value)
      if (editor.current) editor.current.open = false
      watch(value)
      set("")
      fail("")
      copy(false)
      refresh()
    } catch (e) {
      fail(message(e))
    }
  }
  function choose(k: Page) {
    if (k !== selected) {
      select(k)
      refresh()
    }
    window.scrollTo(0, 0)
  }
  return (
    <>
      <div
        className={
          "account" + (WalletOverview && a && a === initialAddress ? " current" : "")
        }
      >
        <div className="identity">
          <span className="icon">
            <Eye />
          </span>
          <div>
            <b>
              {a === initialAddress && WalletOverview && a
                ? "Wallet address"
                : a === vault
                  ? "PF Vault"
                  : a
                    ? "Watched address"
                    : "Watch an address"}
            </b>
            <small dir="ltr">{a ? short(a) : "Public balances only"}</small>
          </div>
          {a && (
            <button
              aria-label="Copy address"
              title={a}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(a)
                  copy(true)
                } catch {
                  fail(a)
                }
              }}
            >
              {copied ? <Check /> : <Copy />}
            </button>
          )}
        </div>
        {!c.demo && (
          <details className="change" ref={editor}>
            <summary>{a ? "Change address" : "Choose address"}</summary>
            <p>Queries share this address with {new URL(c.rpc).hostname}.</p>
            <div role="group" aria-label="Address lookup">
              <label>
                Terra address
                <input
                  placeholder="terra1…"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && input.trim()) change(input.trim())
                  }}
                  value={input}
                  onChange={(e) => set(e.target.value)}
                />
              </label>
              <button
                className="primary"
                disabled={!input.trim()}
                onClick={() => change(input.trim())}
              >
                Watch address
              </button>
            </div>
            {WalletOverview && initialAddress && a !== initialAddress && (
              <button onClick={() => change(initialAddress)}>Use wallet address</button>
            )}
            <button onClick={() => change(vault)}>Watch PF Vault</button>
            {a && <button onClick={() => change("")}>Clear address</button>}
          </details>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <Load key={tick} retry={refresh} read={(s) => snapshot(c, s, read)}>
        {(api) => {
          const { height, tabs } = api
          // The registry controls the five top-level readers. NFTs are a
          // read-only Bank subview, never an extra action or manifest opcode.
          const visible: Page[] = [...tabs]
          if (api.nfts || (c.demo && exploreNetwork)) visible.push("nfts")
          const k = selected && visible.includes(selected) ? selected : tabs[0]
          const ctx = { a, c, api, refresh }
          return (
            <>
              <nav aria-label="Portfolio pages">
                {visible.map((t) => {
                  const [label, , Icon] = pages[t]
                  return (
                    <button
                      key={t}
                      aria-current={k === t ? "page" : undefined}
                      onClick={() => choose(t)}
                    >
                      <Icon />
                      {WalletOverview ? walletLabels[t] : label}
                    </button>
                  )
                })}
              </nav>
              <article key={k}>
                <div className="title">
                  <h1 tabIndex={-1} ref={title}>
                    {pages[k][1]}
                  </h1>
                  {!(c.demo && k === "nfts") && (
                    <button aria-label="Refresh chain data" onClick={refresh}>
                      <RefreshCw />
                    </button>
                  )}
                </div>
                {k === "nfts" && c.demo && exploreNetwork ? (
                  <>
                    <h3>Explore NFTs</h3>
                    <p>
                      Choose a network to browse live collections. Its RPC will see your
                      IP address. No wallet address is needed.
                    </p>
                    <div className="links">
                      {profiles.map((chain) => (
                        <button key={chain.home} onClick={() => exploreNetwork(chain)}>
                          <Images />
                          {chain.home === "terra2"
                            ? "Terra mainnet"
                            : "Pledge-2 rehearsal"}
                          <ChevronRight />
                        </button>
                      ))}
                    </div>
                  </>
                ) : k === "nfts" && api.nfts ? (
                  <Nfts readArt={readArt} reader={api.nfts} a={a} refresh={refresh} />
                ) : k === "bank.v1" ? (
                  WalletOverview && a ? (
                    <WalletOverview {...ctx} choose={choose} />
                  ) : (
                    <Overview {...ctx} choose={choose} />
                  )
                ) : k === "creda.v1" ? (
                  <Creda {...ctx} />
                ) : k === "xluna.v1" ? (
                  <Liquid {...ctx} />
                ) : k === "gov.v1" ? (
                  <Governance {...ctx} />
                ) : (
                  <Rewards {...ctx} />
                )}
                <footer>
                  {c.demo
                    ? "Example data · No signing or export"
                    : c.name +
                      " · Block " +
                      height.toLocaleString("en-US") +
                      " · Menu v" +
                      api.revision}
                </footer>
              </article>
            </>
          )
        }}
      </Load>
    </>
  )
}
export function App() {
  const [c, pick] = useState(choices[0]),
    [initialTab, start] = useState<Page>(),
    [dark, setDark] = useState(matchMedia("(prefers-color-scheme: dark)").matches)
  return (
    <div className={dark ? "app dark" : "app"}>
      <header>
        <div>
          <b className="brand">
            <Layers />
            Pledge <span>Wallet</span>
          </b>
          <select
            aria-label="Network"
            value={c.name}
            onChange={(e) => {
              start(undefined)
              pick(choices[e.target.selectedIndex])
            }}
          >
            {choices.map((chain) => (
              <option key={chain.name}>{chain.name}</option>
            ))}
          </select>
          <button
            aria-label={dark ? "Light mode" : "Dark mode"}
            onClick={() => setDark(!dark)}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      <div className="banner">
        {c.demo
          ? "Offline example · Illustrative data only"
          : (c.home === "terra2" ? "Terra mainnet" : "Pledge-2 rehearsal") +
            " · Watch only · No signing"}
      </div>
      <main>
        <Dashboard
          key={c.name}
          c={c}
          initialTab={initialTab}
          readArt={fetchArtwork}
          exploreNetwork={(chain) => {
            start("nfts")
            pick(chain)
            window.scrollTo(0, 0)
          }}
        />
      </main>
    </div>
  )
}
