import { SpendableAmount } from "./BalancePanel"
import { useEffect, useRef, useState } from "react"
import { ChevronLeft, BookUser, RefreshCw } from "lucide-react"
import { type Account } from "./account.ts"
import {
  originAssets,
  contacts,
  saveContact,
  recipient,
  targets,
  sources,
  isSource,
  coinsFor,
  type Coin,
  type Contact,
  type Destination,
} from "./bridgeNetworks.ts"
import {
  bridgeQuote,
  bridgePlan,
  bridgeSigner,
  reviewBridge,
  bridgeStatus,
  BridgeError,
  type BridgeReview,
  type BridgeQuote,
} from "./skip.ts"
import { SwapError } from "./astroport.ts"
import { formatAmount } from "./balances.ts"
import { useReviewReady } from "./reviewDecision.ts"

function Network({ d, choose }: { d: Destination; choose: (d: Destination) => void }) {
  const destinations = Object.values(targets).find((list) => list.includes(d))!
  return (
    <label>
      Destination network
      <select
        value={d.id}
        onChange={(e) => choose(destinations.find((v) => v.id === e.target.value)!)}
      >
        {["Ethereum & Base", "Solana", "Cosmos"].map((group) => (
          <optgroup key={group} label={group}>
            {destinations
              .filter(
                (n) =>
                  (n.prefix === "0x"
                    ? "Ethereum & Base"
                    : n.prefix === "solana"
                      ? "Solana"
                      : "Cosmos") === group,
              )
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} · {n.symbol}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </label>
  )
}
function Contacts({
  d,
  initial,
  choose,
  back,
}: {
  d: Destination
  initial: string
  choose: (d: Destination, a: string) => void
  back: () => void
}) {
  const destinations = Object.values(targets).find((list) => list.includes(d))!
  const [rows, setRows] = useState(() => {
    try {
      return contacts()
    } catch {
      return null
    }
  })
  const [editing, edit] = useState<Contact | null>()
  const [network, setNetwork] = useState(d)
  const [address, setAddress] = useState(initial)
  const [name, setName] = useState("")
  const [error, setError] = useState("")
  function start(c?: Contact) {
    edit(c ?? null)
    setName(c?.name ?? "")
    setAddress(c?.address ?? initial)
    setNetwork(destinations.find((n) => n.id === c?.chain) ?? d)
    setError("")
  }
  function save(remove = false) {
    try {
      if (remove && !confirm("Remove this contact from this browser?")) return
      const next = saveContact(
        editing ?? undefined,
        remove ? undefined : { name, chain: network.id, address },
      )
      setRows(next)
      edit(undefined)
      setError("")
    } catch (e) {
      setError(
        e instanceof DOMException ? "Could not save contacts." : (e as Error).message,
      )
    }
  }
  return (
    <section className="swapPanel bridgePanel">
      <div className="row">
        <button
          className="sub"
          onClick={() => {
            if (editing === undefined) back()
            else edit(undefined)
            setError("")
          }}
        >
          <ChevronLeft />
          Back
        </button>
        <strong>
          {editing === undefined
            ? "Contacts"
            : editing
              ? "Edit contact"
              : "New contact"}
        </strong>
      </div>
      <section className="swapCard">
        <small>
          Contacts are stored unencrypted in this browser for all your wallets. They
          stay out of backups.
        </small>
        {editing === undefined ? (
          <>
            {rows
              ?.filter((c) => destinations.some((n) => n.id === c.chain))
              .map((c) => {
                const n = destinations.find((n) => n.id === c.chain)!
                return (
                  <div key={n.id + c.address} className="contact">
                    <button className="sub" onClick={() => choose(n, c.address)}>
                      <b>
                        {c.name} · {n.name}
                      </b>
                      <code>{c.address}</code>
                    </button>
                    <button
                      className="sub"
                      aria-label={"Edit " + c.name}
                      onClick={() => start(c)}
                    >
                      Edit
                    </button>
                  </div>
                )
              })}
            {!rows ? (
              <p role="alert">Contacts unavailable.</p>
            ) : (
              <button onClick={() => start()}>Add contact</button>
            )}
          </>
        ) : (
          <>
            <label>
              Contact name
              <input
                autoComplete="off"
                value={name}
                maxLength={48}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <Network
              d={network}
              choose={(n) => {
                setNetwork(n)
                setAddress("")
              }}
            />
            <label>
              {network.name} address
              <input
                autoComplete="off"
                spellCheck={false}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                maxLength={100}
              />
            </label>
            <button disabled={!name.trim() || !address.trim()} onClick={() => save()}>
              Save contact
            </button>
            {editing && (
              <button className="sub" onClick={() => save(true)}>
                Remove contact
              </button>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </section>
  )
}
const amount = (value: bigint) => formatAmount(String(value), 6)
function Terms({ q }: { q: BridgeQuote }) {
  const unit = q.d.domain !== undefined ? "USDC.n" : q.d.symbol
  const fee = q.affiliate
  return (
    <>
      <div className="swapTerms">
        <div>
          Send on {q.network.name}{" "}
          <b>
            {amount(q.amount)} {q.coin}
          </b>
        </div>
        <div>
          Est. on {q.d.name}{" "}
          <strong>
            {amount(q.out)} {q.d.symbol}
          </strong>
        </div>
        {q.swap && (
          <div>
            Swap minimum{" "}
            <b>
              {amount(q.minimum)} {unit}
            </b>
          </div>
        )}
        {fee && (
          <div>
            Affiliate fee · 0.50%{" "}
            <b>
              {amount(fee.pfcAmount + fee.skipAmount)} {unit}
            </b>
          </div>
        )}
        {q.relayFee > 0n && (
          <div>
            Est. bridge costs <b>{amount(q.gross - q.out)} USDC</b>
          </div>
        )}
        <div>
          {q.network.name} fee{" "}
          <b>
            {amount(q.fee)} {q.network.symbol}
          </b>
        </div>
      </div>
      {fee && (
        <small>
          The swap minimum includes 0.5% slippage and is net of the affiliate fee (PFC
          0.38%, Skip 0.12%).
        </small>
      )}
      <small>
        {q.ids.join(" → ")} · IBC {q.d.channel}
        {q.forward ? " → channel-750" : ""}
        {q.swap ? " · " + q.venue : ""}
        {q.relayFee > 0n ? " · CCTP" : ""}
      </small>
      {q.relayFee > 0n && (
        <small>
          Includes {amount(q.relayFee)} USDC for relay. Bridge fees reduce delivery
          after any swap minimum.
        </small>
      )}
      <details>
        <summary>Route and token details</summary>
        {fee && (
          <>
            <small>
              PFC · {amount(fee.pfcAmount)} {unit} on {fee.chain}
            </small>
            <code>{fee.pfc}</code>
            <small>
              Skip · {amount(fee.skipAmount)} {unit} on {fee.chain}
            </small>
            <code>{fee.skip}</code>
          </>
        )}
        <code>{q.origin}</code>
        {q.hops.map((h, i) => (
          <code key={i}>
            Pool {h.pool} → {h.denom_out}
          </code>
        ))}
        <code>Receive · {q.d.denom}</code>
      </details>
    </>
  )
}
export function BridgePanel({
  account,
  focus,
  switchChain,
  back,
}: {
  account: Account
  focus: string
  switchChain: (slug: string) => void
  back: () => void
}) {
  const source = isSource(focus) ? focus : "terra2"
  const network = sources[source]
  const [d, setD] = useState(targets[source][0])
  const [coin, setCoin] = useState<Coin>(network.symbol)
  const [input, setInput] = useState("")
  const [address, setAddress] = useState("")
  const [book, openBook] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState("")
  const [q, setQuote] = useState<BridgeQuote>()
  const [review, setReview] = useState<BridgeReview>()
  const [approved, approve] = useState(false)
  const [seconds, tick] = useState(0)
  const [receipt, setReceipt] = useState<{ hash: string; message: string }>()
  const ready = useReviewReady(review)
  const current = useRef<AbortController | null>(null)
  const restriction = !bridgeSigner(source, account)
  useEffect(() => () => current.current?.abort(), [])
  useEffect(() => {
    if (!q || receipt) return
    const timer = setInterval(
      () => tick(Math.max(0, Math.ceil(q.remaining() / 1000))),
      400,
    )
    return () => clearInterval(timer)
  }, [q, receipt])
  function clear() {
    current.current?.abort()
    setQuote(undefined)
    setReview(undefined)
    approve(false)
    setBusy("")
    setError("")
  }
  function destination(n: Destination, a = "") {
    clear()
    setD(n)
    setAddress(a)
    openBook(false)
    if (!coinsFor(source, n).includes(coin)) {
      setCoin(coinsFor(source, n)[0])
      setInput("")
    }
  }
  async function run(step: "quote" | "review" | "sign" | "status") {
    if (busy) return
    if (step === "quote") {
      clear()
      current.current = new AbortController()
    }
    const task = current.current
    if (!task) return
    const { signal } = task
    setBusy(
      {
        quote: "Getting route…",
        review: "Checking route…",
        sign: "Submitting…",
        status: "Checking…",
      }[step],
    )
    setError("")
    try {
      if (step === "quote") {
        const quote = await bridgeQuote(coin, d, input, signal, source)
        if (!signal.aborted) {
          tick(Math.ceil(quote.remaining() / 1000))
          setQuote(quote)
        }
      } else if (step === "review" && q) {
        try {
          recipient(d, address)
        } catch {
          throw new BridgeError("Enter a valid " + d.name + " wallet address.")
        }
        const r = await reviewBridge(q, account, address, signal)
        if (!signal.aborted) {
          setReview(r)
          window.scrollTo(0, 0)
        }
      } else if (step === "sign" && review && ready && approved && !receipt) {
        const { hash, result } = review.submit()
        setReceipt({ hash, message: "Submitting to Skip…" })
        const message = await result.catch(
          () => "Submission uncertain. Check the transaction hash before trying again.",
        )
        if (!signal.aborted) setReceipt({ hash, message })
      } else if (step === "status" && receipt) {
        const message = await bridgeStatus(receipt.hash, signal, source)
        if (!signal.aborted) setReceipt({ ...receipt, message })
      }
    } catch (e) {
      if (!signal.aborted)
        setError(
          e instanceof BridgeError || e instanceof SwapError
            ? e.message
            : step === "status"
              ? "Tracking unavailable. Check again later."
              : "Could not verify the route, balance or network. Refresh and try again.",
        )
    } finally {
      if (!signal.aborted) setBusy("")
    }
  }
  if (book)
    return (
      <Contacts
        d={d}
        initial={address}
        back={() => openBook(false)}
        choose={destination}
      />
    )
  return (
    <section className="swapPanel bridgePanel">
      <div className="row">
        <button className="sub" disabled={!!busy && !!receipt} onClick={back}>
          <ChevronLeft />
          Wallet
        </button>
        <strong>Bridge via Skip</strong>
      </div>
      <div className="swapCard">
        {!receipt && !review && (
          <label>
            From
            <select
              aria-label="From"
              value={isSource(focus) ? focus : ""}
              onChange={(e) => {
                clear()
                switchChain(e.target.value)
              }}
            >
              {!isSource(focus) && (
                <option disabled value="">
                  Select a mainnet
                </option>
              )}
              {Object.entries(sources).map(([slug, n]) => (
                <option key={slug} value={slug}>
                  {n.name} · {n.symbol}
                </option>
              ))}
            </select>
          </label>
        )}
        {receipt ? (
          <>
            <h2>Bridge status</h2>
            <p role="status">{receipt.message}</p>
            <small>{network.name} transaction hash</small>
            <code>{receipt.hash}</code>
            <button disabled={!!busy} onClick={() => run("status")}>
              <RefreshCw />
              {busy || "Check status"}
            </button>
            <small>
              Keep this hash. Confirmation on {network.name} alone does not confirm
              delivery.
            </small>
          </>
        ) : !isSource(focus) ? (
          <>
            <small>
              Skip is unavailable on the current network. Choose a source above. Mainnet
              transfers use real funds.
            </small>
            <button onClick={() => switchChain("terra2")}>
              Switch to Terra mainnet
            </button>
            <button className="sub" onClick={() => openBook(true)}>
              <BookUser />
              Contacts
            </button>
          </>
        ) : review && q ? (
          <>
            <h2>Review bridge</h2>
            <strong>
              {network.name} mainnet → {d.name}
            </strong>
            <Terms q={q} />
            <small>Sender · {network.id}</small>
            <code>{review.sender}</code>
            <small>
              Recipient · {d.name} · {d.id}
            </small>
            <code>{review.target}</code>
            {review.recovery && (
              <>
                <small>Recovery · Osmosis · your account</small>
                <code>{review.recovery}</code>
              </>
            )}
            <details>
              <summary>Transaction details</summary>
              <code>{review.contract}</code>
              <small>
                Account {String(review.number)} · Sequence {String(review.sequence)} ·
                Gas {String(review.gas)} · Timeout block {String(review.timeout)} · 10
                minute transfer timeout
              </small>
            </details>
            <p className="swapWarning">
              Real funds. The recipient must support this asset on {d.name}. Delivery
              can fail or require recovery on another chain. Fees can still apply.
            </p>
            <label className="swapConsent">
              <input
                type="checkbox"
                checked={approved}
                onChange={(e) => approve(e.target.checked)}
              />
              I verified the network, recipient, amount and fees.
            </label>
            <button
              disabled={!ready || !approved || !seconds || !!busy}
              onClick={() => run("sign")}
            >
              {busy ||
                (seconds ? "Sign and bridge · " + seconds + "s" : "Route expired")}
            </button>
            <button className="secondary" onClick={clear}>
              Edit bridge
            </button>
          </>
        ) : (
          <>
            <div className="row">
              <strong>{network.name} mainnet</strong>
              <button
                className="sub"
                onClick={() => {
                  clear()
                  openBook(true)
                }}
              >
                <BookUser />
                Contacts
              </button>
            </div>
            <div className="swapAsset">
              <div className="amountHeading">
                <label htmlFor="bridgePay">You send</label>
                <SpendableAmount
                  slug={source}
                  account={account}
                  asset={{
                    denom: originAssets[source][coin]!,
                    symbol: coin,
                    decimals: 6,
                  }}
                />
              </div>
              <div>
                <input
                  id="bridgePay"
                  autoComplete="off"
                  inputMode="decimal"
                  maxLength={40}
                  placeholder="0.00"
                  value={input}
                  onChange={(e) => {
                    clear()
                    setInput(e.target.value)
                  }}
                />
                <select
                  aria-label="Send token"
                  value={coin}
                  onChange={(e) => {
                    clear()
                    setCoin(e.target.value as Coin)
                    setInput("")
                  }}
                >
                  {coinsFor(source, d).map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </div>
            </div>
            <Network d={d} choose={destination} />
            <label>
              {d.name} recipient
              <input
                value={address}
                spellCheck={false}
                autoComplete="off"
                placeholder={
                  d.prefix === "0x"
                    ? "0x…"
                    : d.prefix === "solana"
                      ? "Solana wallet address"
                      : d.prefix + "1…"
                }
                maxLength={100}
                onChange={(e) => {
                  if (busy) clear()
                  setError("")
                  setAddress(e.target.value)
                }}
              />
            </label>
            {d.prefix === "0x" && (
              <small>
                Receive USDC on {d.name}. Use a 0x address that accepts USDC on this
                network.
              </small>
            )}
            {d.prefix === "solana" && (
              <small>
                Enter the wallet address. The bridge checks its USDC token account.
              </small>
            )}
            {q && <Terms q={q} />}
            {q && seconds > 0 ? (
              <>
                <small>
                  Quote valid for {seconds}s. Review shares{" "}
                  {q.forward
                    ? "the sender, recipient and your Osmosis recovery address"
                    : "the sender and recipient"}{" "}
                  with Skip and checks funds on {network.name}. Skip submits the
                  transaction only after signing.
                </small>
                {restriction ? (
                  <small>Choose a {network.name} secp256k1 account to sign.</small>
                ) : (
                  <button
                    disabled={!address.trim() || !!busy}
                    onClick={() => run("review")}
                  >
                    {busy || "Review bridge"}
                  </button>
                )}
              </>
            ) : (
              <>
                {!q && (
                  <small>
                    {bridgePlan(source, coin, d).swap
                      ? "Swap fee 0.50% · PFC 0.38% and Skip 0.12%. Network and bridge costs are separate."
                      : "No affiliate fee on this transfer."}
                  </small>
                )}
                <button disabled={!input || !!busy} onClick={() => run("quote")}>
                  {busy || (q ? "Refresh route" : "Get route")}
                </button>
                <small>
                  Skip Go receives the networks, tokens, amount and your IP for quotes.
                  No recipient is needed until review.
                </small>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  )
}
