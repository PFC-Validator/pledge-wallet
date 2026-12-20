import type { Signer } from "./keystone.ts"
import { DeviceExchange } from "./KeystonePanel"
import {
  policyFor,
  policyKey,
  savePolicy,
  remembers,
  sameSite,
  sessionOnly,
  type Permission,
  type Mode,
} from "./accountPreferences.ts"
import { useReviewReady } from "./reviewDecision"
import { SignerRows, MemoRow } from "./ReviewRows.tsx"
import { denoms } from "./bankAssets.ts"
import { saveSuggestedChain, suggestedRoute } from "./chainPreferences.ts"
import { formatAmount } from "./balances.ts"
import { router, terraEntry, type SiteSwap } from "./siteSwap.ts"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { bech32 } from "bech32"
import { base64, type Collection, type Account } from "./account.ts"
import { reviewDirect, type DirectRequest } from "./direct.ts"
import { validatorRows } from "./validatorEdit"
import { reviewLifetime, reviewRemaining } from "./reviewTime"
import { promptLimits } from "./promptLimits.ts"
import { senderOrigin } from "./sender.ts"
import {
  listGrants,
  postToPort,
  revokeAll,
  revokeSite,
  type Grants,
  type SiteGrant,
} from "./revocation.ts"
import type { DirectDraft } from "./transaction.ts"
import { reviewAmino, reviewMessage, verifyMessage } from "./amino.ts"
import { chainAccount, connectionChoices, withPrefix } from "./chainAccount.ts"
import {
  bankNetwork,
  networkFor,
  canRequestAccount,
  builtins,
  chainId,
  type SiteNetwork,
  rehearsalId,
  terraChain,
  suggestion,
  type Network,
} from "./networks.ts"

export const inExtension = location.protocol === __EXTENSION_PROTOCOL__
type Port = chrome.runtime.Port
type Request = DirectRequest & {
  id: string
  activated: boolean
  method:
    "enable" | "disable" | "key" | "sign" | "amino" | "suggest" | "message" | "verify"
  proof?: unknown
  info?: unknown
  amino: string
}
type Prompt = {
  remaining: () => number
  network: SiteNetwork
  method: Request["method"]
  chainId: string
  origin: string
  port: Port
  review?: ReturnType<typeof reviewDirect>
  message?: ReturnType<typeof reviewMessage>
  rejectAndDisconnect: () => void
  decide: (
    accept: boolean,
    options?: {
      route?: string
      remember?: boolean
      expired?: boolean
      confirmation?: symbol
      response?: Uint8Array
    },
  ) => void
}

// Read the selected account only. A known prefix changes the representation
// of its public address, never the key, derivation path or signing rights.
function publicAccount(account: Signer, id: string, suggested?: Network) {
  const profile = builtins.get(id) ?? suggested ?? bankNetwork(id)
  return profile ? withPrefix(account, profile.prefix) : account
}
function connectedAccount(account: Signer | undefined, network: SiteNetwork) {
  if (network.readOnly) return account && publicAccount(account, network.id)
  return chainAccount(account, network)
}

function keyOf(account: Signer) {
  return {
    name: "Pledge Wallet",
    algo: account.algo,
    pubKey: base64(account.publicKey),
    address: base64(
      Uint8Array.from(bech32.fromWords(bech32.decode(account.address).words)),
    ),
    bech32Address: account.address,
    isNanoLedger: false,
    isKeystone: !!account.keystone,
  }
}

