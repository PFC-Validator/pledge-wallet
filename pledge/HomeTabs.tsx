import { sendSource } from "./send.ts"
import {
  ArrowUpRight,
  ChartPie,
  Landmark,
  Vote,
  ArrowLeftRight,
  Waypoints,
  Coins,
} from "lucide-react"
import { rpc } from "./registry-rpc.ts"
import { balanceEndpoint } from "./balance-route.ts"
import { ProposalList } from "./GovernancePanel"
import { useState, useEffect, useRef } from "react"
import { Plus, SlidersHorizontal, RefreshCw } from "lucide-react"
import type { Account } from "./account.ts"
import { registryFor } from "./registry-pin.ts"
import { chains, openRegistry, type Session } from "./publicRegistry.ts"
import { bundledTabs, parseTabs, tabLabels, type Tab } from "./walletTabs.ts"
import { useChains } from "./chainPreferences.ts"
import { Balances, type BankSelection } from "./BalancePanel"

// Only installed wallet components are available here. Local panels cannot
// be selected or configured by a remote wallet menu.
const panelKey = "pledge-wallet.home-panels.v1"
const options = {
  swap: { label: "Swap", description: "Astroport · Terra and Pledge-2" },
  bridge: {
    label: "Bridge via Skip",
    description: "Send across networks from the Bridge tab",
  },
  tokens: { label: "My tokens", description: "Move your token list into the tabs" },
}
type LocalPanel = keyof typeof options
const installed = Object.keys(options) as LocalPanel[]
export function savedPanels(): LocalPanel[] {
  try {
    // A saved empty list means the user hid all optional panels.
    const saved = localStorage.getItem(panelKey)
    if (saved === null) return ["swap", "bridge"]
    const raw = JSON.parse(saved)
    return installed.filter((key) => Array.isArray(raw) && raw.includes(key))
  } catch {
    return []
  }
}

