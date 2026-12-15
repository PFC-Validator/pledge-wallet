import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react"
import type { Account } from "./account.ts"
import { governance } from "./walletTabs.ts"
import type { Session } from "./publicRegistry.ts"
import { chains, type Chain } from "./publicRegistry.ts"
import { useReviewReady } from "./reviewDecision.ts"
import {
  governanceSession,
  choices,
  proposal,
  accountVote,
  prepareVote,
  validId,
  statuses,
  gas,
  fee,
  VoteError,
  type Choice,
  type Proposal,
} from "./governance.ts"

export function ProposalList({
  session,
  open,
}: {
  session?: Session
  open: (id: string) => void
}) {
  const [recent, setRecent] = useState(false)
  const [id, setId] = useState("")
  const [pages, setPages] = useState<Uint8Array[]>([])
  const [result, setResult] = useState<Awaited<ReturnType<typeof governance>>>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setResult(undefined)
    setFailed(false)
    const task = new AbortController()
    Promise.resolve(session ?? governanceSession("terra2", task.signal))
      .then((s) => governance(s, recent, pages.at(-1)))
      .then(
        (r) => {
          if (active) setResult(r)
        },
        () => {
          if (active) setFailed(true)
        },
      )
    return () => {
      task.abort()
      active = false
    }
  }, [session, recent, pages])
  return (
    <section className="proposalList">
      <div className="row">
        <strong>{recent ? "All proposals" : "Open for voting"}</strong>
        <button
          className="sub"
          onClick={() => {
            setRecent(!recent)
            setPages([])
          }}
        >
          {recent ? "Open only" : "All proposals"}
        </button>
      </div>
      {failed ? (
        <small>Unable to load proposals. Refresh the wallet tabs.</small>
      ) : !result ? (
        <small>Checking for proposals…</small>
      ) : (
        <>
          {!result.rows.length && (
            <small>
              {recent ? "No proposals found." : "No proposals in the voting period."}
            </small>
          )}
          {result.rows.map((p) => (
            <button className="sub proposalRow" key={p.id} onClick={() => open(p.id)}>
              <span>
                <small>
                  #{p.id} · {statuses[p.status]}
                </small>
                <bdi>{p.title || "Untitled proposal"}</bdi>
              </span>
              <ChevronRight />
            </button>
          ))}
          {(!!pages.length || result.next) && (
            <div className="row">
              <button
                className="sub"
                disabled={!pages.length}
                onClick={() => setPages(pages.slice(0, -1))}
              >
                Newer
              </button>
              <button
                className="sub"
                disabled={!result.next}
                onClick={() => result.next && setPages([...pages, result.next])}
              >
                Older
              </button>
            </div>
          )}
        </>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          if (validId(id)) open(id)
        }}
      >
        <input
          aria-label="Proposal number"
          placeholder="Proposal number"
          inputMode="numeric"
          maxLength={20}
          value={id}
          onChange={(e) => setId(e.target.value)}
        />
        <button className="sub" disabled={!validId(id)}>
          View
        </button>
      </form>
    </section>
  )
}
type Review = Awaited<ReturnType<typeof prepareVote>>
export function Voting({
  chain,
  id,
  account,
  back,
}: {
  chain: Chain
  id: string
  account: Account
  back: () => void
}) {
  const [p, setProposal] = useState<Proposal>()
  const [review, setReview] = useState<Review>()
  const [choice, choose] = useState<Choice>()
  const [error, setError] = useState("")
  const [current, setCurrent] = useState("")
  const [busy, setBusy] = useState("")
  const [approved, approve] = useState(false)
  const [receipt, setReceipt] = useState<{ hash: string; message: string }>()
  const [attempt, refresh] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const ready = useReviewReady(review)
  const controller = useRef<AbortController | null>(null)
  const network = chains[chain]
  const compatible =
    (chain !== "terra2" || account.algo === "secp256k1") &&
    !account.hub &&
    !account.custom &&
    account.address.startsWith("terra1")
  const readError = "The vote lookup failed. Refresh to check again."
  useEffect(() => {
    const task = new AbortController()
    controller.current = task
    setError("")
    setProposal(undefined)
    setCurrent("")
    choose(undefined)
    proposal(chain, id, task.signal).then(
      (data) => {
        if (!task.signal.aborted) setProposal(data)
      },
      () => {
        if (!task.signal.aborted)
          setError(
            "Could not verify this " +
              network.name +
              " proposal. Check the number and refresh.",
          )
      },
    )
    return () => task.abort()
  }, [attempt, id, account, chain])
  useEffect(() => {
    if (!p) return
    const tick = () =>
      setSeconds(
        Math.max(
          0,
          Math.ceil((review ? review.remaining() : p.end - Date.now()) / 1000),
        ),
      )
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [review, p])
  async function inspect(data: Proposal, option?: Choice) {
    const signal = controller.current!.signal
    setError("")
    setBusy(option ? "Preparing review…" : "Checking your vote…")
    try {
      if (option) {
        const next = await prepareVote(data, option, account, signal)
        if (signal.aborted) return
        setCurrent(next.previous ?? "No direct vote")
        setReview(next)
        approve(false)
        window.scrollTo(0, 0)
      } else {
        const label = await accountVote(data, account.address)
        if (!signal.aborted) setCurrent(label)
      }
    } catch (e) {
      if (!signal.aborted)
        setError(
          e instanceof VoteError
            ? e.message
            : option
              ? "Could not confirm this account, vote or fee balance. Refresh to retry."
              : readError,
        )
    } finally {
      if (!signal.aborted) setBusy("")
    }
  }
  async function submit() {
    if (!review || !approved || !ready || busy || receipt) return
    const signal = controller.current!.signal
    setBusy("Confirming vote…")
    setError("")
    try {
      const { hash, confirmation } = review.submit()
      setReview(undefined)
      setReceipt({ hash, message: "Waiting for confirmation…" })
      const result = await confirmation.catch(() => ({
        message: "Confirmation unavailable. Check the hash before retrying.",
        confirmed: undefined,
      }))
      if (signal.aborted) return
      setReceipt({ hash, message: result.message })
      if (result.confirmed) {
        setProposal(undefined)
        setCurrent("")
        try {
          const next = await proposal(chain, id, signal)
          if (next.session.height < BigInt(result.confirmed)) throw Error()
          const label = await accountVote(next, account.address)
          if (!signal.aborted) {
            setProposal(next)
            setCurrent(label)
          }
        } catch {
          if (!signal.aborted)
            setError("Refresh to check the updated tally and your vote.")
        }
      }
    } catch {
      setReview(undefined)
      setError("Review expired or signing failed. Review the vote again.")
    } finally {
      if (!signal.aborted) setBusy("")
    }
  }
  const voting = p?.status === 2 && seconds > 0
  return (
    <section className="govPanel">
      <div className="row">
        <button className="sub" onClick={back} disabled={!!receipt && !!busy}>
          <ChevronLeft />
          Governance
        </button>
        {!review && (
          <button
            className="sub"
            disabled={!!busy}
            onClick={() => {
              setReceipt(undefined)
              refresh((n) => n + 1)
            }}
          >
            <RefreshCw />
            Refresh
          </button>
        )}
      </div>
      {receipt && (
        <div className="govCard" role="status">
          <strong>{receipt.message}</strong>
          <small>Transaction hash</small>
          <code>{receipt.hash}</code>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!error && !p && !receipt && <small>Loading proposal…</small>}
      {p && (
        <div className="govCard">
          <small>
            {network.name} · Proposal #{p.id} · {statuses[p.status]}
          </small>
          <h3>
            <bdi>{p.title}</bdi>
          </h3>
          {review ? (
            <>
              <h2>Review vote</h2>
              <div className="row">
                Previous vote <b>{review.previous ?? "No direct vote"}</b>
              </div>
              <div className="row">
                New vote <strong>{review.choice}</strong>
              </div>
              <small>Voter · {account.label}</small>
              <code>{account.address}</code>
              <small>
                {network.id} · Fee {fee} uluna · Gas {String(gas)}
                <br />
                Account {String(review.number)} · Sequence {String(review.sequence)} ·
                Timeout block {String(review.timeout)}
              </small>
              <p className="swapWarning">
                Your vote is public.{" "}
                {review.previous && "This replaces your entire previous vote. "}
                {chain === "terra2"
                  ? "Terra mainnet uses real funds."
                  : "Use test funds only. Other rehearsals share this chain ID and may accept the signature."}
              </p>
              <label className="swapConsent">
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => approve(e.target.checked)}
                />
                I checked the proposal, choice and fee.
              </label>
              <small>
                {seconds ? "Review expires in " + seconds + "s" : "Review expired"}
              </small>
              <button
                disabled={!approved || !ready || !seconds || !!busy}
                onClick={submit}
              >
                Sign and vote on {network.name}
              </button>
              <button className="secondary" onClick={() => setReview(undefined)}>
                Cancel
              </button>
            </>
          ) : (
            <>
              {p.end > 0 && (
                <small>
                  {p.status === 2 ? "Voting ends" : "Voting ended"}{" "}
                  {new Date(p.end).toLocaleString()}
                </small>
              )}
              {p.summary && (
                <details>
                  <summary>Proposal summary</summary>
                  <p>
                    <bdi>{p.summary}</bdi>
                  </p>
                </details>
              )}
              {p.tally ? (
                <div className="tally">
                  <strong>{p.status === 2 ? "Live tally" : "Final tally"}</strong>
                  <small>LUNA voting power · Share of all votes</small>
                  {p.tally.map((r) => (
                    <div key={r.choice} className="tallyRow">
                      <b>{r.choice}</b>
                      <span>{r.power}</span>
                      <b>{r.percent.toFixed(2)}%</b>
                      <progress
                        aria-label={r.choice + " share"}
                        max="100"
                        value={r.percent}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <small>Tally unavailable.</small>
              )}
              <small>Block {String(p.session.height)}</small>
              {!compatible ? (
                <small>
                  Select {chain === "terra2" ? "a secp256k1 Terra" : "a Pledge"} account
                  to check your vote or vote.
                </small>
              ) : (
                p.status !== 1 && (
                  <>
                    {current ? (
                      <div className="row">
                        <b>Your vote</b>
                        <strong>{current}</strong>
                      </div>
                    ) : (
                      <>
                        <small>
                          Checking your vote or reviewing a choice shares your public
                          address with the {network.name} RPC.
                        </small>
                        <button
                          className="secondary"
                          disabled={!!busy}
                          onClick={() => inspect(p)}
                        >
                          Check my vote
                        </button>
                      </>
                    )}
                    {p.status !== 2 && (
                      <small>
                        Past votes depend on the RPC’s retained transaction history.
                      </small>
                    )}
                    {voting && !receipt && (
                      <>
                        <div
                          className="voteOptions"
                          role="group"
                          aria-label="Choose a vote"
                        >
                          {choices.map((c) => (
                            <button
                              key={c}
                              className="secondary"
                              aria-pressed={choice === c}
                              disabled={!!busy}
                              onClick={() => choose(c)}
                            >
                              {c}
                            </button>
                          ))}
                        </div>
                        <button
                          disabled={!choice || !!busy}
                          onClick={() => inspect(p, choice)}
                        >
                          {busy || "Review vote"}
                        </button>
                      </>
                    )}
                    {p.status === 2 && !seconds && (
                      <small>Voting period ended. Refresh the proposal.</small>
                    )}
                  </>
                )
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
