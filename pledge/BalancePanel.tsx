import { contactsFor, contactsKey, type Contact } from "./savedAddresses.ts"
import {
  useState,
  useEffect,
  useLayoutEffect,
  type RefObject,
  type FormEvent,
} from "react"
import { ArrowUpRight, ChevronLeft, RefreshCw, Settings2, Copy } from "lucide-react"
import type { Account } from "./account.ts"
import {
  balanceAddress,
  breakdown,
  formatAmount,
  defaults,
  profile,
  spendable,
  relayFailure,
  type ChainFields,
  type Profile,
} from "./balances.ts"
import { RpcReadError } from "./registry-rpc.ts"
import { sendSource } from "./send.ts"
import { balanceEndpoint } from "./balance-route.ts"

import { tokens, type Token } from "./tokenStore.ts"
import { ChainPicker } from "./ChainPicker"
import { LocalTokens, Logo } from "./LocalTokens"
import { logos } from "./bankLogos.ts"
import { registryFor } from "./registry-pin.ts"
import { openRegistry, type Session } from "./publicRegistry.ts"
import { bankDirectory, bankMetadata, type Directory } from "./bankMetadata.ts"

type Coin = ReturnType<typeof bankMetadata>
export type BankSelection = {
  slug: string
  owner: string
  denom?: string
  local: Token[]
  assets?: Directory
}
type SendFromBank = (selection: BankSelection) => void

function CoinActions({
  coin,
  denom,
  network,
  send,
}: {
  coin: Coin
  denom: string
  network: string
  send?: () => void
}) {
  const label = "Send " + (coin?.symbol ?? denom) + " on " + network
  const [notice, setNotice] = useState("")
  async function copy() {
    try {
      await navigator.clipboard.writeText(denom)
      setNotice("Denom copied")
    } catch {
      setNotice("Copy unavailable")
    }
  }
  return (
    <div className="coinActions">
      {notice && <small role="status">{notice}</small>}
      {send && (
        <button
          type="button"
          className="sub sendCoin"
          title={label}
          aria-label={label}
          onClick={send}
        >
          <ArrowUpRight aria-hidden="true" />
        </button>
      )}
      <button
        className="sub"
        aria-label={"Copy denom for " + (coin?.symbol ?? "unlisted token")}
        title="Copy denom"
        onClick={copy}
      >
        <Copy />
      </button>
    </div>
  )
}
export function CoinLogo({ coin }: { coin: Coin }) {
  if (coin?.xluna) return <img className="assetLogo" src="xluna.png" alt="" />
  if (coin?.pixels || !coin || coin.icon < 0) return <Logo pixels={coin?.pixels} />
  return (
    <svg
      className="assetLogo"
      aria-hidden="true"
      viewBox={[(coin.icon % 8) * 40, Math.floor(coin.icon / 8) * 40, 40, 40].join(" ")}
    >
      <image
        href="asset-icons.webp"
        width="320"
        height={Math.ceil(logos.length / 8) * 40}
      />
    </svg>
  )
}
function BankCoin({
  add,
  coin,
  amount,
  denom,
  checking,
  send,
  network,
}: {
  send?: () => void
  network: string
  add: () => void
  checking?: boolean
  coin: Coin
  amount: string
  denom: string
}) {
  return (
    <div className="bankCoin">
      <CoinLogo coin={coin} />
      <div>
        {coin ? (
          <>
            <b>
              {formatAmount(amount, coin.decimals)} <bdi>{coin.symbol}</bdi>
            </b>
            <small>
              <bdi>{coin.name}</bdi> · {coin.source}
            </small>
          </>
        ) : (
          <>
            <b>{checking ? "Checking token…" : "Unlisted token"}</b>
            {!checking && (
              <>
                <strong>{amount} base units</strong>
                <code>{denom}</code>
                <button className="sub addDetails" onClick={add}>
                  Add details
                </button>
              </>
            )}
          </>
        )}
      </div>
      <CoinActions coin={coin} denom={denom} network={network} send={send} />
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
    const saved: Preferences = JSON.parse(
      localStorage.getItem(store) ?? '{"enabled":[],"custom":[]}',
    )
    // Preserve an opt-in only when a previously custom Osmosis profile matches the built-in network.
    saved.custom = saved.custom.filter((c) => {
      if (c.slug !== "osmosis" && c.id !== "osmosis-1") return true
      if (
        c.id !== "osmosis-1" ||
        c.slug !== "osmosis" ||
        c.prefix !== "osmo" ||
        c.coin !== 118 ||
        c.denom !== "uosmo" ||
        c.decimals !== 6
      )
        saved.enabled = saved.enabled.filter((slug) => slug !== c.slug)
      return false
    })
    return checked(saved)
  } catch {
    return null
  }
}

