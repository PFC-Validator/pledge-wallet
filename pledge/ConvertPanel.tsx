import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { ChevronLeft, RefreshCw } from "lucide-react"
import type { Account } from "./account.ts"
import {
  convertAmount,
  convertFee,
  convertPosition,
  lstNames,
  prepareConvert,
  type Holdings,
  type Lst,
} from "./convert.ts"
import { converter, lsts } from "./converter-pin.ts"
import { decimal } from "./portfolio/model.ts"
import { SignerRows } from "./ReviewRows.tsx"
import { useReviewReady } from "./reviewDecision.ts"
import { registry } from "./registry-pin.ts"
import { SendError } from "./send.ts"

type Review = Awaited<ReturnType<typeof prepareConvert>>

function Terms({ review, account }: { review: Review; account: Account }) {
  const { lst, amount, quote, fee } = review
  // Round down so the wallet never overstates what the sale returns.
  const percent = Number((quote.quoted * 10000n) / quote.value) / 100
  return (
    <>
      <strong className="sendTotal">
        Convert {decimal(amount)} {lst}
      </strong>
      <dl>
        <div>
          <dt>Estimated receipt</dt>
          <dd>{decimal(quote.estimate)} xLUNA</dd>
        </div>
        <div>
          <dt>Minimum receipt</dt>
          <dd>{decimal(quote.minimum)} xLUNA</dd>
        </div>
        <div>
          <dt>Sale on Astroport</dt>
          <dd>{decimal(quote.quoted)} LUNA</dd>
        </div>
        <div>
          <dt>Compared with redemption</dt>
          <dd>{percent.toFixed(2)}%</dd>
        </div>
        <div>
          <dt>Converter fee (0.5% of input)</dt>
          <dd>
            {decimal(quote.inputFee)} {lst}
          </dd>
        </div>
        <div>
          <dt>Converter fee (0.5% of sale)</dt>
          <dd>{decimal(quote.lunaFee)} LUNA</dd>
        </div>
        <div>
          <dt>Network fee</dt>
          <dd>{decimal(fee)} LUNA</dd>
        </div>
        <SignerRows signer={account} />
      </dl>
      <small>Only the signer can receive the xLUNA from this transaction.</small>
      <details>
        <summary>Transaction details</summary>
        <dl>
          <div>
            <dt>Chain ID</dt>
            <dd>{registry.id}</dd>
          </div>
          <div>
            <dt>Token contract</dt>
            <dd>
              <code>{lsts[lst]}</code>
            </dd>
          </div>
          <div>
            <dt>Converter contract</dt>
            <dd>
              <code>{converter.address}</code>
            </dd>
          </div>
          <div>
            <dt>Terms version</dt>
            <dd>{quote.terms}</dd>
          </div>
          <div>
            <dt>Account number</dt>
            <dd>{String(review.number)}</dd>
          </div>
          <div>
            <dt>Sequence</dt>
            <dd>{String(review.sequence)}</dd>
          </div>
          <div>
            <dt>Gas limit</dt>
            <dd>{String(review.gas)}</dd>
          </div>
          <div>
            <dt>Timeout block</dt>
            <dd>{String(review.timeout)}</dd>
          </div>
        </dl>
      </details>
      <p className="swapWarning">
        This sells your {lst} and cannot be undone. Redeeming with its issuer may return
        more LUNA after unbonding.
      </p>
      <small>
        Other rehearsal networks share this chain ID and may accept this signature.
      </small>
    </>
  )
}

