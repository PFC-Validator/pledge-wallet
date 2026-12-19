import { useState, useRef, useEffect, useLayoutEffect } from "react"
import { Camera, Eye, ScanQrCode } from "lucide-react"
import { QRCodeSVG } from "qrcode.react"
import jsQR from "jsqr"
import { DamagedFrame, MixedCodes, reader } from "./ur.ts"
import {
  pairAccounts,
  receiveAddress,
  type ReceiveAddress,
  UnsupportedKeystonePath,
  type KeystoneAccount,
  type DeviceReview,
} from "./keystone.ts"
import { WatchedBalances } from "./BalancePanel"
import { defaults } from "./balances.ts"
import { useReviewReady } from "./reviewDecision.ts"

function CameraView({
  read,
  stop,
}: {
  read: (text: string) => void
  stop: (message: string) => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  useLayoutEffect(() => {
    let active = true,
      stream: MediaStream | undefined,
      timer: number
    const screen = video.current!
    const canvas = document.createElement("canvas")
    const context = canvas.getContext("2d", { willReadFrequently: true })
    const hidden = () => {
      if (document.hidden) stop("Camera stopped while hidden.")
    }
    const timeout = window.setTimeout(
      () => stop("Camera timed out. Start it again to continue."),
      90000,
    )
    document.addEventListener("visibilitychange", hidden)
    const close = () => stream?.getTracks().forEach((t) => t.stop())
    async function start() {
      if (!context || document.hidden) throw Error()
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      })
      if (!active) return close()
      screen.srcObject = stream
      await screen.play()
      if (active) screen.scrollIntoView({ block: "center" })
      function scan() {
        if (!active || !context) return
        try {
          if (screen.readyState >= 2 && screen.videoWidth > 0) {
            const scale = Math.min(
              1,
              1280 / Math.max(screen.videoWidth, screen.videoHeight),
            )
            const w = (canvas.width = Math.round(screen.videoWidth * scale))
            const h = (canvas.height = Math.round(screen.videoHeight * scale))
            context.drawImage(screen, 0, 0, w, h)
            const qr = jsQR(context.getImageData(0, 0, w, h).data, w, h, {
              inversionAttempts: "dontInvert",
            })
            if (qr?.data) read(qr.data)
          }
        } catch {
          stop("Could not read the camera. Try again.")
        }
        if (active) timer = window.setTimeout(scan, 100)
      }
      scan()
    }
    start().catch(() => {
      if (active)
        stop("Camera unavailable. Check permissions or enter QR text instead.")
    })
    return () => {
      active = false
      document.removeEventListener("visibilitychange", hidden)
      clearTimeout(timeout)
      clearTimeout(timer)
      close()
      screen.srcObject = null
      canvas.width = 0
    }
  }, [])
  return <video ref={video} muted playsInline aria-label="Local QR camera" />
}