function NetworkStatus({
  slug,
  id,
  name,
  session,
  loading,
}: {
  slug: string
  id: string
  name: string
  session?: Session
  loading: boolean
}) {
  const [block, setBlock] = useState("")
  const [record, setRecord] = useState<{ session: Session; label: string }>()
  useEffect(() => {
    if (slug === registryFor(slug).home) return
    const task = new AbortController()
    // A public status read never includes a wallet address.
    const client = rpc(
      { id, rpc: balanceEndpoint(slug) },
      task.signal,
      async (path) => {
        const reply = await chrome.runtime.sendMessage({ kind: "balances", slug, path })
        if (!reply?.result) throw Error()
        return reply.result
      },
    )
    client.head().then(
      (h) => {
        if (!task.signal.aborted) setBlock("Block " + String(h))
      },
      () => {
        if (!task.signal.aborted) setBlock("Block unavailable")
      },
    )
    return () => task.abort()
  }, [slug, id])
  useEffect(() => {
    if (!session) return
    let active = true
    session.directory(slug, id).then(
      (r) => {
        if (active)
          setRecord({ session, label: r ? r.assets + " assets" : "No registry entry" })
      },
      () => {
        if (active) setRecord({ session, label: "Metadata unavailable" })
      },
    )
    return () => {
      active = false
    }
  }, [session, slug, id])
  const at =
    slug === registryFor(slug).home
      ? session
        ? "Block " + String(session.height)
        : loading
          ? ""
          : "Block unavailable"
      : block
  const info = loading
    ? "Checking registry…"
    : !session
      ? "Registry unavailable"
      : record?.session === session
        ? record.label
        : "Checking metadata…"
  return (
    <small className="networkStatus">
      <b>{name}</b>
      {at && " · " + at}
      <br />
      {info}
      {session &&
        " · " +
          chains[session.host].name +
          " registry" +
          (slug === session.host ? "" : " #" + String(session.height))}
    </small>
  )
}
export function HomeTabs({
  companion,
  focus,
  setFocus,
  viewProposal,
  selection,
  setSelection,
  openPortfolio,
  open,
  panels,
  update,
  account,
  manage,
}: {
  focus: string
  setFocus: (s: string) => void
  viewProposal: (id: string) => void
  selection?: Tab
  setSelection: (tab: Tab) => void
  openPortfolio: (tab: Tab) => void
  companion?: Account
  account: Account
  open: (
    panel: LocalPanel | "send" | "stake" | "convert",
    selection?: BankSelection,
  ) => void
  panels: LocalPanel[]
  update: (next: LocalPanel[]) => void
  manage: () => void
}) {
  const activeLabels = useRef<BankSelection>(undefined)
  const [drawer, setDrawer] = useState<"portfolio" | "panels">()
  const editing = drawer === "panels"
  const [storageError, setStorageError] = useState(false)
  function change(key: LocalPanel) {
    const next = panels.includes(key)
      ? panels.filter((k) => k !== key)
      : [...panels, key]
    try {
      localStorage.setItem(panelKey, JSON.stringify(next))
      update(next)
      setStorageError(false)
      setDrawer(undefined)
    } catch {
      setStorageError(true)
    }
  }
  const host = registryFor(focus).home
  const [live, setLive] = useState<typeof bundledTabs & { session: Session }>()
  const [attempt, retry] = useState(0)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    async function sync() {
      setLoading(true)
      setLive(undefined)
      try {
        const session = await openRegistry(signal, host)
        const manifest = parseTabs(session.wallet, host)
        if (!signal.aborted)
          setLive({ ...manifest, height: String(session.height), session })
      } catch {
        // The shipped snapshot is public navigation only. Never infer balances from it.
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    void sync()
    return () => controller.abort()
  }, [attempt, host])
  const { tabs: menu, revision } = live ?? bundledTabs
  const actions = focus === "pledge-2" || focus === "terra2"
  const tabs: Tab[] = actions ? menu : ["bank.v1"]
  const { profiles } = useChains()
  const active = profiles.find((c) => c.slug === focus)
  useEffect(() => {
    if (!active) setFocus("pledge-2")
  }, [active, setFocus])
  const selected = selection && tabs.includes(selection) ? selection : tabs[0]
  return (
    <section className="homeTabs">
      <div className="row">
        <select
          className="activeChain"
          aria-label="Active chain"
          value={focus}
          onChange={(e) => {
            setDrawer(undefined)
            if (e.target.value === ":bridge") open("bridge")
            else setFocus(e.target.value)
          }}
        >
          {profiles.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.network.name}
            </option>
          ))}
          <optgroup label="Actions">
            <option value=":bridge">Bridge via Skip…</option>
          </optgroup>
        </select>
        <button
          className="sub"
          disabled={loading}
          onClick={() => retry((n) => n + 1)}
          aria-label="Refresh wallet tabs"
        >
          {loading
            ? "Checking menu…"
            : !actions
              ? "Refresh"
              : (live ? "On-chain" : "Saved menu") + " · v" + revision}{" "}
          <RefreshCw />
        </button>
      </div>
      <small className="chainContext">
        {active?.network.id} ·{" "}
        {active && !active.network.custom && focus !== "pledge-2"
          ? "Mainnet · real funds"
          : focus === "pledge-2"
            ? "Rehearsal · test funds"
            : "Balances only"}
      </small>
      <div className="tabs" role="group" aria-label="Wallet tabs">
        {tabs
          .filter((tab) => tab === "bank.v1" || tab === "gov.v1")
          .map((tab) => (
            <button
              key={tab}
              aria-pressed={!drawer && tab === selected}
              onClick={() => {
                setSelection(tab)
                setDrawer(undefined)
              }}
            >
              {tab === "bank.v1" ? <Landmark /> : <Vote />}
              {tab === "bank.v1" ? "Bank" : "Vote"}
            </button>
          ))}
        {actions && (
          <button
            aria-pressed={drawer === "portfolio"}
            onClick={() => setDrawer(drawer === "portfolio" ? undefined : "portfolio")}
          >
            <ChartPie />
            Portfolio
          </button>
        )}
        {installed
          .filter((key) => panels.includes(key) && (actions || key !== "swap"))
          .map((key) => (
            <button key={key} onClick={() => open(key)} aria-label={options[key].label}>
              {key === "bridge" ? (
                <Waypoints />
              ) : key === "swap" ? (
                <ArrowLeftRight />
              ) : (
                <Coins />
              )}
              {key === "bridge"
                ? "Bridge"
                : key === "tokens"
                  ? "Tokens"
                  : options[key].label}
            </button>
          ))}
      </div>
      {actions && drawer === "portfolio" ? (
        <section className="panelPicker">
          <strong>Balances, positions and NFTs</strong>
          <small id="portfolio-sharing">
            Read only. Opening a view shares your address with the {chains[host].name}{" "}
            RPC, even if Bank balances are off.
          </small>
          <button
            aria-describedby="portfolio-sharing"
            onClick={() => openPortfolio("bank.v1")}
          >
            Overview
          </button>
          <div className="row">
            {tabs
              .filter((tab) => tab !== "bank.v1" && tab !== "gov.v1")
              .map((tab) => (
                <button
                  key={tab}
                  className="secondary"
                  aria-describedby="portfolio-sharing"
                  onClick={() => openPortfolio(tab)}
                >
                  {tabLabels[tab]}
                </button>
              ))}
          </div>
        </section>
      ) : editing ? (
        <section className="panelPicker">
          <div className="row">
            <strong>Home panels</strong>
            <button className="sub" onClick={() => setDrawer(undefined)}>
              Done
            </button>
          </div>
          <small>
            Choose extra panels for this browser. Your on-chain menu stays the same.
          </small>
          {installed.map((key) => (
            <div key={key} className="row">
              <span>
                <b>{options[key].label}</b>
                <br />
                {options[key].description}
              </span>
              <button className="sub" onClick={() => change(key)}>
                {panels.includes(key) ? "Remove " : "Add "}
                {options[key].label}
              </button>
            </div>
          ))}
          {storageError && (
            <small role="alert">Could not save your preference in this browser.</small>
          )}
        </section>
      ) : selected === "bank.v1" ? (
        <>
          {active && sendSource(account, focus) && (
            <div className="sendEntry">
              <div className="bankActions">
                <button onClick={() => open("send", activeLabels.current)}>
                  <ArrowUpRight /> Send tokens
                </button>
                {focus === "pledge-2" && (
                  <>
                    <button className="secondary" onClick={() => open("stake")}>
                      <img src="xluna.png" width={22} height={22} alt="" /> Stake xLUNA
                    </button>
                    <button className="secondary" onClick={() => open("convert")}>
                      <ArrowLeftRight /> Convert to xLUNA
                    </button>
                  </>
                )}
              </div>
              <small>
                Checks this account’s balance with the {active.network.name} RPC.
              </small>
            </div>
          )}
          <Balances
            activeLabels={activeLabels}
            send={(selection) => open("send", selection)}
            companion={companion}
            focus={focus}
            setFocus={setFocus}
            account={account}
            manage={manage}
            session={live?.session}
            loadingMenu={loading}
            refreshMenu={() => retry((n) => n + 1)}
          />
        </>
      ) : selected === "gov.v1" ? (
        live || focus === "terra2" ? (
          <ProposalList
            key={focus + attempt}
            session={focus === "terra2" ? undefined : live?.session}
            open={viewProposal}
          />
        ) : (
          <small>
            {loading
              ? "Connecting to Pledge-2…"
              : "Refresh the wallet tabs to load voting proposals."}
          </small>
        )
      ) : (
        <small>{tabLabels[selected]} is available in the watch-only portfolio.</small>
      )}
      {selected !== "bank.v1" && (
        <button className="sub" onClick={manage}>
          Manage chains
        </button>
      )}
      <div className="row panelLinks">
        {active && !active.unlisted && (
          <NetworkStatus
            key={JSON.stringify([focus, active.network.id, attempt])}
            slug={focus}
            name={active.network.name}
            id={active.network.id}
            loading={loading}
            session={live?.session}
          />
        )}
        {!editing && (
          <button className="sub" onClick={() => setDrawer("panels")}>
            {panels.length ? (
              <>
                <SlidersHorizontal />
                Panels
              </>
            ) : (
              <>
                <Plus />
                Add panel
              </>
            )}
          </button>
        )}
      </div>
    </section>
  )
}
