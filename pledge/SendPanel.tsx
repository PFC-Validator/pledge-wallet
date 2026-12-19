import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { ChevronLeft, Copy, RefreshCw } from "lucide-react"
import type { Account } from "./account.ts"
import { CoinLogo, type BankSelection } from "./BalancePanel"
import { bankMetadata } from "./bankMetadata.ts"
import { formatAmount } from "./balances.ts"
import { MemoRow, SignerRows } from "./ReviewRows.tsx"
import { useReviewReady } from "./reviewDecision.ts"
import {
  bankAssets,
  cw20Asset,
  maxAmount,
  prepareSend,
  SendError,
  sendSource,
  transferCost,
  type SendAsset,
} from "./send.ts"

type Review = Awaited<ReturnType<typeof prepareSend>>

export function SendPanel({
  account,
  slug,
  selection,
  back,
}: {
  account: Account
  slug: string
  selection?: BankSelection
  back: () => void
}) {
  const source = sendSource(account, slug)
  const matches =
    !selection || (selection.owner === account.address && selection.slug === slug)
  const preferred = selection?.denom
  function chooseBank(coins: SendAsset[]) {
    const next = preferred ? coins.find((coin) => coin.id === preferred) : coins[0]
    choose(next)
    if (preferred && !next)
      setError(
        "That token is no longer spendable in this account. Refresh or select another token.",
      )
  }
  const [bank, setBank] = useState<SendAsset[]>([])
  const [mode, setMode] = useState<"bank" | "cw20">("bank")
  const [contract, setContract] = useState("")
  const [asset, setAsset] = useState<SendAsset>()
  const [value, setValue] = useState("")
  const [to, setTo] = useState("")
  const [memo, setMemo] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState("")
  const [review, setReview] = useState<Review>()
  const [approved, approve] = useState(false)
  const [receipt, setReceipt] = useState<{ hash: string; message: string }>()
  const [copied, copy] = useState(false)
  const [, tick] = useState(0)
  const ready = useReviewReady(review)
  const task = useRef<AbortController | undefined>(undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  const cw20 = mode === "cw20"
  function choose(next?: SendAsset) {
    setAsset(next)
    setValue("")
    setError("")
  }
  async function run(
    label: string,
    fallback: string,
    fn: (signal: AbortSignal) => Promise<void>,
  ) {
    task.current?.abort()
    const controller = new AbortController()
    task.current = controller
    setBusy(label)
    setError("")
    try {
      await fn(controller.signal)
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof SendError ? e.message : fallback)
    } finally {
      if (!controller.signal.aborted) setBusy("")
    }
  }
  function load() {
    if (!matches || !source) return
    choose()
    if (!cw20) setBank([])
    void run(
      "Checking balance…",
      cw20
        ? "Could not load this CW20. Check the contract and try again."
        : "Could not read your spendable balances. Retry in a moment.",
      async (signal) => {
        if (cw20) {
          const token = await cw20Asset(account, contract.trim(), signal)
          if (!signal.aborted) choose(token)
        } else {
          const coins = await bankAssets(account, slug, signal)
          if (signal.aborted) return
          setBank(coins)
          chooseBank(coins)
        }
      },
    )
  }
  useEffect(() => {
    load()
    return () => task.current?.abort()
  }, [account, slug])
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [review, !!receipt])
  useEffect(() => {
    if (!review || receipt) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [review, receipt])
  if (!source || !matches) return <button onClick={back}>Back to Bank</button>
  const n = source.profile.network
  // Labels can come from the user. They must never enter the signing payload.
  const labelFor = (id: string) =>
    bankMetadata(source.profile, id, selection?.local ?? [], selection?.assets)
  const label = asset?.kind === "bank" ? labelFor(asset.id) : undefined
  const identity = label && (
    <div className="sendIdentity">
      <CoinLogo coin={label} />
      <div>
        <b>
          <bdi>{label.symbol}</bdi> · <bdi>{label.name}</bdi>
        </b>
        <small>
          {label.source}
          {label.source === "Local" && " · Check the bank denom"}
        </small>
      </div>
    </div>
  )
  const feeText = (amount: string) =>
    formatAmount(amount, n.stakeCurrency.coinDecimals) + " " + n.stakeCurrency.coinDenom
  const seconds = review ? Math.max(0, Math.ceil(review.remaining() / 1000)) : 0
  function inspect() {
    if (!asset || busy) return
    void run(
      "Preparing review…",
      "Could not verify this account, token or fee balance. Refresh and retry.",
      async (signal) => {
        const next = await prepareSend(
          account,
          slug,
          asset,
          value,
          to.trim(),
          memo,
          signal,
        )
        if (!signal.aborted) {
          approve(false)
          setReview(next)
        }
      },
    )
  }
  async function submit() {
    if (!review || !approved || !ready || busy || receipt) return
    setError("")
    setBusy("Confirming transfer…")
    try {
      const { hash, confirmation } = review.submit()
      setReceipt({ hash, message: "Waiting for confirmation…" })
      const message = await confirmation.catch(
        () =>
          "Confirmation unavailable. Check the transaction hash before sending again.",
      )
      setReceipt({ hash, message })
    } catch {
      setError("Review expired or signing failed. Review the transfer again.")
      approve(false)
      setReview(undefined)
    } finally {
      setBusy("")
    }
  }
  const cost = transferCost(slug, cw20)
  return (
    <section className="sendPanel" aria-label="Token transfer">
      <div className="row">
        <button className="sub" disabled={!!receipt && !!busy} onClick={back}>
          <ChevronLeft /> Bank
        </button>
        <strong>
          {n.name} · {slug === "pledge-2" ? "Test funds" : "Mainnet"}
        </strong>
      </div>
      <div className="sendCard">
        <h2 tabIndex={-1} ref={heading}>
          {receipt ? "Transfer status" : review ? "Review transfer" : "Send tokens"}
        </h2>
        <small>{n.id}</small>
        {error && <p role="alert">{error}</p>}
        {receipt && review ? (
          <>
            <strong role="status">{receipt.message}</strong>
            {identity}
            {label && <code>{review.asset.id}</code>}
            <b>
              {formatAmount(review.amount, review.asset.decimals)} {review.asset.symbol}
            </b>
            <small>Recipient</small>
            <code>{review.recipient}</code>
            <small>Transaction hash</small>
            <code>{receipt.hash}</code>
            <button
              className="sub"
              onClick={() =>
                navigator.clipboard.writeText(receipt.hash).then(
                  () => copy(true),
                  () => setError("Select and copy the hash manually."),
                )
              }
            >
              <Copy />
              {copied ? "Copied" : "Copy hash"}
            </button>
            <button disabled={!!busy} onClick={back}>
              Done
            </button>
          </>
        ) : review ? (
          <>
            {identity}
            <strong className="sendTotal">
              {formatAmount(review.amount, review.asset.decimals)}{" "}
              <bdi>{review.asset.symbol}</bdi>
            </strong>
            <dl>
              <div>
                <dt>Recipient</dt>
                <dd>
                  <code>{review.recipient}</code>
                </dd>
              </div>
              <div>
                <dt>{review.asset.kind === "cw20" ? "CW20 contract" : "Bank denom"}</dt>
                <dd>
                  <code>{review.asset.id}</code>
                </dd>
              </div>
              <div>
                <dt>Base units</dt>
                <dd>{review.amount}</dd>
              </div>
              <div>
                <dt>Network fee</dt>
                <dd>{feeText(review.fee)}</dd>
              </div>
              {review.asset.kind === "bank" && review.asset.id === n.denom && (
                <div>
                  <dt>Total debit</dt>
                  <dd>{feeText(String(BigInt(review.amount) + BigInt(review.fee)))}</dd>
                </div>
              )}
              <MemoRow memo={review.memo} />
              <SignerRows signer={review.signer} />
            </dl>
            <details>
              <summary>Transaction details</summary>
              <dl>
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
            {review.asset.kind === "cw20" && (
              <p className="swapWarning">
                Check the full contract address. Any contract can claim a token symbol.
                This calls transfer with no attached funds.
              </p>
            )}
            <p className="swapWarning">
              {slug === "pledge-2"
                ? "Other rehearsal networks share this chain ID and may accept this signature."
                : "This sends real funds. Transfers cannot be reversed."}{" "}
              The memo is public.
            </p>
            <label className="swapConsent">
              <input
                type="checkbox"
                checked={approved}
                disabled={!seconds}
                onChange={(e) => approve(e.target.checked)}
              />
              I checked the network, recipient, token, amount and fee.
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
              Sign and send on {n.name}
            </button>
            <button
              className="secondary"
              onClick={() => {
                setReview(undefined)
                approve(false)
              }}
            >
              Edit transfer
            </button>
          </>
        ) : (
          <>
            {slug === "terra2" && (
              <div role="group" className="tabs" aria-label="Token type">
                {(["bank", "cw20"] as const).map((kind) => (
                  <button
                    key={kind}
                    aria-pressed={mode === kind}
                    disabled={!!busy}
                    onClick={() => {
                      if (mode !== kind) {
                        setMode(kind)
                        if (kind === "bank") chooseBank(bank)
                        else choose()
                      }
                    }}
                  >
                    {kind === "bank" ? "Bank token" : "CW20"}
                  </button>
                ))}
              </div>
            )}
            {cw20 ? (
              <>
                <label>
                  Terra CW20 contract
                  <input
                    placeholder="terra1…"
                    autoComplete="off"
                    spellCheck={false}
                    value={contract}
                    disabled={!!busy}
                    onChange={(e) => {
                      setContract(e.target.value)
                      choose()
                    }}
                  />
                </label>
                <small>
                  Use a contract you trust. Loading shares your address with the Terra
                  RPC.
                </small>
                <button
                  className="secondary"
                  disabled={!!busy || !contract.trim()}
                  onClick={load}
                >
                  {asset ? "Refresh token" : "Load token"}
                </button>
              </>
            ) : bank.length ? (
              <label>
                Bank token
                <select
                  disabled={!!busy}
                  value={asset?.id ?? ""}
                  onChange={(e) => choose(bank.find((a) => a.id === e.target.value))}
                >
                  {!asset && (
                    <option value="" disabled>
                      Select a bank token
                    </option>
                  )}
                  {bank.map((a) => {
                    const name = labelFor(a.id)
                    return (
                      <option key={a.id} value={a.id}>
                        {name ? name.symbol + " · " + name.name + " · " + a.id : a.id}
                      </option>
                    )
                  })}
                </select>
              </label>
            ) : !busy && !error ? (
              <small>No spendable bank tokens in this account.</small>
            ) : null}
            {!cw20 && !busy && !asset && (
              <button className="secondary" onClick={load}>
                <RefreshCw />
                Refresh balance
              </button>
            )}
            {asset && (
              <>
                <div className="sendBalance">
                  {identity}
                  <small>Available in this account</small>
                  <strong>
                    {formatAmount(asset.balance, asset.decimals)}{" "}
                    <bdi>{asset.symbol}</bdi>
                  </strong>
                  <code>{asset.id}</code>
                  {label &&
                    (label.symbol !== asset.symbol ||
                      label.decimals !== asset.decimals) && (
                      <small>
                        {asset.symbol === "base units"
                          ? "Enter whole base units. Bank’s display decimals don’t apply to transfers."
                          : "Enter the amount in " +
                            asset.symbol +
                            " (" +
                            asset.decimals +
                            " decimals). Bank labels don’t change transfer units."}
                      </small>
                    )}
                  {cw20 && (
                    <small>Contract-reported token · {asset.decimals} decimals</small>
                  )}
                </div>
                <label>
                  Recipient on {n.name}
                  <input
                    value={to}
                    disabled={!!busy}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => {
                      setTo(e.target.value)
                      setError("")
                    }}
                    placeholder={n.prefix + "1…"}
                  />
                </label>
                <div>
                  <div className="row">
                    <label htmlFor="sendAmount">Amount · {asset.symbol}</label>
                    <button
                      className="sub"
                      disabled={!!busy}
                      onClick={() => {
                        setValue(maxAmount(asset, slug))
                        setError("")
                      }}
                    >
                      Max
                    </button>
                  </div>
                  <input
                    id="sendAmount"
                    disabled={!!busy}
                    value={value}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    onChange={(e) => {
                      setValue(e.target.value)
                      setError("")
                    }}
                  />
                </div>
                <label>
                  Memo (optional, public)
                  <input
                    value={memo}
                    disabled={!!busy}
                    autoComplete="off"
                    onChange={(e) => {
                      setMemo(e.target.value)
                      setError("")
                    }}
                    placeholder="Required by some exchanges"
                  />
                </label>
                <div className="row">
                  <small>Network fee</small>
                  <b>{feeText(String(cost.fee))}</b>
                </div>
                <button disabled={!!busy || !value || !to.trim()} onClick={inspect}>
                  Review transfer
                </button>
              </>
            )}
            {busy && <p role="status">{busy}</p>}
          </>
        )}
      </div>
    </section>
  )
}
