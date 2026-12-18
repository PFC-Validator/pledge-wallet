import { useLayoutEffect, useRef, useState, type FormEvent } from "react"
import { Coffee, Download, EyeOff, Fingerprint, KeyRound } from "lucide-react"
import { lockAll, type Collection } from "./account.ts"
import { enrollEasy, editEasyKeys, revealEasy } from "./deviceVault.ts"
import {
  createRecovery,
  readRecovery,
  words,
  presets,
  easyBook,
} from "./easyRecovery.ts"
import { requireSameCopy, updateSavedCopy, savedWalletsKey } from "./savedCopy.ts"
import { reviewRemaining } from "./reviewTime.ts"
import { takeFormData } from "./privateForm.ts"

// Platform verification UI can keep focus briefly after a ceremony
// resolves. Wait a moment for the wallet window instead of failing.
function focused(signal: AbortSignal) {
  if (!document.hidden && document.hasFocus()) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      window.removeEventListener("focus", done)
      signal.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, 2000)
    window.addEventListener("focus", done)
    signal.addEventListener("abort", done)
  })
}

export function SpendingWarning() {
  return (
    <div className="spending">
      <Coffee aria-hidden="true" />
      <div>
        <strong>Keep only small amounts here.</strong>
        <span>
          Think coffee or dinner. Never use this wallet for significant funds such as a
          house deposit.
        </span>
      </div>
    </div>
  )
}

export function EasyCredential({
  count,
  index,
  select,
  disabled,
}: {
  count: number
  index: number
  select: (i: number) => void
  disabled: boolean
}) {
  return count === 1 ? (
    <small>Verify with your native passkey.</small>
  ) : (
    <label>
      Verify with
      <select
        value={index}
        onChange={(e) => select(Number(e.target.value))}
        disabled={disabled}
      >
        <option value={0}>Native passkey</option>
        <option value={1}>Security key 1</option>
        {count === 3 && <option value={2}>Security key 2</option>}
      </select>
    </label>
  )
}

type Props = {
  screen: "easy-create" | "easy-restore" | "easy-access"
  snapshot: string | null
  book?: Collection
  count: number
  download: (name: string, file: string) => void
  opened: (book: Collection) => void
  saved: (file: string) => void
  close: () => void
}
type Action =
  | "create"
  | "verify"
  | "restore"
  | "file-words"
  | "manage"
  | "reveal"
  | "add"
  | "remove"
