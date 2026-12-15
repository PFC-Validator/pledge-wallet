import { useState, useEffect, type FormEvent } from "react"
import { ChevronLeft, RefreshCw, Settings2 } from "lucide-react"
import type { Account } from "./account.ts"
import {
  balanceAddress,
  formatAmount,
  defaults,
  profile,
  spendable,
  relayFailure,
  type ChainFields,
  type Profile,
} from "./balances.ts"
import { RpcReadError } from "./registry-rpc.ts"
import { balanceEndpoint } from "./balance-route.ts"

import { tokens, type Token } from "./tokenStore.ts"
import { Logo } from "./LocalTokens"
import { denoms } from "./bankAssets.ts"

function BankCoin({
  chain,
  denom,
  amount,
  local,
}: {
  chain: Profile
  denom: string
  amount: string
  local: Token[]
}) {
  const { network, slug } = chain
  const token = local.find((t) => t.chain === network.id && t.denom === denom)
  const symbol =
    slug === "pledge-2" || slug === "terra2"
      ? Object.entries(denoms).find(([, d]) => d === denom)?.[0]
      : undefined
  const label = token?.symbol ?? symbol
  if (!label)
    return (
      <div>
        <b>{amount}</b> base units<code>{denom}</code>
      </div>
    )
  return (
    <div className="bankCoin">
      <div>
        {token?.pixels && <Logo pixels={token.pixels} />}
        <b>
          {formatAmount(amount, token?.decimals ?? 6)} <bdi>{label}</bdi>
        </b>
        {token && <small>Local</small>}
      </div>
      <small>{amount} base units</small>
      <code>{denom}</code>
    </div>
  )
}

const store = "pledge-wallet.balance-chains.v1"
type Preferences = { enabled: string[]; custom: ChainFields[] }
function checked(p: Preferences) {
  if (!Array.isArray(p.custom) || p.custom.length > 16 || !Array.isArray(p.enabled))
    throw Error("Keep up to 16 custom chains.")
  const all = [...defaults, ...p.custom.map(profile)]
  const names = new Set(all.map((c) => c.slug))
  if (
    names.size !== all.length ||
    new Set(all.map((c) => c.network.id)).size !== all.length ||
    p.enabled.some((s) => !names.has(s))
  )
    throw Error("Each chain needs a unique ID and directory name.")
  return p
}
function read() {
  try {
    return checked(
      JSON.parse(localStorage.getItem(store) ?? '{"enabled":[],"custom":[]}'),
    )
  } catch {
    return null
  }
}

function Amount({
  chain,
  address,
  local,
}: {
  chain: Profile
  address: string
  local: Token[]
}) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof spendable>>>()
  const [failed, setFailed] = useState("")
  const [attempt, retry] = useState(0)
  const { network: n, slug } = chain
  useEffect(() => {
    const abort = new AbortController()
    setFailed("")
    setResult(undefined)
    spendable(chain, address, abort.signal, async (path) => {
      abort.signal.throwIfAborted()
      const r = await chrome.runtime
        .sendMessage({ kind: "balances", slug, path })
        .catch(() => null)
      if (!r?.result) throw relayFailure(r?.error)
      return r.result
    }).then(
      (value) => {
        if (!abort.signal.aborted) setResult(value)
      },
      (e) => {
        if (!abort.signal.aborted)
          setFailed(
            e instanceof RpcReadError
              ? e.message
              : "Could not verify the balance. Please retry.",
          )
      },
    )
    return () => abort.abort()
  }, [address, slug, attempt])
  return (
    <details className="amount">
      <summary>
        <span>{n.name}</span>
        <strong>
          {failed
            ? "Unavailable"
            : result
              ? result.main + " " + n.stakeCurrency.coinDenom
              : "Checking…"}
        </strong>
      </summary>
      <small>
        {n.id} · {balanceEndpoint(slug)}
      </small>
      <code>{address}</code>
      {result && (
        <>
          <small>
            Block {result.height} · {n.denom}
          </small>
          {result.coins.size > Number(result.coins.has(n.denom)) && (
            <small>Other spendable assets</small>
          )}
          {[...result.coins].map(
            ([denom, amount]) =>
              denom !== n.denom && (
                <BankCoin
                  key={denom}
                  chain={chain}
                  denom={denom}
                  amount={amount}
                  local={local}
                />
              ),
          )}
        </>
      )}
      {failed && (
        <>
          <small role="status">{failed}</small>
          <button className="sub" onClick={() => retry((n) => n + 1)}>
            <RefreshCw />
            Retry {n.name}
          </button>
        </>
      )}
    </details>
  )
}

const fields = [
  ["name", "Network name", "Osmosis"],
  ["id", "Chain ID", "osmosis-1"],
  ["slug", "Cosmos Directory name", "osmosis"],
  ["prefix", "Bech32 account prefix", "osmo"],
  ["coin", "BIP44 coin type", "118"],
  ["denom", "Base denomination", "uosmo"],
  ["symbol", "Display symbol", "OSMO"],
  ["decimals", "Decimals", "6"],
] as const

