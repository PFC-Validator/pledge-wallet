import { BridgePanel } from "./BridgePanel"
import { Voting } from "./GovernancePanel"
import { SwapPanel } from "./SwapPanel"
import type { Tab } from "./walletTabs.ts"
import { HomeTabs, savedPanels } from "./HomeTabs"
import { balanceAddress } from "./balances.ts"
import { Balances, bankProfiles, SpendableAmount } from "./BalancePanel"
import { LocalTokens } from "./LocalTokens"
import { useReviewReady } from "./reviewDecision"
import { reviewRemaining } from "./reviewTime"
import { takeFormData } from "./privateForm"
import { idleMinutes, useIdleLock } from "./idle"
import { SignerRows, MemoRow } from "./ReviewRows.tsx"
import { builtins, rehearsalId } from "./networks.ts"
import { useState, useEffect, useRef, type FormEvent, type ReactNode } from "react"
import { version } from "./package.json"
import { createRoot } from "react-dom/client"
import { QRCodeSVG } from "qrcode.react"
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy as CopyIcon,
  Coins,
  Download,
  FileKey2,
  KeyRound,
  LockKeyhole,
  PenLine,
  Plus,
  QrCode,
  ShieldCheck,
  Vote,
  Layers,
  HardDrive,
  ChevronRight,
  ChevronLeft,
} from "lucide-react"
import useTimeout from "../src/utils/hooks/useTimeout"
import { PhraseSetup, type SetupMode } from "./PhraseSetup"
import {
  selectCosmos118,
  addAccount,
  restoreCollection,
  saveCollection,
  lockAll,
  maxBackupSize,
  type Collection,
  type Account,
} from "./account.ts"
import { Wallets } from "./Wallets"
import {
  readSavedCopy,
  requireSameCopy,
  updateSavedCopy,
  savedWalletsKey,
} from "./savedCopy"
import { useConnections, Approval, inExtension } from "./connections"
import { prepare, chainId, terraChain, votes, type Draft } from "./transaction.ts"

const defaults: Draft = {
  action: "Send",
  target: "",
  amount: "",
  vote: "",
  memo: "",
  fee: "28000",
  gas: "300000",
  accountNumber: "",
  sequence: "",
}

function download(name: string, contents: string) {
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([contents], { type: "application/json" }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

function Copy({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState("")
  useTimeout(() => setStatus(""), status ? 2500 : null)
  return (
    <button
      className="sub"
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setStatus("Copied")
        } catch {
          setStatus("Select and copy manually")
        }
      }}
    >
      {status === "Copied" ? <Check /> : <CopyIcon />}
      {status || label}
    </button>
  )
}

type Panel =
  | "vote"
  | "bridge"
  | "swap"
  | "swap-review"
  | "protect"
  | "chains"
  | "tokens"
  | "home"
  | "backup"
  | "restore"
  | "saved"
  | "qr"

