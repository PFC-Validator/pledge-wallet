import type { Profile } from "./balances.ts"
import { registry as pin, terraRegistry } from "./registry-pin.ts"
import { PublicRegistry } from "./RegistryPanel"
import type { Account } from "./account"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { ChevronLeft, ChevronRight, Coins, Plus } from "lucide-react"
import { tokens, thumbnail, tokenFields, type Token } from "./tokenStore"

export function Logo({ pixels }: { pixels?: Token["pixels"] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (pixels && canvas.current)
      canvas.current.getContext("2d")?.putImageData(new ImageData(pixels, 80, 80), 0, 0)
  }, [pixels])
  return (
    <span className="tokenLogo" aria-hidden="true">
      {pixels ? <canvas width={80} height={80} ref={canvas} /> : <Coins />}
    </span>
  )
}

export function LocalTokens({
  signer,
  profile,
  preset,
  back,
  download,
  online,
}: {
  preset?: { chain: string; denom: string; onSave: (t: Token) => void }
  profile?: Profile
  signer: Account
  back: () => void
  download?: (name: string, contents: string) => void
  online: boolean
}) {
  const account = signer.address
  const [chain, setChain] = useState<string>(
    preset?.chain ?? profile?.network.id ?? pin.id,
  )
  const [registry, setRegistry] = useState(false)
  const [list, setList] = useState<Token[]>([])
  const [mode, setMode] = useState<"list" | "add" | Token>(preset ? "add" : "list")
  const [pixels, setPixels] = useState<Token["pixels"]>()
  const [error, setError] = useState("")
  const [imageError, setImageError] = useState("")
  const [busy, setBusy] = useState(true)
  const [ready, setReady] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const editing = typeof mode === "object" ? mode : undefined
  useEffect(() => {
    let active = true
    tokens(account)
      .then((rows) => {
        if (active) {
          setList(rows)
          setReady(true)
        }
      })
      .catch(() => {
        if (active) setError("Local storage unavailable in this browser profile.")
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [account])
  function change(next: typeof mode) {
    setPixels(typeof next === "object" ? next.pixels : undefined)
    setError("")
    setImageError("")
    setChain(typeof next === "object" ? next.chain : (profile?.network.id ?? pin.id))
    setMode(next)
  }
  async function update(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (busy || !ready || (event && imageError)) return
    if (
      !event &&
      (!editing || !confirm("Remove this local token and its image from this browser?"))
    )
      return
    setBusy(true)
    setError("")
    try {
      const after = event
        ? {
            ...tokenFields(new FormData(event.currentTarget)),
            account,
            pixels,
            version: crypto.randomUUID(),
          }
        : undefined
      setList(await tokens(account, { before: editing, after }))
      if (preset && after) return preset.onSave(after)
      change("list")
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function image(file: File) {
    setBusy(true)
    setError("")
    try {
      setPixels(await thumbnail(file))
      setImageError("")
    } catch (e) {
      setImageError((e as Error).message)
    } finally {
      if (fileInput.current) fileInput.current.value = ""
      setBusy(false)
    }
  }
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [mode, registry])
  if (registry && download)
    return (
      <PublicRegistry
        profile={profile}
        account={signer}
        tokens={list}
        back={() => setRegistry(false)}
        download={download}
      />
    )
  return (
    <section className="tx tokenManager" aria-label="My tokens">
      <div className="row">
        <h2 tabIndex={-1} ref={heading}>
          {mode === "list" ? "My tokens" : editing ? "Edit token" : "Add token"}
        </h2>
        <button
          className="sub"
          disabled={busy && ready}
          onClick={() => (mode === "list" || preset ? back() : change("list"))}
        >
          <ChevronLeft />
          Back
        </button>
      </div>
      <p>
        <strong>Local only.</strong> Saved for this account in this browser profile.
        Anyone using this profile can access this data. Tokens stay out of backups and
        signing reviews. Bank uses the symbol and decimals for matching spendable coins
        on that chain.
      </p>
      {mode === "list" ? (
        <>
          {online && (
            <button className="secondary" onClick={() => setRegistry(true)}>
              Public registry <ChevronRight />
            </button>
          )}
          {!busy && ready && !list.length && (
            <p className="tokenEmpty">
              Add a token by chain ID and denomination or contract address.
            </p>
          )}
          {list.map((t) => (
            <button
              className="secondary tokenRow"
              key={t.version}
              onClick={() => change(t)}
              aria-label={"Edit " + t.symbol + " on " + t.chain}
            >
              <Logo pixels={t.pixels} />
              <span>
                <b>
                  <bdi>{t.symbol}</bdi>
                </b>{" "}
                · <bdi>{t.name}</bdi>
                <small>
                  {t.chain} · {t.decimals} decimals
                </small>
                <code>{t.denom}</code>
              </span>
              <ChevronRight />
            </button>
          ))}
          <button disabled={busy || !ready} onClick={() => change("add")}>
            <Plus />
            Add token
          </button>
        </>
      ) : (
        <form autoComplete="off" onSubmit={update}>
          <label>
            Chain ID
            <input
              name="chain"
              required
              readOnly={!!editing || !!preset}
              value={chain}
              onChange={(e) => setChain(e.target.value)}
              placeholder={pin.id}
              maxLength={64}
            />
          </label>
          {!editing && !preset && (
            <div className="row">
              <button type="button" className="sub" onClick={() => setChain(pin.id)}>
                Pledge-2
              </button>
              <button
                type="button"
                className="sub"
                onClick={() => setChain(terraRegistry.id)}
              >
                Terra
              </button>
            </div>
          )}
          <label>
            Base denom or contract address
            <input
              name="denom"
              required
              readOnly={!!editing || !!preset}
              defaultValue={editing?.denom ?? preset?.denom}
              placeholder="uluna, ibc/… or terra1…"
              maxLength={512}
            />
          </label>
          <label>
            Token name
            <input
              name="name"
              required
              defaultValue={editing?.name}
              maxLength={64}
              placeholder="Luna"
            />
          </label>
          <div className="pair">
            <label>
              Symbol
              <input
                name="symbol"
                required
                defaultValue={editing?.symbol}
                placeholder="LUNA"
                maxLength={20}
              />
            </label>
            <label>
              Decimals
              <input
                name="decimals"
                required
                inputMode="numeric"
                maxLength={2}
                defaultValue={editing?.decimals}
                placeholder="6"
              />
            </label>
          </div>
          <div className="tokenImage">
            <Logo pixels={pixels} />
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
            >
              {pixels ? "Replace image" : "Choose image"}
            </button>
            <input
              hidden
              aria-label="Token image"
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void image(f)
              }}
            />
          </div>
          {imageError && (
            <div>
              <p role="alert">{imageError}</p>
              <button
                type="button"
                className="sub"
                disabled={busy}
                onClick={() => setImageError("")}
              >
                {pixels ? "Keep current image" : "Continue without image"}
              </button>
            </div>
          )}
          <small>
            Optional PNG, JPEG or WebP up to 1 MB. Only a thumbnail is saved.
          </small>
          {pixels && (
            <button
              type="button"
              className="sub"
              disabled={busy}
              onClick={() => {
                setPixels(undefined)
                setImageError("")
              }}
            >
              Remove image
            </button>
          )}
          <button disabled={busy || !!imageError}>Save locally</button>
          {editing && (
            <button
              type="button"
              className="sub"
              disabled={busy}
              onClick={() => void update()}
            >
              Remove token
            </button>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
