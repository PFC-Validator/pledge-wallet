import { bech32 } from "bech32"
import { QueryClientImpl as Wasm } from "cosmjs-types/cosmwasm/wasm/v1/query"

// Keep trusted, user-facing read errors distinct from decoder and network exceptions.
export class RpcReadError extends Error {
  readonly retryable: boolean
  constructor(message: string, retryable = false) {
    super(message)
    this.retryable = retryable
  }
}
type Chain = { id: string; rpc: string }

function address(s: string, prefix = "terra") {
  const d = bech32.decodeUnsafe(s)
  const bytes = d && bech32.fromWordsUnsafe(d.words)
  if (
    !d ||
    d.prefix !== prefix ||
    !bytes ||
    ![20, 32].includes(bytes.length) ||
    s !== s.toLowerCase()
  )
    throw Error("Invalid contract address.")
  return s
}
function uint(s: string) {
  if (typeof s !== "string" || !/^(0|[1-9]\d{0,77})$/.test(s))
    throw Error("Missing or invalid block height.")
  return BigInt(s)
}
type Status = {
  node_info: { network: string }
  sync_info: {
    latest_block_height: string
    latest_block_time: string
    catching_up: boolean
  }
}
export class MissingVote extends Error {
  readonly voter: string
  readonly proposal: string
  constructor(voter: string, proposal: string) {
    super("No direct vote.")
    this.voter = voter
    this.proposal = proposal
  }
}
type Result = {
  response: {
    codespace?: string
    log?: string
    code: number
    value: string | null
    height: string
  }
}
const hex = (data: Uint8Array) =>
  Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("")
export function rpc(
  c: Chain,
  signal: AbortSignal,
  relay?: (path: string) => Promise<unknown>,
) {
  let height: bigint | undefined
  async function get<T>(path: string): Promise<T> {
    signal.throwIfAborted()
    if (relay) return (await relay(path)) as T
    const r = await fetch(c.rpc + path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    })
    if (!r.ok) throw Error("RPC unavailable (HTTP " + r.status + ").")
    const data = await r.json()
    if (!data.result) throw Error("RPC request failed. Refresh the page.")
    return data.result
  }
  async function head() {
    const { node_info, sync_info } = await get<Status>("/status")
    if (node_info.network !== c.id)
      throw new RpcReadError("Unexpected chain ID. Check the network profile.")
    const age = Date.now() - Date.parse(sync_info.latest_block_time)
    if (sync_info.catching_up || !Number.isFinite(age) || Math.abs(age) > 120000)
      throw new RpcReadError(
        "RPC block is stale. Check the network and device clock.",
        true,
      )
    height = uint(sync_info.latest_block_height)
    if (!height) throw Error("Missing block height.")
    return height
  }
  async function request(
    service: string,
    method: string,
    data = new Uint8Array() as Uint8Array,
  ) {
    const at = height ?? (await head())
    const q = new URLSearchParams({
      path: JSON.stringify("/" + service + "/" + method),
      data: "0x" + hex(data),
      height: String(at),
    })
    const { response: r } = await get<Result>("/abci_query?" + q)
    // The Pledge SDK reports an absent direct vote as InvalidArgument. Keep
    // all other query errors distinct, including responses at a wrong height.
    if (
      service === "cosmos.gov.v1.Query" &&
      method === "Vote" &&
      r.height === String(at) &&
      r.code === 18 &&
      r.codespace === "sdk" &&
      typeof r.log === "string"
    ) {
      const match =
        /^rpc error: code = InvalidArgument desc = voter: (terra1[a-z0-9]{38}) not found for proposal: ([1-9]\d{0,19}): invalid request$/.exec(
          r.log,
        )
      if (match) throw new MissingVote(match[1], match[2])
    }
    if (r.code !== 0 || r.height !== String(at))
      throw new RpcReadError(
        "Could not read " + method + " at block " + at + ". Refresh to retry.",
        true,
      )
    return Uint8Array.from(atob(r.value ?? ""), (s) => s.charCodeAt(0))
  }
  const transport = { request }
  const wasm = new Wasm(transport)
  async function check(a: string, id: string) {
    const info = await wasm.ContractInfo({
      address: address(a, c.id === "osmosis-1" ? "osmo" : "terra"),
    })
    if (info.address !== a || String(info.contractInfo.codeId) !== id)
      throw new RpcReadError(
        "Contract version changed. Review the deployment before continuing.",
      )
  }
  async function smartText(a: string, query: object) {
    const res = await wasm.SmartContractState({
      address: address(a),
      queryData: new TextEncoder().encode(JSON.stringify(query)),
    })
    return new TextDecoder("utf-8", { fatal: true }).decode(res.data)
  }
  async function verifyCode(a: string, id: string, checksum: string) {
    const [code] = await Promise.all([
      wasm.CodeInfo({ codeId: BigInt(id) }),
      check(a, id),
    ])
    if (String(code.codeId) !== id || hex(code.checksum) !== checksum)
      throw new RpcReadError("Unexpected contract code checksum.")
  }
  async function pin(
    a: string,
    id: string,
    checksum: string,
    anchor: string,
    hash: string,
  ) {
    const at = await head()
    if (at < BigInt(anchor)) throw Error("RPC is behind the registry deployment.")
    const [block] = await Promise.all([
      get<{ block_id: { hash: string } }>("/block?height=" + anchor),
      verifyCode(a, id, checksum),
    ])
    if (block.block_id.hash !== hash)
      throw new RpcReadError("Unexpected registry chain or code checksum.")
    return at
  }
  return { head, check, verifyCode, smartText, pin, transport }
}
