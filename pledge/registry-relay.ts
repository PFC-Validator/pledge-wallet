import { balanceEndpoint } from "./balance-route.ts"
import { registry, registryFor, terraRegistry } from "./registry-pin.ts"
import { bankNetworks, bridgeNetworks, chainId, rehearsalId } from "./networks.ts"

// Called only by the extension worker after checking the requesting document.
const reads = new Set([
  "/cosmwasm.wasm.v1.Query/CodeInfo",
  "/cosmwasm.wasm.v1.Query/ContractInfo",
  "/cosmwasm.wasm.v1.Query/SmartContractState",
  "/cosmos.auth.v1beta1.Query/AccountInfo",
  "/cosmos.gov.v1.Query/Proposals",
  "/cosmos.gov.v1.Query/Proposal",
  "/cosmos.gov.v1.Query/TallyResult",
  "/cosmos.gov.v1.Query/Vote",
  "/cosmos.gov.v1.Query/Votes",
  "/cosmos.gov.v1.Query/Params",
  "/cosmos.staking.v1beta1.Query/Validators",
  "/cosmos.staking.v1beta1.Query/Pool",
  "/cosmos.bank.v1beta1.Query/SpendableBalanceByDenom",
])
const swapReads = new Set([
  "/cosmwasm.wasm.v1.Query/CodeInfo",
  "/cosmwasm.wasm.v1.Query/ContractInfo",
  "/cosmwasm.wasm.v1.Query/SmartContractState",
  "/cosmos.auth.v1beta1.Query/AccountInfo",
  "/cosmos.bank.v1beta1.Query/SpendableBalanceByDenom",
])
function allowed(path: string, balance = false, methods = reads) {
  if (path === "/status" || path === "/block?height=" + registry.anchor) return true
  if (!balance && /^\/tx\?hash=0x[A-F0-9]{64}$/.test(path)) return true
  if (!path.startsWith("/abci_query?") || path.length > 8000) return false
  const q = new URLSearchParams(path.slice(path.indexOf("?") + 1))
  return (
    q.size === 3 &&
    (balance
      ? q.get("path") === '"/cosmos.bank.v1beta1.Query/SpendableBalances"'
      : methods.has(JSON.parse(q.get("path") ?? "null"))) &&
    (/^0x[0-9a-f]+$/.test(q.get("data") ?? "") ||
      ((q.get("path") === '"/cosmos.staking.v1beta1.Query/Pool"' ||
        ((methods === pledgeSendReads || methods === portfolioReads) &&
          emptyLiquidReads.includes(JSON.parse(q.get("path") ?? "null")))) &&
        q.get("data") === "0x")) &&
    /^[1-9]\d{0,19}$/.test(q.get("height") ?? "")
  )
}

