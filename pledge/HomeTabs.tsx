import { useState, useEffect } from "react"
import { Plus, SlidersHorizontal, RefreshCw } from "lucide-react"
import type { Account } from "./account.ts"
import { openRegistry, type Session } from "./publicRegistry.ts"
import {
  bundledTabs,
  governance,
  parseTabs,
  tabLabels,
  type Tab,
} from "./walletTabs.ts"
import { Balances } from "./BalancePanel"

function Governance({ session }: { session: Session }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof governance>>>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    governance(session).then(
      (r) => {
        if (active) setResult(r)
      },
      () => {
        if (active) setFailed(true)
      },
    )
    return () => {
      active = false
    }
  }, [session])
  if (failed)
    return <small>Could not read Pledge-2 proposals. Refresh the menu to retry.</small>
  if (!result) return <small>Checking for proposals…</small>
  return (
    <div className="proposalList">
      <strong>Open for voting</strong>
      {!result.rows.length && <small>No proposals in the voting period.</small>}
      {result.rows.map((p) => (
        <p key={p.id}>
          #{p.id} · <bdi>{p.title || "Untitled proposal"}</bdi>
        </p>
      ))}
      {result.more && <small>Showing the latest 20 proposals.</small>}
      <small>Read only · Block {String(session.height)}</small>
    </div>
  )
}

// Only installed wallet components are available here. Local panels cannot
// be selected or configured by a remote wallet menu.
const panelKey = "pledge-wallet.home-panels.v1"
const options = {
  swap: { label: "Swap", description: "Astroport · Terra and Pledge-2" },
  tokens: { label: "My tokens", description: "Move your token list into the tabs" },
}
type LocalPanel = keyof typeof options
const installed = Object.keys(options) as LocalPanel[]
export function savedPanels(): LocalPanel[] {
  try {
    const raw = JSON.parse(localStorage.getItem(panelKey) ?? "[]")
    return installed.filter((key) => Array.isArray(raw) && raw.includes(key))
  } catch {
    return []
  }
}

export function HomeTabs({
  open,
  panels,
  update,
  account,
  manage,
}: {
  account: Account
  open: (panel: LocalPanel) => void
  panels: LocalPanel[]
  update: (next: LocalPanel[]) => void
  manage: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [storageError, setStorageError] = useState(false)
  function change(key: LocalPanel) {
    const next = panels.includes(key)
      ? panels.filter((k) => k !== key)
      : [...panels, key]
    try {
      localStorage.setItem(panelKey, JSON.stringify(next))
      update(next)
      setStorageError(false)
      setEditing(false)
    } catch {
      setStorageError(true)
    }
  }
  const [live, setLive] = useState<typeof bundledTabs & { session: Session }>()
  const [selection, setSelection] = useState<Tab>()
  const [attempt, retry] = useState(0)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    async function sync() {
      setLoading(true)
      setLive(undefined)
      try {
        const session = await openRegistry(signal)
        const manifest = parseTabs(session.wallet)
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
  }, [attempt])
  const { tabs, revision, height } = live ?? bundledTabs
  const selected = selection && tabs.includes(selection) ? selection : tabs[0]
  return (
    <section className="homeTabs">
      <div className="row">
        <strong>Pledge-2</strong>
        <button
          className="sub"
          disabled={loading}
          onClick={() => retry((n) => n + 1)}
          aria-label="Refresh wallet tabs"
        >
          {loading
            ? "Checking menu…"
            : (live ? "On-chain" : "Saved menu") + " · v" + revision}{" "}
          <RefreshCw />
        </button>
      </div>
      <div className="tabs" role="group" aria-label="Pledge-2 wallet tabs">
        {tabs.map((tab) => (
          <button
            key={tab}
            aria-pressed={tab === selected}
            onClick={() => {
              setSelection(tab)
              setEditing(false)
            }}
          >
            {tabLabels[tab]}
          </button>
        ))}
        {installed
          .filter((key) => panels.includes(key))
          .map((key) => (
            <button key={key} onClick={() => open(key)}>
              {options[key].label}
            </button>
          ))}
      </div>
      {editing ? (
        <section className="panelPicker">
          <div className="row">
            <strong>Home panels</strong>
            <button className="sub" onClick={() => setEditing(false)}>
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
        <Balances account={account} manage={manage} />
      ) : selected === "gov.v1" ? (
        live ? (
          <Governance session={live.session} />
        ) : (
          <small>
            {loading
              ? "Connecting to Pledge-2…"
              : "Refresh the wallet tabs to load voting proposals."}
          </small>
        )
      ) : (
        <small>
          {tabLabels[selected]} is listed by the registry. This build has no reader for
          this module.
        </small>
      )}
      {selected !== "bank.v1" && (
        <button className="sub" onClick={manage}>
          Manage chains
        </button>
      )}
      <div className="row panelLinks">
        <small>
          {live ? "Registry" : "Saved registry"} · Block {height}
        </small>
        {!editing && (
          <button className="sub" onClick={() => setEditing(true)}>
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
