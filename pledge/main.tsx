import { PortfolioPanel } from "./PortfolioPanel"
import { StakePanel } from "./StakePanel"
import { ConvertPanel } from "./ConvertPanel"
import { PairKeystone, DeviceExchange } from "./KeystonePanel"
import type { KeystoneAccount, Signer } from "./keystone.ts"
import { SendPanel } from "./SendPanel"
import { BridgePanel } from "./BridgePanel"
import { Voting } from "./GovernancePanel"
import { SwapPanel } from "./SwapPanel"
import type { Tab } from "./walletTabs.ts"
import { HomeTabs, savedPanels } from "./HomeTabs"
import { chains, repairSavedRoutes, useChains } from "./chainPreferences.ts"
import { balanceAddress } from "./balances.ts"
import { Balances, SpendableAmount, type BankSelection } from "./BalancePanel"
import { LocalTokens } from "./LocalTokens"
import { useReviewReady } from "./reviewDecision"
import { reviewRemaining } from "./reviewTime"
import { VaultForm } from "./VaultForm"
import { protection, hasEasyRoot } from "./deviceVault.ts"
import { EasyWallet, SpendingWarning } from "./EasyWallet"
import { takeFormData } from "./privateForm"
import { idleMinutes, useIdleLock } from "./idle"
import { SignerRows, MemoRow } from "./ReviewRows.tsx"
import { builtins, rehearsalId, hubChain } from "./networks.ts"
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
  Eye,
  FileKey2,
  Fingerprint,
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
  lockAll,
  maxBackupSize,
  type Collection,
  type Account,
} from "./account.ts"
import { Wallets } from "./Wallets"
import { readSavedCopy, savedWalletsKey } from "./savedCopy"
import { SitePermissions } from "./SitePermissions"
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
  | "sites"
  | "easy-create"
  | "easy-restore"
  | "easy-access"
  | "vote"
  | "send"
  | "portfolio"
  | "stake"
  | "convert"
  | "bridge"
  | "swap"
  | "swap-review"
  | "protect"
  | "access"
  | "quick"
  | "chains"
  | "tokens"
  | "home"
  | "backup"
  | "restore"
  | "saved"
  | "qr"

function WalletArt() {
  return (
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
  )
}