export function Balances({
  account,
  editing = false,
  manage,
}: {
  account: Account
  editing?: boolean
  manage: () => void
}) {
  const [prefs, setPrefs] = useState(read)
  const [error, setError] = useState("")
  const [refresh, setRefresh] = useState(0)
  const [local, setLocal] = useState<Token[]>([])
  useEffect(() => {
    if (editing) return
    let active = true
    setLocal([])
    tokens(account.address).then(
      (rows) => {
        if (active)
          setLocal(
            rows.filter(
              (t) =>
                t.account === account.address &&
                typeof t.symbol === "string" &&
                /^[A-Za-z0-9][A-Za-z0-9._+-]{0,19}$/.test(t.symbol) &&
                Number.isInteger(t.decimals) &&
                t.decimals >= 0 &&
                t.decimals <= 30 &&
                (!t.pixels ||
                  (t.pixels instanceof Uint8ClampedArray &&
                    t.pixels.length === 80 * 80 * 4)),
            ),
          )
      },
      () => {},
    )
    return () => {
      active = false
    }
  }, [account.address, editing, refresh])
  const [edit, setEdit] = useState<number>()
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === store) {
        setPrefs(read())
        setEdit(undefined)
        setRefresh((n) => n + 1)
      }
    }
    window.addEventListener("storage", sync)
    return () => window.removeEventListener("storage", sync)
  }, [])
  function save(next: Preferences) {
    try {
      localStorage.setItem(store, JSON.stringify(checked(next)))
      setPrefs(next)
      setEdit(undefined)
      setError("")
    } catch (e) {
      setError(
        e instanceof DOMException ? "Chain storage unavailable." : (e as Error).message,
      )
    }
  }
  if (!prefs)
    return (
      <div className="balances">
        Cannot read saved chains. Balance requests are off.
        <button className="sub" onClick={() => save({ enabled: [], custom: [] })}>
          Reset chain settings
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    )
  const { enabled, custom } = prefs
  const all = [...defaults, ...custom.map(profile)]
  const selected = all.filter((c) => enabled.includes(c.slug))
  const available = selected.filter((c) => balanceAddress(account, c))
  const alert = error && <p role="alert">{error}</p>
  if (!editing)
    return (
      <section className="balances">
        <div className="row">
          <h3>Spendable balances</h3>
          <button className="sub" onClick={manage}>
            <Settings2 />
            Manage chains
          </button>
        </div>
        {available.length ? (
          <>
            {available.map((c) => (
              <Amount
                key={c.slug + "-" + refresh + "-" + account.address}
                local={local}
                chain={c}
                address={balanceAddress(account, c)!}
              />
            ))}
            <button className="sub" onClick={() => setRefresh((n) => n + 1)}>
              <RefreshCw /> Refresh balances
            </button>
          </>
        ) : (
          <small>
            {selected.length
              ? "No enabled chain matches this key and address path."
              : "Choose chains to check balances for this account."}
          </small>
        )}
      </section>
    )
  const prior = edit == null ? undefined : custom[edit]
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const text = (key: string) => String(data.get(key)).trim()
    const item = {
      name: text("name"),
      id: text("id"),
      slug: text("slug"),
      prefix: text("prefix"),
      coin: Number(text("coin")),
      denom: text("denom"),
      symbol: text("symbol"),
      decimals: Number(text("decimals")),
    }
    const next = custom.slice()
    next[edit!] = item
    // A changed endpoint must be explicitly enabled again.
    save({ custom: next, enabled: enabled.filter((s) => s !== prior?.slug) })
  }
  return (
    <section className="balances settings">
      <div className="row">
        <h3>
          {edit === undefined ? "Manage chains" : prior ? "Edit chain" : "Add chain"}
        </h3>
        <button
          className="sub"
          onClick={() => {
            setError("")
            if (edit !== undefined) setEdit(undefined)
            else manage()
          }}
        >
          <ChevronLeft />
          Back
        </button>
      </div>
      {edit !== undefined ? (
        <form onSubmit={submit}>
          <small>
            Non-EVM Cosmos chains only. Reads use https://rpc.cosmos.directory/ followed
            by the directory name. Saving leaves the chain off until you enable it.
          </small>
          {fields.map(([key, label, example]) => {
            const numeric = key === "coin" || key === "decimals"
            return (
              <label key={key}>
                {label}
                <input
                  name={key}
                  placeholder={example}
                  defaultValue={prior?.[key]}
                  required
                  type={numeric ? "number" : "text"}
                  min={numeric ? 0 : undefined}
                  max={
                    key === "decimals" ? 30 : key === "coin" ? 2147483647 : undefined
                  }
                  maxLength={128}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )
          })}
          {alert}
          <button>Save chain</button>
          {prior && (
            <button
              type="button"
              className="sub"
              onClick={() =>
                save({
                  custom: custom.filter((c) => c !== prior),
                  enabled: enabled.filter((s) => s !== prior.slug),
                })
              }
            >
              Remove chain
            </button>
          )}
        </form>
      ) : (
        <>
          <small>
            Enabled RPCs receive your IP and the public address of each compatible
            wallet you select. These device settings only control balance reads. They
            never grant signing access.
          </small>
          {all.map((c, i) => {
            const on = enabled.includes(c.slug),
              address = balanceAddress(account, c)
            return (
              <div className="chainRow" key={c.slug}>
                <label>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      save({
                        custom,
                        enabled: on
                          ? enabled.filter((s) => s !== c.slug)
                          : [...enabled, c.slug],
                      })
                    }
                  />
                  {c.network.name}
                </label>
                <small>
                  {c.network.id} · {c.network.stakeCurrency.coinDenom}
                </small>
                <code>{balanceEndpoint(c.slug)}</code>
                {address ? (
                  <code>{address}</code>
                ) : (
                  <small>Switch to a compatible account to read this chain.</small>
                )}
                {i >= defaults.length && (
                  <button className="sub" onClick={() => setEdit(i - defaults.length)}>
                    Edit chain
                  </button>
                )}
              </div>
            )
          })}
          {alert}
          <button className="secondary" onClick={() => setEdit(custom.length)}>
            Add chain
          </button>
          <button onClick={manage}>Done</button>
        </>
      )}
    </section>
  )
}
