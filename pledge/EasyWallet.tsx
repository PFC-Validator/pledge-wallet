import { useLayoutEffect, useRef, useState, type FormEvent } from "react"
import { Coffee, Download, EyeOff, Fingerprint, KeyRound } from "lucide-react"
import { lockAll, type Collection } from "./account.ts"
import {
  enrollEasy,
  editEasyKeys,
  prepareEasyHardwareChange,
  revealEasy,
  type EasyAccess,
} from "./deviceVault.ts"
import {
  createRecovery,
  readRecovery,
  words,
  presets,
  easyBook,
} from "./easyRecovery.ts"
import { requireSameCopy, updateSavedCopy, savedWalletsKey } from "./savedCopy.ts"
import { limitPrompts, PrfUnavailable } from "./passkeys.ts"
import { reviewRemaining } from "./reviewTime.ts"
import { RecoveryPassword } from "./RecoveryPassword"
import { takeFormData } from "./privateForm.ts"

// Platform verification UI can keep focus briefly after a ceremony
// resolves. Wait a moment for the wallet window instead of failing.
async function focused(signal: AbortSignal) {
  signal.throwIfAborted()
  if (!document.hidden && document.hasFocus()) return
  const grace = 2000
  const remaining = reviewRemaining(grace)
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      window.removeEventListener("focus", done)
      signal.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, grace)
    window.addEventListener("focus", done)
    signal.addEventListener("abort", done)
  })
  signal.throwIfAborted()
  // Sleep or a suspended event loop can deliver focus before an overdue timer.
  if (remaining() <= 0) throw Error("Return to the wallet and verify again.")
}

