import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { bech32 } from "bech32"
import { base64, type Account } from "./account.ts"
import { reviewDirect, type DirectRequest } from "./direct.ts"
import { validatorRows } from "./validatorEdit"
import { chainId, terraChain, type DirectDraft } from "./transaction.ts"

export const inExtension = location.protocol === "chrome-extension:"
type Port = chrome.runtime.Port
type Request = DirectRequest & {
  id: string
  method: "enable" | "disable" | "key" | "sign"
}
type Prompt = {
  chainId: string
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
  const grants = useRef(new Map<Port, Set<string>>())
  const [prompt, setPrompt] = useState<Prompt>()
  const [sites, setSites] = useState<string[]>([])
  function refresh() {
    setSites([
      ...new Set(
        [...grants.current].flatMap(([port, ids]) =>
          [...ids].map((id) => port.sender!.origin! + " · " + id),
        ),
      ),
    ])
  }
  function revoke(port: Port, id?: string) {
    const request = pending.current
    if (request?.port === port && (!id || request.chainId === id)) request.decide(false)
    const ids = grants.current.get(port)
    if (!ids || (id && !ids.delete(id))) return
    if (!id || !ids.size) grants.current.delete(port)
    port.postMessage({ changed: true })
    refresh()
  }
  function disconnect() {
    for (const port of grants.current.keys()) revoke(port)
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
          if (![chainId, terraChain].includes(req.chainId)) throw Error("Wrong chain.")
          const account = current.current
          if (req.method === "disable") {
            revoke(port, req.chainId)
            send()
            return
          }
          if (req.method === "enable" && grants.current.get(port)?.has(req.chainId)) {
            send()
            return
          }
          if (
            req.method !== "enable" &&
            (!account || !grants.current.get(port)?.has(req.chainId))
          )
            throw Error("Connect with enable() first.")
          if (
            req.method !== "enable" &&
            req.chainId === terraChain &&
            account &&
            account.algo !== "secp256k1"
          )
            throw Error(
              "Terra requires secp256k1. Lock Pledge Wallet and open a legacy test account.",
            )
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
            chainId: req.chainId,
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
                if (
                  account !== current.current ||
                  !grants.current.get(port)?.has(req.chainId)
                )
                  return send(undefined, "Account disconnected.")
                try {
                  send(review.approve())
                } catch {
                  send(undefined, "Signing failed.")
                }
              } else {
                if (current.current.hub)
                  return send(undefined, "Switch to a Terra address to connect.")
                if (req.chainId === terraChain && current.current.algo !== "secp256k1")
                  return send(undefined, "Terra requires a secp256k1 account.")
                const ids = grants.current.get(port) ?? new Set<string>()
                ids.add(req.chainId)
                grants.current.set(port, ids)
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
  const terra = prompt.chainId === terraChain
  const incompatible = account?.hub || (terra && account && account.algo !== "secp256k1")
  const target =
    d?.action === "Send"
      ? "Recipient"
      : d?.action === "Vote"
        ? "Proposal ID"
        : "Validator"
  function details(draft: DirectDraft) {
    switch (draft.action) {
      case "Edit validator":
        return validatorRows(draft.edit)
      case "Claim commission and rewards":
        return []
      case "Vote":
        return [["Vote", draft.vote]]
      default:
        return [["Amount", draft.amount + " uluna"]]
    }
  }
  return (
    <section className="tx approval" aria-label="Website request">
      <div>
        <small>{d ? "SIGNING REQUEST" : "CONNECTION REQUEST"}</small>
        <h2>{d ? "Review transaction" : "Connect to site?"}</h2>
        <strong className="origin">{prompt.origin}</strong>
      </div>
      {d ? (
        <>
          {d.action === "Edit validator" && (
            <p className="warning">
              Review the public validator profile.{" "}
              {d.edit.commissionRate !== ""
                ? "This request sets the commission rate."
                : "Commission stays unchanged."}
            </p>
          )}
          <dl>
            {[
              ["Network", prompt.chainId],
              ["Action", d.action],
              ["Signer", account!.address],
              [target, d.target],
              ...details(d),
              ["Fee", d.fee + " uluna"],
              ["Gas limit", d.gas],
              ["Account number", d.accountNumber],
              ["Sequence", d.sequence],
              ["Memo", d.memo || "—"],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd dir="auto">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="warning">
            {terra
              ? "Terra mainnet. This site can broadcast the transaction and spend real funds."
              : "This site can broadcast the signed transaction. Other rehearsal networks share this chain ID."}
          </p>
        </>
      ) : (
        <>
          {terra && (
            <p className="warning">
              Terra mainnet · phoenix-1 requires a legacy secp256k1 account. Use a
              disposable account only.
            </p>
          )}
          {incompatible && (
            <p role="alert">
              Reject this request and switch to a Terra address to connect.
            </p>
          )}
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
        <button disabled={!account || !!incompatible} onClick={() => prompt.decide(true)}>
          {d ? "Approve & sign" : "Connect"}
        </button>
      </div>
    </section>
  )
}