export function useConnections(
  account?: Signer,
  expireIfIdle?: () => boolean,
  availability: "all" | "swap" | "blocked" = "all",
) {
  const prompts = useRef(availability)
  useLayoutEffect(() => {
    prompts.current = availability
  }, [availability])
  const [limits] = useState(() => promptLimits())
  const current = useRef(account)
  const switching = useRef<{ request: Prompt; target: Account } | undefined>(undefined)
  const pending = useRef<Prompt | undefined>(undefined)
  const grants = useRef<Grants>(new Map())
  const [prompt, setPrompt] = useState<Prompt>()
  const [expiredOrigin, setExpiredOrigin] = useState("")
  const [sites, setSites] = useState<(SiteGrant & { remembered: boolean })[]>([])
  const policy = useRef(sessionOnly)
  const [mode, showMode] = useState<Mode>("session")
  const deadline = useRef<ReturnType<typeof reviewRemaining> | undefined>(undefined)
  const timerId = useRef<number | undefined>(undefined)
  const [until, showUntil] = useState<number>()
  const [policyError, setPolicyError] = useState("")
  const blocked = useRef(new Set<string>())
  const storageFailure =
    "Saved permissions could not be removed. Connections are paused for this account. Revoke all remaining permissions before closing the wallet."
  function refresh() {
    if (!grants.current.size) {
      deadline.current = undefined
      clearTimeout(timerId.current)
      showUntil(undefined)
    }
    const rows = listGrants(grants.current)
    for (const { origin, chainId, readOnly } of policy.current.remembered)
      if (!rows.some((r) => r.origin === origin && r.chainId === chainId))
        rows.push({ origin, chainId, pages: 0, readOnly })
    setSites(
      rows.map((row) => ({
        ...row,
        remembered: policy.current.remembered.some((r) => sameSite(r, row)),
      })),
    )
  }
  function expireGrants() {
    if (!deadline.current || deadline.current() > 0) return false
    clearConnections()
    return true
  }
  function grant(port: Port, id: string, readOnly = false) {
    const ids = grants.current.get(port) ?? new Map<string, "read" | "review">()
    ids.set(id, readOnly ? "read" : "review")
    grants.current.set(port, ids)
    if (policy.current.mode === "cold" && !deadline.current) {
      const remaining = reviewRemaining(30 * 60_000)
      deadline.current = remaining
      showUntil(Date.now() + remaining())
      function schedule() {
        if (deadline.current === remaining && !expireGrants())
          timerId.current = window.setTimeout(schedule, Math.ceil(remaining()))
      }
      schedule()
    }
    refresh()
  }
  function switchForConnection(request: Prompt, choose: () => Collection) {
    if (
      pending.current !== request ||
      request.method !== "enable" ||
      request.network.readOnly ||
      !current.current ||
      current.current.keystone ||
      connectedAccount(current.current, request.network)
    )
      return
    if (request.remaining() <= 0 || expireIfIdle?.() || expireGrants()) {
      request.decide(false)
      return
    }
    const next = choose()
    if (!connectedAccount(next.active, request.network))
      throw Error("Choose a compatible account.")
    switching.current = { request, target: next.active }
    return next
  }
  function clearConnections() {
    revokeAll(grants.current, pending.current)
    refresh()
  }
  function setMode(mode: Mode) {
    if (!current.current || current.current.keystone) return
    const next = { mode, remembered: [] }
    savePolicy(current.current, next)
    policy.current = next
    showMode(mode)
    blocked.current.delete(current.current.address)
    setPolicyError("")
    clearConnections()
  }
  function forget(site?: Permission | string) {
    const { remembered } = policy.current
    const keep = remembered.filter((r) =>
      typeof site === "string" ? site !== r.origin : site && !sameSite(site, r),
    )
    if (
      keep.length === remembered.length ||
      !current.current ||
      current.current.keystone
    )
      return true
    const next = { ...policy.current, remembered: keep }
    try {
      savePolicy(current.current, next)
    } catch {
      // Keep the stored rows visible for retry. Never silently reconnect
      // using a permission the user just attempted to revoke.
      blocked.current.add(current.current.address)
      setPolicyError(storageFailure)
      clearConnections()
      return false
    }
    policy.current = next
    if (!keep.length) {
      blocked.current.delete(current.current.address)
      setPolicyError("")
    }
    return true
  }
  function disconnectSite(site: Permission | string) {
    if (!forget(site)) return false
    if (typeof site === "string") {
      for (const row of listGrants(grants.current))
        if (row.origin === site) revokeSite(grants.current, row, pending.current)
      if (pending.current?.origin === site) pending.current.decide(false)
    } else revokeSite(grants.current, site, pending.current)
    refresh()
    return true
  }
  function revoke(port: Port, id?: string) {
    const request = pending.current
    if (request?.port === port && (!id || request.chainId === id)) request.decide(false)
    const ids = grants.current.get(port)
    if (!ids || (id && !ids.delete(id))) return
    if (!id || !ids.size) grants.current.delete(port)
    postToPort(port, { changed: true })
    refresh()
  }
  function disconnect() {
    if (!forget()) return false
    clearConnections()
    return true
  }
  useLayoutEffect(() => {
    const previous = current.current
    current.current = account
    function load() {
      policy.current = account?.keystone
        ? { mode: "cold", remembered: [] }
        : account && inExtension
          ? policyFor(account)
          : sessionOnly
      // A hardware session has no saved sites. It cannot clear a failed
      // revocation for a software wallet with the same address.
      if (account && !account.keystone && !policy.current.remembered.length)
        blocked.current.delete(account.address)
      setPolicyError(
        account && blocked.current.has(account.address) ? storageFailure : "",
      )
      showMode(policy.current.mode)
    }
    load()
    // Keep only the connection request that initiated this switch.
    // Old grants still end, and the new signer needs a separate Connect click.
    const transition = switching.current
    switching.current = undefined
    if (previous && previous !== account) {
      const keep =
        transition &&
        transition.target === account &&
        transition.request === pending.current &&
        !blocked.current.has(account.address)
      revokeAll(grants.current, keep ? undefined : pending.current)
    }
    refresh()
    // A page may have requested enable while the wallet was locked.
    // Resume only that live request after the matching account unlocks.
    const waiting = pending.current
    if (
      !previous &&
      account &&
      !blocked.current.has(account.address) &&
      waiting?.method === "enable" &&
      remembers(policy.current, waiting.origin, waiting.network) &&
      connectedAccount(account, waiting.network)
    )
      waiting.decide(true)
    if (!account || account.keystone || !inExtension) return
    const key = policyKey(account)
    function sync(event: StorageEvent) {
      if (!event.key || event.key === key) {
        load()
        clearConnections()
      }
    }
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener("storage", sync)
      clearTimeout(timerId.current)
    }
  }, [account])
  useEffect(() => {
    if (!inExtension) return
    let active = true
    let tabId: number | undefined
    function expireRequest() {
      expireGrants()
      const request = pending.current
      if (request && request.remaining() <= 0) request.decide(false)
    }
    // Backgrounded popup timers may be suspended until after a device wakes.
    window.addEventListener("focus", expireRequest)
    window.addEventListener("pageshow", expireRequest)
    document.addEventListener("visibilitychange", expireRequest)
    function attach(port: Port) {
      const sender = port.sender
      const origin = senderOrigin(sender, chrome.runtime.id)
      if (!origin || !sender?.tab || port.name !== "pledge:" + tabId) return
      const suggested = new Map<string, Network>()
      // Allow one approval flow (e.g. suggest, then enable) on this port.
      let followUpUntil = 0
      let closed = false
      function close() {
        if (closed) return
        closed = true
        grants.current.delete(port)
        if (pending.current?.port === port) pending.current.decide(false)
        refresh()
      }
      port.onDisconnect.addListener(close)
      port.onMessage.addListener((req: Request) => {
        if (closed) return
        const send = (result?: unknown, error?: string) => {
          if (!closed && !postToPort(port, { id: req.id, result, error })) close()
        }
        try {
          if (expireIfIdle?.()) return send(undefined, "Wallet locked. Connect again.")
          expireRequest()
          const id = req.chainId
          const account = current.current
          if (req.method === "disable") {
            if (
              policy.current.remembered.some(
                (r) => r.origin === origin && r.chainId === id,
              )
            ) {
              if (!disconnectSite({ origin, chainId: id }))
                throw Error("Could not remove the saved connection.")
            } else revoke(port, id)
            send()
            return
          }
          if (account && blocked.current.has(account.address))
            throw Error("Finish revoking site permissions in the wallet first.")
          const active = grants.current.get(port)
          const readable = canRequestAccount(origin, id)
          // The browser binds the port to this origin and document. Only key
          // reads use the site-wide grant. Never add the requested ID here.
          if (readable && req.method === "key") {
            if (!account || !active?.size) throw Error("Connect with enable() first.")
            return send(keyOf(publicAccount(account, id, suggested.get(id))))
          }
          if (
            account?.keystone &&
            (req.method === "suggest" || id !== account.keystone.chainId)
          )
            throw Error("Choose the paired Keystone network.")
          const adding = req.method === "suggest"
          const unregistered = !builtins.has(id) && !suggested.has(id)
          if (adding && unregistered && active?.has(id))
            throw Error(
              "Disconnect the read-only connection before adding this network.",
            )
          const readOnly = readable && unregistered && req.method === "enable"
          if (readOnly && active?.size && account) return send()
          const network: SiteNetwork = adding
            ? suggestion(id, req.info)
            : readOnly
              ? {
                  id,
                  name: bankNetwork(id)?.name ?? "Unregistered chain",
                  readOnly: true,
                }
              : networkFor(id, suggested.get(id))
          if (adding && suggested.has(id)) {
            if (JSON.stringify(suggested.get(id)) !== JSON.stringify(network))
              throw Error("Conflicting metadata for this chain.")
            send()
            return
          }
          if (adding && suggested.size >= 64)
            throw Error("Too many networks for this page.")
          const granted = active?.get(id)
          if (req.method === "enable" && granted) {
            send()
            return
          }
          const signer = connectedAccount(account, network)
          if (
            req.method === "enable" &&
            signer &&
            remembers(policy.current, origin, network)
          ) {
            grant(port, id, network.readOnly)
            send()
            return
          }
          let review: Prompt["review"]
          let message: Prompt["message"]
          if (!adding && req.method !== "enable") {
            if (network.readOnly || granted !== "review" || !signer)
              throw Error("Connect with enable() first.")
            if (req.method === "key") {
              send(keyOf(signer))
              return
            }
            if (
              signer.keystone &&
              (req.method === "verify" || req.method === "message")
            )
              throw Error("Keystone message signing is unavailable.")
            if (req.method === "verify" && !signer.keystone) {
              send(verifyMessage(signer, req, network, req.proof))
              return
            }
            if (req.method === "message" && !signer.keystone)
              message = reviewMessage(signer, req, network)
            else if (req.method === "sign")
              review = reviewDirect(signer, req, network, origin)
            else if (req.method === "amino") review = reviewAmino(signer, req, network)
            else throw Error("Unsupported method.")
          }
          if (pending.current) throw Error("Another wallet request is awaiting review.")
          // Reject instead of queuing a prompt that could appear later, out
          // of context. Existing public-key reads and disconnects still work.
          if (
            prompts.current === "blocked" ||
            (prompts.current === "swap" &&
              req.method !== "enable" &&
              review?.draft.action !== "Astroport swap")
          )
            throw Error("Finish the current wallet task, then try again.")
          limits.start(
            origin,
            req.activated === true || performance.now() < followUpUntil,
          )
          followUpUntil = 0
          const approval = review ?? message
          const next: Prompt = {
            remaining: reviewRemaining(),
            network,
            method: req.method,
            chainId: req.chainId,
            origin,
            port,
            review,
            message,
            rejectAndDisconnect() {
              if (pending.current === next && approval)
                disconnectSite({ origin, chainId: id })
            },
            decide(accept, options) {
              if (pending.current !== next) return
              clearTimeout(timer)
              pending.current = undefined
              setPrompt(undefined)
              const expired = next.remaining() <= 0 || options?.expired
              if (expired || !accept || closed) limits.pause(origin)
              if (expired) {
                setExpiredOrigin(origin)
                return send(undefined, "Request expired.")
              }
              if (!accept || closed) {
                send(undefined, "Request rejected.")
                return
              }
              if (expireIfIdle?.())
                return send(undefined, "Wallet locked. Connect again.")
              if (expireGrants()) return send(undefined, "Account disconnected.")
              if (adding) {
                if (network.readOnly || current.current?.keystone)
                  return send(undefined, "Keystone requires a built-in network.")
                try {
                  saveSuggestedChain(network, options?.route ?? "")
                } catch (e) {
                  const reason =
                    e instanceof DOMException
                      ? "Chain storage unavailable."
                      : (e as Error).message
                  setPolicyError(reason)
                  return send(undefined, reason)
                }
                suggested.set(id, network)
                send()
              } else if (approval) {
                if (
                  account !== current.current ||
                  grants.current.get(port)?.get(req.chainId) !== "review"
                )
                  return send(undefined, "Account disconnected.")
                try {
                  send(approval.approve(options?.confirmation, options?.response))
                } catch {
                  send(undefined, "Signing failed.")
                }
              } else {
                if (current.current && blocked.current.has(current.current.address))
                  return send(
                    undefined,
                    "Finish revoking site permissions in the wallet first.",
                  )
                if (!connectedAccount(current.current, network))
                  return send(undefined, "Choose a compatible account.")
                if (
                  options?.remember &&
                  policy.current.mode === "hot" &&
                  origin.startsWith("https://")
                ) {
                  const permission: Permission = {
                    origin,
                    chainId: id,
                    ...(network.readOnly
                      ? { readOnly: true }
                      : network.custom
                        ? { network }
                        : {}),
                  }
                  const remembered = policy.current.remembered.filter(
                    (r) => !sameSite(r, permission),
                  )
                  function failed(reason: string) {
                    setPolicyError(reason)
                    send(undefined, reason)
                  }
                  if (remembered.length >= 64)
                    return failed(
                      "The wallet has 64 saved permissions. Revoke one or retry with Just this page.",
                    )
                  const next = {
                    ...policy.current,
                    remembered: [...remembered, permission],
                  }
                  try {
                    if (!current.current || current.current.keystone) throw Error()
                    savePolicy(current.current, next)
                  } catch {
                    return failed(
                      "Could not save this connection. No access granted. Retry with Just this page.",
                    )
                  }
                  policy.current = next
                }
                grant(port, id, network.readOnly)
                send()
              }
              followUpUntil = performance.now() + 30_000
              void chrome.windows
                .update(sender.tab!.windowId, { focused: true })
                .catch(() => {})
            },
          }
          const timer = setTimeout(
            () => next.decide(false, { expired: true }),
            reviewLifetime,
          )
          pending.current = next
          if (req.method === "enable" || adding) setPolicyError("")
          setExpiredOrigin("")
          setPrompt(next)
          window.scrollTo(0, 0)
          void chrome.windows
            .getCurrent()
            .then((win) => {
              if (pending.current === next && win.id !== undefined)
                return chrome.windows.update(win.id, { focused: true })
            })
            .catch(() => {})
        } catch (error) {
          send(undefined, (error as Error).message)
        }
      })
      if (!postToPort(port, { ready: true })) close()
    }
    void chrome.tabs.getCurrent().then((tab) => {
      if (!active || !tab?.id) return
      tabId = tab.id
      chrome.runtime.onConnect.addListener(attach)
    })
    return () => {
      active = false
      window.removeEventListener("focus", expireRequest)
      window.removeEventListener("pageshow", expireRequest)
      document.removeEventListener("visibilitychange", expireRequest)
      chrome.runtime.onConnect.removeListener(attach)
    }
  }, [expireIfIdle, limits])
  useEffect(() => {
    if (!expiredOrigin) return
    const timer = window.setTimeout(() => setExpiredOrigin(""), 12000)
    return () => clearTimeout(timer)
  }, [expiredOrigin])
  return {
    switchForConnection,
    prompt,
    sites,
    disconnect,
    disconnectSite,
    expiredOrigin,
    settings: { mode, setMode },
    until,
    policyError,
  }
}