// This is a hint about the picker, never a capability or security check.
export function MacPasskeyHint() {
  if (!navigator.platform.startsWith("Mac")) return null
  return (
    <small>
      On Mac, Chrome’s local profile lacks WebAuthn PRF. If offered, choose Apple
      Passwords or Google Password Manager. Both may sync your passkey.
    </small>
  )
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

function UnlockChoice({
  access,
  choose,
  busy,
}: {
  access: EasyAccess
  choose: (mode: EasyAccess) => void
  busy: boolean
}) {
  return (
    <>
      <label>
        Unlock with
        <select
          value={access}
          disabled={busy}
          onChange={(e) => choose(e.target.value as EasyAccess)}
        >
          <option value="passkey">Native passkey</option>
          <option value="key">YubiKey</option>
          <option value="password-key">Password + YubiKey</option>
        </select>
      </label>
      {access === "passkey" ? (
        <>
          <small>
            Use a passkey with WebAuthn PRF. Synced passkeys rely on your provider’s
            account security.
          </small>
          <MacPasskeyHint />
        </>
      ) : (
        <small>
          {access === "password-key"
            ? "Unlock and reveal with a separate wallet password and your key."
            : "Anyone with this device copy and your key and PIN can unlock and reveal the seed."}{" "}
          Use a PRF-capable FIDO2 key. Add a spare in Easy Wallet recovery after setup.
        </small>
      )}
    </>
  )
}

export function EasyCredential({
  hardware = false,
  count,
  index,
  select,
  disabled,
}: {
  hardware?: boolean
  count: number
  index: number
  select: (i: number) => void
  disabled: boolean
}) {
  return count === 1 ? (
    <small>
      {hardware
        ? "Verify with your enrolled YubiKey."
        : "Verify with your native passkey."}
    </small>
  ) : (
    <label>
      Verify with
      <select
        value={index}
        onChange={(e) => select(Number(e.target.value))}
        disabled={disabled}
      >
        {!hardware && <option value={0}>Native passkey</option>}
        <option value={hardware ? 0 : 1}>Security key 1</option>
        {count === (hardware ? 2 : 3) && (
          <option value={hardware ? 1 : 2}>Security key 2</option>
        )}
      </select>
    </label>
  )
}

type Props = {
  screen: "easy-create" | "easy-restore" | "easy-access"
  snapshot: string | null
  book?: Collection
  count: number
  access?: EasyAccess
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
  | "replace"
export function EasyWallet({
  screen,
  book,
  snapshot,
  count,
  access = "passkey",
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
  const hardware = access !== "passkey"
  const [choice, choose] = useState<EasyAccess>("passkey")
  const [phase, step] = useState<{
    finish: () => Promise<string>
    controller: AbortController
    remaining: () => number
  }>()
  const [index, select] = useState(0)
  const [busy, working] = useState(false)
  const [error, fail] = useState("")
  const [notice, report] = useState("")
  const [visible, show] = useState(false)
  const [path, describe] = useState("")
  const pending = useRef<{ controller: AbortController; revealing: boolean } | null>(
    null,
  )
  const file = useRef({ name: "", file: "" })
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const revealing = action === "file-words" || action === "reveal"
  const needsFile =
    action === "verify" || action === "restore" || action === "file-words"
  const enrollment = __EXTENSION_PROTOCOL__ === "chrome-extension:"
  const blockedRestore = action === "restore" && (snapshot !== null || !enrollment)
  const changing = action === "add" || action === "remove" || action === "replace"
  const enrolling = action === "verify" || (action === "restore" && !blockedRestore)
  const first = book?.groups[0]
  const active =
    book && first?.accounts.includes(book.active) ? book.active : first?.accounts[0]

  function clear() {
    clearTimeout(timer.current)
    list.current?.replaceChildren()
    show(false)
  }
  function navigate(next: Action, keep = 0) {
    clear()
    fail("")
    report("")
    select(keep)
    step(undefined)
    go(next)
  }
  useLayoutEffect(() => {
    const hide = () => clear()
    // A native verification sheet can take focus temporarily. A deliberate
    // dismissal must also cancel any reveal still waiting for focus to return.
    const dismiss = () => {
      hide()
      if (pending.current?.revealing) {
        pending.current.controller.abort()
        fail("Reveal cancelled. Verify again to show your words.")
      }
    }
    const changed = (e: StorageEvent) => {
      if (!e.key || e.key === savedWalletsKey) dismiss()
    }
    function hidden() {
      if (document.hidden) dismiss()
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") dismiss()
    }
    window.addEventListener("storage", changed)
    window.addEventListener("blur", hide)
    window.addEventListener("pagehide", dismiss)
    document.addEventListener("visibilitychange", hidden)
    window.addEventListener("keydown", key)
    return () => {
      pending.current?.controller.abort()
      pending.current = null
      clearTimeout(timer.current)
      list.current?.replaceChildren()
      file.current = { name: "", file: "" }
      window.removeEventListener("storage", changed)
      window.removeEventListener("blur", hide)
      window.removeEventListener("pagehide", dismiss)
      document.removeEventListener("visibilitychange", hidden)
      window.removeEventListener("keydown", key)
    }
  }, [])
  useLayoutEffect(() => {
    heading.current?.focus()
  }, [action, visible, phase])
  useLayoutEffect(() => {
    if (!phase) return
    const expire = window.setTimeout(
      () => {
        phase.controller.abort()
        step(undefined)
        fail("Key enrollment expired. Verify the original key again.")
      },
      Math.max(0, phase.remaining()),
    )
    return () => {
      window.clearTimeout(expire)
      phase.controller.abort()
    }
  }, [phase])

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
    pending.current?.controller.abort()
    clear()
    if (!busy && screen === "easy-access" && action !== "manage") navigate("manage")
    else if (!busy && action === "file-words") navigate("restore")
    else close()
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || visible || action === "manage" || blockedRestore) return
    const data = takeFormData(event.currentTarget)
    const password = String(data.get("password") ?? "")
    const walletPassword = String(data.get("walletPassword") ?? "")
    const controller = phase?.controller ?? new AbortController()
    const signal = controller.signal
    pending.current = { controller, revealing }
    fail("")
    working(true)
    const remaining = phase?.remaining ?? reviewRemaining()
    limitPrompts(signal, remaining)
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
        download(backup.name, backup.file)
        navigate("verify")
      } else if (needsFile) {
        if (enrolling && choice === "password-key") {
          if (walletPassword !== data.get("walletConfirm"))
            throw Error("Wallet passwords do not match.")
          if (password === walletPassword)
            throw Error(
              "Use a wallet password different from the recovery file password.",
            )
        }
        const input = data.get("file")
        if (!(input instanceof File) || input.size > 1024)
          throw Error("Choose your Easy Wallet recovery file.")
        const contents = await input.text()
        if (action === "verify" && file.current.file !== contents)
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
                presets[bytes[32]].name +
                  " · " +
                  recovered.active.path +
                  " · " +
                  recovered.active.address,
              )
            } finally {
              lockAll(recovered)
            }
          }
          if (snapshot !== null)
            throw Error("This browser already has saved wallets. Use an empty profile.")
          const result = await enrollEasy(bytes, signal, choice, walletPassword)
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
          if (!active) throw Error("Select an Easy Wallet account.")
          const phrase = await revealEasy(book, snapshot, index, signal, walletPassword)
          await focused(signal)
          check()
          display(phrase, active.label + " · " + active.path)
        } else if (changing) {
          const next = phase
            ? await phase.finish()
            : hardware
              ? await prepareEasyHardwareChange(
                  book,
                  snapshot,
                  action,
                  index,
                  walletPassword,
                  signal,
                )
              : await editEasyKeys(
                  book,
                  snapshot,
                  action === "add" ? { action } : { action, keep: index },
                  signal,
                )
          check()
          if (typeof next === "function") {
            step({ finish: next, controller, remaining: reviewRemaining() })
            return
          }
          if (!(await updateSavedCopy(snapshot, next, current)))
            throw Error("Setup expired.")
          saved(next)
          navigate("manage")
          report(
            hardware
              ? action === "remove"
                ? "Security key removed. The verified key is key 1."
                : "Backup key enrolled. Test both keys separately."
              : action === "replace"
                ? "Native passkey replaced. Your verified security key is key 1."
                : action === "add"
                  ? "Security key added."
                  : index
                    ? "Security key removed. The remaining key is now key 1."
                    : "All security keys removed.",
          )
        }
      }
    } catch (e) {
      if (signal.aborted) return
      step(undefined)
      if (
        e instanceof PrfUnavailable &&
        (action === "verify" || action === "restore")
      ) {
        fail(
          e.message +
            " Keep your file. Re-enter its password and try another unlock method or provider. To retry later, choose Restore Easy Wallet.",
        )
      } else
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
      if (pending.current?.controller === controller) {
        pending.current = null
        working(false)
      }
    }
  }
  const titles = {
    create: "Create Easy Wallet",
    verify: "Check your recovery file",
    restore: "Restore Easy Wallet",
    manage: "Easy Wallet recovery",
    reveal: "Reveal seed phrase",
    "file-words": "Reveal from recovery file",
    add: hardware ? "Add a backup key" : "Add a security key",
    remove: hardware
      ? "Remove the other key"
      : index
        ? "Remove security key " + (3 - index)
        : count === 3
          ? "Remove both security keys"
          : "Remove security key 1",
    replace: hardware ? "Replace the other key" : "Replace native passkey",
  }
  return (
    <section className="easyPanel" translate="no">
      <h2 ref={heading} tabIndex={-1}>
        {visible
          ? "Your 24 recovery words"
          : phase
            ? "Connect the backup key"
            : titles[action]}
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
              {notice && <p role="status">{notice}</p>}
              {hardware ? (
                <>
                  <p>
                    {access === "password-key"
                      ? "Your wallet password and one enrolled key are required to unlock or reveal the seed."
                      : "Each key can unlock and reveal the seed with its PIN or biometrics."}{" "}
                    Keep the recovery file and its password separate.
                  </p>
                  <small>Security keys enrolled · {count} of 2</small>
                  {count === 1 ? (
                    <button className="secondary" onClick={() => navigate("add")}>
                      <KeyRound />
                      Add a backup key
                    </button>
                  ) : (
                    <>
                      <button className="secondary" onClick={() => navigate("replace")}>
                        Replace the other key
                      </button>
                      <button className="sub" onClick={() => navigate("remove")}>
                        Remove the other key
                      </button>
                    </>
                  )}
                </>
              ) : (
                <>
                  <p>
                    Unlock with your native passkey
                    {count > 1 ? " or an enrolled security key" : ""}. Keep your
                    recovery file and its password separate.
                  </p>
                  <small>Security keys enrolled · {count - 1} of 2</small>
                  {count < 3 && (
                    <button className="secondary" onClick={() => navigate("add")}>
                      <KeyRound />
                      Add a security key
                    </button>
                  )}
                  {count > 1 && (
                    <>
                      <button
                        className="secondary"
                        onClick={() => navigate("replace", 1)}
                      >
                        <Fingerprint />
                        Replace native passkey
                      </button>
                      {count === 3 && (
                        <>
                          <button className="sub" onClick={() => navigate("remove", 2)}>
                            Remove security key 1
                          </button>
                          <button className="sub" onClick={() => navigate("remove", 1)}>
                            Remove security key 2
                          </button>
                        </>
                      )}
                      <button className="sub" onClick={() => navigate("remove")}>
                        {count === 3
                          ? "Remove both security keys"
                          : "Remove security key 1"}
                      </button>
                    </>
                  )}
                </>
              )}
              <button onClick={() => navigate("reveal")}>Reveal seed phrase</button>
            </>
          ) : phase ? (
            <form key="swap" onSubmit={submit}>
              <p>
                Remove the verified key. Insert a different key, then register it and
                confirm its PIN or biometrics. The saved copy changes only after
                verification.
              </p>
              <button disabled={busy}>
                {busy ? "Verifying…" : "Register backup key"}
              </button>
            </form>
          ) : (
            <form key={action} onSubmit={submit} autoComplete="off">
              {(action === "create" || enrolling) && (
                <UnlockChoice
                  access={choice}
                  busy={busy}
                  choose={(value) => {
                    choose(value)
                    fail("")
                  }}
                />
              )}
              {action === "create" && (
                <>
                  <small>Step 1 of 2 · Save a recovery file</small>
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
                    Anyone with the file can try password guesses offline. With the
                    password they can spend your funds without your device. Keep the
                    file and password separate.
                  </p>
                </>
              )}
              {action === "verify" && (
                <>
                  <small>Step 2 of 2 · Verify your backup and set up unlock</small>
                  <p>
                    Select the file you just saved and re-enter its password. Your
                    device may prompt twice. Keep the file somewhere safe outside this
                    browser.
                  </p>
                  <code>{file.current.name}</code>
                  <button
                    type="button"
                    disabled={busy}
                    className="sub"
                    onClick={() => download(file.current.name, file.current.file)}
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
                  {!enrollment ? (
                    <p className="warning">
                      Passkey setup requires the Chromium extension. You can still
                      reveal the words here with your file and password.
                    </p>
                  ) : (
                    snapshot !== null && (
                      <p className="warning">
                        This profile already holds saved wallets. Use an empty profile
                        to restore with a new passkey, or reveal the words here.
                      </p>
                    )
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
                  {hardware ? (
                    <>
                      {count === 2 && (
                        <label>
                          Security key to keep
                          <select
                            value={index}
                            disabled={busy}
                            onChange={(e) => select(Number(e.target.value))}
                          >
                            <option value={0}>Security key 1</option>
                            <option value={1}>Security key 2</option>
                          </select>
                        </label>
                      )}
                      <p>
                        {count === 1
                          ? "Verify your current key. Wait for the next step before swapping keys."
                          : "Verify key " +
                            (index + 1) +
                            " to keep it as key 1. Key " +
                            (2 - index) +
                            " will lose access to this copy."}
                      </p>
                    </>
                  ) : action === "add" ? (
                    <p>
                      Verify the native passkey first, then insert a different
                      PRF-capable FIDO2 key. Each key can unlock all saved wallets and
                      reveal the Easy Wallet words with its own PIN or biometric check.
                      It can also replace your native passkey.
                    </p>
                  ) : action === "replace" ? (
                    <>
                      <p>
                        Verify an enrolled security key, then create and verify a new
                        native passkey. The old passkey loses access to this copy.
                      </p>
                      {count === 3 && (
                        <>
                          <label>
                            Security key to keep
                            <select
                              value={index}
                              onChange={(e) => select(Number(e.target.value))}
                              disabled={busy}
                            >
                              <option value={1}>Security key 1</option>
                              <option value={2}>Security key 2</option>
                            </select>
                          </label>
                          <p className="warning">
                            This also removes security key {3 - index}. The key you keep
                            becomes key 1. You can add another key later.
                          </p>
                        </>
                      )}
                    </>
                  ) : (
                    <p className="warning">
                      {index
                        ? "Verify the native passkey, then security key " +
                          index +
                          ". This removes key " +
                          (3 - index) +
                          " and keeps the verified key as key 1."
                        : "Verify the native passkey to remove all security keys from this copy. Only the native passkey will unlock it."}
                    </p>
                  )}
                  <small>
                    Changes apply to the saved copy only. Unsaved wallet edits stay
                    unsaved. Old copies keep their previous access.
                  </small>
                </>
              )}
              {revealing && (
                <>
                  <p className="warning">
                    Anyone with these 24 words can spend every account from this seed,
                    without your device. Never show them to support or a website.
                  </p>
                  {action === "reveal" && active && (
                    <>
                      {active !== book?.active && (
                        <p>
                          These words belong to the original Easy Wallet. The selected
                          wallet has a different backup.
                        </p>
                      )}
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
                        hardware={hardware}
                        count={count}
                        index={index}
                        select={select}
                        disabled={busy}
                      />
                    </>
                  )}
                </>
              )}
              {action === "replace" && !hardware && <MacPasskeyHint />}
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
              {action === "create" && (
                <RecoveryPassword busy={busy} changed={() => fail("")} />
              )}
              {needsFile && !blockedRestore && (
                <label>
                  Recovery file password
                  <input
                    required
                    type="password"
                    name="password"
                    minLength={12}
                    maxLength={1024}
                    autoComplete="current-password"
                    disabled={busy}
                  />
                </label>
              )}
              {((enrolling && choice === "password-key") ||
                ((action === "reveal" || changing) && access === "password-key")) && (
                <>
                  {enrolling && (
                    <small>
                      Use a separate wallet password of at least 12 characters. We
                      recommend 20 or more. You’ll need it with either key.
                    </small>
                  )}
                  <label>
                    Wallet password
                    <input
                      type="password"
                      name="walletPassword"
                      minLength={12}
                      maxLength={1024}
                      autoComplete={enrolling ? "new-password" : "current-password"}
                      required
                      disabled={busy}
                    />
                  </label>
                  {enrolling && (
                    <label>
                      Confirm wallet password
                      <input
                        type="password"
                        name="walletConfirm"
                        minLength={12}
                        maxLength={1024}
                        autoComplete="new-password"
                        required
                        disabled={busy}
                      />
                    </label>
                  )}
                </>
              )}
              {(revealing || action === "create" || changing) && (
                <label className="remember">
                  <input
                    key={index}
                    name="acknowledge"
                    required
                    type="checkbox"
                    disabled={busy}
                  />
                  {revealing
                    ? "My screen is private. I understand anyone with these words can take my funds."
                    : changing
                      ? "I understand how this changes access to my wallet."
                      : "I saved this unique password separately from the file and will keep only small amounts here."}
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
                          ? hardware || action === "replace"
                            ? "Verify security key"
                            : "Verify passkey"
                          : choice !== "passkey"
                            ? action === "verify"
                              ? "Verify file and register YubiKey"
                              : "Restore with YubiKey"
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
