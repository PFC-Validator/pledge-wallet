import { useState, useEffect } from "react"
import { RefreshCw } from "lucide-react"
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

export function HomeTabs({
  account,
  manage,
}: {
  account: Account
  manage: () => void
}) {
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
            onClick={() => setSelection(tab)}
          >
            {tabLabels[tab]}
          </button>
        ))}
      </div>
      {selected === "bank.v1" ? (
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
      <small>
        {live ? "Registry" : "Saved registry"} · Block {height}
      </small>
    </section>
  )
}
