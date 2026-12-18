import { contactsFor } from "./savedAddresses.ts"
import { SpendableAmount } from "./BalancePanel"
import { useReviewReady } from "./reviewDecision.ts"
import { useEffect, useRef, useState } from "react"
import { ArrowDownUp, ChevronLeft, RefreshCw } from "lucide-react"
import type { Account } from "./account.ts"
import {
  defaultPair,
  defaultTarget,
  isDeprecated,
  discover,
  routes,
  quoteSwap,
  router,
  units,
  unavailable,
  SwapError,
  type Asset,
  type Quote,
} from "./astroport.ts"
import { denoms } from "./bankAssets.ts"
import { formatAmount } from "./balances.ts"
import { chains, type Chain } from "./publicRegistry.ts"
import { RpcReadError } from "./registry-rpc.ts"

const amount = (n: bigint, t?: Asset) => formatAmount(String(n), t?.decimals ?? 6)
type Review = Awaited<ReturnType<Quote["review"]>>

function Terms({ q }: { q: Quote }) {
  const rate =
    (q.output * 10n ** BigInt(8 + q.from.decimals)) /
    (q.offer * 10n ** BigInt(q.to.decimals))
  return (
    <>
      <div className="swapTerms">
        <div>
          1 {q.from.symbol}{" "}
          <b>
            {rate === 0n ? "< 0.00000001" : "≈ " + formatAmount(String(rate), 8)}{" "}
            {q.to.symbol}
          </b>
        </div>
        <div>
          Route <b>{q.path.map((a) => a.symbol).join(" → ")}</b>
        </div>
        <div>
          Minimum received{" "}
          <strong>
            {amount(q.min, q.to)} {q.to.symbol}
          </strong>
        </div>
        <div>
          Network fee <b>{amount(q.fee)} LUNA</b>
        </div>
      </div>
      <details>
        <summary>Contract and token details</summary>
        <small>Astroport Router 2.0</small>
        <code>{router}</code>
        {q.path.map((asset) => (
          <div key={asset.denom}>
            <small>{asset.symbol}</small>
            <code>{asset.denom}</code>
          </div>
        ))}
        <small>
          Block {String(q.height)} · Gas limit {String(q.gas)}
        </small>
      </details>
    </>
  )
}
export function SwapPanel({
  account,
  back,
  chain,
  setChain,
  setReviewing,
}: {
  account: Account
  back: () => void
  chain: Chain
  setChain: (c: Chain) => void
  setReviewing: (active: boolean) => void
}) {
  const [market, setMarket] = useState<Awaited<ReturnType<typeof discover>>>()
  const [reload, refresh] = useState(0)
  const requested = useRef(0)
  const [count, setCount] = useState(0)
  const [failed, setFailed] = useState(false)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  useEffect(() => {
    const task = new AbortController()
    setMarket(undefined)
    setFailed(false)
    setCount(0)
    const force = reload !== requested.current
    requested.current = reload
    discover(chain, task.signal, force, setCount).then(
      (m) => {
        if (task.signal.aborted) return
        // A refresh can retire a previously selected pool.
        if (
          !m.assets.has(from) ||
          !routes(m, from).has(to) ||
          isDeprecated(m, from, to)
        ) {
          const [source, target] = defaultPair(m)
          setInput("")
          setFrom(source)
          setTo(target)
        }
        setMarket(m)
      },
      () => {
        if (!task.signal.aborted) setFailed(true)
      },
    )
    return () => task.abort()
  }, [chain, reload])
  const [input, setInput] = useState("")
  const [bps, setBps] = useState(50)
  const [q, setQuote] = useState<Quote>()
  const [contacts] = useState(() => contactsFor(account))
  const destinations = contacts.filter((c) => c.slug === chain && c.receive)
  const [recipient, setRecipient] = useState(account.address)
  const [review, setReview] = useState<Review>()
  const ready = useReviewReady(review)
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [seconds, setSeconds] = useState(0)
  const [receipt, setReceipt] = useState<{ hash: string; message: string }>()
  const [approved, setApproved] = useState(false)
  const current = useRef<AbortController | null>(null)
  const pendingQuote = useRef<number | undefined>(undefined)
  function cancelQuote() {
    window.clearTimeout(pendingQuote.current)
    current.current?.abort()
  }
  useEffect(() => cancelQuote, [])
  useEffect(() => {
    if (!q) return
    const tick = () => setSeconds(Math.max(0, Math.ceil(q.remaining() / 1000)))
    tick()
    const timer = setInterval(tick, 500)
    return () => clearInterval(timer)
  }, [q])
  function reset() {
    cancelQuote()
    setReviewing(false)
    setQuote(undefined)
    setReview(undefined)
    setApproved(false)
    setError("")
    setBusy("")
  }
  function editAmount(value: string) {
    reset()
    setInput(value)
    const asset = market?.assets.get(from)
    if (!asset || !to || !value) return
    try {
      units(value, asset.decimals)
    } catch {
      // Incomplete input stays local. Get quote still explains invalid amounts.
      return
    }
    pendingQuote.current = window.setTimeout(() => load(value), 500)
  }
  async function load(value: string) {
    if (!market || market.chain !== chain) return
    reset()
    const task = new AbortController()
    current.current = task
    setBusy("Getting quote…")
    try {
      const result = await quoteSwap(market, from, to, value, bps, task.signal)
      if (!task.signal.aborted) {
        setSeconds(Math.ceil(result.remaining() / 1000))
        setQuote(result)
      }
    } catch (e) {
      if (!task.signal.aborted)
        setError(
          e instanceof SwapError || e instanceof RpcReadError
            ? e.message
            : "Could not verify this Astroport quote. Try again shortly.",
        )
    } finally {
      if (!task.signal.aborted) setBusy("")
    }
  }
  async function inspect(quote: Quote) {
    const task = current.current
    if (!task || task.signal.aborted) return
    setReviewing(true)
    setError("")
    setBusy("Checking funds…")
    try {
      const prepared = await quote.review(account, recipient)
      if (!task.signal.aborted) {
        setReview(prepared)
        window.scrollTo(0, 0)
      }
    } catch (e) {
      if (!task.signal.aborted) {
        setReviewing(false)
        setError(
          e instanceof SwapError
            ? e.message
            : "Could not confirm the account and funds. Refresh the quote and retry.",
        )
      }
    } finally {
      if (!task.signal.aborted) setBusy("")
    }
  }
  async function submit() {
    if (!ready || !review || !approved || busy || receipt) return
    setBusy("Submitting…")
    try {
      const { hash, confirmation } = review.submit()
      setReceipt({ hash, message: "Waiting for confirmation…" })
      const message = await confirmation.catch(
        () =>
          "Confirmation unavailable. Check this hash on the selected network before retrying.",
      )
      setReceipt({ hash, message })
    } catch (e) {
      reset()
      setError(
        e instanceof SwapError ? e.message : "Signing unavailable. Start a new quote.",
      )
    } finally {
      setBusy("")
    }
  }
  function reverse() {
    reset()
    setFrom(to)
    setTo(from)
    setInput("")
  }
  const network = chains[chain]
  const restriction = unavailable(chain, account)
  const assets = market?.chain === chain ? [...market.assets.values()] : []
  const targets = market ? routes(market, from) : new Map()
  const label = (a: Asset) =>
    assets.some((b) => b.symbol === a.symbol && b.denom !== a.denom)
      ? a.symbol + " · " + a.denom
      : a.symbol
  const option = (a: Asset) => (
    <option key={a.denom} value={a.denom}>
      {label(a)}
    </option>
  )
  const outputs = assets.filter((a) => targets.has(a.denom))
  const deprecated = outputs.filter((a) => isDeprecated(market!, from, a.denom))
  const featured = (market?.featured ?? []).flatMap(([a, b]) =>
    a === from ? [b] : b === from ? [a] : [],
  )
  const others = outputs.filter(
    (a) => !deprecated.includes(a) && !featured.includes(a.denom),
  )
  const warnings = market && (
    <>
      {isDeprecated(market, from, to) && (
        <p role="status" className="swapWarning">
          {from === denoms["USDC.n"] || to === denoms["USDC.n"]
            ? "USDC.n is deprecated."
            : "This pool is deprecated."}{" "}
          Check the exchange rate and minimum received before continuing.
        </p>
      )}
      {targets.get(to)?.includes(denoms.WBTC) && (
        <p role="status" className="swapWarning">
          Axelar WBTC liquidity can be thin. Check the rate for your trade size.
        </p>
      )}
    </>
  )
  const time = q && (
    <small>{seconds ? "Quote expires in " + seconds + "s" : "Quote expired"}</small>
  )
  return (
    <section className="swapPanel" aria-label="Astroport swap">
      <div className="row">
        <button className="sub" disabled={!!receipt && !!busy} onClick={back}>
          <ChevronLeft />
          Wallet
        </button>
        <strong>
          Astroport <span>2.0</span>
        </strong>
      </div>
      {receipt ? (
        <div className="swapCard">
          <h2>{network.name} swap</h2>
          <p role="status">{receipt.message}</p>
          {review && review.recipient !== review.address && (
            <>
              <small>Output destination</small>
              <code>{review.recipient}</code>
            </>
          )}
          <small>Transaction hash · {network.id}</small>
          <code>{receipt.hash}</code>
          <button disabled={!!busy} onClick={back}>
            Done
          </button>
        </div>
      ) : review && q ? (
        <div className="swapCard">
          <h2>Review swap</h2>
          <strong>
            {network.name} · {network.id}
          </strong>
          <div className="swapTerms">
            <div>
              Pay{" "}
              <b>
                {amount(q.offer, q.from)} {q.from.symbol}
              </b>
            </div>
            <div>
              Estimated return{" "}
              <b>
                {amount(q.output, q.to)} {q.to.symbol}
              </b>
            </div>
            <div>
              Max slippage <b>{q.bps / 100}%</b>
            </div>
          </div>
          {warnings}
          <Terms q={q} />
          <small>
            {review.address === review.recipient ? "Sender and recipient" : "Sender"}
          </small>
          <code>{review.address}</code>
          {review.address !== review.recipient && (
            <>
              <strong>
                Send all output to{" "}
                <bdi>
                  {destinations.find((c) => c.address === review.recipient)?.name}
                </bdi>
              </strong>
              <code>{review.recipient}</code>
              <small>
                Verify this address on the receiving wallet. The router sends the output
                here in the same transaction.
              </small>
            </>
          )}
          <small>
            Account {String(review.accountNumber)} · Sequence {String(review.sequence)}{" "}
            · Timeout block {String(q.timeoutHeight)}
          </small>
          <p className="swapWarning">
            {chain === "terra2"
              ? "Terra mainnet uses real funds."
              : "Test funds only. Other rehearsals share this chain ID and may accept this signature."}{" "}
            A failed swap can still cost the fee.
          </p>
          <label className="swapConsent">
            <input
              type="checkbox"
              checked={approved}
              onChange={(e) => setApproved(e.target.checked)}
            />
            {review.address === review.recipient
              ? "I checked the network and minimum received."
              : "I checked the full destination address, network and minimum received."}
          </label>
          {time}
          <button
            disabled={!ready || !approved || !!busy || seconds <= 0}
            onClick={submit}
          >
            Sign and swap on {network.name}
          </button>
          <button className="secondary" onClick={reset}>
            Edit swap
          </button>
        </div>
      ) : (
        <>
          <div className="tabs" role="group" aria-label="Swap network">
            {(["pledge-2", "terra2"] as const).map((c) => (
              <button
                key={c}
                aria-pressed={chain === c}
                onClick={() => {
                  reset()
                  setRecipient(account.address)
                  setChain(c)
                }}
              >
                {chains[c].name}
              </button>
            ))}
          </div>
          <small className="swapNetwork">
            {network.id} ·{" "}
            {chain === "terra2" ? "Mainnet · real funds" : "Rehearsal · test funds"}
          </small>
          {!assets.length ? (
            <div className="swapCard">
              {failed ? (
                <>
                  <p role="alert">Could not load Astroport pools on {network.name}.</p>
                  <button onClick={() => refresh((n) => n + 1)}>Try again</button>
                </>
              ) : (
                <p role="status">
                  Loading Astroport pools on {network.name}…
                  {count > 0 && <small>{count} pools checked</small>}
                </p>
              )}
            </div>
          ) : (
            <div className="swapCard">
              {!market?.hasRegistry && (
                <small>
                  Token registry unavailable. Showing pools with built-in labels only.
                </small>
              )}
              {!!market?.featured.length && (
                <div className="featuredPools" role="group" aria-label="Featured pools">
                  <small>Featured pools</small>
                  {market.featured.map(([a, b]) => (
                    <button
                      key={a + "|" + b}
                      aria-pressed={from === a && to === b}
                      onClick={() => {
                        if (from === a && to === b) return
                        reset()
                        if (from !== a) setInput("")
                        setFrom(a)
                        setTo(b)
                      }}
                    >
                      {label(market.assets.get(a)!)} / {label(market.assets.get(b)!)}
                    </button>
                  ))}
                </div>
              )}
              <div className="swapPair">
                <div className="swapAsset">
                  <div className="amountHeading">
                    <label htmlFor="pay">You pay</label>
                    <SpendableAmount
                      slug={chain}
                      account={account}
                      asset={market!.assets.get(from)!}
                    />
                  </div>
                  <div>
                    <input
                      id="pay"
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={70}
                      value={input}
                      placeholder="0.00"
                      onChange={(e) => editAmount(e.target.value)}
                    />
                    <select
                      aria-label="Pay token"
                      value={from}
                      onChange={(e) => {
                        const next = e.target.value
                        reset()
                        setFrom(next)
                        if (
                          !routes(market!, next).has(to) ||
                          isDeprecated(market!, next, to)
                        )
                          setTo(defaultTarget(market!, next))
                        setInput("")
                      }}
                    >
                      {assets.filter((a) => a.denom !== denoms["USDC.n"]).map(option)}
                      {market!.assets.has(denoms["USDC.n"]) && (
                        <optgroup label="Deprecated">
                          {option(market!.assets.get(denoms["USDC.n"])!)}
                        </optgroup>
                      )}
                    </select>
                  </div>
                </div>
                <button
                  className="reverseSwap"
                  aria-label="Reverse tokens"
                  disabled={!to}
                  onClick={reverse}
                >
                  <ArrowDownUp />
                </button>
                <div className="swapAsset">
                  <label htmlFor="receive">Estimated return</label>
                  <div>
                    <output id="receive">{q ? amount(q.output, q.to) : "—"}</output>
                    <select
                      aria-label="Receive token"
                      value={to}
                      onChange={(e) => {
                        const next = e.target.value
                        if (next === from) reverse()
                        else {
                          reset()
                          setTo(next)
                        }
                      }}
                    >
                      {!to && (
                        <option disabled value="">
                          Choose
                        </option>
                      )}
                      {!!featured.length && (
                        <optgroup label="Featured">
                          {featured.map((id) => option(market!.assets.get(id)!))}
                        </optgroup>
                      )}
                      {!!others.length && (
                        <optgroup label="Other pools">{others.map(option)}</optgroup>
                      )}
                      {!!deprecated.length && (
                        <optgroup label="Deprecated">{deprecated.map(option)}</optgroup>
                      )}
                    </select>
                  </div>
                </div>
              </div>
              {warnings}
              <label className="row">
                Max slippage
                <select
                  value={bps}
                  onChange={(e) => {
                    reset()
                    setBps(Number(e.target.value))
                  }}
                >
                  {[10, 50, 100].map((v) => (
                    <option key={v} value={v}>
                      {v / 100}%
                    </option>
                  ))}
                </select>
              </label>
              {!!destinations.length && (
                <>
                  <label className="swapRecipient">
                    Send swap output to
                    <select
                      disabled={!!busy}
                      value={recipient}
                      onChange={(e) => setRecipient(e.target.value)}
                    >
                      <option value={account.address}>This account</option>
                      {destinations.map((c) => (
                        <option key={c.address} value={c.address}>
                          {c.name} · …{c.address.slice(-8)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <code>{recipient}</code>
                </>
              )}
              {q && (
                <>
                  <Terms q={q} />
                  <div className="row">
                    {time}
                    <button
                      className="sub"
                      onClick={() => load(input)}
                      disabled={!!busy}
                    >
                      <RefreshCw />
                      Refresh quote
                    </button>
                  </div>
                </>
              )}
              {error && <p role="alert">{error}</p>}
              {restriction && <small>{restriction}</small>}
              {q && seconds > 0 && !restriction ? (
                <>
                  <small>
                    Check the minimum against an independent price. Review shares your
                    address with the network RPC.
                  </small>
                  <button disabled={!!busy} onClick={() => inspect(q)}>
                    {busy || "Review swap"}
                  </button>
                </>
              ) : (
                (!q || seconds <= 0) && (
                  <>
                    <button
                      disabled={!input || !to || !!busy}
                      onClick={() => load(input)}
                    >
                      {busy || "Get quote"}
                    </button>
                    <small>
                      After a 0.5s pause, the wallet sends the pair and amount to the{" "}
                      {network.name} RPC for a quote. Quotes omit your address.
                    </small>
                  </>
                )
              )}
              <div className="row">
                <small>
                  {assets.length} tokens · Pools updated{" "}
                  {market && new Date(market.updated).toLocaleDateString()}
                  <br />
                  Refreshes weekly · Block {String(market?.height)}
                </small>
                <button
                  className="sub"
                  aria-label="Refresh pools"
                  disabled={!!busy}
                  onClick={() => {
                    reset()
                    setInput("")
                    refresh((n) => n + 1)
                  }}
                >
                  <RefreshCw /> Refresh pools
                </button>
              </div>
              {market && "refreshFailed" in market && (
                <small role="status">Refresh failed. Using the last saved pools.</small>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
