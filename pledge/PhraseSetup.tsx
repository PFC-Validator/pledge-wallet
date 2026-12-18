import { chainId } from "./networks.ts"
import {
  AddressPathPicker,
  CustomCoin,
  KeyTypePicker,
  coinFor,
  cosmosPath,
  type AddressPath,
} from "./AddressPath"
import { useLayoutEffect, useEffect, useRef, useState, type FormEvent } from "react"
import { Eye, EyeOff } from "lucide-react"
import shuffle from "../src/utils/shuffle"
import {
  generatePhrase,
  rootFromPhrase,
  candidatesFor,
  type WalletRoot,
  type Account,
  type Selection,
  walletName,
} from "./account"
import { algorithms, derivationPath, type Algorithm } from "./algorithms"

export type SetupMode = "create" | "recover"

interface Props {
  terra: boolean
  connecting: boolean
  cosmosCoin?: number
  mode: SetupMode
  open: (account: Account, root: WalletRoot, name: string) => void
  cancel: () => void
}

// Station's two-position confirmation. Shuffle is only used to order quiz choices.
function makeQuiz(words: string[]) {
  const positions = shuffle(words.map((_, i) => i)).slice(0, 6)
  return {
    questions: positions.slice(0, 2),
    options: shuffle([...new Set(positions.map((i) => words[i]))]),
  }
}

