import { useReviewReady } from "./reviewDecision.ts"
import { useEffect, useRef, useState } from "react"
import { ArrowDownUp, ChevronLeft, RefreshCw } from "lucide-react"
import type { Account } from "./account.ts"
import {
  denoms,
  quoteSwap,
  router,
  unavailable,
  SwapError,
  type Asset,
  type Quote,
} from "./astroport.ts"
import { formatAmount } from "./balances.ts"
import { chains, type Chain } from "./publicRegistry.ts"

const amount = (n: bigint) => formatAmount(String(n), 6)
type Review = Awaited<ReturnType<Quote["review"]>>

function Terms({ q }: { q: Quote }) {
  const rate = (q.output * 100000000n) / q.offer
  return (
    <>
      <div className="swapTerms">
        <div>
          1 {q.from}{" "}
          <b>
            {rate === 0n ? "< 0.00000001" : "≈ " + formatAmount(String(rate), 8)} {q.to}
          </b>
        </div>
        <div>
          Route <b>{q.path.join(" → ")}</b>
        </div>
        <div>
          Minimum received{" "}
          <strong>
            {amount(q.min)} {q.to}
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
          <div key={asset}>
            <small>{asset}</small>
            <code>{denoms[asset]}</code>
          </div>
        ))}
        <small>
          Block {String(q.height)} · Gas limit {String(q.gas)}
        </small>
      </details>
    </>
  )
}
export function SwapPanel({ account, back }: { account: Account; back: () => void }) {
  const [chain, setChain] = useState<Chain>("pledge-2")
  const [from, setFrom] = useState<Asset>("LUNA")
  const [to, setTo] = useState<Asset>("USDC.n")
  const [input, setInput] = useState("")
  const [bps, setBps] = useState(50)
  const [q, setQuote] = useState<Quote>()
  const [review, setReview] = useState<Review>()
  const ready = useReviewReady(review)
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [seconds, setSeconds] = useState(0)
  const [receipt, setReceipt] = useState<{ hash: string; message: string }>()
  const [approved, setApproved] = useState(false)
  const current = useRef<AbortController | null>(null)
  useEffect(() => () => current.current?.abort(), [])
  useEffect(() => {
    if (!q) return
    const tick = () => setSeconds(Math.max(0, Math.ceil(q.remaining() / 1000)))
    tick()
    const timer = setInterval(tick, 500)
    return () => clearInterval(timer)
  }, [q])
  function reset() {
    current.current?.abort()
    setQuote(undefined)
    setReview(undefined)
    setApproved(false)
    setError("")
    setBusy("")
  }
  async function load() {
    reset()
    const task = new AbortController()
    current.current = task
    setBusy("Getting quote…")
    try {
      const result = await quoteSwap(chain, from, to, input, bps, task.signal)
      if (!task.signal.aborted) {
        setSeconds(Math.ceil(result.remaining() / 1000))
        setQuote(result)
      }
    } catch (e) {
      if (!task.signal.aborted)
        setError(
          e instanceof SwapError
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
    setError("")
    setBusy("Checking funds…")
    try {
      const prepared = await quote.review(account)
      if (!task.signal.aborted) {
        setReview(prepared)
        window.scrollTo(0, 0)
      }
    } catch (e) {
      if (!task.signal.aborted)
        setError(
          e instanceof SwapError
            ? e.message
            : "Could not confirm the account and funds. Refresh the quote and retry.",
        )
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
    } catch {
      reset()
      setError("Signing unavailable. Start a new quote.")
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
  const options = Object.keys(denoms).map((symbol) => (
    <option key={symbol}>{symbol}</option>
  ))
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
                {amount(q.offer)} {q.from}
              </b>
            </div>
            <div>
              Estimated return{" "}
              <b>
                {amount(q.output)} {q.to}
              </b>
            </div>
            <div>
              Max slippage <b>{q.bps / 100}%</b>
            </div>
          </div>
          <Terms q={q} />
          <small>Sender and recipient</small>
          <code>{review.address}</code>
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
            I checked the network and minimum received.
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
          <div className="swapCard">
            <div className="swapPair">
              <div className="swapAsset">
                <label htmlFor="pay">You pay</label>
                <div>
                  <input
                    id="pay"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={40}
                    value={input}
                    placeholder="0.00"
                    onChange={(e) => {
                      reset()
                      setInput(e.target.value)
                    }}
                  />
                  <select
                    aria-label="Pay token"
                    value={from}
                    onChange={(e) => {
                      const next = e.target.value as Asset
                      reset()
                      setFrom(next)
                      if (next === to) setTo(from)
                      setInput("")
                    }}
                  >
                    {options}
                  </select>
                </div>
              </div>
              <button
                className="reverseSwap"
                aria-label="Reverse tokens"
                onClick={reverse}
              >
                <ArrowDownUp />
              </button>
              <div className="swapAsset">
                <label htmlFor="receive">Estimated return</label>
                <div>
                  <output id="receive">{q ? amount(q.output) : "—"}</output>
                  <select
                    aria-label="Receive token"
                    value={to}
                    onChange={(e) => {
                      const next = e.target.value as Asset
                      if (next === from) reverse()
                      else {
                        reset()
                        setTo(next)
                      }
                    }}
                  >
                    {options}
                  </select>
                </div>
              </div>
            </div>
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
            {q && (
              <>
                <Terms q={q} />
                <div className="row">
                  {time}
                  <button className="sub" onClick={load} disabled={!!busy}>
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
                  <button disabled={!input || !!busy} onClick={load}>
                    {busy || "Get quote"}
                  </button>
                  <small>
                    Quotes send the token pair and amount to the {network.name} RPC. No
                    account address is needed.
                  </small>
                </>
              )
            )}
          </div>
        </>
      )}
    </section>
  )
}