// Only send stable failure codes to the wallet. Never forward remote text or URLs.
export class RelayError extends Error {
  readonly reason: "limited" | "busy" | "http" | "invalid"
  constructor(reason: RelayError["reason"]) {
    super("RPC request failed.")
    this.reason = reason
  }
}
export function relayReason(e: unknown) {
  if (e instanceof RelayError) return e.reason
  if (e instanceof DOMException && e.name === "TimeoutError") return "timeout"
  if (e instanceof SyntaxError) return "invalid"
  return "network"
}
export async function balances(slug: string, path: string) {
  if (typeof path !== "string" || !allowed(path, true))
    throw Error("Invalid balance request.")
  return request(balanceEndpoint(slug), path)
}
const wasmReads = new Set([...reads].filter((path) => path.startsWith("/cosmwasm.")))
export async function relay(path: string, tx?: string, slug = "pledge-2") {
  if (slug === "terra2") {
    if (
      tx !== undefined ||
      typeof path !== "string" ||
      !(
        path === "/status" ||
        path === "/block?height=" + terraRegistry.anchor ||
        (path.startsWith("/abci_query?") && allowed(path, false, wasmReads))
      )
    )
      throw Error("Invalid Terra registry read.")
    return request(terraRegistry.rpc, path)
  }
  if (slug !== "pledge-2") throw Error("Unsupported registry.")
  if (path !== "/" && (typeof path !== "string" || !allowed(path) || tx !== undefined))
    throw Error("Invalid query.")
  return request(registry.rpc, path, tx, chainId === rehearsalId)
}
// Only the wallet's governance panel submits a signed vote. Historical
// queries are built here from a proposal ID and voter, never a supplied URL.
function votingEndpoint(slug: string) {
  if (slug !== "pledge-2" && slug !== "terra2") throw Error("Unsupported vote network.")
  return balanceEndpoint(slug)
}
const terraReads = new Set([...reads].filter((path) => path.startsWith("/cosmos.")))
export async function terraGovernance(path: string) {
  if (
    typeof path !== "string" ||
    (path !== "/status" &&
      (!path.startsWith("/abci_query?") || !allowed(path, false, terraReads)))
  )
    throw Error("Invalid governance query.")
  // Some Cosmos Directory backends return code 0 with unreadable vote,
  // account or bank data. Use the same Terra RPC for status and every read.
  return request(terraRegistry.rpc, path)
}
export async function voteRelay(slug: string, path: string, tx?: string) {
  if (
    path !== "/" &&
    (typeof path !== "string" ||
      !/^\/tx\?hash=0x[A-F0-9]{64}$/.test(path) ||
      tx !== undefined)
  )
    throw Error("Invalid vote request.")
  return request(votingEndpoint(slug), path, tx, true)
}
export async function voteHistory(slug: string, id: string, voter: string) {
  if (
    typeof id !== "string" ||
    !/^[1-9]\d{0,19}$/.test(id) ||
    typeof voter !== "string" ||
    !/^terra1[a-z0-9]{38}$/.test(voter)
  )
    throw Error("Invalid vote lookup.")
  const query =
    "proposal_vote.proposal_id='" + id + "' AND proposal_vote.voter='" + voter + "'"
  const q = new URLSearchParams({
    query: JSON.stringify(query),
    per_page: "10",
    order_by: '"desc"',
  })
  return request(votingEndpoint(slug), "/tx_search?" + q)
}
const bankReads = new Set([
  "/cosmos.auth.v1beta1.Query/AccountInfo",
  "/cosmos.bank.v1beta1.Query/SpendableBalances",
  "/cosmos.bank.v1beta1.Query/SpendableBalanceByDenom",
])
const liquidQuery = "/phoenix.liquidstaking.v1.Query/"
const emptyLiquidReads = ["Pool", "Params", "Allocation"].map(
  (method) => liquidQuery + method,
)
const pledgeSendReads = new Set([
  ...bankReads,
  ...wasmReads,
  ...emptyLiquidReads,
  liquidQuery + "Redemptions",
  liquidQuery + "Batch",
])
const portfolioReads = new Set([
  ...wasmReads,
  "/cosmos.gov.v1.Query/Proposals",
  "/cosmos.gov.v1.Query/TallyResult",
  "/cosmos.bank.v1beta1.Query/Balance",
  liquidQuery + "Pool",
  liquidQuery + "Params",
])

export async function portfolioRelay(slug: string, path: string) {
  if ((slug !== "terra2" && slug !== "pledge-2") || typeof path !== "string")
    throw Error("Unsupported portfolio network.")
  const pin = registryFor(slug)
  if (
    path !== "/status" &&
    path !== "/block?height=" + pin.anchor &&
    !(path.startsWith("/abci_query?") && allowed(path, false, portfolioReads))
  )
    throw Error("Invalid portfolio read.")
  return request(pin.rpc, path)
}

const terraSendReads = new Set([
  ...bankReads,
  "/cosmwasm.wasm.v1.Query/SmartContractState",
])

