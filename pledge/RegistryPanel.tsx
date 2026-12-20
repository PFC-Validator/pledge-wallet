import type { Profile } from "./balances.ts"
import { useState, useEffect, useRef, type FormEvent } from "react"
import { ChevronLeft, RefreshCw, ShieldCheck } from "lucide-react"
import type { Account } from "./account.ts"
import type { Token } from "./tokenStore.ts"
import { registryFor } from "./registry-pin.ts"
import {
  asset,
  browse,
  canBroadcast,
  chains,
  imageRef,
  openRegistry,
  proposal,
  type Chain,
  type Session,
  type Proposal,
} from "./publicRegistry.ts"
import { broadcast, fee, gas, prepareListing } from "./registrySigning.ts"
import { useReviewReady } from "./reviewDecision.ts"

type Page = Awaited<ReturnType<typeof browse>>
type Review = { item: Proposal; signing?: Awaited<ReturnType<typeof prepareListing>> }
type Props = {
  profile?: Profile
  account: Account
  tokens: Token[]
  back: () => void
  download: (name: string, contents: string) => void
}
function Details({ row }: { row: Page["rows"][number] }) {
  return (
    <details className="listing">
      <summary>
        <span className={row.verified ? "verified" : "basic"}>
          {row.verified ? "Verified" : "Basic"}
        </span>
        <bdi>{row.symbol}</bdi> · <bdi>{row.name}</bdi>
        <code>{row.denom}</code>
      </summary>
      <small>
        {row.decimals} decimals · Revision {row.revision}
      </small>
      <p>Publisher</p>
      <code>{row.publisher}</code>
      {row.reviewer && (
        <>
          <p>Verified by</p>
          <code>{row.reviewer}</code>
        </>
      )}
      {row.image && (
        <>
          <p>Image reference</p>
          <code>{row.image.uri}</code>
          <p>SHA-256</p>
          <code>{row.image.sha256}</code>
        </>
      )}
    </details>
  )
}

