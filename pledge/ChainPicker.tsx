import { useEffect, useState } from "react"
import { ChevronRight, Search } from "lucide-react"
import { directoryProfiles } from "./chainDirectory.ts"
import type { ChainFields } from "./balances.ts"

export function ChainPicker({
  saved,
  choose,
}: {
  saved: ChainFields[]
  choose: (chain: ChainFields | null) => void
}) {
  const [filter, search] = useState("")
  const [rows, setRows] = useState<ChainFields[]>()
  const [retry, again] = useState(0)
  useEffect(() => {
    let active = true
    setRows(undefined)
    async function load() {
      try {
        const response = await chrome.runtime.sendMessage({ kind: "directory" })
        if (active) setRows(directoryProfiles(response?.result))
      } catch {
        if (active) setRows([])
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [retry])
  const visible = rows?.filter((c) =>
    [c.name, c.id, c.symbol, c.slug].some((s) =>
      s.toLowerCase().includes(filter.trim().toLowerCase()),
    ),
  )
  return (
    <div className="chainPicker">
      <strong>Cosmos Directory</strong>
      <label className="chainSearch">
        <Search aria-hidden="true" />
        <input
          autoFocus
          type="search"
          aria-label="Search chains"
          value={filter}
          onChange={(e) => search(e.target.value)}
          placeholder="Search by name, ID or symbol"
        />
      </label>
      <small>
        Supported non-EVM networks with an active RPC. Select a chain to review its
        settings.
      </small>
      {!rows ? (
        <small role="status">Loading chains…</small>
      ) : !rows.length ? (
        <>
          <small role="status">Could not load Cosmos Directory.</small>
          <button className="sub" onClick={() => again((n) => n + 1)}>
            Try again
          </button>
        </>
      ) : !visible?.length ? (
        <small role="status">No matching chains.</small>
      ) : (
        <div className="chainResults">
          {visible.map((c) => {
            const exists = saved.some((s) => s.slug === c.slug || s.id === c.id)
            return (
              <button
                className="sub"
                key={c.id}
                disabled={exists}
                onClick={() => choose(c)}
              >
                <span>
                  <b>{c.name}</b>
                  <small>
                    {c.id} · {c.symbol}
                  </small>
                </span>
                {exists ? "Added" : <ChevronRight />}
              </button>
            )
          })}
        </div>
      )}
      <button className="secondary" onClick={() => choose(null)}>
        Enter manually
      </button>
    </div>
  )
}