function AccountPanel({
  permissions,
  pair,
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
  permissions?: ReactNode
  pair: () => void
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
  const [portfolioTab, setPortfolioTab] = useState<Tab>("bank.v1")

  const [previous, restore] = useState<Account>()
  const [cosmos, setCosmos] = useState<Account>()
  const { profiles } = useChains()
  const profile = inExtension ? profiles.find((c) => c.slug === focus) : undefined
  const display = account && profile ? balanceAddress(account, profile) : undefined
  const shownAddress = display ?? account?.address ?? ""
  const companion = previous ?? cosmos
  function setFocus(slug: string) {
    const network = chains().profiles.find((p) => p.slug === slug)?.network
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
  const [sendSelection, setSendSelection] = useState<BankSelection>()
  const [proposalId, setProposalId] = useState("")
  const [panels, updatePanels] = useState(() => (inExtension ? savedPanels() : []))
  const [notice, setNotice] = useState("")
  const [snapshot, setSnapshot] = useState(readSavedCopy)
  const saved = snapshot != null
  const policy = protection(snapshot)
  const easy = policy?.method === "easy"
  const platformCredentials =
    inExtension && visible && __EXTENSION_PROTOCOL__ === "chrome-extension:"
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
    setSendSelection(undefined)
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
      if (account) {
        if (password !== data.get("confirm")) throw Error("Passwords do not match.")
        const file = await account.backup(password)
        if (active.current)
          download("pledge-" + account.address.slice(-8) + ".json", file)
      } else {
        const file = data.get("file") as File
        if (file?.size > maxBackupSize) throw Error("Choose a Pledge Wallet backup.")
        const collection = await restoreCollection(await file.text(), password)
        if (!active.current) return lockAll(collection)
        try {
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
      <section
        hidden={panel.startsWith("easy-")}
        className={account ? "wallet" : "wallet locked"}
      >
        <WalletArt />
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
                ? policy?.method === "easy"
                  ? policy.access === "password-key"
                    ? "Use your wallet password and an enrolled YubiKey."
                    : policy.access === "key"
                      ? "Use an enrolled YubiKey and its PIN or biometrics."
                      : "Verify with your passkey or an enrolled security key."
                  : policy?.method === "quick"
                    ? platformCredentials
                      ? "Use your passkey or wallet password."
                      : "Use your wallet password."
                    : policy?.method === "passkey"
                      ? "Use your native passkey to open this device’s copy."
                      : policy?.method === "security-key"
                        ? "Use your wallet password and an enrolled security key."
                        : policy
                          ? "The saved copy is damaged."
                          : "Use your password to open the encrypted copy on this device."
                : "Create a new account or bring an existing one to this device."}
            </p>
          </>
        )}
      </section>
      <section className="actions" data-panel={panel}>
        {visible &&
          inExtension &&
          snapshot !== undefined &&
          (panel === "easy-create" ||
            panel === "easy-restore" ||
            panel === "easy-access") && (
            <EasyWallet
              screen={panel}
              key={panel}
              book={book}
              snapshot={snapshot}
              count={policy?.count ?? 0}
              access={policy?.access}
              opened={onChange}
              saved={setSnapshot}
              close={home}
              download={download}
            />
          )}
        {panel === "home" &&
          (!account ? (
            <>
              {platformCredentials && snapshot === null && (
                <button onClick={() => setPanel("easy-create")}>
                  <Plus />
                  Create Easy Wallet
                  <ArrowRight className="next" />
                </button>
              )}
              {inExtension && (
                <button className="secondary" onClick={pair}>
                  <QrCode />
                  Pair Keystone
                  <ChevronRight className="next" aria-hidden="true" />
                </button>
              )}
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
                className={saved || platformCredentials ? "secondary" : undefined}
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
              {inExtension && visible && snapshot !== undefined && (
                <button className="secondary" onClick={() => setPanel("easy-restore")}>
                  <FileKey2 />
                  Restore Easy Wallet
                  <ChevronRight className="next" />
                </button>
              )}
            </>
          ) : (
            <>
              {notice && <p role="status">{notice}</p>}
              {easy && <SpendingWarning />}
              {inExtension && visible && (
                <HomeTabs
                  key={focus === "terra2" ? "terra2" : "pledge-2"}
                  companion={companion}
                  focus={focus}
                  setFocus={setFocus}
                  selection={homeTab}
                  setSelection={setHomeTab}
                  openPortfolio={(tab) => {
                    setPortfolioTab(tab)
                    setPanel("portfolio")
                    window.scrollTo(0, 0)
                  }}
                  viewProposal={(id) => {
                    setProposalId(id)
                    setPanel("vote")
                    window.scrollTo(0, 0)
                  }}
                  open={(p, selection) => {
                    if (selection && selection.slug !== focus) setFocus(selection.slug)
                    setSendSelection(selection)
                    setPanel(p)
                    window.scrollTo(0, 0)
                  }}
                  panels={panels}
                  update={updatePanels}
                  account={account}
                  manage={() => setPanel("chains")}
                />
              )}
              {easy && hasEasyRoot(book) ? (
                <button
                  className="secondary"
                  onClick={() => {
                    setNotice("")
                    setPanel("easy-access")
                  }}
                >
                  <KeyRound />
                  Easy Wallet recovery
                  <ChevronRight className="next" />
                </button>
              ) : (
                easy && (
                  <small>
                    To manage Easy Wallet recovery, lock and unlock the saved copy. Save
                    any unsaved changes separately first.
                  </small>
                )
              )}
              <button onClick={manage}>
                <Layers />
                Wallets <ChevronRight className="next" aria-hidden="true" />
              </button>
              {permissions}
              {!panels.includes("tokens") && (
                <button className="secondary" onClick={() => setPanel("tokens")}>
                  <Coins /> My tokens{" "}
                  <ChevronRight className="next" aria-hidden="true" />
                </button>
              )}
              {saved &&
                ((platformCredentials && !policy) || policy?.method === "quick") && (
                  <button
                    className="secondary"
                    aria-label="Quick unlock"
                    aria-describedby="quick-status"
                    onClick={() => {
                      setNotice("")
                      setPanel("quick")
                      window.scrollTo(0, 0)
                    }}
                  >
                    <Fingerprint />
                    Quick unlock
                    <span id="quick-status" className="siteCount">
                      {policy ? "On" : "Off"}
                    </span>
                    <ChevronRight className="next" aria-hidden="true" />
                  </button>
                )}
              {inExtension &&
                saved &&
                (!policy ||
                  policy.method === "quick" ||
                  policy.method === "security-key" ||
                  policy.access === "password-key") && (
                  <button
                    className="secondary"
                    onClick={() => {
                      setNotice("")
                      setPanel("access")
                      window.scrollTo(0, 0)
                    }}
                  >
                    <LockKeyhole />
                    Change wallet password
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
        {panel === "portfolio" && account && inExtension && visible && actionChain && (
          <PortfolioPanel
            key={actionChain + display}
            network={actionChain}
            address={display}
            tab={portfolioTab}
            back={home}
          />
        )}
        {panel === "stake" &&
          focus === "pledge-2" &&
          account &&
          inExtension &&
          visible && <StakePanel key={account.address} account={account} back={home} />}
        {panel === "convert" &&
          focus === "pledge-2" &&
          account &&
          inExtension &&
          visible && (
            <ConvertPanel key={account.address} account={account} back={home} />
          )}
        {panel === "send" && account && inExtension && visible && (
          <SendPanel
            key={account.address + focus}
            account={account}
            selection={sendSelection}
            slug={sendSelection?.slug ?? focus}
            back={home}
          />
        )}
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
        {(((panel === "protect" || panel === "access" || panel === "quick") && book) ||
          (panel === "saved" && !book)) && (
          <VaultForm
            quickSettings={panel === "quick"}
            accessOnly={panel === "access"}
            book={book}
            snapshot={snapshot}
            close={home}
            opened={onChange}
            saved={(file, message) => {
              setSnapshot(file)
              setNotice(message)
              home()
            }}
          />
        )}
        {panel === "qr" && account && (
          <>
            <QRCodeSVG value={shownAddress} size={176} />
            <button className="sub" onClick={home}>
              Close QR code
            </button>
          </>
        )}
        {(panel === "backup" || panel === "restore") && (
          <form onSubmit={submit}>
            <h3>{account ? "Save encrypted backup" : "Restore a backup"}</h3>
            {account && (
              <small>
                This file restores only this account. To keep every account and derive
                more, use Wallets → Save all wallets. This file opens with its password
                alone. Use a separate backup password.{" "}
                {easy && "Keep your original Easy Wallet file to recover the words."}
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
  account?: Signer
  showBalance: boolean
}) {
  const network = account?.keystone?.chainId ?? chainId
  const profile = builtins.get(network)
  const denom = profile?.denom ?? "uluna"
  const [scanning, scan] = useState(false)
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
      scan(false)
      setPending({ ...prepare(account, draft), remaining: reviewRemaining() })
      setError("")
    } catch (e) {
      setError((e as Error).message)
    }
  }
  function expireReview() {
    scan(false)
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
  function sign(response?: Uint8Array) {
    if (!pending || result || !ready) return
    if (pending.remaining() <= 0) return expireReview()
    try {
      setResult(pending.sign(response))
      setError("")
    } catch (e) {
      setError((e as Error).message)
    }
  }
  if (pending && account) {
    const d = pending.draft
    const rows = [
      [destination, d.target],
      isVote ? ["Vote", d.vote] : ["Amount", d.amount + " " + denom],
      ["Fee", d.fee + " " + denom],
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
              Only submit these bytes to your intended node on {network}.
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
                <dd>{network}</dd>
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
              {network === rehearsalId
                ? "Other rehearsal networks share this chain ID. A signature may work on more than one network."
                : "Verify the network and transaction before signing."}{" "}
              This review expires after two minutes.
            </p>
            {error && <p role="alert">{error}</p>}
            {scanning && pending.device ? (
              <DeviceExchange
                device={pending.device}
                cancel={() => {
                  scan(false)
                  setPending(undefined)
                  setError("")
                }}
                send={sign}
                submitLabel="Finish signed export"
              />
            ) : (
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
                <button
                  disabled={!ready}
                  onClick={() => (pending.device ? scan(true) : sign())}
                >
                  <PenLine />
                  Sign with {account.label}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    )
  }
  return (
    <section className="tx">
      <h2>New transaction</h2>
      {account?.keystone && <small>Keystone · {network} · Signed export only</small>}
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
                ? (profile?.prefix ?? "terra") + "1…"
                : (profile?.validatorPrefix ?? "terravaloper") + "1…",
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
            <Field label="Amount" unit={denom}>
              {input("amount", "0")}
            </Field>
            {showBalance && account && !account.keystone && (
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
          <Field label="Fee" unit={denom}>
            {input("fee", "Fee")}
          </Field>
          <Field label="Gas limit">{input("gas", "Gas limit")}</Field>
        </div>
        <small>
          Use current account and fee details from your {profile?.name ?? "Pledge"}{" "}
          node. Fee and gas values are editable examples.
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
  const [pairing, setPairing] = useState(false)
  const [hardware, setHardware] = useState<KeystoneAccount>()
  const account = book?.active
  const signer = hardware ?? account
  const group = book?.groups.find((g) => g.accounts.includes(book.active))
  const [setup, setSetup] = useState<SetupMode>()
  const [session, setSession] = useState(0)
  const [timedOut, setTimedOut] = useState(false)
  const { profiles } = useChains()
  const [focus, updateFocus] = useState("pledge-2")
  const checkedRoutes = useRef(false)
  useEffect(() => {
    if (!inExtension || !account || checkedRoutes.current) return
    checkedRoutes.current = true
    void repairSavedRoutes()
      .then((renamed) => {
        if (renamed) updateFocus((slug) => renamed.get(slug) ?? slug)
      })
      .catch(() => {
        // Directory or storage unavailable. Leave preferences alone and retry next open.
      })
  }, [account])
  const [panel, setPanel] = useState<Panel>("home")
  const [compose, setCompose] = useState(false)
  const privateScreen =
    pairing || !!setup || manage || (panel !== "home" && panel !== "swap") || compose
  const { warning, expireIfIdle } = useIdleLock(
    !!book || !!hardware || privateScreen,
    () => {
      change()
      setTimedOut(true)
    },
  )
  const {
    switchForConnection,
    prompt,
    sites,
    disconnect,
    disconnectSite,
    expiredOrigin,
    settings,
    until,
    policyError,
  } = useConnections(
    signer,
    expireIfIdle,
    privateScreen ? "blocked" : panel === "swap" ? "swap" : "all",
  )
  const hub =
    !hardware && (account?.hub || account?.custom) && !prompt && !setup && !manage
  const manual = !!hardware || (!!chainId && !account?.hub && !account?.custom)
  const cosmosCoin =
    prompt && prompt.chainId !== terraChain && prompt.chainId !== chainId
      ? prompt.network.coin
      : undefined
  const terraRequest = prompt?.chainId === terraChain
  function change(next?: Collection, promptSave = false) {
    setHardware(undefined)
    setPairing(false)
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
  function startPairing() {
    setPairing(true)
    setTimedOut(false)
    window.scrollTo(0, 0)
  }
  const permissionsRef = useRef<HTMLButtonElement>(null)
  const permissionsButton =
    inExtension && signer ? (
      <button
        type="button"
        className="secondary"
        ref={permissionsRef}
        aria-label="Site permissions"
        onClick={() => setPanel("sites")}
      >
        <ShieldCheck aria-hidden="true" /> Site permissions
        <span className="siteCount">{new Set(sites.map((s) => s.origin)).size}</span>
        <ChevronRight className="next" aria-hidden="true" />
      </button>
    ) : undefined
  function showWallets() {
    prompt?.decide(false)
    setManage(true)
    window.scrollTo(0, 0)
  }
  return (
    <>
      <header>
        <WalletArt />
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
          {(panel === "portfolio" || hardware || pairing) && (
            <span className="signing-mode">
              {panel === "portfolio" ? (
                <Eye aria-hidden="true" />
              ) : (
                <HardDrive aria-hidden="true" />
              )}
              {panel === "portfolio" ? "Read only" : "Keystone"}
            </span>
          )}
        </div>
      </header>
      <main className={inExtension || !manual ? "compact" : undefined}>
        <div
          className="network"
          hidden={
            pairing ||
            (!!hardware && !prompt) ||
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
                : hubChain
              : (prompt?.chainId ??
                (chainId || (inExtension ? "Connect a dApp" : "Account management")))}
          </code>
        </div>
        {policyError && <p role="alert">{policyError}</p>}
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
              Wallet locked after {idleMinutes} minutes of inactivity. Live connections
              ended. Saved permissions remain.
            </span>
          </div>
        )}
        {pairing && (
          <PairKeystone
            localOpen={!!book}
            cancel={() => setPairing(false)}
            pair={(device) => {
              setSession((n) => n + 1)
              setManage(false)
              setPairing(false)
              setHardware(device)
              window.scrollTo(0, 0)
            }}
          />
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
            profile={profiles.find((c) => c.slug === focus)}
            key={account.address}
            signer={account}
            online={inExtension}
            download={download}
            back={() => setPanel("home")}
          />
        )}
        {manage && book && !setup && !pairing && (
          <Wallets
            pair={inExtension ? startPairing : undefined}
            book={book}
            setup={setSetup}
            change={change}
            close={() => setManage(false)}
            download={download}
          />
        )}
        {!pairing && !setup && !manage && prompt && (
          <>
            <Approval
              key={session}
              book={book}
              switchAccount={(choose) => {
                const next = switchForConnection(prompt, choose)
                if (!next) return
                change(next)
                const profile = profiles.find((p) => p.network.id === prompt.chainId)
                if (profile) updateFocus(profile.slug)
              }}
              mode={settings.mode}
              until={until}
              prompt={prompt}
              account={signer}
            />
            {account && !hardware && (
              <button className="sub wide" onClick={showWallets}>
                {prompt.method === "enable"
                  ? "Reject and open Wallets"
                  : "Reject and switch account"}
              </button>
            )}
          </>
        )}
        <div
          className={hub ? "layout hubLayout" : "layout"}
          key={session}
          hidden={!!setup || pairing || manage || panel === "tokens"}
        >
          {panel === "sites" && signer && (
            <SitePermissions
              address={signer.address}
              sites={sites}
              mode={settings.mode}
              setMode={hardware ? undefined : settings.setMode}
              until={until}
              revoke={disconnectSite}
              revokeAll={disconnect}
              back={() => {
                setPanel("home")
                requestAnimationFrame(() => permissionsRef.current?.focus())
              }}
            />
          )}
          <div hidden={(!!prompt && !!signer) || compose || panel === "sites"}>
            {hardware ? (
              <section className="tx devicePanel">
                <h2>
                  <QrCode />
                  Keystone
                </h2>
                <div className="deviceIdentity">
                  <b>
                    {hardware.hub ? "Cosmos Hub" : "Terra · experimental"} ·{" "}
                    {hardware.keystone.chainId}
                  </b>
                  <code className="address">{hardware.address}</code>
                  <small>{hardware.path} · secp256k1</small>
                </div>
                <Copy text={hardware.address} label="Copy address" />
                <small>
                  Session only. Use a connected site or export a signed transaction.
                  Sends, delegations and votes require your device.
                </small>
                <small>
                  Sites disconnect after 30 minutes. Idle lock ends pairing after{" "}
                  {idleMinutes} minutes.{book && " Your other wallets remain unlocked."}
                </small>
                <button onClick={() => setCompose(true)}>
                  New transaction <ArrowRight />
                </button>
                {permissionsButton}
                <button className="secondary" onClick={() => change(book)}>
                  Disconnect Keystone
                </button>
                {book && (
                  <button className="sub" onClick={() => change()}>
                    Lock all wallets
                  </button>
                )}
              </section>
            ) : (
              <AccountPanel
                permissions={permissionsButton}
                pair={startPairing}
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
            )}
            {inExtension && signer && panel === "home" && manual && !hardware && (
              <button className="wide" onClick={() => setCompose(true)}>
                New transaction <ArrowRight />
              </button>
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
            {manual && (!hardware || compose) && (
              <Transaction
                account={signer}
                showBalance={
                  inExtension &&
                  !hardware &&
                  compose &&
                  !prompt &&
                  chainId === rehearsalId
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