export function PublicRegistry({ account, profile, tokens, back, download }: Props) {
  const [chain, setChain] = useState<Chain>(
    profile?.slug === "terra2" ? "terra2" : "pledge-2",
  )
  const extra =
    profile && profile.slug !== "terra2" && profile.slug !== "pledge-2"
      ? profile
      : undefined
  const [other, setOther] = useState(!!extra)
  const [absent, setAbsent] = useState(false)
  const current = other && extra ? extra.network : chains[chain]
  const registry = registryFor(other ? "pledge-2" : chain)
  const hostName = chains[registry.home].name
  const terra = registry.home === "terra2"
  const [all, setAll] = useState(false)
  const [session, setSession] = useState<Session>()
  const [page, setPage] = useState<Page>()
  const [cursors, setCursors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [uri, setUri] = useState("")
  const [digest, setDigest] = useState("")
  const [draft, setDraft] = useState<Token>()
  const [review, setReview] = useState<Review>()
  const [hash, setHash] = useState("")
  const [result, setResult] = useState("")
  const heading = useRef<HTMLHeadingElement>(null)
  const abort = useRef(new AbortController())
  const ready = useReviewReady(review)
  const eligible = tokens.filter(
    (t) => t.account === account.address && t.chain === chains[chain].id,
  )
  const [seconds, setSeconds] = useState(120)
  useEffect(() => {
    const controller = (abort.current = new AbortController())
    return () => controller.abort()
  }, [])
  useEffect(() => {
    heading.current?.focus()
    if (!review?.signing) return
    const timer = setInterval(() => {
      const left = Math.ceil(review.signing!.remaining() / 1000)
      if (left <= 0) {
        setReview(undefined)
        setError("Review expired. Review again before signing.")
      } else setSeconds(left)
    }, 500)
    return () => clearInterval(timer)
  }, [draft, review, hash])
  async function run(task: () => Promise<void>) {
    if (busy) return
    setError("")
    setBusy(true)
    try {
      await task()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function load(
    name: Chain | null,
    trust: boolean,
    history: string[] = [],
    existing?: Session,
  ) {
    setPage(undefined)
    setOther(!name)
    setAbsent(false)
    if (name) setChain(name)
    setAll(trust)
    setCursors(history)
    await run(async () => {
      const s =
        existing ?? (await openRegistry(abort.current.signal, name ?? "pledge-2"))
      if (!name && extra?.unlisted) {
        setAbsent(true)
        return
      }
      const slug = name ?? extra!.slug
      if (!(await s.directory(slug, name ? chains[name].id : extra!.network.id))) {
        setAbsent(true)
        return
      }
      const data = await browse(s, slug, trust, history.at(-1))
      setSession(s)
      setPage(data)
    })
  }
  function close() {
    setError("")
    if (review) {
      setReview(undefined)
      return
    }
    if (draft) {
      setDraft(undefined)
      return
    }
    if (hash) {
      setDraft(undefined)
      setHash("")
      setResult("")
      void load(other ? null : chain, all)
      return
    }
    back()
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft) return

    void run(async () => {
      const image = imageRef(uri.trim(), digest.trim())
      const s = await openRegistry(abort.current.signal, chain)
      const item = await proposal(s, chain, draft, image)
      const signing =
        !terra && canBroadcast ? await prepareListing(s, account, item) : undefined
      setSeconds(120)
      setReview({ item, signing })
    })
  }
  async function send() {
    if (!review?.signing || !ready || busy) return
    await run(async () => {
      const signed = review.signing!.sign()
      setReview(undefined)
      setDraft(undefined)
      setHash(signed.hash)
      setResult("Waiting for Pledge-2 confirmation…")
      try {
        setResult(await broadcast(signed, abort.current.signal))
      } catch {
        setResult(
          "Confirmation unavailable. Check the transaction hash before trying again.",
        )
      }
    })
  }
  const title = hash
    ? "Transaction"
    : review
      ? "Review listing"
      : draft
        ? "Public submission"
        : "Public registry"
  return (
    <section className="tx tokenManager registryPanel" aria-label="Public registry">
      <div className="row">
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <button className="sub" onClick={close} disabled={busy && (!!hash || !!draft)}>
          <ChevronLeft />
          Back
        </button>
      </div>
      <div className="registryNote">
        <b>
          {current.name} · {current.id}
        </b>
        <small>
          {terra ? "Terra registry · Mainnet" : "Pledge-2 registry · Rehearsal"}
        </small>
      </div>
      {hash ? (
        <>
          <p role="status">{result}</p>
          <code>{hash}</code>
        </>
      ) : review ? (
        <>
          <p>
            <strong>
              {review.item.verified ? "Verified publication" : "Basic submission"}
            </strong>{" "}
            · This listing will be public and permanent. Anyone can see your address and
            token details.
          </p>
          <dl>
            <dt>Publisher</dt>
            <dd>
              <code>{account.address}</code>
            </dd>
            <dt>Registry on {registry.id}</dt>
            <dd>
              <code>{registry.address}</code>
            </dd>
            <dt>
              Token on {chains[chain].name} ({chain})
            </dt>
            <dd>
              <bdi>{review.item.doc.name}</bdi> · {review.item.doc.symbol} ·{" "}
              {draft?.decimals} decimals
            </dd>
            <dt>Base denomination</dt>
            <dd>
              <code>{review.item.doc.base}</code>
            </dd>
            <dt>Asset type and display unit</dt>
            <dd>
              {review.item.doc.type_asset} · {review.item.doc.display}
            </dd>
            <dt>Previous publisher revision</dt>
            <dd>{review.item.message.submit_listing.expected_revision}</dd>
            {review.item.verified && (
              <>
                <dt>Current decision</dt>
                <dd>{review.item.message.submit_listing.expected_decision}</dd>
              </>
            )}
            {review.item.message.submit_listing.image && (
              <>
                <dt>Public image and SHA-256</dt>
                <dd>
                  <code>{review.item.message.submit_listing.image.uri}</code>
                  <code>{review.item.message.submit_listing.image.sha256}</code>
                </dd>
              </>
            )}
            <dt>Funds attached</dt>
            <dd>None</dd>
            {review.signing && (
              <>
                <dt>Network fee</dt>
                <dd>
                  {fee} uluna · {String(gas)} gas
                </dd>
                <dt>Signer</dt>
                <dd>
                  {account.label} · Account {String(review.signing.accountNumber)} ·
                  Sequence {String(review.signing.sequence)}
                </dd>
                <dt>Last valid block</dt>
                <dd>{String(review.signing.timeoutHeight)}</dd>
              </>
            )}
          </dl>
          <details>
            <summary>Full token document</summary>
            <pre>{JSON.stringify(review.item.doc, null, 2)}</pre>
          </details>
          {review.signing ? (
            <>
              <p>
                Several test networks share this chain ID. Use a disposable Pledge-2
                account. Review expires in {seconds}s.
              </p>
              <button disabled={busy || !ready} onClick={() => void send()}>
                Sign and publish on Pledge-2
              </button>
            </>
          ) : (
            <p>
              {terra
                ? "Unsigned message for Terra mainnet. Verify the contract before signing externally."
                : "This build prepares an unsigned execute message. Use the rehearsal extension to sign and publish on Pledge-2."}
            </p>
          )}
          <button
            className="secondary"
            onClick={() =>
              download(
                registry.lane + "-submit-listing.json",
                JSON.stringify(review.item.message, null, 2),
              )
            }
          >
            Download unsigned message
          </button>
        </>
      ) : draft ? (
        <form autoComplete="off" onSubmit={submit}>
          <p>
            <bdi>{draft.name}</bdi> · {draft.symbol} · {draft.decimals} decimals
          </p>
          <code>{draft.denom}</code>
          <p>
            Review sends your public address and token ID to the {hostName} RPC to check
            the current revision. Your saved image stays local.
          </p>
          <label>
            Public image URL (optional)
            <input
              name="uri"
              value={uri}
              onChange={(e) => setUri(e.target.value)}
              maxLength={512}
              placeholder="https://… or ipfs://…"
              disabled={busy}
            />
          </label>
          <label>
            Image SHA-256
            <input
              name="digest"
              value={digest}
              onChange={(e) => setDigest(e.target.value)}
              maxLength={64}
              placeholder="Required with an image URL"
              disabled={busy}
            />
          </label>
          <small>
            Use a public link you control. The wallet never uploads or retrieves the
            image.
          </small>
          <button disabled={busy}>Review submission</button>
        </form>
      ) : (
        <>
          <div className="tabs">
            {(["pledge-2", "terra2"] as const).map((k) => (
              <button
                key={k}
                className={!other && chain === k ? "active" : ""}
                aria-pressed={!other && chain === k}
                disabled={busy}
                onClick={() => {
                  setOther(false)
                  setAbsent(false)
                  if (page) void load(k, all)
                  else setChain(k)
                }}
              >
                {chains[k].name}
              </button>
            ))}
            {extra && (
              <button
                disabled={busy}
                aria-pressed={other}
                className={other ? "active" : ""}
                onClick={() => {
                  if (page) void load(null, all)
                  else setOther(true)
                }}
              >
                {extra.network.name}
              </button>
            )}
          </div>
          <label className="registryToggle">
            <input
              type="checkbox"
              disabled={busy}
              checked={all}
              onChange={(e) =>
                page
                  ? void load(other ? null : chain, e.target.checked)
                  : setAll(e.target.checked)
              }
            />
            Trust All
          </label>
          <small>
            {all
              ? "Includes unreviewed Basic entries. Check the exact token ID and publisher."
              : "Only verified listings. Trust All also shows unreviewed submissions for this visit."}
          </small>
          {!other && (
            <details className="registryAdd">
              <summary>Submit a saved token</summary>
              {!account.address.startsWith("terra1") ? (
                <p>Switch to a {hostName} account to submit.</p>
              ) : !eligible.length ? (
                <p>Save a token in My tokens using {chains[chain].id} first.</p>
              ) : (
                eligible.map((t) => (
                  <button
                    disabled={busy}
                    key={t.version}
                    className="secondary"
                    onClick={() => {
                      try {
                        asset(t, chain)
                        setError("")
                        setUri("")
                        setDigest("")
                        setDraft(t)
                      } catch (e) {
                        setError((e as Error).message)
                      }
                    }}
                  >
                    <span>
                      {t.symbol}
                      <code>{t.denom}</code>
                    </span>
                  </button>
                ))
              )}
            </details>
          )}
          {absent && (
            <p>No registry entry for {current.name}. You can still add local tokens.</p>
          )}
          {page && session ? (
            <>
              <div className="row">
                <small>
                  {hostName} block {String(session.height)} · Page {cursors.length + 1}
                </small>
                <button
                  className="sub"
                  onClick={() => void load(other ? null : chain, all)}
                >
                  <RefreshCw /> Refresh
                </button>
              </div>
              <div>
                {page.rows.map((row) => (
                  <Details
                    key={[row.denom, row.publisher, row.revision].join("|")}
                    row={row}
                  />
                ))}
              </div>
              {!page.rows.length && <p>No matching entries on this page.</p>}
              {page.skipped > 0 && (
                <small>
                  Skipped {page.skipped} unreadable or inconsistent entries.
                </small>
              )}
              {(page.next || !!cursors.length) && (
                <div className="pair">
                  <button
                    className="secondary"
                    disabled={!cursors.length}
                    onClick={() =>
                      void load(
                        other ? null : chain,
                        all,
                        cursors.slice(0, -1),
                        session,
                      )
                    }
                  >
                    Previous
                  </button>
                  <button
                    className="secondary"
                    disabled={!page.next}
                    onClick={() =>
                      void load(
                        other ? null : chain,
                        all,
                        [...cursors, page.next!],
                        session,
                      )
                    }
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          ) : (
            !busy && (
              <>
                <p>
                  Connect to {registry.rpc} to read token metadata. Browsing sends no
                  wallet address. The RPC sees your IP address.
                </p>
                <button onClick={() => void load(other ? null : chain, all)}>
                  <ShieldCheck />
                  Load listings
                </button>
              </>
            )
          )}
        </>
      )}
      {busy && !hash && <p role="status">Checking {hostName}…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