function Scanner({
  type,
  accept,
  watchOnly = false,
  preview,
}: {
  type: "crypto-multi-accounts" | "cosmos-signature"
  accept: (data: Uint8Array) => void
  watchOnly?: boolean
  preview?: (account: ReceiveAddress) => void
}) {
  const [detected, setDetected] = useState<ReceiveAddress>()
  const [camera, setCamera] = useState(false)
  const [error, notice] = useState("")
  const [progress, setProgress] = useState(0)
  const scan = useRef(reader(type))
  function stop(message: string) {
    setCamera(false)
    notice(message)
  }
  function reset() {
    scan.current = reader(type)
    setProgress(0)
  }
  function read(text: string) {
    setDetected(undefined)
    if (type === "crypto-multi-accounts" && preview) {
      const received = receiveAddress(text)
      if (received) {
        reset()
        if (watchOnly) return preview(received)
        setDetected(received)
        return stop(
          "That’s a receive address. Watch its balances here, or scan the Keplr linking QR to sign.",
        )
      }
      if (watchOnly) {
        return stop(
          /^\s*ur:crypto-multi-accounts\//i.test(text)
            ? "That’s a linking QR. Choose Pair to sign, or scan the Receive QR for one coin."
            : "Use a valid Terra or Cosmos Hub wallet address without payment details.",
        )
      }
    }
    let complete = false
    try {
      const part = scan.current(text)
      notice("")
      if (part.data) {
        complete = true
        accept(part.data)
        setCamera(false)
        reset()
      } else setProgress(part.progress)
    } catch (error) {
      if (type === "crypto-multi-accounts" && error instanceof DamagedFrame) {
        notice(
          "Skipped a damaged frame. Keep the same QR in view or enter the next frame.",
        )
        return
      }
      reset()
      if (type === "cosmos-signature")
        return stop(
          "Signature rejected. Check the request, account and exact transaction, then rescan.",
        )
      // Display only fixed guidance. Never show scanned text or decoder errors.
      if (error instanceof MixedCodes)
        return stop(
          "Two different QR codes were scanned. Start again with just one Keplr linking QR in view.",
        )
      if (error instanceof UnsupportedKeystonePath)
        return stop(
          "No supported account in this export. Choose a Keplr account with a Cosmos Hub (118) or Terra (330) path.",
        )
      if (complete)
        return stop(
          "The QR is complete, but the public account data could not be verified. Check your Keystone firmware and export again from Keplr.",
        )
      if (/^\s*(?:(?:terra|cosmos):(?:\/\/)?)?(?:terra|cosmos)1/i.test(text))
        return stop(
          "Invalid receive address. Use a complete wallet address without payment details.",
        )
      if (!/^\s*ur:crypto-multi-accounts\//i.test(text))
        return stop(
          "Could not pair. Choose Keplr under Connect Software Wallet on Keystone and scan its linking QR.",
        )
      stop(
        "The QR frames could not be assembled. Restart the scan and keep the entire Keplr QR in view.",
      )
    }
  }
  return (
    <div className="deviceScan">
      {camera && <CameraView read={read} stop={stop} />}
      <button
        type="button"
        className="secondary"
        onClick={() => {
          notice("")
          setDetected(undefined)
          setCamera(!camera)
        }}
      >
        <Camera />
        {camera ? "Stop camera" : "Start camera"}
      </button>
      {progress > 0 && (
        <>
          <progress max={1} value={progress} aria-label="QR scan progress" />
          <button type="button" className="sub" onClick={reset}>
            Reset scan
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {detected && preview && (
        <button type="button" onClick={() => preview(detected)}>
          <Eye /> Watch this address
        </button>
      )}
      {!camera && (
        <details>
          <summary>{watchOnly ? "Enter address" : "Enter QR text"}</summary>
          <small>
            {watchOnly
              ? "Paste only the public address from Receive."
              : "Use only the UR code from your Keystone. Enter one frame at a time."}
          </small>
          <textarea
            aria-label={watchOnly ? "Public address" : "Keystone QR text"}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            rows={3}
            maxLength={watchOnly ? 128 : 4096}
            placeholder={
              watchOnly ? "terra1… or cosmos1…" : "UR:" + type.toUpperCase() + "/…"
            }
          />
          <button
            className="secondary"
            type="button"
            onClick={(e) => {
              const input = e.currentTarget.parentElement!.querySelector("textarea")!
              const text = input.value
              input.value = ""
              read(text)
            }}
          >
            {watchOnly ? "Review address" : "Read frame"}
          </button>
        </details>
      )}
    </div>
  )
}

function WatchKeystone({
  received,
  back,
}: {
  received: ReceiveAddress
  back: () => void
}) {
  const [checking, check] = useState(false)
  const ready = useReviewReady(received)
  const chain = defaults.find((c) => c.network.id === received.chainId)!
  return (
    <>
      <div className="deviceIdentity">
        <b>
          {chain.network.name} · {received.chainId}
        </b>
        <code>{received.address}</code>
      </div>
      <small>
        Watch only · No signing or site access. Closing this view forgets the address.
      </small>
      {checking ? (
        <WatchedBalances chain={chain} address={received.address} />
      ) : (
        <>
          <p>
            Compare the full address with Receive on Keystone. Checking the balance
            shares this address with rpc.cosmos.directory.
          </p>
          <button disabled={!ready} onClick={() => check(true)}>
            <Eye /> Check balance
          </button>
        </>
      )}
      <button className="secondary" onClick={back}>
        Scan another address
      </button>
    </>
  )
}

export function PairKeystone({
  pair,
  cancel,
  localOpen,
}: {
  localOpen: boolean
  pair: (a: KeystoneAccount) => void
  cancel: () => void
}) {
  const [watchOnly, setWatchOnly] = useState(false)
  const [received, setReceived] = useState<ReceiveAddress>()
  const [accounts, setAccounts] = useState<KeystoneAccount[]>([])
  const [index, choose] = useState(0)
  const [checked, confirm] = useState(false)
  const account = accounts[index]
  const ready = useReviewReady(account)
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus()
  }, [accounts, received])
  return (
    <section className="tx devicePanel keystoneSetup">
      <h2 ref={heading} tabIndex={-1}>
        <ScanQrCode />
        {received ? "Watch balances" : "Pair Keystone"}
      </h2>
      {localOpen && !watchOnly && (
        <small>
          Pairing disconnects sites. Your local wallets stay unlocked until you lock
          them or the idle timer expires.
        </small>
      )}
      {received ? (
        <WatchKeystone received={received} back={() => setReceived(undefined)} />
      ) : !account ? (
        <>
          <div className="tabs" role="group" aria-label="Use Keystone">
            <button aria-pressed={!watchOnly} onClick={() => setWatchOnly(false)}>
              Pair to sign
            </button>
            <button aria-pressed={watchOnly} onClick={() => setWatchOnly(true)}>
              Watch only
            </button>
          </div>
          {watchOnly ? (
            <>
              <p>
                On Keystone, open <b>Terra or Cosmos Hub → Receive</b>. Scan the address
                QR for the account you want to watch.
              </p>
              <small>
                Check spendable bank balances without connecting to sites or signing
                transactions. The address stays in this view until you close it.
              </small>
            </>
          ) : (
            <>
              <p>
                On Keystone, open <b>… → Connect Software Wallet → Keplr</b>. If you see
                an asset list, select the assets and tap <b>Confirm</b>.
              </p>
              <p>
                Scan the linking QR before opening a coin. Choose Terra or Cosmos Hub
                here to send, delegate or vote.
              </p>
              <div className="deviceIdentity">
                <b>Why verify signatures?</b>
                <small>
                  The account path tells Keystone which key to use. Pledge checks the
                  signature against the public key and the exact transaction you
                  reviewed. A different account or a changed amount will fail the check.
                  Your private key stays on Keystone.
                </small>
              </div>
              <small>
                Pairing ends when you lock or disconnect. Experimental signing · Use a
                test account without funds.
              </small>
            </>
          )}
          <Scanner
            key={watchOnly ? "watch" : "pair"}
            type="crypto-multi-accounts"
            watchOnly={watchOnly}
            preview={(address) => {
              setWatchOnly(true)
              setReceived(address)
            }}
            accept={(data) => setAccounts(pairAccounts(data))}
          />
          <small>QR codes are read locally. Never enter recovery words.</small>
        </>
      ) : (
        <>
          <label>
            Account
            <select
              value={index}
              onChange={(e) => {
                choose(Number(e.target.value))
                confirm(false)
              }}
            >
              {accounts.map((a, i) => (
                <option key={a.path} value={i}>
                  {a.hub ? "Cosmos Hub" : "Terra · experimental"} · …
                  {a.address.slice(-8)}
                </option>
              ))}
            </select>
          </label>
          <div className="deviceIdentity">
            <b>{account.keystone.chainId}</b>
            <code>{account.address}</code>
            <small>
              {account.path} · Fingerprint{" "}
              {account.keystone.fingerprint.toString(16).padStart(8, "0")}
            </small>
          </div>
          <p>
            Compare the entire address on Keystone. If the device can’t display this
            address, cancel.
          </p>
          <label className="swapConsent">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => confirm(e.target.checked)}
            />
            I verified this network and address on my device.
          </label>
          <button disabled={!checked || !ready} onClick={() => pair(account)}>
            Pair this account
          </button>
        </>
      )}
      <button className="sub" onClick={cancel}>
        {received ? "Close watch view" : "Cancel"}
      </button>
    </section>
  )
}

