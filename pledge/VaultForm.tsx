import { useLayoutEffect, useRef, useState, type FormEvent } from "react"
import { Fingerprint, KeyRound, LockKeyhole } from "lucide-react"
import {
  lockAll,
  restoreCollection,
  saveCollection,
  type Collection,
} from "./account.ts"
import {
  changeBackup,
  changePasswordCopy,
  changeProtection,
  enrollDevice,
  protection,
  unlockDevice,
  updateDevice,
} from "./deviceVault.ts"
import { EasyCredential, MacPasskeyHint } from "./EasyWallet"
import { takeFormData } from "./privateForm"
import { requireSameCopy, updateSavedCopy } from "./savedCopy"
import { reviewRemaining } from "./reviewTime"
import { limitPrompts, type Method } from "./passkeys.ts"

type Phase = { finish: () => Promise<string>; remaining: () => number }
export function VaultForm({
  accessOnly = false,
  book,
  snapshot,
  close,
  opened,
  saved,
}: {
  accessOnly?: boolean
  book?: Collection
  snapshot: string | null | undefined
  close: () => void
  opened: (book: Collection) => void
  saved: (file: string | null, notice: string) => void
}) {
  const policy = protection(snapshot)
  const [choice, choose] = useState<"password" | Method>("password")
  const method = policy?.method ?? choice
  const [index, select] = useState(0)
  const [action, setAction] = useState(accessOnly ? "password" : "update")
  const backup = action === "backup"
  const changing = action === "password" || action === "switch"
  const credentialsOnly = backup || changing
  const target =
    action === "switch" && method !== "passkey" ? "passkey" : "security-key"
  const [phase, step] = useState<Phase>()
  const [busy, working] = useState(false)
  const [error, fail] = useState("")
  const pending = useRef<AbortController | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const creating = !!book && !policy && !accessOnly
  const newPassword =
    (creating && (method === "password" || (!snapshot && method === "security-key"))) ||
    (changing && target === "security-key")
  const currentPassword = !!snapshot && newPassword && method !== "passkey"
  const needsPassword =
    method === "password" ||
    policy?.access === "password-key" ||
    method === "security-key" ||
    (creating && !!snapshot) ||
    newPassword
  const two = policy?.count === 2
  const enrolling = creating && method !== "password"
  const supported = __EXTENSION_PROTOCOL__ === "chrome-extension:"
  const unavailable =
    method === "invalid" ||
    snapshot === undefined ||
    (accessOnly && !snapshot) ||
    (!supported && !!policy)

  useLayoutEffect(() => () => pending.current?.abort(), [])
  useLayoutEffect(() => {
    heading.current?.focus()
    if (!phase) return
    const timer = setTimeout(
      () => {
        pending.current?.abort()
        pending.current = null
        working(false)
        step(undefined)
        fail("Setup expired. Your saved copy is unchanged.")
      },
      Math.max(0, phase.remaining()),
    )
    return () => clearTimeout(timer)
  }, [phase])
  function cancel() {
    pending.current?.abort()
    close()
  }
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (busy) return
    const controller = pending.current ?? new AbortController()
    pending.current = controller
    working(true)
    fail("")
    try {
      requireSameCopy(snapshot)
      await action(controller.signal)
    } catch (e) {
      if (controller.signal.aborted) return
      step(undefined)
      pending.current = null
      const name = (e as Error).name
      fail(
        name === "InvalidStateError"
          ? "This key is already enrolled. Use a different key."
          : e instanceof DOMException
            ? "Verification cancelled or unavailable. Check the credential and browser support." +
              (method === "easy" && (policy?.count ?? 0) > 1
                ? " Choose the credential you are using under Verify with."
                : "") +
              " Your saved copy is unchanged."
            : (e as Error).message,
      )
    } finally {
      if (!controller.signal.aborted) working(false)
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || unavailable) return
    const data = takeFormData(e.currentTarget)
    const password = String(data.get("password") ?? "")
    void run(async (signal) => {
      const remaining = phase?.remaining ?? reviewRemaining()
      limitPrompts(signal, remaining)
      function current() {
        return !signal.aborted && remaining() > 0
      }
      if (!book) {
        if (!snapshot) throw Error("Reopen the saved copy.")
        const collection = policy
          ? await unlockDevice(snapshot, password, index, signal)
          : await restoreCollection(snapshot, password)
        try {
          if (!current()) throw Error("Unlock expired. Try again.")
          requireSameCopy(snapshot)
          opened(collection)
        } catch (e) {
          lockAll(collection)
          throw e
        }
        return
      }
      if (!phase && newPassword && password !== data.get("confirm"))
        throw Error("Passwords do not match.")
      if (
        !phase &&
        snapshot &&
        !confirm(
          credentialsOnly
            ? "Change access to the previously saved wallets? Unsaved changes will stay in this session only."
            : "Replace the saved copy with all open wallets? Wallets missing from this session will only be available from your separate backups.",
        )
      )
        return
      if (!current()) throw Error("Setup expired. Try again.")
      let file: string
      if (phase) file = await phase.finish()
      else if (accessOnly && snapshot && !policy) {
        file = await changePasswordCopy(
          snapshot,
          currentPassword ? String(data.get("current")) : password,
          action === "password" ? password : undefined,
          signal,
        )
      } else if (credentialsOnly && snapshot) {
        const result = backup
          ? await changeBackup(snapshot, password, index, signal)
          : await changeProtection(
              snapshot,
              currentPassword ? String(data.get("current")) : password,
              target,
              password,
              signal,
            )
        if (!current()) throw Error("Setup expired. Try again.")
        if (typeof result === "function") {
          step({ finish: result, remaining: reviewRemaining() })
          return
        }
        file = result
      } else if (policy && snapshot)
        file = await updateDevice(book, snapshot, password, index, signal)
      else if (method === "password") {
        if (snapshot)
          lockAll(await restoreCollection(snapshot, String(data.get("current"))))
        file = await saveCollection(book, password)
      } else if (method === "easy") throw Error("Reopen the saved Easy Wallet.")
      else file = await enrollDevice(book, snapshot ?? null, method, password, signal)
      if (!current() || !(await updateSavedCopy(snapshot, file, current)))
        throw Error("Save expired. Try again.")
      if (!signal.aborted)
        saved(
          file,
          changing
            ? action === "password"
              ? policy
                ? "Wallet password changed. All enrolled keys still work with the new password."
                : "Wallet password changed. Backup files still use their original passwords."
              : target === "passkey"
                ? "Native passkey enabled for your saved wallets."
                : "Security key enrolled. Choose Update saved wallets to add a backup key."
            : phase
              ? "Two security keys enrolled. Either key works with your password."
              : method === "security-key" && !two
                ? enrolling
                  ? "Security key enrolled. Choose Update saved wallets to add a backup key."
                  : "Wallets saved. Only one security key is enrolled. Choose Update saved wallets to add a backup key."
                : method === "passkey"
                  ? "Wallets saved with native passkey unlock."
                  : "Wallets encrypted and saved on this device.",
        )
    })
  }

  return (
    <form onSubmit={submit} className="vault">
      <h3 ref={heading} tabIndex={-1}>
        {phase
          ? changing
            ? "Verify the other key"
            : "Connect the backup key"
          : !book
            ? "Unlock saved wallets"
            : accessOnly
              ? action === "switch"
                ? "Switch to a native passkey"
                : "Change wallet password"
              : snapshot
                ? "Update saved wallets"
                : "Save on this device"}
      </h3>
      {unavailable ? (
        <p role="alert">
          {method === "invalid"
            ? "This saved copy is damaged. Save all open wallets to a separate file and check the backup before locking. To start over, lock, choose Unlock saved wallets, then Forget saved wallets and restore the backup."
            : policy && !supported
              ? "Credential unlock requires the Chromium extension. Restore a separate backup here."
              : "Extension storage is unavailable. Try a separate backup."}
        </p>
      ) : (
        <>
          {phase ? (
            <small>
              {changing
                ? "Remove the first key and insert your other enrolled key. Both must verify before the password changes."
                : "Remove the key you just verified. Insert a different key, then register and verify it. The saved copy changes only after both keys pass."}
            </small>
          ) : (
            <>
              {book && (
                <>
                  <small>
                    {credentialsOnly
                      ? "Only the last saved copy changes. To keep unsaved edits, save them separately before locking."
                      : "Save every open wallet. Keep a separate recovery phrase or encrypted backup. We cannot reset access."}
                  </small>
                  {snapshot && !credentialsOnly && (
                    <small>
                      Saving replaces the current copy, including wallets missing from
                      this session.
                    </small>
                  )}
                  {creating && supported && (
                    <label>
                      Unlock with
                      <select
                        value={choice}
                        disabled={busy}
                        onChange={(e) => {
                          choose(e.target.value as typeof choice)
                          fail("")
                        }}
                      >
                        <option value="password">Wallet password</option>
                        <option value="passkey">Native passkey</option>
                        <option value="security-key">Password + YubiKey</option>
                      </select>
                    </label>
                  )}
                </>
              )}
              {accessOnly &&
                (supported ? (
                  <label>
                    Unlock method
                    <select
                      disabled={busy}
                      value={action}
                      onChange={(e) => {
                        setAction(e.target.value)
                        fail("")
                      }}
                    >
                      <option value="password">
                        {policy ? "New password + keys" : "New wallet password"}
                      </option>
                      <option value="switch">Native passkey</option>
                    </select>
                  </label>
                ) : (
                  <small>This Firefox build supports password unlock only.</small>
                ))}
              {method === "easy" && policy && !accessOnly && (
                <EasyCredential
                  count={policy.count}
                  hardware={!!policy.access}
                  index={index}
                  select={select}
                  disabled={busy}
                />
              )}
              {method === "passkey" && (
                <div className="factorNote">
                  <Fingerprint />
                  <div>
                    <b>Native passkey</b>
                    <small>
                      {creating
                        ? "Verify with your device PIN or biometrics. This replaces password unlock. Your provider may sync the passkey."
                        : "Verify with your enrolled passkey and device PIN or biometrics."}
                    </small>
                    {creating && <MacPasskeyHint />}
                  </div>
                </div>
              )}
              {method === "security-key" && (
                <>
                  <div className="factorNote">
                    <KeyRound />
                    <div>
                      <b>
                        {two
                          ? "Two keys enrolled"
                          : creating
                            ? "Password + security key"
                            : "One key enrolled"}
                      </b>
                      <small>
                        {creating
                          ? "Use a PRF-capable FIDO2 YubiKey or compatible security key. Add a spare after saving."
                          : two
                            ? "Use your wallet password and either enrolled key."
                            : "Use your wallet password and enrolled key."}
                      </small>
                    </div>
                  </div>
                  {backup && (
                    <small>
                      {two
                        ? "Insert only the key to keep. The verified key becomes primary. The other key loses access to the new copy. Older copies are unchanged."
                        : "First verify your current key. You’ll then be asked to insert a different key."}
                    </small>
                  )}
                </>
              )}
              {(policy?.method === "passkey" ||
                (policy?.method === "easy" && !policy.access)) && (
                <small>Passkey label ends in {policy.label}</small>
              )}
              {book &&
                !accessOnly &&
                policy &&
                (method === "passkey" || method === "security-key") && (
                  <label>
                    Save action
                    <select
                      disabled={busy}
                      value={action}
                      onChange={(e) => {
                        setAction(e.target.value)
                        fail("")
                      }}
                    >
                      <option value="update">Keep current protection</option>
                      {method === "security-key" && (
                        <>
                          <option value="backup">
                            {two ? "Replace the other key" : "Add a backup key"}
                          </option>
                          <option value="password">Change wallet password</option>
                        </>
                      )}
                      <option value="switch">
                        {method === "passkey"
                          ? "Switch to password + security key"
                          : "Switch to native passkey"}
                      </option>
                    </select>
                  </label>
                )}
              {changing && (
                <small>
                  {action === "password"
                    ? !policy
                      ? "Choose a unique password. Use at least 12 characters. We recommend 20 or more."
                      : two
                        ? "Have both keys ready. Connect one at a time. Verify the first, then swap keys when prompted. Both stay enrolled."
                        : "Verify your current password and security key. This keeps your key enrolled."
                    : target === "passkey"
                      ? (policy
                          ? "Verify your current password and " +
                            (method === "easy" ? "security key 1" : "key") +
                            ". This replaces password and all security key access."
                          : "Verify your current password. The passkey replaces password unlock.") +
                        " Use Windows Hello, Touch ID or your device PIN with a provider that supports WebAuthn PRF. Your provider may sync the passkey."
                      : "Verify your current passkey, then register a PRF-capable security key. The new password and key will replace passkey access."}{" "}
                  Older copies keep their previous protection.
                </small>
              )}
              {accessOnly && method === "easy" && (
                <small>
                  {action === "password" && two && "Start with security key 1. "}
                  Keep the recovery file password separate. It stays the same.
                </small>
              )}
              {action === "switch" && target === "passkey" && <MacPasskeyHint />}
              {currentPassword && (
                <label>
                  Current wallet password
                  <input
                    type="password"
                    name="current"
                    autoComplete="current-password"
                    required
                    minLength={12}
                    maxLength={1024}
                    disabled={busy}
                  />
                </label>
              )}
              {needsPassword && (
                <label key={method + action}>
                  {newPassword
                    ? snapshot
                      ? "New wallet password"
                      : "Wallet password"
                    : enrolling || accessOnly
                      ? "Current wallet password"
                      : policy?.access === "password-key"
                        ? "Wallet password"
                        : "Password"}
                  <input
                    type="password"
                    name="password"
                    minLength={12}
                    maxLength={1024}
                    required
                    autoComplete={newPassword ? "new-password" : "current-password"}
                    placeholder="At least 12 characters"
                    disabled={busy}
                  />
                </label>
              )}
              {newPassword && (
                <label>
                  Confirm wallet password
                  <input
                    type="password"
                    name="confirm"
                    minLength={12}
                    maxLength={1024}
                    autoComplete="new-password"
                    required
                    disabled={busy}
                  />
                </label>
              )}
              {(enrolling || action === "switch") && (
                <label className="remember" key={method + "-recovery"}>
                  <input type="checkbox" required disabled={busy} />I have a separate
                  recovery copy. Losing access to my credential or extension data could
                  lock me out.
                </label>
              )}
              {book && !credentialsOnly && (
                <small>
                  Home checks the public Pledge-2 menu. Balance queries stay off until
                  enabled in Manage chains.
                </small>
              )}
            </>
          )}
          {enrolling && snapshot && (
            <small>
              Older copies still open with their original password alone. Keep them
              offline.
            </small>
          )}
          {!book && policy && (
            <small>
              Unlock opens this copy only. Review site access and transactions
              separately in Pledge.
            </small>
          )}
          {error && <p role="alert">{error}</p>}
          <button disabled={busy}>
            <LockKeyhole />
            {busy
              ? method === "password"
                ? "Working…"
                : "Verifying…"
              : phase
                ? changing
                  ? "Verify other key"
                  : "Register backup key"
                : changing
                  ? action === "password"
                    ? "Change wallet password"
                    : "Change protection"
                  : backup
                    ? "Verify current key"
                    : !book
                      ? method === "passkey" ||
                        (method === "easy" && !policy?.access && index === 0)
                        ? "Unlock with passkey"
                        : "Unlock account"
                      : enrolling
                        ? method === "passkey"
                          ? "Create passkey and save"
                          : "Register key and save"
                        : "Encrypt and save"}
          </button>
        </>
      )}
      {!book && (
        <button
          type="button"
          className="sub"
          disabled={busy}
          onClick={() => {
            if (
              confirm(
                "Remove this extension’s encrypted copy? You’ll need a separate backup or recovery words. Saved site permissions and credentials on your authenticator will remain.",
              )
            )
              void run(async (signal) => {
                if (await updateSavedCopy(snapshot, null, () => !signal.aborted))
                  saved(null, "")
              })
          }}
        >
          Forget saved wallets
        </button>
      )}
      <button className="sub" type="button" onClick={cancel}>
        {book && !accessOnly && !busy && !phase ? "Use this session only" : "Cancel"}
      </button>
    </form>
  )
}
