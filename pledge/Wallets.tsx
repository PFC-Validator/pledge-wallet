import { AccountSettings } from "./AccountSettings"
import { takeFormData } from "./privateForm"
import {
  AddressPathPicker,
  KeyTypePicker,
  coinFor,
  cosmosPath,
  type AddressPath,
} from "./AddressPath"
import { useEffect, useState, useRef, type FormEvent } from "react"
import {
  Check,
  FileCheck2,
  ChevronLeft,
  KeyRound,
  Plus,
  Pencil,
  Download,
  FileKey2,
  ChevronRight,
} from "lucide-react"
import {
  addAccount,
  saveCollection,
  restoreAccount,
  restoreCollection,
  lockAll,
  walletName,
  type Collection,
  type WalletGroup,
  type Account,
} from "./account"
import { derivationPath, type Algorithm } from "./algorithms"
import type { SetupMode } from "./PhraseSetup"

import { CheckBackup } from "./CheckBackup"
import { protection } from "./deviceVault.ts"
import {
  protectedCopy,
  readSavedCopy,
  updateSavedCopy,
  requireSameCopy,
} from "./savedCopy"

interface Props {
  pair?: () => void
  book: Collection
  change: (book: Collection) => void
  setup: (mode: SetupMode) => void
  close: () => void
  download: (name: string, contents: string) => void
}

function AddAccount({
  book,
  group,
  change,
  back,
}: Pick<Props, "book" | "change"> & { group: WalletGroup; back: () => void }) {
  const initial = group.accounts.includes(book.active) ? book.active : group.accounts[0]
  const [algo, setAlgo] = useState<Algorithm>(initial.algo)
  const [addressPath, setAddressPath] = useState<AddressPath>(
    initial.hub || initial.custom
      ? cosmosPath(initial.coinType!)
      : initial.coinType === 118
        ? 118
        : 330,
  )
  const coin = coinFor(addressPath)
  const hub = addressPath === "hub"
  function selectPath(path: AddressPath) {
    setAddressPath(path)
    if (typeof path !== "number") setAlgo("secp256k1")
  }
  const [index, setIndex] = useState(String(Number(initial.path?.split("/").pop()) + 1))
  const [error, setError] = useState("")
  const valid = /^(0|[1-9][0-9]{0,6})$/.test(index) && Number(index) <= 1000000
  const path = valid && Number.isFinite(coin) ? derivationPath(coin, Number(index)) : ""
  const existing = group.accounts.find(
    (a) => a.path === path && a.algo === algo && a.hub === hub,
  )
  const [preview, setPreview] = useState<Account>()
  useEffect(() => {
    if (!path || existing) {
      setPreview(undefined)
      return
    }
    try {
      const next = group.root!.derive(Number(index), { coin, algo, hub })
      setPreview(next)
      setError("")
      return () => next.lock()
    } catch (e) {
      setPreview(undefined)
      setError((e as Error).message)
    }
  }, [group, index, algo, coin, hub, existing, path])
  const candidate =
    existing ??
    (preview?.path === path && preview.algo === algo && preview.hub === hub
      ? preview
      : undefined)
  return (
    <>
      <h2>Add account</h2>
      <p>
        Use the same seed as <strong>{group.name}</strong>. Changing the key type, path
        or index gives a different address.
      </p>
      <KeyTypePicker
        algo={algo}
        change={setAlgo}
        legacyOnly={typeof addressPath !== "number"}
      />
      <div className="pathInputs">
        <AddressPathPicker value={addressPath} change={selectPath} />
        <label>
          Wallet index
          <input
            inputMode="numeric"
            value={index}
            onChange={(e) => setIndex(e.target.value)}
          />
        </label>
      </div>
      {!valid ? (
        <p role="alert">Use a wallet index from 0 to 1000000.</p>
      ) : (
        path && (
          <div className="accountPreview">
            <small>{path}</small>
            <code>{candidate?.address}</code>
          </div>
        )
      )}
      {hub && (
        <small>Cosmos Hub uses the same key as legacy Terra at this index.</small>
      )}
      {typeof addressPath === "object" && (
        <small>
          Preview uses the cosmos prefix. Check the chain address when connecting.
        </small>
      )}
      {existing && <small>This account is already in {group.name}.</small>}
      {error && <p role="alert">{error}</p>}
      <button
        disabled={!candidate}
        onClick={() => {
          try {
            if (existing) change({ ...book, active: existing })
            else
              change(
                addAccount(
                  book,
                  group.root!.derive(Number(index), { coin, algo, hub }),
                  group.root,
                ),
              )
          } catch (e) {
            setError((e as Error).message)
          }
        }}
      >
        {existing ? "Switch to account" : "Add and switch"}
      </button>
      <button className="sub" onClick={back}>
        Cancel
      </button>
    </>
  )
}

