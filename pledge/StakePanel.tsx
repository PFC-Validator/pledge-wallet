import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { ChevronLeft, RefreshCw } from "lucide-react"
import type { Account } from "./account.ts"
import { decimal, uint, type Params } from "./portfolio/model.ts"
import { SignerRows } from "./ReviewRows.tsx"
import { useReviewReady } from "./reviewDecision.ts"
import { registry } from "./registry-pin.ts"
import { SendError } from "./send.ts"
import {
  prepareStake,
  stakeCost,
  stakePosition,
  stakeQuote,
  stakeRedemptions,
  type Position,
  type Intent,
} from "./stake.ts"

type Review = Awaited<ReturnType<typeof prepareStake>>
type Page = Awaited<ReturnType<typeof stakeRedemptions>>

function Initial({ params }: { params: Params }) {
  return (
    <p className="swapWarning">
      The pool is empty. The first bond requires at least{" "}
      {decimal(uint(params.min_initial_deposit))} LUNA and permanently locks{" "}
      {decimal(uint(params.min_locked_shares))} xLUNA in the pool.
    </p>
  )
}
function ExitNotice() {
  return (
    <p className="swapWarning">
      Redeeming queues your xLUNA. Rewards and slashing can change the payout. There is
      no guaranteed minimum. Return after unbonding to claim LUNA and pay a separate
      fee.
    </p>
  )
}
function Terms({ review, account }: { review: Review; account: Account }) {
  const { action, estimate, initial, fee } = review
  return (
    <>
      <strong className="sendTotal">
        {action.kind} {decimal(action.kind === "Claim" ? estimate : action.amount)}{" "}
        {action.kind === "Redeem" ? "xLUNA" : "LUNA"}
      </strong>
      <dl>
        {action.kind === "Bond" ? (
          <>
            <div>
              <dt>Estimated receipt</dt>
              <dd>{decimal(estimate)} xLUNA</dd>
            </div>
            <div>
              <dt>Minimum receipt</dt>
              <dd>{decimal(action.minimum)} xLUNA</dd>
            </div>
            <div>
              <dt>Total with fee</dt>
              <dd>{decimal(action.amount + fee)} LUNA</dd>
            </div>
          </>
        ) : action.kind === "Redeem" ? (
          <div>
            <dt>Estimated after unbonding</dt>
            <dd>{decimal(estimate)} LUNA</dd>
          </div>
        ) : (
          <div>
            <dt>Batch</dt>
            <dd>{String(action.batch)}</dd>
          </div>
        )}
        <div>
          <dt>Network fee</dt>
          <dd>{decimal(fee)} LUNA</dd>
        </div>
        <SignerRows signer={account} />
      </dl>
      <small>Only the signer can receive the proceeds of this transaction.</small>
      <details>
        <summary>Transaction details</summary>
        <dl>
          <div>
            <dt>Chain ID</dt>
            <dd>{registry.id}</dd>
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
          {action.kind === "Bond" && (
            <>
              <div>
                <dt>Execute before block</dt>
                <dd>{String(action.height + 20n)}</dd>
              </div>
              <div>
                <dt>Operation ID</dt>
                <dd>
                  <code>{action.operation}</code>
                </dd>
              </div>
            </>
          )}
        </dl>
      </details>
      {initial && <Initial params={initial} />}
      {action.kind === "Redeem" && <ExitNotice />}
      {action.kind === "Claim" && estimate <= fee && (
        <p className="swapWarning">
          The network fee is at least as much as this claim.
        </p>
      )}
      <small>
        Other rehearsal networks share this chain ID and may accept this signature.
      </small>
    </>
  )
}