function AccountPanel({
  panel,
  setPanel,
  setup,
  book,
  visible,
  onChange,
  selectBook,
  focus,
  updateFocus,
  manage,
  title,
}: {
  book?: Collection
  visible: boolean
  setup: (mode: SetupMode) => void
  focus: string
  updateFocus: (s: string) => void
  selectBook: (book: Collection) => void
  onChange: (book?: Collection, promptSave?: boolean) => void
  manage: () => void
  title?: string
  panel: Panel
  setPanel: (panel: Panel) => void
}) {
  const account = book?.active
  const [homeTab, setHomeTab] = useState<Tab>()

  const [previous, restore] = useState<Account>()
  const [cosmos, setCosmos] = useState<Account>()
  const profile = inExtension ? bankProfiles().find((c) => c.slug === focus) : undefined
  const display = account && profile ? balanceAddress(account, profile) : undefined
  const shownAddress = display ?? account?.address ?? ""
  const companion = previous ?? cosmos
  function setFocus(slug: string) {
    const network = bankProfiles().find((p) => p.slug === slug)?.network
    if (!network || !book) return
    setNotice("")
    if (network.coin === 118) {
      try {
        const selected = selectCosmos118(book)
        if (selected.active !== book.active) {
          restore(book.active)
          setCosmos(selected.active)
          selectBook(selected)
        }
      } catch (e) {
        setNotice((e as Error).message)
      }
    } else if (previous) {
      selectBook({ ...book, active: previous })
      restore(undefined)
    }
    updateFocus(slug)
  }
  const actionChain = focus === "pledge-2" || focus === "terra2" ? focus : undefined
  const [proposalId, setProposalId] = useState("")
  const [panels, updatePanels] = useState(() => (inExtension ? savedPanels() : []))
  const [notice, setNotice] = useState("")
  const [snapshot, setSnapshot] = useState(readSavedCopy)
  const saved = snapshot != null
  useEffect(() => {
    if (!inExtension || panel !== "home") return
    const refresh = (event?: StorageEvent) => {
      if (!event?.key || event.key === savedWalletsKey) setSnapshot(readSavedCopy())
    }
    refresh()
    window.addEventListener("storage", refresh)
    return () => window.removeEventListener("storage", refresh)
  }, [panel])
  const active = useRef(true)
  useEffect(
    () => () => {
      active.current = false
    },
    [],
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  function home() {
    setPanel("home")
    setError("")
  }
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await action()
      if (panel !== "restore") home()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const data = takeFormData(e.currentTarget)
    const password = String(data.get("password"))
    void run(async () => {
      if (panel === "protect" && book) {
        if (password !== data.get("confirm")) throw Error("Passwords do not match.")
        requireSameCopy(snapshot)
        if (
          snapshot != null &&
          !confirm(
            "Replace the saved wallets with every wallet open now? Accounts missing from this session will be lost from the saved copy. Keep a separate backup first.",
          )
        )
          return
        const encrypted = await saveCollection(book, password)
        if (
          active.current &&
          (await updateSavedCopy(snapshot, encrypted, () => active.current))
        ) {
          setSnapshot(encrypted)
          setNotice("Wallets encrypted and saved on this device.")
        }
      } else if (account) {
        if (password !== data.get("confirm")) throw Error("Passwords do not match.")
        const file = await account.backup(password)
        if (active.current)
          download("pledge-" + account.address.slice(-8) + ".json", file)
      } else {
        const file = data.get("file") as File
        if (file?.size > maxBackupSize) throw Error("Choose a Pledge Wallet backup.")
        if (panel === "saved") requireSameCopy(snapshot)
        const collection = await restoreCollection(
          panel === "saved" ? (snapshot ?? "") : await file.text(),
          password,
        )
        if (!active.current) return lockAll(collection)
        try {
          if (panel === "saved") requireSameCopy(snapshot)
          onChange(collection, panel === "restore")
        } catch (error) {
          lockAll(collection)
          throw error
        }
      }
    })
  }
  function lock() {
    onChange()
    home()
  }
  return (
    <aside>
      <section className={account ? "wallet" : "wallet locked"}>
        <svg className="art" viewBox="-145 -145 290 290" aria-hidden="true">
          {Array.from({ length: 60 }, (_, i) => (
            <ellipse
              key={i}
              cx={20}
              cy={0}
              rx={115}
              ry={54}
              transform={`rotate(${i * 6})`}
              fill="none"
              stroke="currentColor"
              strokeWidth={0.9}
            />
          ))}
        </svg>
        {account ? (
          <details
            className="accountDetails"
            onToggle={(e) => {
              if (!e.currentTarget.open && panel === "qr") home()
            }}
          >
            <summary>
              <bdi>{title}</bdi>
              <code>{shownAddress.slice(0, 5) + "…" + shownAddress.slice(-5)}</code>
              <ChevronRight aria-hidden="true" />
            </summary>
            <div className="accountBody">
              <div className="walletTop">
                <span>
                  <KeyRound />
                  Active account
                </span>
                <code>{account.label}</code>
              </div>
              {account.custom && !display ? (
                <p>
                  This short ID uses the wallet’s Cosmos prefix. Connect a dApp to see
                  the address for its chain.
                </p>
              ) : (
                <code className="address">{shownAddress}</code>
              )}
              {account.path && <small className="path">{account.path}</small>}
              {(!account.custom || display) &&
                (!profile || !!display) &&
                (panel === "home" || panel === "qr") && (
                  <div className="row">
                    <Copy text={shownAddress} label="Copy address" />
                    <button
                      className="sub"
                      onClick={() => setPanel(panel === "qr" ? "home" : "qr")}
                    >
                      <QrCode />
                      Receive
                    </button>
                  </div>
                )}
            </div>
          </details>
        ) : (
          <>
            <div className="walletTop">
              <span>
                <LockKeyhole />
                Locked
              </span>
            </div>
            <h2>{saved ? "Unlock your wallets" : "Set up your wallet"}</h2>
            <p>
              {saved
                ? "Use your password to open the encrypted copy on this device."
                : "Create a new account or bring an existing one to this device."}
            </p>
          </>
        )}
      </section>
      <section className="actions" data-panel={panel}>
        {panel === "home" &&
          (!account ? (
            <>
              {snapshot === undefined && (
                <p role="alert">
                  Extension storage is unavailable. Try again or restore a backup file.
                </p>
              )}
              {saved && (
                <button onClick={() => setPanel("saved")}>
                  <KeyRound />
                  Unlock saved wallets{" "}
                  <ArrowRight className="next" aria-hidden="true" />
                </button>
              )}
              <button
                className={saved ? "secondary" : undefined}
                disabled={busy}
                onClick={() => setup("create")}
              >
                <Plus />
                Create test account <ArrowRight className="next" aria-hidden="true" />
              </button>
              <button className="secondary" onClick={() => setup("recover")}>
                <KeyRound />
                Recover from seed phrase{" "}
                <ChevronRight className="next" aria-hidden="true" />
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => setPanel("restore")}
              >
                <FileKey2 />
                Restore from file <ChevronRight className="next" aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              {notice && <p role="status">{notice}</p>}
              {inExtension && visible && (
                <HomeTabs
                  key={focus === "terra2" ? "terra2" : "pledge-2"}
                  companion={companion}
                  focus={focus}
                  setFocus={setFocus}
                  selection={homeTab}
                  setSelection={setHomeTab}
                  viewProposal={(id) => {
                    setProposalId(id)
                    setPanel("vote")
                    window.scrollTo(0, 0)
                  }}
                  open={(p) => {
                    setPanel(p)
                    window.scrollTo(0, 0)
                  }}
                  panels={panels}
                  update={updatePanels}
                  account={account}
                  manage={() => setPanel("chains")}
                />
              )}
              <button onClick={manage}>
                <Layers />
                Wallets <ChevronRight className="next" aria-hidden="true" />
              </button>
              {!panels.includes("tokens") && (
                <button className="secondary" onClick={() => setPanel("tokens")}>
                  <Coins /> My tokens{" "}
                  <ChevronRight className="next" aria-hidden="true" />
                </button>
              )}
              {inExtension && (
                <button
                  className="secondary"
                  onClick={() => {
                    setSnapshot(readSavedCopy())
                    setNotice("")
                    setPanel("protect")
                  }}
                >
                  <KeyRound />
                  {saved ? "Update saved wallets" : "Save in extension"}
                  <ChevronRight className="next" aria-hidden="true" />
                </button>
              )}
              <button className="secondary" onClick={() => setPanel("backup")}>
                <Download />
                Save encrypted backup{" "}
                <ChevronRight className="next" aria-hidden="true" />
              </button>
              <button className="sub" onClick={lock}>
                <LockKeyhole />
                Lock wallet
              </button>
              <small>
                Auto-lock after {idleMinutes} minutes of inactivity.{" "}
                {account.path
                  ? "Choose Wallets → Save all wallets to keep your collection."
                  : "Keep your backup file and password. This earlier account has no recovery phrase."}
              </small>
            </>
          ))}
        {panel === "bridge" && account && inExtension && visible && (
          <BridgePanel
            key={account.address + focus}
            account={account}
            focus={focus}
            switchChain={setFocus}
            back={home}
          />
        )}
        {panel === "vote" && account && inExtension && visible && actionChain && (
          <Voting
            chain={actionChain}
            key={actionChain + proposalId}
            id={proposalId}
            account={account}
            back={home}
          />
        )}
        {(panel === "swap" || panel === "swap-review") &&
          account &&
          inExtension &&
          visible &&
          actionChain && (
            <SwapPanel
              chain={actionChain}
              setChain={setFocus}
              setReviewing={(active) => setPanel(active ? "swap-review" : "swap")}
              account={account}
              back={home}
            />
          )}
        {panel === "chains" && account && (
          <Balances
            companion={companion}
            focus={focus}
            setFocus={setFocus}
            account={account}
            editing
            manage={home}
          />
        )}
        {panel === "protect" && account && (
          <form onSubmit={submit} className="vault">
            <h3>{saved ? "Update saved wallets" : "Set a wallet password"}</h3>
            <small>
              Encrypt all open wallets on this device. Use a long, unique password and
              keep a separate backup. We cannot reset your password.
            </small>
            <small>
              Home checks the public Pledge-2 menu. Balance queries stay off until
              enabled in Manage chains.
            </small>
            {saved && (
              <p role="alert">
                Saving replaces the existing copy, including wallets missing from this
                session.
              </p>
            )}
            {snapshot === undefined ? (
              <p role="alert">
                Extension storage is unavailable. Save a backup file instead.
              </p>
            ) : (
              <>
                <label>
                  Wallet password
                  <input
                    type="password"
                    required
                    minLength={12}
                    maxLength={1024}
                    autoComplete="new-password"
                    name="password"
                    placeholder="At least 12 characters"
                  />
                </label>
                <label>
                  Confirm wallet password
                  <input
                    type="password"
                    required
                    minLength={12}
                    maxLength={1024}
                    autoComplete="new-password"
                    name="confirm"
                  />
                </label>
                <button disabled={busy}>
                  <LockKeyhole />
                  {busy ? "Encrypting…" : "Encrypt and save"}
                </button>
              </>
            )}
            <button className="sub" type="button" disabled={busy} onClick={home}>
              Use this session only
            </button>
          </form>
        )}
        {panel === "qr" && account && (
          <>
            <QRCodeSVG value={shownAddress} size={176} />
            <button className="sub" onClick={home}>
              Close QR code
            </button>
          </>
        )}
        {(panel === "backup" || panel === "restore" || panel === "saved") && (
          <form onSubmit={submit}>
            <h3>
              {account
                ? "Save encrypted backup"
                : panel === "saved"
                  ? "Unlock saved wallets"
                  : "Restore a backup"}
            </h3>
            {account && (
              <small>
                This file restores only this account. To keep every account and derive
                more, use Wallets → Save all wallets.
              </small>
            )}
            {panel === "restore" && (
              <label>
                Wallet backup
                <input required name="file" type="file" accept=".json" />
              </label>
            )}
            <label>
              Password
              <input
                type="password"
                name="password"
                minLength={12}
                required
                autoComplete={account ? "new-password" : "current-password"}
                placeholder="At least 12 characters"
              />
            </label>
            {account && (
              <label>
                Confirm password
                <input
                  type="password"
                  name="confirm"
                  required
                  autoComplete="new-password"
                />
              </label>
            )}
            <button disabled={busy}>
              {busy ? "Working…" : account ? "Download backup" : "Unlock account"}
            </button>
            {panel === "saved" && (
              <button
                type="button"
                className="sub"
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      "Remove the encrypted copy from this extension? Keep your recovery phrases or backup file.",
                    )
                  ) {
                    void run(async () => {
                      if (await updateSavedCopy(snapshot, null, () => active.current))
                        setSnapshot(null)
                    })
                  }
                }}
              >
                Forget saved wallets
              </button>
            )}
            <button type="button" className="sub" disabled={busy} onClick={home}>
              Cancel
            </button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
      <div className="note">
        <ShieldCheck />
        <div>
          <strong>Use test accounts only</strong>
          <p>
            Keep funded accounts and validator keys out.{" "}
            {inExtension
              ? "Sites can submit approved transactions."
              : "No transaction is sent."}
          </p>
        </div>
      </div>
    </aside>
  )
}