export function ConvertPanel({
  account,
  back,
}: {
  account: Account
  back: () => void
}) {
  const [lst, setLst] = useState<Lst>("ampLUNA")
  const [value, setValue] = useState("")
  const [holdings, setHoldings] = useState<Holdings>()
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [review, setReview] = useState<Review>()
  const [approved, approve] = useState(false)
  const [receipt, setReceipt] = useState<{ hash: string; message: string }>()
  const [, tick] = useState(0)
  const task = useRef<AbortController | undefined>(undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  const ready = useReviewReady(review)
  const seconds = review ? Math.max(0, Math.ceil(review.remaining() / 1000)) : 0
  let problem = ""
  if (holdings && value) {
    try {
      convertAmount(holdings, lst, value)
    } catch (e) {
      problem = (e as Error).message
    }
  }
  async function run(label: string, fn: (signal: AbortSignal) => Promise<void>) {
    task.current?.abort()
    const controller = new AbortController()
    task.current = controller
    setBusy(label)
    setError("")
    try {
      await fn(controller.signal)
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof SendError
            ? e.message
            : "Could not verify Pledge-2 data. Refresh and try again.",
        )
    } finally {
      if (!controller.signal.aborted) setBusy("")
    }
  }
  function refresh() {
    setHoldings(undefined)
    void run("Checking balances and converter…", async (signal) => {
      const result = await convertPosition(account, signal)
      if (!signal.aborted) setHoldings(result)
    })
  }
  function inspect() {
    void run("Getting a quote…", async (signal) => {
      const result = await prepareConvert(account, lst, value, signal)
      if (!signal.aborted) {
        approve(false)
        setReview(result)
      }
    })
  }
  useEffect(() => {
    refresh()
    return () => task.current?.abort()
  }, [account])
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [review, !!receipt])
  useEffect(() => {
    if (!review || receipt) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [review, receipt])
  async function submit() {
    if (!review || !approved || !ready || busy || receipt || !seconds) return
    setError("")
    setBusy("Confirming…")
    try {
      const { hash, confirmation } = review.submit()
      setReceipt({ hash, message: "Waiting for confirmation…" })
      const message = await confirmation.catch(
        () =>
          "Confirmation unavailable. Check the transaction hash before trying again.",
      )
      setReceipt({ hash, message })
    } catch {
      approve(false)
      setReview(undefined)
      setError("Review expired or signing failed. Review again.")
    } finally {
      setBusy("")
    }
  }
  return (
    <section className="sendPanel" aria-label="Convert to xLUNA">
      <div className="row">
        <button className="sub" disabled={!!receipt && !!busy} onClick={back}>
          <ChevronLeft /> Bank
        </button>
        <strong>Pledge-2 · Test funds</strong>
      </div>
      <div className="sendCard">
        <h2 className="stakeHeading" ref={heading} tabIndex={-1}>
          <img src="xluna.png" width={30} height={30} alt="" />
          {receipt
            ? "Transaction status"
            : review
              ? "Review conversion"
              : "Convert to xLUNA"}
        </h2>
        {error && <p role="alert">{error}</p>}
        {receipt && review ? (
          <>
            <strong role="status">{receipt.message}</strong>
            <small>Transaction hash</small>
            <code>{receipt.hash}</code>
            <button disabled={!!busy} onClick={back}>
              Done
            </button>
          </>
        ) : review ? (
          <>
            <Terms review={review} account={account} />
            <label className="swapConsent">
              <input
                type="checkbox"
                checked={approved}
                disabled={!seconds}
                onChange={(e) => approve(e.target.checked)}
              />
              I checked the account, amount, minimum and fees.
            </label>
            <small>
              {seconds
                ? "Review expires in " + seconds + "s"
                : "Review expired. Edit to check again."}
            </small>
            <button
              disabled={!approved || !ready || !!busy || !seconds}
              onClick={submit}
            >
              Sign and convert
            </button>
            <button
              className="secondary"
              onClick={() => {
                approve(false)
                setReview(undefined)
              }}
            >
              Edit
            </button>
          </>
        ) : (
          <>
            <small>
              Sells your token for LUNA on Astroport and stakes the proceeds as xLUNA in
              one transaction.
            </small>
            <div role="group" aria-label="Token to convert" className="tabs">
              {lstNames.map((name) => (
                <button
                  key={name}
                  disabled={!!busy}
                  aria-pressed={lst === name}
                  onClick={() => {
                    if (lst !== name) {
                      setLst(name)
                      setValue("")
                      setError("")
                    }
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            {holdings && (
              <>
                <div className="sendBalance">
                  <small>Available in this account</small>
                  <strong>
                    {decimal(holdings[lst])} {lst}
                  </strong>
                  <small>{decimal(holdings.luna)} LUNA available for fees</small>
                </div>
                <div>
                  <div className="row">
                    <label htmlFor="convertAmount">Amount · {lst}</label>
                    <button
                      className="sub"
                      disabled={!!busy || !holdings[lst]}
                      onClick={() => {
                        setValue(decimal(holdings[lst], false))
                        setError("")
                      }}
                    >
                      Max
                    </button>
                  </div>
                  <input
                    id="convertAmount"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    value={value}
                    disabled={!!busy}
                    onChange={(e) => {
                      setValue(e.target.value)
                      setError("")
                    }}
                  />
                </div>
                {problem && <small role="alert">{problem}</small>}
                <dl>
                  <div>
                    <dt>Converter fees</dt>
                    <dd>0.5% of input and 0.5% of sale</dd>
                  </div>
                  <div>
                    <dt>Network fee</dt>
                    <dd>{decimal(convertFee)} LUNA</dd>
                  </div>
                </dl>
                <button disabled={!!busy || !value || !!problem} onClick={inspect}>
                  Get quote
                </button>
              </>
            )}
            {busy && <small role="status">{busy}</small>}
            <button className="sub" disabled={!!busy} onClick={refresh}>
              <RefreshCw /> Refresh balances
            </button>
          </>
        )}
      </div>
    </section>
  )
}