export function StakePanel({ account, back }: { account: Account; back: () => void }) {
  const [kind, setKind] = useState<"Bond" | "Redeem">("Bond")
  const [value, setValue] = useState("")
  const [position, setPosition] = useState<Position>()
  const [page, setPage] = useState<Page>()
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
  const bond = kind === "Bond"
  const fee = stakeCost(kind).fee
  const available = position ? (bond ? position.luna : position.xluna) : 0n
  const exitFees = stakeCost("Redeem").fee + stakeCost("Claim").fee
  const max = bond ? available - fee - exitFees : available
  const paused =
    bond && (position?.params.deposits_disabled || position?.pool.pause.paused)
  let preview, problem
  if (position && value && !paused) {
    try {
      preview = stakeQuote(position, kind, value)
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
    setPosition(undefined)
    setPage(undefined)
    void run("Checking balances and pool…", async (signal) => {
      const result = await stakePosition(account, signal)
      if (!signal.aborted) setPosition(result)
    })
  }
  function check(key?: Uint8Array) {
    void run("Checking redemptions…", async (signal) => {
      const result = await stakeRedemptions(account, signal, key)
      if (!signal.aborted) setPage(result)
    })
  }
  function inspect(intent: Intent) {
    void run("Checking transaction…", async (signal) => {
      const result = await prepareStake(account, intent, signal)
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
    <section className="sendPanel" aria-label="Liquid staking">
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
              ? "Review " + review.action.kind.toLowerCase()
              : "Stake xLUNA"}
        </h2>
        {error && <p role="alert">{error}</p>}
        {receipt && review ? (
          <>
            <strong role="status">{receipt.message}</strong>
            {review.action.kind === "Redeem" && (
              <small>
                After confirmation, open Stake xLUNA and check redemptions to follow
                your batch.
              </small>
            )}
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
              I checked the account, amount, terms and fee.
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
              Sign and {review.action.kind.toLowerCase()}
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
            <div role="group" aria-label="Staking action" className="tabs">
              {(["Bond", "Redeem"] as const).map((k) => (
                <button
                  key={k}
                  disabled={!!busy}
                  aria-pressed={kind === k}
                  onClick={() => {
                    if (kind !== k) {
                      setKind(k)
                      setValue("")
                      setError("")
                    }
                  }}
                >
                  {k}
                </button>
              ))}
            </div>
            {position && (
              <>
                <div className="sendBalance">
                  <small>Available in this account</small>
                  <strong>
                    {decimal(available)} {bond ? "LUNA" : "xLUNA"}
                  </strong>
                  <small>
                    {bond
                      ? decimal(position.xluna) + " xLUNA held"
                      : decimal(position.luna) + " LUNA available for fees"}
                  </small>
                </div>
                {paused ? (
                  <p role="status">Bonding is paused.</p>
                ) : (
                  <>
                    {bond ? (
                      position.pool.supply === "0" && (
                        <Initial params={position.params} />
                      )
                    ) : (
                      <ExitNotice />
                    )}
                    <div>
                      <div className="row">
                        <label htmlFor="stakeAmount">
                          {kind} amount · {bond ? "LUNA" : "xLUNA"}
                        </label>
                        <button
                          className="sub"
                          disabled={!!busy || max <= 0n}
                          onClick={() => {
                            setValue(decimal(max, false))
                            setError("")
                          }}
                        >
                          Max
                        </button>
                      </div>
                      <input
                        id="stakeAmount"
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
                    {bond && (
                      <small>
                        Max reserves the bond fee and {decimal(exitFees)} LUNA for one
                        redemption and claim at current fees.
                      </small>
                    )}
                    <dl>
                      <div>
                        <dt>
                          {bond ? "Estimated receipt" : "Estimated after unbonding"}
                        </dt>
                        <dd>
                          {preview ? decimal(preview.estimate) : "—"}{" "}
                          {bond ? "xLUNA" : "LUNA"}
                        </dd>
                      </div>
                      {bond && preview && (
                        <div>
                          <dt>Minimum (0.5% tolerance)</dt>
                          <dd>{decimal(preview.minimum)} xLUNA</dd>
                        </div>
                      )}
                      <div>
                        <dt>Network fee</dt>
                        <dd>{decimal(fee)} LUNA</dd>
                      </div>
                    </dl>
                    <button
                      disabled={!!busy || !preview}
                      onClick={() => inspect({ kind, value })}
                    >
                      {bond ? "Review bond" : "Review redemption"}
                    </button>
                  </>
                )}
              </>
            )}
            {busy && <small role="status">{busy}</small>}
            <button className="sub" disabled={!!busy} onClick={refresh}>
              <RefreshCw /> Refresh balances
            </button>
            <button className="secondary" disabled={!!busy} onClick={() => check()}>
              Check redemptions
            </button>
            {page && (
              <>
                {!page.rows.length && (
                  <small>
                    {page.key.length || page.next
                      ? "No unpaid redemptions on this page."
                      : "No unpaid redemptions."}
                  </small>
                )}
                {page.rows.map((row) => (
                  <div className="stakeRecord" key={String(row.batch)}>
                    <div className="row">
                      <b>Batch {String(row.batch)}</b>
                      <small>{row.status}</small>
                    </div>
                    <small>{decimal(row.shares)} xLUNA</small>
                    {row.payout !== undefined &&
                      (row.payout > 0n ? (
                        <button
                          disabled={!!busy}
                          onClick={() =>
                            inspect({ kind: "Claim", batch: row.batch, key: page.key })
                          }
                        >
                          Review claim · {decimal(row.payout)} LUNA
                        </button>
                      ) : (
                        <small>No LUNA to claim.</small>
                      ))}
                  </div>
                ))}
                {page.next && (
                  <button
                    className="sub"
                    disabled={!!busy}
                    onClick={() => check(page.next)}
                  >
                    Next page
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
    </section>
  )
}