export function bankProfiles() {
  return [...defaults, ...(read()?.custom ?? []).map(profile)]
}
function useBankBalance(chain: Profile, address: string, watch?: Contact[]) {
  const slug = chain.slug
  const [result, setResult] = useState<Awaited<ReturnType<typeof spendable>>>()
  const [failed, setFailed] = useState("")
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    setFailed("")
    setResult(undefined)
    spendable(
      chain,
      address,
      abort.signal,
      async (path) => {
        abort.signal.throwIfAborted()
        const r = await chrome.runtime
          .sendMessage({ kind: "balances", slug, path })
          .catch(() => null)
        if (!r?.result) throw relayFailure(r?.error)
        return r.result
      },
      watch?.map((c) => c.address),
    ).then(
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
  }, [address, slug, attempt, watch])
  return { result, failed, retry }
}

// One explicitly requested read. No signer, contacts or saved preferences.
export function WatchedBalances({
  chain,
  address,
}: {
  chain: Profile
  address: string
}) {
  const { result, failed, retry } = useBankBalance(chain, address)
  const { network } = chain
  return (
    <>
      <div className="deviceIdentity" role="status">
        {result ? (
          <>
            <small>Spendable bank balances · Block {result.height}</small>
            <strong>
              {result.main} {network.stakeCurrency.coinDenom}
            </strong>
            {[...result.coins].map(([denom, amount]) => {
              if (denom === network.denom) return null
              const coin = bankMetadata(chain, denom, [])
              return (
                <div key={denom}>
                  <b>
                    {coin
                      ? formatAmount(amount, coin.decimals) + " " + coin.symbol
                      : amount + " base units"}
                  </b>
                  <br />
                  <code>{denom}</code>
                </div>
              )
            })}
          </>
        ) : (
          failed || "Checking balance…"
        )}
      </div>
      {(result || failed) && (
        <button className="secondary" onClick={() => retry((n) => n + 1)}>
          <RefreshCw />
          {failed ? "Retry balance" : "Refresh balance"}
        </button>
      )}
    </>
  )
}

type DisplayAsset = { denom: string; symbol: string; decimals: number }

// Only an enabled network or an explicit one-time check can send an address.
// Key the check by source and account. All coins come from one bank snapshot.
export function SpendableAmount({
  slug,
  account,
  asset,
}: {
  slug: string
  account: Account
  asset: DisplayAsset
}) {
  const chain = defaults.find((p) => p.slug === slug)!
  const address = balanceAddress(account, chain)
  if (!address) return <small>Choose a compatible account</small>
  return (
    <BalanceChoice
      key={slug + ":" + address}
      chain={chain}
      address={address}
      asset={asset}
    />
  )
}
type AmountProps = { chain: Profile; address: string; asset: DisplayAsset }
function BalanceChoice(props: AmountProps) {
  const { chain } = props
  const [enabled, setEnabled] = useState(() => !!read()?.enabled.includes(chain.slug))
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === store) setEnabled(!!read()?.enabled.includes(chain.slug))
    }
    window.addEventListener("storage", sync)
    return () => window.removeEventListener("storage", sync)
  }, [chain.slug])
  if (!enabled)
    return (
      <span className="balanceOptIn">
        <button type="button" className="sub" onClick={() => setEnabled(true)}>
          Check balance
        </button>
        <small>Shares your address with {chain.network.name} RPC</small>
      </span>
    )
  return <AmountBalance {...props} />
}
function AmountBalance({ chain, address, asset }: AmountProps) {
  const { result, failed, retry } = useBankBalance(chain, address)
  return (
    <span className="spendable" aria-live="polite">
      {result ? (
        <span>
          Available{" "}
          <bdi>
            {formatAmount(result.coins.get(asset.denom) ?? "0", asset.decimals)}{" "}
            {asset.symbol}
          </bdi>
        </span>
      ) : failed ? (
        "Balance unavailable"
      ) : (
        "Checking balance…"
      )}
      {(result || failed) && (
        <button
          type="button"
          className="sub"
          aria-label={failed ? "Retry balance" : "Refresh balance"}
          title={result ? "Before fees · Block " + result.height : failed}
          onClick={() => retry((n) => n + 1)}
        >
          <RefreshCw />
        </button>
      )}
    </span>
  )
}