function AnimatedCode({ codes }: { codes: string[] }) {
  const [index, set] = useState(0)
  const [play, toggle] = useState(
    () => !matchMedia("(prefers-reduced-motion: reduce)").matches,
  )
  function next() {
    set((i) => (i + 1) % codes.length)
  }
  useEffect(() => {
    if (!play || codes.length < 2) return
    const timer = setInterval(next, 330)
    return () => clearInterval(timer)
  }, [play, codes])
  return (
    <div className="deviceCode">
      <QRCodeSVG
        value={codes[index]}
        size={340}
        marginSize={4}
        level="M"
        title="Keystone transaction request"
      />
      {codes.length > 1 && (
        <div className="row">
          <small>
            Frame {index + 1} / {codes.length}
          </small>
          <button type="button" className="sub" onClick={() => toggle(!play)}>
            {play ? "Pause" : "Play"}
          </button>
          {!play && (
            <button type="button" className="sub" onClick={next}>
              Next frame
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function DeviceExchange({
  device,
  send,
  cancel,
  submitLabel,
}: {
  device: DeviceReview
  send: (response: Uint8Array) => void
  cancel: () => void
  submitLabel: string
}) {
  const [scan, scanning] = useState(false)
  const [response, verified] = useState<Uint8Array>()
  const ready = useReviewReady(response)
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: "start" })
  }, [scan, response])
  return (
    <section className="devicePanel" aria-label="Keystone signature">
      <h3 ref={heading} tabIndex={-1}>
        {response
          ? "Signature verified"
          : scan
            ? "Scan the signed QR"
            : "Scan with Keystone"}
      </h3>
      {response ? (
        <>
          <small>
            The signature matches the paired key and this transaction. A signature for a
            different account or transaction would be rejected.
          </small>
          <button type="button" disabled={!ready} onClick={() => send(response)}>
            {submitLabel}
          </button>
        </>
      ) : scan ? (
        <>
          <Scanner
            type="cosmos-signature"
            accept={(data) => {
              device.check(data)
              verified(data)
            }}
          />
          <button type="button" className="sub" onClick={() => scanning(false)}>
            Show request again
          </button>
        </>
      ) : (
        <>
          <small>
            Check the network, action, destination or vote, amount and fee on Keystone.
            Reject any missing or different details. Never blind sign.
          </small>
          <AnimatedCode codes={device.codes} />
          <button type="button" onClick={() => scanning(true)}>
            <ScanQrCode />
            Get signature
          </button>
        </>
      )}
      <button type="button" className="secondary" onClick={cancel}>
        Cancel signing
      </button>
    </section>
  )
}