export function Wallets({ book, change, setup, close, download, pair }: Props) {
  const [mode, setMode] = useState<
    "list" | "rename" | "derive" | "backup" | "file" | "add" | "check" | "settings"
  >("list")
  const [group, setGroup] = useState(book.groups[0])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState("")
  const previousCopy = useRef<ReturnType<typeof readSavedCopy>>(undefined)
  const checkButton = useRef<HTMLButtonElement>(null)
  const returnToCheck = useRef(false)
  const active = useRef(true)
  useEffect(
    () => () => {
      active.current = false
    },
    [],
  )
  useEffect(() => {
    if (mode === "list" && returnToCheck.current) {
      returnToCheck.current = false
      checkButton.current?.focus()
    } else window.scrollTo(0, 0)
  }, [mode])
  function back() {
    previousCopy.current = undefined
    returnToCheck.current = mode === "check"
    setMode("list")
    setError("")
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const data = takeFormData(e.currentTarget)
    setError("")
    setBusy(true)
    try {
      if (mode === "rename") {
        const name = walletName(String(data.get("name")))
        if (book.groups.some((g) => g !== group && g.name === name))
          throw Error("Choose a different wallet name.")
        change({
          ...book,
          groups: book.groups.map((g) => (g === group ? { ...g, name } : g)),
        })
        return
      }
      const password = String(data.get("password"))
      if (mode === "file") {
        const file = data.get("file") as File
        if (file.size > 2048)
          throw Error(
            "Choose a single-account backup. Lock first to open a collection.",
          )
        const account = await restoreAccount(await file.text(), password)
        if (!active.current) {
          account.lock()
          return
        }
        change(addAccount(book, account))
        return
      }
      if (password !== data.get("confirm")) throw Error("Passwords do not match.")
      const remember = data.has("remember")
      const snapshot = previousCopy.current
      if (
        remember &&
        snapshot != null &&
        !confirm(
          "Replace the encrypted collection in this extension? Keep a copy of your previous backup.",
        )
      )
        return
      const file = await saveCollection(book, password)
      if (!active.current) return
      // A failed storage update must not prevent the requested file download.
      download("pledge-wallets.json", file)
      setSaved("Encrypted collection download started.")
      if (remember) {
        try {
          requireSameCopy(snapshot)
          if (snapshot != null) {
            if (protectedCopy(snapshot))
              throw Error("Update the protected copy from Home.")
            lockAll(await restoreCollection(snapshot, password))
          }
          if (!(await updateSavedCopy(snapshot, file, () => active.current))) return
          setSaved("Saved an encrypted copy in this extension. File download started.")
        } catch (error) {
          if (!active.current) return
          back()
          setError("Could not confirm the extension copy. " + (error as Error).message)
          return
        }
      }
      back()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="tx setup manager">
      {mode === "settings" ? (
        <AccountSettings book={book} back={back} />
      ) : mode === "list" ? (
        <>
          <div className="row">
            <h2>Wallets</h2>
            <button className="sub" onClick={close}>
              <ChevronLeft />
              Back
            </button>
          </div>
          <p>
            Switching accounts disconnects sites. Reconnect to share the new address.
          </p>
          {saved && <p role="status">{saved}</p>}
          {error && <p role="alert">{error}</p>}
          {location.protocol === __EXTENSION_PROTOCOL__ && (
            <button className="secondary" onClick={() => setMode("settings")}>
              Account settings
            </button>
          )}
          {book.groups.map((g) => (
            <section className="group" key={g.accounts[0].address}>
              <div className="row">
                <h3>{g.name}</h3>
                <button
                  className="sub"
                  aria-label={"Rename " + g.name}
                  onClick={() => {
                    setGroup(g)
                    setMode("rename")
                  }}
                >
                  <Pencil />
                </button>
              </div>
              {g.accounts.map((a) => (
                <button
                  className="accountRow"
                  key={a.address}
                  aria-pressed={a === book.active}
                  onClick={() => change({ ...book, active: a })}
                >
                  <span>
                    <strong>{a.label}</strong>
                    {a.path
                      ? " · Index " + a.path.split("/").pop() + " · " + a.pathLabel
                      : " · File"}
                  </span>
                  <code>{a.address}</code>
                  {a === book.active ? <Check aria-label="Active" /> : <ChevronRight />}
                </button>
              ))}
              {g.root ? (
                <button
                  className="sub"
                  onClick={() => {
                    setGroup(g)
                    setMode("derive")
                  }}
                >
                  <Plus />
                  Add account
                </button>
              ) : (
                <small>
                  Single-account file. Recover its original phrase to add more accounts.
                </small>
              )}
            </section>
          ))}
          <button onClick={() => setMode("add")}>
            <Plus />
            Add wallet
          </button>
          {pair && (
            <button className="secondary" onClick={pair}>
              Pair Keystone
            </button>
          )}
          <button
            className="secondary"
            onClick={() => {
              previousCopy.current = readSavedCopy()
              setSaved("")
              setError("")
              setMode("backup")
            }}
          >
            <Download />
            Save all wallets
          </button>
          <button
            className="secondary"
            ref={checkButton}
            onClick={() => {
              setSaved("")
              setError("")
              setMode("check")
            }}
          >
            <FileCheck2 /> Check backup
          </button>
          <small>
            Changes last until lock or close. Save a new collection after adding or
            renaming wallets or accounts.
          </small>
        </>
      ) : mode === "check" ? (
        <CheckBackup book={book} back={back} />
      ) : mode === "derive" ? (
        <AddAccount book={book} group={group} back={back} change={change} />
      ) : mode === "add" ? (
        <>
          <h2>Add a wallet</h2>
          <p>
            Start with a different seed phrase or import an individual account backup.
          </p>
          <button onClick={() => setup("create")}>
            <Plus />
            Create test account
          </button>
          <button className="secondary" onClick={() => setup("recover")}>
            <KeyRound />
            Recover from seed phrase
          </button>
          <button className="secondary" onClick={() => setMode("file")}>
            <FileKey2 />
            Restore from file
          </button>
          <button className="sub" onClick={back}>
            Cancel
          </button>
        </>
      ) : (
        <form onSubmit={submit} autoComplete="off">
          <h2>
            {mode === "rename"
              ? "Rename wallet"
              : mode === "backup"
                ? "Save all wallets"
                : "Import an account"}
          </h2>
          {mode === "rename" ? (
            <label>
              Wallet name
              <input name="name" maxLength={36} required defaultValue={group.name} />
            </label>
          ) : (
            <>
              {mode === "backup" ? (
                <p className="warning">
                  This encrypted file can unlock every account and derive new ones from
                  each saved seed. Store it and its password separately.
                </p>
              ) : (
                <label>
                  Single-account backup
                  <input type="file" required accept=".json" name="file" />
                </label>
              )}
              <label>
                Password
                <input
                  type="password"
                  autoComplete={mode === "backup" ? "new-password" : "current-password"}
                  minLength={12}
                  placeholder="At least 12 characters"
                  name="password"
                  required
                />
              </label>
              {mode === "backup" && (
                <>
                  <label>
                    Confirm password
                    <input
                      type="password"
                      autoComplete="new-password"
                      minLength={12}
                      name="confirm"
                      required
                    />
                  </label>
                  {protectedCopy(previousCopy.current) ? (
                    <small>
                      This file opens with its password alone. Use a separate backup
                      password. Update the protected copy from Home.
                      {protection(previousCopy.current)?.method === "easy" &&
                        " Keep your original Easy Wallet recovery file. This download cannot reveal your words."}
                    </small>
                  ) : (
                    location.protocol === __EXTENSION_PROTOCOL__ && (
                      <label className="remember">
                        <input
                          type="checkbox"
                          name="remember"
                          disabled={previousCopy.current === undefined}
                        />
                        {previousCopy.current === undefined
                          ? "Extension storage unavailable. Save a file instead."
                          : previousCopy.current === null
                            ? "Keep an encrypted copy in this extension"
                            : "Replace the saved copy using its current password. To change passwords, use Update saved wallets on Home."}
                      </label>
                    )
                  )}
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <button disabled={busy}>
            {busy
              ? "Working…"
              : mode === "rename"
                ? "Save name"
                : mode === "file"
                  ? "Import account"
                  : "Download collection"}
          </button>
          <button className="sub" type="button" disabled={busy} onClick={back}>
            Cancel
          </button>
        </form>
      )}
    </section>
  )
}