function Amount({
  account,
  add,
  chain,
  address,
  session,
  loadingMenu,
  menuHost,
  local,
  send,
  activeLabels,
}: {
  send?: SendFromBank
  activeLabels?: RefObject<BankSelection | undefined>
  account: Account
  add: (denom: string) => void
  chain: Profile
  address: string
  session?: Session
  loadingMenu?: boolean
  menuHost: Session["host"]
  local: Token[]
}) {
  const [watch] = useState(() =>
    contactsFor(account).filter((c) => c.watch && c.slug === chain.slug),
  )
  const { result, failed, retry } = useBankBalance(chain, address, watch)
  const { network: n, slug } = chain
  // Other enabled bank rows must resolve their own host, even when the
  // active network is offline. Never reuse a directory from the other chain.
  const host = registryFor(slug).home
  const ownMenu = menuHost === host
  const [metadata, setMetadata] = useState<{
    session?: Session
    assets?: Directory | null
  }>()
  useEffect(() => {
    if (ownMenu && !session) return
    const task = new AbortController()
    async function readDirectory() {
      const source = ownMenu ? session! : await openRegistry(task.signal, host)
      const record = await source.directory(slug, n.id)
      return record ? bankDirectory(source, slug, task.signal) : null
    }
    readDirectory().then(
      (assets) => {
        if (!task.signal.aborted) setMetadata({ session, assets })
      },
      () => {
        if (!task.signal.aborted) setMetadata({ session })
      },
    )
    return () => task.abort()
  }, [slug, n.id, session, host, ownMenu])
  const data = metadata?.session === session ? metadata : undefined
  const assets = data?.assets ?? undefined
  // Freeze the same display metadata for the top button and the row shortcut.
  // Only fresh balances and built-in precision are used to construct a send.
  useLayoutEffect(() => {
    if (!activeLabels) return
    activeLabels.current = { slug, owner: account.address, local, assets }
    return () => {
      activeLabels.current = undefined
    }
  }, [activeLabels, slug, account.address, local, assets])
  function shortcut(denom: string) {
    if (!send || !result?.coins.has(denom) || result.coins.get(denom) === "0") return
    return () => send({ slug, owner: account.address, denom, local, assets })
  }
  const sendNative = shortcut(n.denom)
  const checking = ownMenu ? loadingMenu || (!!session && !data) : !data
  const native = bankMetadata(chain, n.denom, local, assets)!
  const [asset, selectAsset] = useState(n.denom)
  const denoms = new Set([n.denom])
  if (watch.length && result)
    for (const coins of result.holdings)
      for (const denom of coins.keys()) denoms.add(denom)
  const selected = denoms.has(asset) ? asset : n.denom
  const token = bankMetadata(chain, selected, local, assets)
  const total =
    result && watch.length
      ? breakdown(result.holdings, selected, token?.decimals ?? 0)
      : undefined
  const label = token?.symbol ?? "base units"
  return (
    <details className={watch.length ? "amount combined" : "amount"}>
      <summary>
        <span className="bankNetwork">
          <CoinLogo coin={token} />
          {n.name}
          {watch.length > 0 && " · " + (watch.length + 1) + " wallets"}
        </span>
        <strong>
          {failed
            ? "Unavailable"
            : total
              ? total.total + " " + label
              : result
                ? formatAmount(result.coins.get(n.denom) ?? "0", native.decimals) +
                  " " +
                  native.symbol
                : "Checking…"}
        </strong>
      </summary>
      {result && (
        <>
          {total && (
            <div className="portfolio">
              <label>
                Combined spendable balance
                <select value={selected} onChange={(e) => selectAsset(e.target.value)}>
                  {[...denoms].map((d) => (
                    <option key={d} value={d}>
                      {bankMetadata(chain, d, local, assets)?.symbol ?? "Base units"} ·{" "}
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <code>{selected}</code>
              {token && selected !== n.denom && (
                <small>
                  <bdi>{token.name}</bdi> · {token.source}
                </small>
              )}
              {total.rows.map(({ amount, share }, i) => {
                const owner = i === 0 ? { name: "This account", address } : watch[i - 1]
                return (
                  <div key={owner.address}>
                    <div className="row">
                      <bdi>
                        {owner.name}
                        {i > 0 && " · Read only"}
                      </bdi>
                      <b>{share}</b>
                    </div>
                    <small>
                      {amount} {label}
                    </small>
                    <code>{owner.address}</code>
                  </div>
                )
              })}
              <b>
                This account only ·{" "}
                {formatAmount(result.coins.get(n.denom) ?? "0", native.decimals)}{" "}
                {native.symbol}
              </b>
            </div>
          )}
          <div className="nativeActions">
            <small className="bankNative">
              <bdi>{native.name}</bdi> · {native.source}
            </small>
            <CoinActions
              coin={native}
              denom={n.denom}
              network={n.name}
              send={sendNative}
            />
          </div>
          {[...result.coins].map(
            ([denom, amount]) =>
              denom !== n.denom && (
                <BankCoin
                  add={() => add(denom)}
                  checking={checking}
                  send={shortcut(denom)}
                  network={n.name}
                  key={denom}
                  coin={bankMetadata(chain, denom, local, assets)}
                  denom={denom}
                  amount={amount}
                />
              ),
          )}
          {data?.assets !== null && !assets && (
            <small>
              {checking
                ? "Checking token names…"
                : "Registry unavailable. Using saved and built-in labels."}
            </small>
          )}
          <small className="bankHeight">
            {n.id} · Block {result.height}
          </small>
        </>
      )}
      {failed && (
        <>
          <small>
            {n.id} · {balanceEndpoint(slug)}
          </small>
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
  ["name", "Network name", "Juno"],
  ["id", "Chain ID", "juno-1"],
  ["slug", "Cosmos Directory name", "juno"],
  ["prefix", "Bech32 account prefix", "juno"],
  ["coin", "BIP44 coin type", "118"],
  ["denom", "Base denomination", "ujuno"],
  ["symbol", "Display symbol", "JUNO"],
  ["decimals", "Decimals", "6"],
] as const

export function Balances({
  send,
  activeLabels,
  companion,
  focus,
  setFocus,
  account,
  session,
  loadingMenu,
  refreshMenu,
  editing = false,
  manage,
}: {
  focus: string
  setFocus: (slug: string) => void
  companion?: Account
  account: Account
  session?: Session
  loadingMenu?: boolean
  refreshMenu?: () => void
  send?: SendFromBank
  activeLabels?: RefObject<BankSelection | undefined>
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
    Promise.all([
      tokens(account.address),
      companion ? tokens(companion.address) : Promise.resolve([]),
    ])
      .then((lists) => lists.flat())
      .then(
        (rows) => {
          if (active)
            setLocal(
              rows.filter(
                (t) =>
                  (t.account === account.address || t.account === companion?.address) &&
                  typeof t.name === "string" &&
                  t.name.length <= 64 &&
                  !/[\p{Cc}\p{Cf}]/u.test(t.name) &&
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
  }, [account.address, companion, editing, refresh])
  // The one-time Send button is available even with balance reads disabled.
  useLayoutEffect(() => {
    if (!activeLabels || prefs?.enabled.includes(focus)) return
    activeLabels.current = {
      slug: focus,
      owner: account.address,
      local: local.filter((t) => t.account === account.address),
    }
    return () => {
      activeLabels.current = undefined
    }
  }, [activeLabels, prefs, focus, account.address, local])
  const [adding, setAdding] = useState<{
    chain: string
    denom: string
    account: string
  }>()
  const [preset, choose] = useState<ChainFields | null>()
  const [edit, setEdit] = useState<number>()
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === store ||
        e.key === contactsKey(account) ||
        (companion && e.key === contactsKey(companion))
      ) {
        setPrefs(read())
        setEdit(undefined)
        setRefresh((n) => n + 1)
      }
    }
    window.addEventListener("storage", sync)
    return () => window.removeEventListener("storage", sync)
  }, [account, companion])
  function save(next: Preferences) {
    try {
      localStorage.setItem(store, JSON.stringify(checked(next)))
      setPrefs(next)
      if (![...defaults, ...next.custom].some((c) => c.slug === focus))
        setFocus("pledge-2")
      setEdit(undefined)
      setError("")
      return true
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
  const shown = all
    .filter((c) => c.slug === focus || enabled.includes(c.slug) || c.network.custom)
    .sort((a, b) => Number(b.slug === focus) - Number(a.slug === focus))
  const alert = error && <p role="alert">{error}</p>
  function owner(c: Profile) {
    return !balanceAddress(account, c) && companion && balanceAddress(companion, c)
      ? companion
      : account
  }
  const signer =
    adding?.account === account.address
      ? account
      : adding?.account === companion?.address
        ? companion
        : undefined
  const addingHere = signer ? adding : undefined
  if (!editing)
    return (
      <>
        {addingHere && (
          <LocalTokens
            signer={signer!}
            online={false}
            back={() => setAdding(undefined)}
            preset={{
              ...addingHere,
              onSave: (t) => {
                setLocal((prev) => [...prev, t])
                setAdding(undefined)
              },
            }}
          />
        )}
        <section className="balances" hidden={!!addingHere}>
          <div className="row">
            <h3>Spendable balances</h3>
            <button className="sub" onClick={manage}>
              <Settings2 />
              Manage chains
            </button>
          </div>
          {shown.map((c) => {
            const on = enabled.includes(c.slug)
            const wallet = owner(c)
            const address = balanceAddress(wallet, c)
            if (!on || !address)
              return (
                <div className="inactiveChain" key={c.slug}>
                  <b>{c.network.name}</b>
                  <small>
                    {!on
                      ? "Off · Enable in Manage chains"
                      : c.slug === "pledge-2"
                        ? "Select a Pledge account."
                        : "Select a secp256k1 account with coin type " +
                          c.network.coin +
                          "."}
                  </small>
                </div>
              )
            return (
              <Amount
                account={wallet}
                activeLabels={
                  c.slug === focus && wallet === account ? activeLabels : undefined
                }
                send={
                  wallet === account &&
                  sendSource(account, c.slug)?.signer.address === address
                    ? send
                    : undefined
                }
                key={c.slug + "-" + refresh + "-" + wallet.address}
                local={local.filter((t) => t.account === wallet.address)}
                chain={c}
                menuHost={registryFor(focus).home}
                session={
                  registryFor(focus).home === registryFor(c.slug).home
                    ? session
                    : undefined
                }
                loadingMenu={loadingMenu}
                address={address}
                add={(denom) =>
                  setAdding({ account: wallet.address, chain: c.network.id, denom })
                }
              />
            )
          })}
          {shown.some(
            (c) => enabled.includes(c.slug) && balanceAddress(owner(c), c),
          ) && (
            <button
              className="sub"
              onClick={() => {
                refreshMenu?.()
                setRefresh((n) => n + 1)
              }}
            >
              <RefreshCw /> Refresh balances
            </button>
          )}
        </section>
      </>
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
    const active = enabled.filter((s) => s !== prior?.slug)
    if ((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "enable")
      active.push(item.slug)
    if (save({ custom: next, enabled: active })) setFocus(item.slug)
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
            if (edit !== undefined && !prior && preset !== undefined) choose(undefined)
            else if (edit !== undefined) setEdit(undefined)
            else manage()
          }}
        >
          <ChevronLeft />
          Back
        </button>
      </div>
      {edit !== undefined && !prior && preset === undefined ? (
        <ChainPicker saved={custom} choose={choose} />
      ) : edit !== undefined ? (
        <form onSubmit={submit}>
          <small>
            Non-EVM Cosmos chains only. Reads use https://rpc.cosmos.directory/ followed
            by the directory name. Enabling shares your IP and compatible accounts’
            public addresses with the RPC.
          </small>
          {fields.map(([key, label, example]) => {
            const numeric = key === "coin" || key === "decimals"
            return (
              <label key={key}>
                {label}
                <input
                  name={key}
                  placeholder={example}
                  defaultValue={prior?.[key] ?? preset?.[key]}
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
          <button value="enable">Save and enable</button>
          <button className="secondary" value="off">
            Save only
          </button>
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
              address = balanceAddress(owner(c), c)
            return (
              <div className="chainRow" key={c.slug}>
                <label>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => {
                      const saved = save({
                        custom,
                        enabled: on
                          ? enabled.filter((s) => s !== c.slug)
                          : [...enabled, c.slug],
                      })
                      if (saved && !on && c.network.coin === 118) setFocus(c.slug)
                    }}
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
          <button
            className="secondary"
            onClick={() => {
              choose(undefined)
              setEdit(custom.length)
            }}
          >
            Add chain
          </button>
          <button onClick={manage}>Done</button>
        </>
      )}
    </section>
  )
}