function Field({
  label,
  unit,
  children,
}: {
  label: string
  unit?: string
  children: ReactNode
}) {
  return (
    <label>
      {label}
      <span className="field">
        {children}
        {unit && <span>{unit}</span>}
      </span>
    </label>
  )
}

function Transaction({
  account,
  showBalance,
}: {
  account?: Account
  showBalance: boolean
}) {
  const [draft, setDraft] = useState(defaults)
  const [pending, setPending] = useState<
    ReturnType<typeof prepare> & { remaining: () => number }
  >()
  const [result, setResult] = useState<ReturnType<ReturnType<typeof prepare>["sign"]>>()
  const [error, setError] = useState("")
  const ready = useReviewReady(result ? undefined : pending)
  const isVote = draft.action === "Vote"
  const destination = isVote
    ? "Proposal ID"
    : draft.action === "Send"
      ? "Recipient address"
      : "Validator address"
  function input(name: keyof Draft, placeholder: string, numeric = true) {
    return (
      <input
        name={name}
        required={name !== "memo"}
        autoComplete="off"
        spellCheck={false}
        inputMode={numeric ? "numeric" : "text"}
        placeholder={placeholder}
        value={draft[name]}
        onChange={(e) => {
          setDraft({ ...draft, [name]: e.target.value })
          setError("")
        }}
      />
    )
  }
  function review(e: FormEvent) {
    e.preventDefault()
    if (!account) return
    try {
      setPending({ ...prepare(account, draft), remaining: reviewRemaining() })
      setError("")
    } catch (e) {
      setError((e as Error).message)
    }
  }
  function expireReview() {
    setPending(undefined)
    setError("Review expired. Check your transaction again before signing.")
  }
  useEffect(() => {
    if (!pending || result) return
    const check = () => {
      if (pending.remaining() <= 0) expireReview()
    }
    const timer = window.setTimeout(expireReview, Math.max(0, pending.remaining()))
    window.addEventListener("focus", check)
    window.addEventListener("pageshow", check)
    document.addEventListener("visibilitychange", check)
    return () => {
      clearTimeout(timer)
      window.removeEventListener("focus", check)
      window.removeEventListener("pageshow", check)
      document.removeEventListener("visibilitychange", check)
    }
  }, [pending, result])
  function sign() {
    if (!pending || result || !ready) return
    if (pending.remaining() <= 0) return expireReview()
    try {
      setResult(pending.sign())
      setError("")
    } catch (e) {
      setError((e as Error).message)
    }
  }
  if (pending && account) {
    const d = pending.draft
    const rows = [
      [destination, d.target],
      isVote ? ["Vote", d.vote] : ["Amount", d.amount + " uluna"],
      ["Fee", d.fee + " uluna"],
      ["Gas limit", d.gas],
      ["Account number", d.accountNumber],
      ["Sequence", d.sequence],
    ]
    return (
      <section className="tx">
        <h2>
          {result ? (
            <>
              <Check />
              Transaction signed
            </>
          ) : (
            "Review transaction"
          )}
        </h2>
        {result ? (
          <>
            <p>
              {account.label} signature verified locally. Nothing has been broadcast.
              Only submit these bytes to your intended Pledge node.
            </p>
            <label>
              Signed transaction · Base64 TxRaw
              <textarea
                rows={6}
                readOnly
                value={result.tx_bytes}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <div className="row">
              <Copy text={result.tx_bytes} label="Copy bytes" />
              <button
                onClick={() =>
                  download("pledge-tx.json", JSON.stringify(result, null, 2))
                }
              >
                <Download />
                Download REST JSON
              </button>
            </div>
            <button
              className="secondary"
              onClick={() => {
                setDraft({ ...defaults, accountNumber: d.accountNumber })
                setPending(undefined)
                setResult(undefined)
              }}
            >
              New transaction
            </button>
          </>
        ) : (
          <>
            <dl>
              <div>
                <dt>Chain ID</dt>
                <dd>{chainId}</dd>
              </div>
              <SignerRows signer={account} />
              {[["Action", d.action], ...rows].map(([label, text]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
              <MemoRow memo={d.memo} />
            </dl>
            <p className="warning">
              {chainId === rehearsalId
                ? "Other rehearsal networks share this chain ID. A signature may work on more than one network."
                : "Verify the network and transaction before signing."}{" "}
              This review expires after two minutes.
            </p>
            {error && <p role="alert">{error}</p>}
            <div className="row">
              <button
                className="secondary"
                onClick={() => {
                  setPending(undefined)
                  setError("")
                }}
              >
                <ChevronLeft />
                Edit
              </button>
              <button disabled={!ready} onClick={sign}>
                <PenLine />
                Sign with {account.label}
              </button>
            </div>
          </>
        )}
      </section>
    )
  }
  return (
    <section className="tx">
      <h2>New transaction</h2>
      <div className="tabs">
        {(["Send", "Delegate", "Vote"] as const).map((action, i) => (
          <button
            key={action}
            type="button"
            aria-pressed={draft.action === action}
            onClick={() => {
              if (draft.action !== action)
                setDraft({ ...draft, action, target: "", amount: "", vote: "" })
              setError("")
            }}
          >
            {[<ArrowUpRight />, <Layers />, <Vote />][i]}
            {action}
          </button>
        ))}
      </div>
      <form onSubmit={review}>
        <Field label={destination}>
          {input(
            "target",
            isVote
              ? "Proposal number"
              : draft.action === "Send"
                ? "terra1…"
                : "terravaloper1…",
            isVote,
          )}
        </Field>
        {isVote ? (
          <Field label="Your vote">
            <select
              required
              value={draft.vote}
              onChange={(e) => setDraft({ ...draft, vote: e.target.value })}
            >
              <option value="">Choose an option</option>
              {Object.keys(votes).map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
        ) : (
          <div className="manualAmount">
            <Field label="Amount" unit="uluna">
              {input("amount", "0")}
            </Field>
            {showBalance && account && (
              <SpendableAmount
                slug="pledge-2"
                account={account}
                asset={{ denom: "uluna", symbol: "uluna", decimals: 0 }}
              />
            )}
          </div>
        )}
        <Field label="Memo (optional)">{input("memo", "Public message", false)}</Field>
        <div className="pair">
          <Field label="Account number">{input("accountNumber", "Required")}</Field>
          <Field label="Sequence">{input("sequence", "Required")}</Field>
        </div>
        <div className="pair">
          <Field label="Fee" unit="uluna">
            {input("fee", "Fee")}
          </Field>
          <Field label="Gas limit">{input("gas", "Gas limit")}</Field>
        </div>
        <small>
          Use current account and fee details from your Pledge node. Fee and gas values
          are editable examples.
        </small>
        {error && <p role="alert">{error}</p>}
        <button disabled={!account}>
          Review transaction
          <ArrowRight />
        </button>
      </form>
    </section>
  )
}

function Wallet() {
  const [book, setBook] = useState<Collection>()
  const [manage, setManage] = useState(false)
  const account = book?.active
  const group = book?.groups.find((g) => g.accounts.includes(book.active))
  const [setup, setSetup] = useState<SetupMode>()
  const [session, setSession] = useState(0)
  const [timedOut, setTimedOut] = useState(false)
  const [focus, updateFocus] = useState("pledge-2")
  const [panel, setPanel] = useState<Panel>("home")
  const [compose, setCompose] = useState(false)
  const privateScreen =
    !!setup || manage || (panel !== "home" && panel !== "swap") || compose
  const { warning, expireIfIdle } = useIdleLock(!!book || privateScreen, () => {
    change()
    setTimedOut(true)
  })
  const { prompt, sites, disconnect, disconnectSite, expiredOrigin } = useConnections(
    account,
    expireIfIdle,
    privateScreen ? "blocked" : panel === "swap" ? "connect" : "all",
  )
  const hub = (account?.hub || account?.custom) && !prompt && !setup && !manage
  const manual = !!chainId && !account?.hub && !account?.custom
  const cosmosCoin =
    prompt && prompt.chainId !== terraChain && prompt.chainId !== chainId
      ? prompt.network.coin
      : undefined
  const terraRequest = prompt?.chainId === terraChain
  function change(next?: Collection, promptSave = false) {
    updateFocus(next?.active.hub ? "cosmoshub" : "pledge-2")
    setPanel(inExtension && next && promptSave && !prompt ? "protect" : "home")
    setTimedOut(false)
    if (!next && book) lockAll(book)
    setSetup(undefined)
    setManage(false)
    window.scrollTo(0, 0)
    setSession((n) => n + 1)
    setCompose(false)
    setBook(next)
  }
  useEffect(() => {
    function clear() {
      change()
    }
    window.addEventListener("pagehide", clear)
    return () => window.removeEventListener("pagehide", clear)
  }, [book])
  function showWallets() {
    prompt?.decide(false)
    setManage(true)
    window.scrollTo(0, 0)
  }
  return (
    <>
      <header>
        <div>
          <h1>
            <svg aria-hidden="true" viewBox="0 0 64 64">
              <rect width="64" height="64" rx="14" fill="#3545d7" />
              <path
                fill="#fffdf2"
                fillRule="evenodd"
                d="M16 12H42L52 22V32L42 42H28V47L16 55ZM28 22V32H42V22Z"
              />
              <path fill="#a4b4ff" d="M42 12L52 22V32H42Z" />
              <path fill="#c9d2ff" d="M28 32H42L52 22V32L42 42H28Z" />
              <path fill="#dbe0ff" d="M16 12L28 22V32L16 44Z" />
            </svg>
            Pledge Wallet
          </h1>
          <span className="signing-mode">
            <HardDrive aria-hidden="true" />
            Local signing
          </span>
        </div>
      </header>
      <main className={inExtension || !manual ? "compact" : undefined}>
        <div
          className="network"
          hidden={
            panel === "tokens" ||
            (!prompt && inExtension && !!account) ||
            (!prompt && !chainId && !hub)
          }
        >
          <b>
            {hub
              ? account?.custom
                ? "Cosmos account"
                : "Cosmos Hub"
              : terraRequest
                ? "Terra mainnet"
                : prompt?.network.custom
                  ? "Site-suggested chain"
                  : (prompt?.network.name ??
                    builtins.get(chainId)?.name ??
                    "Cosmos wallet")}
          </b>
          <code>
            {hub
              ? account?.custom
                ? account.pathLabel
                : "cosmoshub-4"
              : (prompt?.chainId ??
                (chainId || (inExtension ? "Connect a dApp" : "Account management")))}
          </code>
        </div>
        {expiredOrigin && !setup && !manage && !timedOut && (
          <div className="idle-notice" role="status">
            <span>
              The request from <bdi>{expiredOrigin}</bdi> expired. Start again from the
              site.
            </span>
          </div>
        )}
        {warning && (
          <div className="idle-notice" role="alert">
            <LockKeyhole aria-hidden="true" />
            <span>
              Wallet locks in under a minute. Use the wallet to stay unlocked.
            </span>
          </div>
        )}
        {timedOut && !setup && !account && (
          <div className="idle-notice" role="status">
            <LockKeyhole aria-hidden="true" />
            <span>
              Wallet locked after {idleMinutes} minutes of inactivity. All sites
              disconnected.
            </span>
          </div>
        )}
        {setup && (
          <PhraseSetup
            terra={terraRequest}
            cosmosCoin={cosmosCoin}
            connecting={!!prompt}
            mode={setup}
            cancel={() => setSetup(undefined)}
            open={(a, root, name) => change(addAccount(book, a, root, name), true)}
          />
        )}
        {panel === "tokens" && account && (
          <LocalTokens
            profile={bankProfiles().find((c) => c.slug === focus)}
            key={account.address}
            signer={account}
            online={inExtension}
            download={download}
            back={() => setPanel("home")}
          />
        )}
        {manage && book && !setup && (
          <Wallets
            book={book}
            setup={setSetup}
            change={change}
            close={() => setManage(false)}
            download={download}
          />
        )}
        {!setup && !manage && prompt && (
          <>
            <Approval prompt={prompt} account={account} />
            {account && (
              <button className="sub wide" onClick={showWallets}>
                Reject and switch account
              </button>
            )}
          </>
        )}
        <div
          className={hub ? "layout hubLayout" : "layout"}
          key={session}
          hidden={!!setup || manage || panel === "tokens"}
        >
          <div hidden={(!!prompt && !!account) || compose}>
            <AccountPanel
              panel={panel}
              setPanel={setPanel}
              manage={showWallets}
              title={group?.name}
              setup={setSetup}
              book={book}
              visible={(!prompt || panel === "swap") && !setup && !manage && !compose}
              focus={focus}
              updateFocus={updateFocus}
              selectBook={setBook}
              onChange={change}
            />
            {inExtension && account && panel === "home" && (
              <>
                {manual && (
                  <button className="wide" onClick={() => setCompose(true)}>
                    New transaction <ArrowRight />
                  </button>
                )}
                {!!sites.length && (
                  <section className="connections">
                    <strong>Connected sites</strong>
                    {sites.map((site) => (
                      <div className="siteGrant" key={site.origin + " " + site.chainId}>
                        <div>
                          <code>{site.origin}</code>
                          <small>
                            {site.chainId}
                            {site.pages > 1 ? " · " + site.pages + " pages" : ""}
                          </small>
                        </div>
                        <button
                          className="sub"
                          aria-label={
                            "Disconnect " + site.origin + " on " + site.chainId
                          }
                          onClick={() => disconnectSite(site)}
                        >
                          Disconnect
                        </button>
                      </div>
                    ))}
                    <button className="sub" onClick={disconnect}>
                      Disconnect all
                    </button>
                  </section>
                )}
              </>
            )}
          </div>
          {hub && !inExtension && (
            <section className="tx hubNote">
              <h3>{account.custom ? "Custom Cosmos account" : "Cosmos Hub address"}</h3>
              <p>
                Use the extension to connect to a compatible dApp. Verify the address
                and network in the connection request.
              </p>
            </section>
          )}
          <div hidden={!manual || !!prompt || (inExtension && !compose)}>
            {inExtension && (
              <button className="sub" onClick={() => setCompose(false)}>
                <ChevronLeft />
                Wallet
              </button>
            )}
            {manual && (
              <Transaction
                account={account}
                showBalance={
                  inExtension && compose && !prompt && chainId === rehearsalId
                }
              />
            )}
          </div>
        </div>
        <footer>
          Pledge Wallet · <span>v{version}</span>
        </footer>
      </main>
    </>
  )
}
createRoot(document.getElementById("root")!).render(
  window.top === window.self && crypto.subtle ? (
    <Wallet />
  ) : (
    <p>Open this file directly in a browser with Web Crypto support.</p>
  ),
)
