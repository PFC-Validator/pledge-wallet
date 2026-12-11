import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { bech32 } from "bech32"
import { base64, type Account } from "./account.ts"
import { reviewDirect, type DirectRequest } from "./direct.ts"
import { chainId } from "./transaction.ts"

export const inExtension = location.protocol === "chrome-extension:"
type Port = chrome.runtime.Port
type Request = DirectRequest & {
  id: string
  method: "enable" | "disable" | "key" | "sign"
}
type Prompt = {
  origin: string
  port: Port
  review?: ReturnType<typeof reviewDirect>
  decide: (accept: boolean, reason?: string) => void
}

function keyOf(account: Account) {
  return {
    name: "Pledge Wallet",
    algo: account.algo,
    pubKey: base64(account.publicKey),
    address: base64(
      Uint8Array.from(bech32.fromWords(bech32.decode(account.address).words)),
    ),
    bech32Address: account.address,
    isNanoLedger: false,
    isKeystone: false,
  }
}

export function useConnections(account?: Account) {
  const current = useRef(account)
  const pending = useRef<Prompt | undefined>(undefined)
  const grants = useRef(new Set<Port>())
  const [prompt, setPrompt] = useState<Prompt>()
  const [sites, setSites] = useState<string[]>([])
  function refresh() {
    setSites([...new Set([...grants.current].map((port) => port.sender!.origin!))])
  }
  function revoke(port: Port) {
    if (pending.current?.port === port) pending.current.decide(false)
    if (grants.current.delete(port)) {
      port.postMessage({ changed: true })
      refresh()
    }
  }
  function disconnect() {
    for (const port of grants.current) revoke(port)
  }
  useLayoutEffect(() => {
    if (current.current !== account && current.current) {
      pending.current?.decide(false)
      disconnect()
    }
    current.current = account
  }, [account])
  useEffect(() => {
    if (!inExtension) return
    let active = true
    let tabId: number | undefined
    function attach(port: Port) {
      const sender = port.sender
      const origin = sender?.origin
      if (
        port.name !== "pledge:" + tabId ||
        sender?.id !== chrome.runtime.id ||
        !sender.tab ||
        sender.frameId !== 0 ||
        !origin ||
        !sender.url ||
        new URL(sender.url).origin !== origin
      )
        return
      let closed = false
      port.onDisconnect.addListener(() => {
        closed = true
        if (pending.current?.port === port) pending.current.decide(false)
        grants.current.delete(port)
        refresh()
      })
      port.onMessage.addListener((req: Request) => {
        const send = (result?: unknown, error?: string) => {
          if (!closed) port.postMessage({ id: req.id, result, error })
        }
        try {
          if (req.chainId !== chainId) throw Error("Wrong chain.")
          const account = current.current
          if (req.method === "disable") {
            revoke(port)
            send()
            return
          }
          if (req.method === "enable" && grants.current.has(port)) {
            send()
            return
          }
          if (req.method !== "enable" && (!account || !grants.current.has(port)))
            throw Error("Connect with enable() first.")
          if (req.method === "key" && account) {
            send(keyOf(account))
            return
          }
          if (req.method !== "enable" && req.method !== "sign")
            throw Error("Unsupported method.")
          if (pending.current) throw Error("Another wallet request is awaiting review.")
          const review = req.method === "sign" ? reviewDirect(account!, req) : undefined
          const expires = Date.now() + 120000
          const next: Prompt = {
            origin,
            port,
            review,
            decide(accept, reason) {
              if (pending.current !== next) return
              clearTimeout(timer)
              pending.current = undefined
              setPrompt(undefined)
              if (!accept || closed || !current.current || Date.now() >= expires) {
                send(undefined, reason || "Request rejected.")
                return
              }
              if (review) {
                if (account !== current.current || !grants.current.has(port))
                  return send(undefined, "Account disconnected.")
                try {
                  send(review.approve())
                } catch {
                  send(undefined, "Signing failed.")
                }
              } else {
                grants.current.add(port)
                refresh()
                send()
              }
              void chrome.windows
                .update(sender.tab!.windowId, { focused: true })
                .catch(() => {})
            },
          }
          const timer = setTimeout(() => next.decide(false, "Request expired."), 120000)
          pending.current = next
          setPrompt(next)
          window.scrollTo(0, 0)
          void chrome.windows
            .getCurrent()
            .then((win) => chrome.windows.update(win.id!, { focused: true }))
        } catch (error) {
          send(undefined, (error as Error).message)
        }
      })
      port.postMessage({ ready: true })
    }
    void chrome.tabs.getCurrent().then((tab) => {
      if (!active || !tab?.id) return
      tabId = tab.id
      chrome.runtime.onConnect.addListener(attach)
    })
    return () => {
      active = false
      chrome.runtime.onConnect.removeListener(attach)
    }
  }, [])
  return { prompt, sites, disconnect }
}

export function Approval({ prompt, account }: { prompt: Prompt; account?: Account }) {
  const d = prompt.review?.draft
  const target =
    d?.action === "Send"
      ? "Recipient"
      : d?.action === "Delegate"
        ? "Validator"
        : "Proposal ID"
  return (
    <section className="tx approval" aria-label="Website request">
      <div>
        <small>{d ? "SIGNING REQUEST" : "CONNECTION REQUEST"}</small>
        <h2>{d ? "Review transaction" : "Connect to site?"}</h2>
        <strong className="origin">{prompt.origin}</strong>
      </div>
      {d ? (
        <>
          <dl>
            {[
              ["Action", d.action],
              ["Signer", account!.address],
              [target, d.target],
              d.action === "Vote" ? ["Vote", d.vote] : ["Amount", d.amount + " uluna"],
              ["Fee", d.fee + " uluna"],
              ["Gas limit", d.gas],
              ["Account number", d.accountNumber],
              ["Sequence", d.sequence],
              ["Memo", d.memo || "—"],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="warning">
            This site can broadcast the signed transaction. Other rehearsal networks share
            this chain ID.
          </p>
        </>
      ) : (
        <>
          <p>
            Share your address and public key with this page. Each signature requires
            separate approval.
          </p>
          {account ? (
            <code className="address">{account.address}</code>
          ) : (
            <p>Create or restore an account below to continue.</p>
          )}
        </>
      )}
      <div className="row">
        <button className="secondary" onClick={() => prompt.decide(false)}>
          Reject
        </button>
        <button disabled={!account} onClick={() => prompt.decide(true)}>
          {d ? "Approve & sign" : "Connect"}
        </button>
      </div>
    </section>
  )
}
