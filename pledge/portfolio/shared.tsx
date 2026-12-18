import { useEffect, useState, type ReactNode } from "react"
import { Copy, Check, RefreshCw } from "lucide-react"

import type { snapshot } from "./data.ts"
import type { Chain } from "./model.ts"
export type Context = {
  api: Awaited<ReturnType<typeof snapshot>>
  c: Chain
  a: string
  refresh: () => void
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : "Could not load data."
}
export function Load<T>({
  read,
  children,
  retry,
}: {
  read: (signal: AbortSignal) => Promise<T>
  children: (result: T) => ReactNode
  retry: () => void
}) {
  const [value, set] = useState<T>(),
    [error, fail] = useState("")
  // Parents key each read by chain, address, selected page and refresh count.
  useEffect(() => {
    const ctl = new AbortController()
    read(ctl.signal)
      .then((v) => {
        if (!ctl.signal.aborted) set(v)
      })
      .catch((e) => {
        if (!ctl.signal.aborted) fail(message(e))
      })
    return () => ctl.abort()
  }, [])
  if (error)
    return (
      <div role="alert">
        <p>{error}</p>
        <button onClick={retry}>
          <RefreshCw />
          Try again
        </button>
      </div>
    )
  return value === undefined ? (
    <p role="status">Reading chain data…</p>
  ) : (
    children(value)
  )
}
export function Info({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="line">
      <span>{name}</span>
      <strong>{children}</strong>
    </div>
  )
}
export function Amount({
  value,
  unit = "LUNA",
  label,
}: {
  value: string
  unit?: string
  label: string
}) {
  return (
    <div className="amount">
      <span>{label}</span>
      <div>
        {value} <small>{unit}</small>
      </div>
    </div>
  )
}
export function Export({ name, value }: { name: string; value: unknown }) {
  const text = JSON.stringify(value, null, 2),
    [status, set] = useState("")
  return (
    <details>
      <summary>{name}</summary>
      <pre tabIndex={0}>{text}</pre>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            set("Copied")
          } catch {
            set("Select the text to copy manually")
          }
        }}
      >
        {status === "Copied" ? <Check /> : <Copy />}
        {status || "Copy " + name}
      </button>
    </details>
  )
}
export function useExpiry() {
  const [expired, set] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => set(true), 60000)
    return () => clearTimeout(id)
  }, [])
  return expired
}