// Only the top-level wallet can call this relay. Custom Bank profiles are read-only.
export async function sendRelay(slug: string, path: string, tx?: string) {
  if (
    typeof slug !== "string" ||
    !Object.hasOwn(bankNetworks, slug) ||
    typeof path !== "string"
  )
    throw Error("Unsupported send network.")
  const endpoint = slug === "terra2" ? terraRegistry.rpc : balanceEndpoint(slug)
  if (path === "/" && tx !== undefined)
    return request(balanceEndpoint(slug), path, tx, true)
  if (tx !== undefined) throw Error("Invalid send request.")
  if (/^\/tx\?hash=0x[A-F0-9]{64}$/.test(path))
    return request(balanceEndpoint(slug), path)
  if (
    path === "/status" ||
    (slug === "pledge-2" && path === "/block?height=" + registry.anchor) ||
    (path.startsWith("/abci_query?") &&
      allowed(
        path,
        false,
        slug === "terra2"
          ? terraSendReads
          : slug === "pledge-2"
            ? pledgeSendReads
            : bankReads,
      ))
  )
    return request(endpoint, path)
  throw Error("Invalid send query.")
}
export async function swapRelay(slug: string, path: string, tx?: string) {
  if (
    (slug !== "pledge-2" && slug !== "terra2") ||
    typeof path !== "string" ||
    (path !== "/" && (tx !== undefined || !allowed(path, false, swapReads)))
  )
    throw Error("Invalid swap request.")
  // Some Terra nodes behind Cosmos Directory return unreadable contract
  // data with code 0. Keep all pinned reads on the registry's RPC.
  if (path !== "/" && !path.startsWith("/tx?"))
    return request(registryFor(slug).rpc, path)
  // Keep submission and receipt lookup on the existing swap endpoints.
  return request(balanceEndpoint(slug), path, tx, true)
}
async function request(
  endpoint: string,
  path: string,
  tx?: string,
  allowBroadcast = false,
) {
  const options: RequestInit = {
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(12000),
  }
  if (path === "/") {
    if (
      !allowBroadcast ||
      typeof tx !== "string" ||
      !/^[a-zA-Z0-9+/]{1,20000}={0,2}$/.test(tx)
    )
      throw Error("Invalid broadcast.")
    options.method = "POST"
    options.headers = { "Content-Type": "text/plain" }
    options.body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "broadcast_tx_sync",
      params: { tx },
    })
  }
  const response = await fetch(endpoint + path, options)
  const data = await responseJSON(response, 1024 * 1024)
  if (!data?.result) throw new RelayError("invalid")
  return data.result
}

export async function directory() {
  const response = await fetch("https://chains.cosmos.directory/", {
    redirect: "error",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(12000),
  })
  const data = await responseJSON(response, 5 * 1024 * 1024)
  if (!Array.isArray(data?.chains) || data.chains.length > 2000)
    throw new RelayError("invalid")
  return data.chains
    .filter((r: unknown) => r && typeof r === "object")
    .map(
      ({
        chain_name,
        chain_id,
        pretty_name,
        bech32_prefix,
        slip44,
        denom,
        decimals,
        symbol,
        network_type,
        status,
        proxy_status,
        evm,
        evm_chain_id,
      }: Record<string, any>) => ({
        chain_name,
        chain_id,
        pretty_name,
        bech32_prefix,
        slip44,
        denom,
        decimals,
        symbol,
        network_type,
        status,
        proxy_status: { rpc: proxy_status?.rpc },
        evm,
        evm_chain_id,
      }),
    )
}
async function responseJSON(response: Response, limit: number) {
  if (response.status === 429) throw new RelayError("limited")
  if (!response.ok || !response.body)
    throw new RelayError(response.status >= 500 ? "busy" : "http")
  const reader = response.body.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let total = 0,
    text = ""
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      throw new RelayError("invalid")
    }
    text += decoder.decode(value, { stream: true })
  }
  return JSON.parse(text + decoder.decode())
}

export async function bridgeRead(slug: string, path: string) {
  if (
    typeof slug !== "string" ||
    !Object.hasOwn(bridgeNetworks, slug) ||
    typeof path !== "string" ||
    (path !== "/status" &&
      (!path.startsWith("/abci_query?") || !allowed(path, false, swapReads)))
  )
    throw Error("Invalid bridge query.")
  return request(balanceEndpoint(slug), path)
}
export async function skipRelay(path: string, data?: Record<string, unknown>) {
  if (typeof path !== "string") throw Error("Invalid bridge request.")
  const supported = (id: unknown) =>
    Object.values(bridgeNetworks).some((n) => n.id === id)
  const match = /^tx\/status\?chain_id=([a-z0-9-]+)&tx_hash=[A-F0-9]{64}$/.exec(path)
  const status = match && supported(match[1])
  const body = JSON.stringify(data)
  if (
    status
      ? data !== undefined
      : !body ||
        body.length > 65536 ||
        !data ||
        (path === "tx/submit"
          ? !supported(data.chain_id) ||
            typeof data.tx !== "string" ||
            !/^[a-zA-Z0-9+/]{1,20000}={0,2}$/.test(data.tx)
          : !["fungible/route", "fungible/msgs"].includes(path) ||
            !supported(data.source_asset_chain_id))
  )
    throw Error("Invalid bridge request.")
  const res = await fetch("https://api.skip.build/v2/" + path, {
    method: status ? "GET" : "POST",
    headers: status ? undefined : { "Content-Type": "application/json" },
    body,
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(16000),
  })
  return responseJSON(res, 256 * 1024)
}