function WordCheck({
  words,
  visible,
  setVisible,
  confirm,
  back,
  busy,
}: {
  words: string[]
  visible: boolean
  setVisible: (visible: boolean) => void
  confirm: () => void
  back: () => void
  busy: boolean
}) {
  const [{ questions, options }] = useState(() => makeQuiz(words))
  const [answers, setAnswers] = useState(["", ""])
  const [incorrect, setIncorrect] = useState(false)
  // Retain the questions and answers in this component while removing all
  // phrase choices from the rendered page until the user chooses to resume.
  if (!visible)
    return (
      <>
        <h2>Word check paused</h2>
        <p role="status">
          Your choices are hidden. Resume when your screen is private.
        </p>
        <button disabled={busy} onClick={() => setVisible(true)}>
          <Eye /> Resume word check
        </button>
      </>
    )
  return (
    <>
      <h2>Check your seed phrase</h2>
      <p>Select the words at these positions from your written copy.</p>
      {questions.map((position, i) => (
        <fieldset key={position} data-position={position + 1}>
          <legend>Word {position + 1}</legend>
          <div className="wordGrid" translate="no">
            {options.map((word) => (
              <button
                key={word}
                aria-pressed={answers[i] === word}
                disabled={busy}
                onClick={() => {
                  setIncorrect(false)
                  setAnswers((current) =>
                    current.map((value, j) => (i === j ? word : value)),
                  )
                }}
              >
                {word}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      {incorrect && <p role="alert">Check both positions and try again.</p>}
      <button
        disabled={busy || answers.some((a) => !a)}
        onClick={() => {
          if (questions.every((position, i) => words[position] === answers[i]))
            confirm()
          else setIncorrect(true)
        }}
      >
        Open wallet
      </button>
      <button className="secondary" onClick={() => setVisible(false)}>
        <EyeOff /> Hide choices
      </button>
      <button className="sub" disabled={busy} onClick={back}>
        Review words again
      </button>
    </>
  )
}

export function PhraseSetup({
  terra,
  connecting,
  cosmosCoin,
  mode,
  open,
  cancel,
}: Props) {
  const [stage, setStage] = useState<SetupMode | "words" | "quiz" | "select">(mode)
  const [length, setLength] = useState<12 | 24>(24)
  const cosmos = cosmosCoin !== undefined
  const [algo, setAlgo] = useState<Algorithm>(
    terra || cosmos || !chainId ? "secp256k1" : "ml_dsa_65",
  )
  const [addressPath, setAddressPath] = useState<AddressPath>(
    cosmos ? cosmosPath(cosmosCoin) : 330,
  )
  const coin = coinFor(addressPath)
  const hub = addressPath === "hub"
  const custom = typeof addressPath === "object"
  function selectPath(path: AddressPath) {
    setAddressPath(path)
    if (typeof path !== "number") setAlgo("secp256k1")
  }
  const [index, setIndex] = useState("0")
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [name, setName] = useState("")
  const source = useRef<WalletRoot | undefined>(undefined)
  const phrase = useRef("")
  const candidates = useRef<Account[]>([])
  const active = useRef(true)
  const input = useRef<HTMLInputElement>(null)
  const passphrase = useRef<HTMLInputElement>(null)
  // Never change the recovery field to a text input. Session restore may
  // persist ordinary form fields. Reveal only in a transient non-form node.
  const preview = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const node = preview.current
    if (!node || !show) return
    node.textContent = input.current?.value ?? ""
    return () => {
      node.textContent = ""
    }
  }, [show, stage])
  const validIndex = /^(0|[1-9][0-9]{0,6})$/.test(index) && Number(index) <= 1000000
  const path = !Number.isFinite(coin)
    ? ""
    : validIndex
      ? derivationPath(coin, Number(index))
      : "Use a wallet index from 0 to 1000000."
  const nameField = (
    <label>
      Wallet name (optional)
      <input
        value={name}
        maxLength={36}
        autoComplete="off"
        placeholder="e.g. Validator"
        onChange={(e) => setName(e.target.value)}
      />
    </label>
  )
  function clear() {
    source.current?.lock()
    source.current = undefined
    phrase.current = ""
    if (input.current) input.current.value = ""
    if (passphrase.current) passphrase.current.value = ""
    candidates.current.forEach((candidate) => candidate.lock())
    candidates.current = []
  }
  useEffect(() => {
    const hide = () => setShow(false)
    function visibilityChanged() {
      if (document.hidden) hide()
    }
    function leave() {
      active.current = false
      clear()
      cancel()
    }
    window.addEventListener("blur", hide)
    document.addEventListener("visibilitychange", visibilityChanged)
    window.addEventListener("pagehide", leave)
    return () => {
      active.current = false
      clear()
      window.removeEventListener("blur", hide)
      document.removeEventListener("visibilitychange", visibilityChanged)
      window.removeEventListener("pagehide", leave)
    }
  }, [])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [stage])
  useEffect(() => {
    if (!show) return
    const timer = window.setTimeout(() => setShow(false), 60_000)
    return () => clearTimeout(timer)
  }, [show, stage])

  function choose(account: Account) {
    candidates.current = candidates.current.filter((c) => c !== account)
    const root = source.current!
    source.current = undefined
    clear()
    try {
      open(account, root, name)
    } catch (e) {
      setError((e as Error).message)
      setStage(mode)
    }
  }
  async function derive(text: string, selection?: Selection) {
    setError("")
    setBusy(true)
    try {
      const extra = passphrase.current?.value
      if (passphrase.current) passphrase.current.value = ""
      if (input.current) input.current.value = ""
      if (!/^(0|[1-9][0-9]{0,6})$/.test(index) || Number(index) > 1000000)
        throw Error("Use a wallet index from 0 to 1000000.")
      if (name.trim()) walletName(name)
      const root = await rootFromPhrase(text, extra)
      if (!active.current) {
        root.lock()
        return
      }
      let accounts: Account[]
      try {
        accounts = candidatesFor(root, Number(index), selection)
      } catch (e) {
        root.lock()
        throw e
      }
      clear()
      source.current = root
      candidates.current = accounts
      if (mode === "create") choose(accounts[0])
      else setStage("select")
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    setShow(false)
    void derive(
      input.current?.value ?? "",
      cosmos || custom ? { algo: "secp256k1", coin, hub } : undefined,
    )
  }
  return (
    <section className="tx setup">
      {stage === "create" && (
        <>
          <h2>Create a test wallet</h2>
          {nameField}
          {!cosmos && (
            <AddressPathPicker
              value={addressPath}
              change={selectPath}
              disabledHub={connecting}
            />
          )}
          <KeyTypePicker
            algo={algo}
            change={setAlgo}
            legacyOnly={terra || cosmos || hub || custom}
          />
          <small>{path}</small>
          {hub && <small>Cosmos Hub addresses use secp256k1 and coin type 118.</small>}
          {(custom || cosmos) && (
            <small>
              Check the coin type against the chain’s records before creating your
              account.
            </small>
          )}
          <label>
            Wallet index
            <input
              inputMode="numeric"
              required
              value={index}
              onChange={(e) => setIndex(e.target.value)}
            />
          </label>
          <div className="tabs">
            {([12, 24] as const).map((n) => (
              <button key={n} aria-pressed={length === n} onClick={() => setLength(n)}>
                {n} words
              </button>
            ))}
          </div>
          <p className="warning">
            Anyone with these words can use this wallet. Make sure your screen is
            private.
          </p>
          <button
            disabled={!validIndex || !Number.isFinite(coin)}
            onClick={() => {
              try {
                if (name.trim()) walletName(name)
              } catch (e) {
                setError((e as Error).message)
                return
              }
              setError("")
              phrase.current = generatePhrase(length)
              setShow(true)
              setStage("words")
            }}
          >
            Generate and show seed phrase
          </button>
        </>
      )}
      {stage === "words" && (
        <>
          <h2>Write down your seed phrase</h2>
          <p>
            Keep these {length} words in order with the key type and path. The words
            hide after a minute. You can show them again until setup ends.
          </p>
          <small>
            {hub ? "Cosmos Hub · " : ""}
            {algorithms[algo].label} · {path}
          </small>
          {show && (
            <ol className="wordGrid" translate="no">
              {phrase.current.split(" ").map((word, i) => (
                <li key={i}>
                  <small>{i + 1}</small>
                  <span>{word}</span>
                </li>
              ))}
            </ol>
          )}
          <button className="secondary" onClick={() => setShow(!show)}>
            {show ? <EyeOff /> : <Eye />}
            {show ? "Hide words" : "Show words"}
          </button>
          <button disabled={!show} onClick={() => setStage("quiz")}>
            I’ve written down the words
          </button>
        </>
      )}
      {stage === "quiz" && (
        <WordCheck
          words={phrase.current.split(" ")}
          visible={show}
          setVisible={setShow}
          busy={busy}
          back={() => {
            setShow(true)
            setStage("words")
          }}
          confirm={() => void derive(phrase.current, { algo, coin, hub })}
        />
      )}
      {stage === "recover" && (
        <>
          <h2>Recover a wallet</h2>
          <p className="warning">
            Use a disposable rehearsal phrase only. Never enter a funded wallet’s phrase
            or validator keys.
          </p>
          <form autoComplete="off" onSubmit={submit} translate="no">
            {nameField}
            <label>
              Seed phrase
              <input
                ref={input}
                required
                type="password"
                onInput={() => setShow(false)}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="12 or 24 English words"
                maxLength={512}
              />
            </label>
            {show && <code ref={preview} className="phrasePreview" translate="no" />}
            <button type="button" className="sub" onClick={() => setShow(!show)}>
              {show ? <EyeOff /> : <Eye />}
              {show ? "Hide words" : "Show words"}
            </button>
            <label>
              Wallet index
              <input
                inputMode="numeric"
                required
                autoComplete="off"
                value={index}
                onChange={(e) => setIndex(e.target.value)}
              />
            </label>
            {cosmos ? (
              <small>Requested secp256k1 path · {path}</small>
            ) : (
              !connecting && (
                <>
                  <label className="remember">
                    <input
                      type="checkbox"
                      checked={custom}
                      onChange={(e) =>
                        selectPath(e.target.checked ? { custom: "" } : 330)
                      }
                    />
                    Custom Cosmos coin type
                  </label>
                  {custom && (
                    <CustomCoin value={addressPath.custom} change={selectPath} />
                  )}
                </>
              )
            )}
            <details>
              <summary>BIP39 passphrase (optional)</summary>
              <label>
                Passphrase
                <input type="password" autoComplete="off" ref={passphrase} />
              </label>
              <small>
                Leave blank unless you used one when creating this wallet. A different
                passphrase gives different addresses. Enter it again on every retry.
              </small>
            </details>
            <button disabled={busy || !Number.isFinite(coin)}>
              {busy ? "Checking…" : "Find addresses"}
            </button>
          </form>
        </>
      )}
      {stage === "select" && (
        <>
          <h2>Choose your address</h2>
          {custom || cosmos ? (
            <p>
              Match the path to your records. The chain may use a different address
              prefix when you connect.
            </p>
          ) : (
            <p>
              Match the full address to your records. Cosmos Hub and legacy Terra share
              a key at the same secp256k1 index.
            </p>
          )}
          {candidates.current.map((account) => (
            <button
              key={account.address}
              className="secondary candidate"
              disabled={
                (connecting && !cosmos && (account.hub || account.custom)) ||
                (terra && account.algo !== "secp256k1")
              }
              onClick={() => choose(account)}
            >
              <strong>
                {account.label} · {account.pathLabel}
              </strong>
              <code>{account.address}</code>
              <small>{account.path}</small>
            </button>
          ))}
          <button
            className="sub"
            onClick={() => {
              clear()
              setStage("recover")
            }}
          >
            Try another phrase or index
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="sub" disabled={busy} onClick={cancel}>
        Cancel
      </button>
    </section>
  )
}
