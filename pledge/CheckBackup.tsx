import { useState, type FormEvent } from "react"
import { ChevronLeft } from "lucide-react"
import { lockAll, maxBackupSize, restoreCollection, type Collection } from "./account"

// Keep only public addresses and comparison results after locking the temporary copy.
function compare(book: Collection, backup: Collection) {
  const saved = new Map<string, boolean>()
  const roots = new Set<string>()
  const singleOnly = []
  for (const group of backup.groups) {
    if (group.root) roots.add(group.root.id)
    for (const { address } of group.accounts) {
      saved.set(address, !!group.root)
      if (!group.root) singleOnly.push(address)
    }
  }

  const missing = []
  let total = 0
  for (const group of book.groups) {
    const canRecreate = !!group.root && roots.has(group.root.id)
    for (const { address } of group.accounts) {
      total++
      if (!saved.has(address)) missing.push({ address, canRecreate })
    }
  }
  return {
    total,
    missing,
    singleOnly,
    active: saved.has(book.active.address),
    activeSingle: saved.get(book.active.address) === false,
    selected: backup.active.address !== book.active.address && backup.active.address,
    canDerive: roots.size > 0,
    extra: saved.size - (total - missing.length),
    lostSeed: book.groups.some((group) => group.root && !roots.has(group.root.id)),
  }
}

type Report = ReturnType<typeof compare>

function focusResult(node: HTMLElement | null) {
  node?.focus()
}

function Result({ report }: { report: Report }) {
  const { active, selected, missing, singleOnly, total, extra, canDerive } = report
  return (
    <section className="group" role="status" tabIndex={-1} ref={focusResult}>
      <h3>{active ? "Active account included" : "Active account missing"}</h3>
      <p>
        Restores {total - missing.length} of {total} current{" "}
        {total === 1 ? "account" : "accounts"}.
        {extra > 0 &&
          ` Also restores ${extra} other ${extra === 1 ? "account" : "accounts"}.`}
      </p>
      {missing.length > 0 && (
        <details>
          <summary>Missing accounts ({missing.length})</summary>
          {missing.map(({ address, canRecreate }) => (
            <div className="accountPreview" key={address}>
              <code>{address}</code>
              {canRecreate && (
                <small>Saved seed · add this account again after restore.</small>
              )}
            </div>
          ))}
        </details>
      )}
      {canDerive ? (
        <p>
          Can derive more accounts from each saved seed.
          {report.activeSingle && " The active account has no seed in this backup."}
        </p>
      ) : singleOnly.length === 1 ? (
        <p>Single-account only. No seed is saved to derive more accounts.</p>
      ) : (
        <p>
          This file saves individual accounts without seeds. It cannot derive more
          accounts.
        </p>
      )}
      {canDerive && singleOnly.length > 0 && (
        <details>
          <summary>Single-account only · no seed ({singleOnly.length})</summary>
          {singleOnly.map((address) => (
            <div className="accountPreview" key={address}>
              <code>{address}</code>
            </div>
          ))}
        </details>
      )}
      {selected && (
        <div className="accountPreview">
          <span>A different account would be selected on restore.</span>
          <code>{selected}</code>
        </div>
      )}
      {(missing.length > 0 || report.lostSeed) && (
        <p className="warning">
          Use <strong>Save all wallets</strong> before locking to keep all current
          accounts and any available seeds.
        </p>
      )}
    </section>
  )
}

export function CheckBackup({ book, back }: { book: Collection; back: () => void }) {
  const [report, setReport] = useState<Report>()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  function clear() {
    setReport(undefined)
    setError("")
  }
  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    clear()
    const form = event.currentTarget
    const data = new FormData(form)
    const file = data.get("file") as File
    const password = form.elements.namedItem("password") as HTMLInputElement
    password.value = ""
    if (file.size > maxBackupSize) {
      setError("Choose a Pledge Wallet backup no larger than 1 MB.")
      return
    }
    setBusy(true)
    let backup: Collection | undefined
    try {
      backup = await restoreCollection(await file.text(), String(data.get("password")))
      setReport(compare(book, backup))
    } catch {
      setError("Check your password and Pledge Wallet backup file.")
    } finally {
      if (backup) lockAll(backup)
      setBusy(false)
    }
  }
  return (
    <>
      <div className="row">
        <h2>Check backup</h2>
        <button className="sub" onClick={back} disabled={busy}>
          <ChevronLeft />
          Back
        </button>
      </div>
      <p>
        See what a backup would restore. This check runs offline and leaves your wallets
        unchanged.
      </p>
      {report && <Result report={report} />}
      <form onSubmit={check} onChange={clear} autoComplete="off">
        <label>
          Encrypted backup
          <input type="file" name="file" accept=".json" required disabled={busy} />
        </label>
        <label>
          Password
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            minLength={12}
            placeholder="At least 12 characters"
            required
            disabled={busy}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy}>{busy ? "Checking…" : "Check backup"}</button>
      </form>
    </>
  )
}