export function EasyWallet({
  screen,
  book,
  snapshot,
  count,
  download,
  opened,
  saved,
  close,
}: Props) {
  const [action, go] = useState<Action>(
    screen === "easy-create"
      ? "create"
      : screen === "easy-restore"
        ? "restore"
        : "manage",
  )
  const [index, select] = useState(0)
  const [busy, working] = useState(false)
  const [error, fail] = useState("")
  const [visible, show] = useState(false)
  const [path, describe] = useState("")
  const pending = useRef<AbortController | null>(null)
  const file = useRef("")
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const revealing = action === "file-words" || action === "reveal"
  const needsFile =
    action === "verify" || action === "restore" || action === "file-words"
  const blockedRestore = action === "restore" && snapshot !== null
  const changing = action === "add" || action === "remove"
  const active = book?.active
  const first = book?.groups[0]

  function clear() {
    clearTimeout(timer.current)
    list.current?.replaceChildren()
    show(false)
  }
  function navigate(next: Action) {
    clear()
    fail("")
    select(0)
    go(next)
  }
  useLayoutEffect(() => {
    const hide = () => clear()
    const changed = (e: StorageEvent) => {
      if (!e.key || e.key === savedWalletsKey) hide()
    }
    function hidden() {
      if (document.hidden) hide()
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") hide()
    }
    window.addEventListener("storage", changed)
    window.addEventListener("blur", hide)
    window.addEventListener("pagehide", hide)
    document.addEventListener("visibilitychange", hidden)
    window.addEventListener("keydown", key)
    return () => {
      pending.current?.abort()
      clearTimeout(timer.current)
      list.current?.replaceChildren()
      file.current = ""
      window.removeEventListener("storage", changed)
      window.removeEventListener("blur", hide)
      window.removeEventListener("pagehide", hide)
      document.removeEventListener("visibilitychange", hidden)
      window.removeEventListener("keydown", key)
    }
  }, [])
  useLayoutEffect(() => {
    heading.current?.focus()
  }, [action, visible])

  // No phrase in React state, input fields, clipboard or storage. Remove
  // the text synchronously on blur, including before a tab is backgrounded.
  function display(phrase: string, details: string) {
    if (!list.current || document.hidden || !document.hasFocus())
      throw Error("Return to the wallet and verify again.")
    list.current.replaceChildren(
      ...phrase.split(" ").map((word, i) => {
        const li = document.createElement("li"),
          number = document.createElement("small")
        number.textContent = String(i + 1)
        li.append(number, word)
        return li
      }),
    )
    describe(details)
    show(true)
    timer.current = window.setTimeout(clear, 30000)
  }
  function cancel() {
    pending.current?.abort()
    clear()
    if (!busy && screen === "easy-access" && action !== "manage") navigate("manage")
    else if (!busy && action === "file-words") navigate("restore")
    else close()
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || visible || action === "manage") return
    const data = takeFormData(event.currentTarget)
    const password = String(data.get("password") ?? "")
    const controller = new AbortController()
    const signal = controller.signal
    pending.current = controller
    fail("")
    working(true)
    const remaining = reviewRemaining()
    const current = () => !signal.aborted && remaining() > 0
    function check() {
      if (!current()) throw Error("Verification expired. Try again.")
      requireSameCopy(snapshot)
    }
    try {
      check()
      if (action === "create") {
        if (password !== data.get("confirm")) throw Error("Passwords do not match.")
        const backup = await createRecovery(password, Number(data.get("preset")))
        check()
        file.current = backup
        download("pledge-easy-recovery.json", backup)
        navigate("verify")
      } else if (needsFile) {
        const input = data.get("file")
        if (!(input instanceof File) || input.size > 1024)
          throw Error("Choose your Easy Wallet recovery file.")
        const contents = await input.text()
        if (action === "verify" && file.current !== contents)
          throw Error("Choose the file you just downloaded for this wallet.")
        const bytes = await readRecovery(contents, password)
        try {
          check()
          if (action === "file-words") {
            const recovered = await easyBook(bytes)
            try {
              await focused(signal)
              check()
              return display(
                words(bytes),
                presets[bytes[32]].name + " · " + recovered.active.path,
              )
            } finally {
              lockAll(recovered)
            }
          }
          if (snapshot !== null)
            throw Error("This browser already has saved wallets. Use an empty profile.")
          const result = await enrollEasy(bytes, signal)
          try {
            check()
            if (!(await updateSavedCopy(null, result.file, current)))
              throw Error("Setup expired.")
            opened(result.book)
          } catch (e) {
            lockAll(result.book)
            throw e
          }
        } finally {
          bytes.fill(0)
        }
      } else if (book && snapshot) {
        if (action === "reveal") {
          if (!first?.accounts.includes(book.active))
            throw Error("Select an Easy Wallet account.")
          const phrase = await revealEasy(book, snapshot, index, signal)
          await focused(signal)
          check()
          display(phrase, book.active.label + " · " + book.active.path)
        } else if (changing) {
          const next = await editEasyKeys(book, snapshot, action === "remove", signal)
          check()
          if (!(await updateSavedCopy(snapshot, next, current)))
            throw Error("Setup expired.")
          saved(next)
          navigate("manage")
        }
      }
    } catch (e) {
      if (!signal.aborted)
        fail(
          (e as Error).name === "InvalidStateError"
            ? "This key is already enrolled. Use a different key."
            : e instanceof DOMException
              ? "Verification cancelled or unavailable. Use a compatible credential with WebAuthn PRF." +
                // Each prompt names one credential. Another enrolled key is refused.
                (action === "reveal" && count > 1
                  ? " Choose the credential you are using under Verify with."
                  : "")
              : (e as Error).message,
        )
    } finally {
      pending.current = null
      if (!signal.aborted) working(false)
    }
  }
  const titles = {
    create: "Create Easy Wallet",
    verify: "Check your recovery file",
    restore: "Restore Easy Wallet",
    manage: "Easy Wallet recovery",
    reveal: "Reveal seed phrase",
    "file-words": "Reveal from recovery file",
    add: "Add a security key",
    remove: "Remove security keys",
  }
  return (
    <section className="easyPanel" translate="no">
      <h2 ref={heading} tabIndex={-1}>
        {visible ? "Your 24 recovery words" : titles[action]}
      </h2>
      {visible && (
        <>
          <p className="warning">
            Anyone with these words controls this wallet. Keep them private. Never share
            a screenshot or enter them on a website.
          </p>
          <code>{path}</code>
          <small>
            Use the same key type and path. Leave the BIP39 passphrase blank.
          </small>
          <button onClick={clear}>
            <EyeOff />
            Hide words
          </button>
          <small>
            Hides after 30 seconds, on Escape or when you leave this window.
          </small>
        </>
      )}
      <ol ref={list} hidden={!visible} className="wordGrid easyWords" />
      {!visible && (
        <>
          {(action === "create" || action === "manage" || action === "restore") && (
            <SpendingWarning />
          )}
          {action === "manage" ? (
            <>
              <p>
                Unlock with your native passkey
                {count > 1 ? " or an enrolled security key" : ""}. Keep your recovery
                file and its password separate.
              </p>
              <small>Security keys enrolled · {count - 1} of 2</small>
              {count < 3 && (
                <button className="secondary" onClick={() => navigate("add")}>
                  <KeyRound />
                  Add a security key
                </button>
              )}
              {count > 1 && (
                <button className="sub" onClick={() => navigate("remove")}>
                  Remove security keys
                </button>
              )}
              <button onClick={() => navigate("reveal")}>Reveal seed phrase</button>
            </>
          ) : (
            <form key={action} onSubmit={submit} autoComplete="off">
              {action === "create" && (
                <>
                  <small>Step 1 of 2 · Save a recovery file</small>
                  <p>
                    Use a passkey for everyday access. Reveal your 24 words later if you
                    move wallets. A synced passkey also relies on your provider’s
                    account security.
                  </p>
                  <label>
                    First account
                    <select name="preset" disabled={busy}>
                      {presets.map((p, i) => (
                        <option key={p.name} value={i}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="warning">
                    A passkey alone cannot restore deleted wallet data. Anyone with the
                    recovery file and password can spend your funds. Use a unique
                    password and store it separately.
                  </p>
                </>
              )}
              {action === "verify" && (
                <>
                  <small>Step 2 of 2 · Verify your backup and set up a passkey</small>
                  <p>
                    Select the file you just saved and re-enter its password. Your
                    device may prompt twice. Keep the file somewhere safe outside this
                    browser.
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    className="sub"
                    onClick={() => download("pledge-easy-recovery.json", file.current)}
                  >
                    Download again
                  </button>
                </>
              )}
              {action === "restore" && (
                <>
                  <p>
                    The original file restores your Easy Wallet. Add any later accounts
                    again at their original paths. Other wallets need their own backups.
                  </p>
                  {snapshot !== null && (
                    <p className="warning">
                      This profile already holds saved wallets. Use an empty profile to
                      restore with a new passkey, or reveal the words here.
                    </p>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => navigate("file-words")}
                  >
                    Reveal from recovery file
                  </button>
                </>
              )}
              {changing && (
                <>
                  <p>
                    {action === "add"
                      ? "Verify the native passkey first, then insert a different PRF-capable FIDO2 key. Each key can unlock all saved wallets and reveal the Easy Wallet words with its own PIN or biometric check."
                      : "Verify the native passkey to remove all security keys from this copy. You can enroll replacements later. Old copies keep their previous access."}
                  </p>
                  <small>
                    Keep a separate recovery file. Changing keys also saves your open
                    collection.
                  </small>
                </>
              )}
              {revealing && (
                <>
                  <p className="warning">
                    Anyone with these 24 words can spend every account from this seed,
                    without your passkey. Never show them to support or a website.
                  </p>
                  {action === "reveal" && active && (
                    <>
                      <div className="easyAccount">
                        <strong>
                          {first?.name} · {active.label}
                        </strong>
                        <code>{active.address}</code>
                        <code>{active.path}</code>
                      </div>
                      <small>
                        Use the same key type and path in a compatible wallet. Leave the
                        BIP39 passphrase blank.
                      </small>
                      <EasyCredential
                        count={count}
                        index={index}
                        select={select}
                        disabled={busy}
                      />
                    </>
                  )}
                </>
              )}
              {needsFile && !blockedRestore && (
                <label>
                  Easy Wallet recovery file
                  <input
                    required
                    type="file"
                    name="file"
                    accept=".json"
                    disabled={busy}
                  />
                </label>
              )}
              {(action === "create" || (needsFile && !blockedRestore)) && (
                <label>
                  Recovery file password
                  <input
                    required
                    type="password"
                    name="password"
                    placeholder="At least 12 characters"
                    minLength={12}
                    maxLength={1024}
                    autoComplete={
                      action === "create" ? "new-password" : "current-password"
                    }
                    disabled={busy}
                  />
                </label>
              )}
              {action === "create" && (
                <label>
                  Confirm password
                  <input
                    required
                    type="password"
                    name="confirm"
                    minLength={12}
                    maxLength={1024}
                    autoComplete="new-password"
                    disabled={busy}
                  />
                </label>
              )}
              {(revealing || action === "create" || changing) && (
                <label className="remember">
                  <input required type="checkbox" disabled={busy} />
                  {revealing
                    ? "My screen is private. I understand anyone with these words can take my funds."
                    : changing
                      ? "I understand how this changes access to my wallet."
                      : "I understand the risks and will keep only small amounts here."}
                </label>
              )}
              {error && <p role="alert">{error}</p>}
              {!blockedRestore && (
                <button disabled={busy}>
                  {action === "create" ? <Download /> : <Fingerprint />}
                  {busy
                    ? "Working…"
                    : action === "create"
                      ? "Download recovery file"
                      : revealing
                        ? "Verify and reveal words"
                        : changing
                          ? "Verify passkey"
                          : action === "verify"
                            ? "Verify file and create passkey"
                            : "Restore with a new passkey"}
                </button>
              )}
            </form>
          )}
          <button className="sub" onClick={cancel}>
            {action === "manage" ? "Back" : "Cancel"}
          </button>
        </>
      )}
    </section>
  )
}