function RequestClock({ prompt }: { prompt: Prompt }) {
  const secondsLeft = () => Math.max(0, Math.ceil(prompt.remaining() / 1000))
  const [seconds, setSeconds] = useState(secondsLeft)
  useLayoutEffect(() => {
    function update() {
      const next = secondsLeft()
      if (next === 0) prompt.decide(false)
      else setSeconds(next)
    }
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [prompt])
  return (
    <span
      className="request-clock"
      role="timer"
      aria-label={`Request expires in ${seconds} ${seconds === 1 ? "second" : "seconds"}`}
      data-urgent={seconds <= 30}
    >
      Expires in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  )
}

function describe(c: Network["stakeCurrency"]) {
  return c.coinDenom + " (" + c.coinMinimalDenom + ", " + c.coinDecimals + " decimals)"
}

function SwapDetails({ swap }: { swap: SiteSwap }) {
  const route = [swap.from, ...swap.hops.map((h) => h.denom_out)]
  const old = route.includes(denoms["USDC.n"])
  return (
    <>
      <details>
        <summary>Contract and {swap.hops.length === 1 ? "pool" : "pools"}</summary>
        <small>
          {swap.kind === "skip" ? "Skip · Terra Astroport" : "Astroport Router 2.0"}
        </small>
        <code>{swap.kind === "skip" ? terraEntry : router}</code>
        <small>Pay token</small>
        <code>{swap.from}</code>
        {swap.hops.map((hop, i) => (
          <div key={hop.pool}>
            <small>Pool {i + 1}</small>
            <code>{hop.pool}</code>
            <small>Output token</small>
            <code>{hop.denom_out}</code>
          </div>
        ))}
      </details>
      {old && <p className="warning">This site’s route includes deprecated USDC.n.</p>}
    </>
  )
}

function ConnectionAccount({
  network,
  choices,
  choice,
  select,
}: {
  network: SiteNetwork
  choices: ReturnType<typeof connectionChoices>
  choice: number
  select: (index: number) => void
}) {
  const selected = choices[choice]
  if (!selected)
    return (
      <p role="alert">
        No compatible account is available. Open a wallet with the required key or path.
      </p>
    )
  return (
    <>
      <p role="alert">
        {network.id === chainId
          ? "Choose a Pledge account."
          : "Choose a secp256k1 account for coin type " + network.coin + "."}
      </p>
      {choices.length > 1 && (
        <label>
          Switch to
          <select value={choice} onChange={(e) => select(Number(e.target.value))}>
            {choices.map((c, i) => (
              <option key={i} value={i}>
                {c.name} · {c.path}{" "}
                {c.address
                  ? c.address.slice(0, 8) + "…" + c.address.slice(-5)
                  : "(new)"}
              </option>
            ))}
          </select>
        </label>
      )}
      <dl>
        <div>
          <dt>Wallet</dt>
          <dd>{selected.name}</dd>
        </div>
        {selected.path && (
          <div>
            <dt>Derivation path</dt>
            <dd>
              <code>{selected.path}</code>
            </dd>
          </div>
        )}
        {selected.address && (
          <div>
            <dt>Address</dt>
            <dd>
              <code className="address">{selected.address}</code>
            </dd>
          </div>
        )}
      </dl>
      <p>
        {!selected.address && "Switching adds this account to your wallet. "}Active
        sites will disconnect. Review the address before you connect.
      </p>
    </>
  )
}

export function Approval({
  book,
  switchAccount,
  prompt,
  account,
  mode,
  until,
}: {
  book?: Collection
  switchAccount: (choose: () => Collection) => void
  prompt: Prompt
  account?: Signer
  mode: Mode
  until?: number
}) {
  const [once, setOnce] = useState<Prompt>()
  const canRemember =
    mode === "hot" && prompt.method === "enable" && prompt.origin.startsWith("https://")
  const verify = prompt.review?.verify
  const [checked, setChecked] = useState<{ prompt: Prompt; height?: bigint }>()
  useEffect(() => {
    if (!verify) return
    const task = new AbortController()
    verify(task.signal).then(
      (height) => {
        if (!task.signal.aborted) setChecked({ prompt, height })
      },
      () => {
        if (!task.signal.aborted) setChecked({ prompt })
      },
    )
    return () => task.abort()
  }, [prompt, verify])
  const check = checked?.prompt === prompt ? checked : undefined
  const ready = useReviewReady(!verify || check?.height ? prompt : undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [prompt])
  const [lookingUp, setLookingUp] = useState<Prompt>()
  const [scanning, setScanning] = useState<Prompt>()
  const d = prompt.review?.draft
  const hostStart = prompt.origin.indexOf("//") + 2
  const terra = prompt.chainId === terraChain
  const { network, message } = prompt
  // Confirmation belongs to this exact review, even if the next payload is identical.
  const confirmation = message?.confirmation ?? prompt.review?.confirmation
  const [confirmed, setConfirmed] = useState<symbol>()
  useEffect(() => {
    if (!confirmation) return
    const reset = () => setConfirmed(undefined)
    window.addEventListener("blur", reset)
    document.addEventListener("visibilitychange", reset)
    return () => {
      window.removeEventListener("blur", reset)
      document.removeEventListener("visibilitychange", reset)
    }
  }, [confirmation])
  const needsConfirmation = !!confirmation && confirmed !== confirmation
  const adding = prompt.method === "suggest"
  const signer = connectedAccount(account, network)
  const [choice, setChoice] = useState(0)
  const [switchError, setSwitchError] = useState("")
  const choices =
    prompt.method === "enable" &&
    book &&
    !account?.keystone &&
    !network.readOnly &&
    !signer
      ? connectionChoices(book, network)
      : []
  const selected = choices[choice]
  if ((d || message) && !signer) return null
  const incompatible = !!account && !signer
  const target =
    d?.action === "Send" || d?.action === "Astroport swap"
      ? "Recipient"
      : d?.action === "Vote"
        ? "Proposal ID"
        : "Validator"
  function details(draft: DirectDraft) {
    switch (draft.action) {
      case "Custom message":
        return [
          ["Message type", draft.custom.type],
          ...(draft.custom.contract
            ? [
                ["Contract", draft.custom.contract],
                ["Attached funds", draft.custom.funds!],
              ]
            : []),
        ]
      case "Astroport swap": {
        const s = draft.swap
        const coin = (amount: string, denom: string) =>
          formatAmount(amount, 6) + (denom === denoms.LUNA ? " LUNA" : " USDC.inj")
        return [
          ["You pay", coin(s.amount, s.from)],
          ["Minimum received", coin(s.minimum, s.to)],
          [
            "Swap timeout",
            s.kind === "skip"
              ? new Date(Number(BigInt(String(s.timeout)) / 1000000n)).toISOString()
              : "None",
          ],
        ]
      }
      case "Edit validator":
        return validatorRows(draft.edit)
      case "Claim commission and rewards":
        return []
      case "Vote":
        return [["Vote", draft.vote]]
      default:
        return [["Amount", draft.amount + " " + network.denom]]
    }
  }
  return (
    <section className="tx approval" aria-label="Website request">
      <h2 ref={heading} tabIndex={-1}>
        {message
          ? "Review message"
          : adding
            ? "Add network to wallet?"
            : d
              ? "Review transaction"
              : "Connect to site?"}
      </h2>
      <div className="request-context" data-long={prompt.origin.length > 100}>
        <div className="request-meta">
          <span>Request from</span>
          <RequestClock prompt={prompt} />
        </div>
        <strong className="origin" dir="ltr">
          {prompt.origin.slice(0, hostStart)}
          <wbr />
          {prompt.origin.slice(hostStart)}
        </strong>
      </div>
      {network.custom && (
        <p className="warning">
          The site calls this network <bdi>{JSON.stringify(network.name)}</bdi>. Verify
          the chain ID, prefixes and currencies independently.
        </p>
      )}
      {adding && !network.readOnly ? (
        <>
          <p>
            Adding checks Cosmos Directory for this chain ID. New networks appear in
            Active chain with balances off. Connecting the site needs separate approval.
          </p>
          <dl>
            {[
              ["Chain ID", network.id],
              ["Address prefix", network.prefix],
              ["Validator prefix", network.validatorPrefix],
              ["Coin type", String(network.coin)],
              ["Staking currency", describe(network.stakeCurrency)],
              ["Fee currencies", network.feeCurrencies.map(describe).join(", ")],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : message && signer ? (
        <>
          <dl>
            <div>
              <dt>Format</dt>
              <dd>Off-chain message · ADR-36</dd>
            </div>
            <div>
              <dt>Requested chain</dt>
              <dd>
                <code>{prompt.chainId}</code>
              </dd>
            </div>
            <SignerRows signer={signer} />
          </dl>
          <div className="message-body">
            <strong>
              {message.text === undefined
                ? "Binary message (Base64)"
                : "Message (quoted UTF-8)"}{" "}
              · {message.length} bytes
            </strong>
            <code className="memo">
              <bdi>{message.text ?? message.data}</bdi>
            </code>
            {message.text !== undefined && (
              <details>
                <summary>Exact bytes (Base64)</summary>
                <code>{message.data}</code>
              </details>
            )}
          </div>
          <p className="warning">
            Signing can authorize a login or other action. ADR-36 does not include the
            website or chain ID unless they appear in the message. Reject anything you
            don't understand.
          </p>
          {message.warning && (
            <>
              <p className="warning" role="alert">
                {message.warning}
              </p>
              <label className="confirm-message">
                <input
                  type="checkbox"
                  checked={confirmed === message.confirmation}
                  onChange={(event) =>
                    setConfirmed(
                      event.target.checked ? message.confirmation : undefined,
                    )
                  }
                />
                I checked the exact message and understand what I am signing.
              </label>
            </>
          )}
        </>
      ) : d && signer ? (
        <>
          {d.action === "Custom message" && (
            <p role="alert" className="warning">
              The wallet can’t verify what this message does. Signing may transfer funds
              or give someone control of your account.
            </p>
          )}
          {verify &&
            (check?.height ? (
              <small role="status">
                Astroport route checked at block {String(check.height)}. Check the
                minimum against an independent price.
              </small>
            ) : check ? (
              <p role="alert">
                Could not verify this route. Reject and request a fresh quote.
              </p>
            ) : (
              <p role="status">Checking Astroport contracts and pools on Terra…</p>
            ))}
          {d.action === "Edit validator" && (
            <p className="warning">
              Review the public validator profile.{" "}
              {d.edit.commissionRate !== ""
                ? "This request sets the commission rate."
                : "Commission stays unchanged."}
            </p>
          )}
          <dl>
            <div>
              <dt>Chain ID</dt>
              <dd>
                <code>{prompt.chainId}</code>
              </dd>
            </div>
            <SignerRows signer={signer} />
            {[
              ["Action", d.action],
              ["Format", prompt.method === "amino" ? "Amino" : "Direct"],
              ...(d.action === "Custom message" ? [] : [[target, d.target]]),
              ...details(d),
              ["Fee", d.fee + " " + d.feeDenom],
              ["Gas limit", d.gas],
              ["Account number", d.accountNumber],
              ["Sequence", d.sequence],
            ].map(([label, value]) => (
              <div key={label} data-field={label}>
                <dt>{label}</dt>
                <dd dir="auto">{value}</dd>
              </div>
            ))}
            <MemoRow memo={d.memo} />
          </dl>
          {d.action === "Astroport swap" && (
            <div className="message-body">
              <SwapDetails swap={d.swap} />
            </div>
          )}
          {d.action === "Custom message" && (
            <div className="message-body">
              {d.custom.json !== undefined && (
                <>
                  <strong>
                    {d.custom.contract ? "Contract message" : "Message value"} (JSON)
                  </strong>
                  <code className="memo" dir="ltr">
                    {d.custom.json}
                  </code>
                </>
              )}
              {d.custom.data !== undefined &&
                (d.custom.json === undefined ? (
                  <>
                    <strong>Message bytes (Base64)</strong>
                    <code>{d.custom.data || "Empty (0 bytes)"}</code>
                  </>
                ) : (
                  <details>
                    <summary>Exact message bytes (Base64)</summary>
                    <code>{d.custom.data}</code>
                  </details>
                ))}
            </div>
          )}
          <p className="warning">
            {network.id !== rehearsalId
              ? "This site can broadcast the transaction and spend real funds."
              : "This site can broadcast the signed transaction. Other rehearsal networks share this chain ID."}
          </p>
          {d.action === "Custom message" && (
            <label className="confirm-message">
              <input
                type="checkbox"
                checked={!!confirmation && confirmed === confirmation}
                onChange={(event) =>
                  setConfirmed(event.target.checked ? confirmation : undefined)
                }
              />
              I checked the full message independently and understand what it
              authorizes.
            </label>
          )}
        </>
      ) : (
        <>
          {terra && (
            <p className="warning">
              Terra mainnet · {terraChain} requires a legacy secp256k1 account. Use a
              disposable account only.
            </p>
          )}
          {incompatible && (
            <ConnectionAccount
              network={network}
              choices={choices}
              choice={choice}
              select={(index) => {
                setChoice(index)
                setSwitchError("")
              }}
            />
          )}
          {switchError && <p role="alert">{switchError}</p>}
          {!incompatible && (
            <p>
              {canRequestAccount(prompt.origin, network.id)
                ? "This site can read this account’s address and public key for any chain. "
                : "Share your address and public key with this page. "}
              {network.readOnly
                ? "Read-only access. This connection cannot sign transactions or messages. For unknown chains the wallet shares the address as shown. "
                : "Signing requires a connection for that network and separate approval. "}
              {!canRemember &&
                mode !== "cold" &&
                signer &&
                "Access ends when this page closes or the wallet locks."}
              {mode === "cold" &&
                (until
                  ? "All sites disconnect at " +
                    new Date(until).toLocaleTimeString() +
                    "."
                  : "All sites disconnect in 30 minutes.")}
            </p>
          )}
          {canRemember && signer && (
            <fieldset className="siteChoice">
              <legend>Connection duration</legend>
              <label>
                <input
                  type="radio"
                  name="duration"
                  checked={once === prompt}
                  onChange={() => setOnce(prompt)}
                />
                <span>
                  Just this page
                  <small>Ends on navigation, lock or account change.</small>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  name="duration"
                  checked={once !== prompt}
                  onChange={() => setOnce(undefined)}
                />
                <span>
                  Until revoked
                  <small>
                    Remember this site for this account and network on this device.
                    Revoke in Site permissions.
                  </small>
                </span>
              </label>
            </fieldset>
          )}
          {signer ? (
            <dl>
              <div>
                <dt>Network</dt>
                <dd>
                  {network.custom ? "Site suggestion" : network.name} · {network.id}
                </dd>
              </div>
              <SignerRows signer={signer} />
            </dl>
          ) : account ? null : (
            <p>Open a wallet or pair Keystone below to continue.</p>
          )}
        </>
      )}
      {scanning === prompt && prompt.review?.device ? (
        <DeviceExchange
          device={prompt.review.device}
          cancel={() => prompt.decide(false)}
          send={(response) => prompt.decide(true, { response })}
          submitLabel="Return signature to site"
        />
      ) : (
        <div className="row decision">
          <button className="secondary" onClick={() => prompt.decide(false)}>
            Reject
          </button>
          {selected ? (
            <button
              disabled={!ready}
              onClick={() => {
                try {
                  switchAccount(selected.select)
                } catch (e) {
                  setSwitchError((e as Error).message)
                }
              }}
            >
              Switch account
            </button>
          ) : (
            <button
              disabled={
                !ready ||
                (!adding && !signer) ||
                needsConfirmation ||
                lookingUp === prompt
              }
              onClick={async () => {
                if (adding) {
                  setLookingUp(prompt)
                  const route = await suggestedRoute(network.id)
                  // decide checks this prompt is still active, unexpired and approved.
                  prompt.decide(true, { route })
                } else if (prompt.review?.device) setScanning(prompt)
                else
                  prompt.decide(true, {
                    confirmation: confirmed,
                    remember: canRemember && once !== prompt,
                  })
              }}
            >
              {message
                ? "Sign message"
                : adding
                  ? lookingUp === prompt
                    ? "Checking directory…"
                    : "Add network"
                  : d
                    ? prompt.review?.device
                      ? "Sign with Keystone"
                      : "Approve & sign"
                    : "Connect"}
            </button>
          )}
        </div>
      )}
      {(d || message) && (
        <button className="sub" onClick={prompt.rejectAndDisconnect}>
          Reject and disconnect this site on {prompt.chainId}
        </button>
      )}
    </section>
  )
}
