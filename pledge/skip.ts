import { bankFee } from "./networks.ts"
import { QueryClientImpl as Auth } from "cosmjs-types/cosmos/auth/v1beta1/query"
import { QueryClientImpl as Bank } from "cosmjs-types/cosmos/bank/v1beta1/query"
import type { Account } from "./account.ts"
import { balanceEndpoint } from "./balance-route.ts"
import { rpc, RpcReadError } from "./registry-rpc.ts"
import { bridgeTx, contractTx } from "./contractTx.ts"
import { bech32 } from "bech32"
import { units, unavailable } from "./astroport.ts"
import { terraEntry, type Hop } from "./siteSwap.ts"
import { reviewRemaining, reviewLifetime } from "./reviewTime.ts"
import {
  targets,
  sources,
  coinsFor,
  originAssets,
  osmoUsdc,
  osmoLuna,
  type Source,
  terraAssets,
  recipient,
  mintRecipient,
  type Destination,
  type Coin,
} from "./bridgeNetworks.ts"

export class BridgeError extends Error {}
const osmoEntry = "osmo10a3k4hvk37cc4hnxctw4p95fhscd2z6h2rmx0aukc6rm8u9qqx9smfsh7u"
const orbiter = "noble15xt7kx5mles58vkkfxvf0lq78sw04jajvfgd4d"
const feeRecipient = "noble1h7al2ky08phtcuwk9tyljcynr3kj2ac7w5jt5a"
const osmoVenue = "osmosis-poolmanager",
  terraVenue = "terra-astroport"
const channelDenom: Record<string, string> = {
  "channel-0": terraAssets.ATOM,
  "channel-253": terraAssets["USDC.n"],
  "channel-1": terraAssets.OSMO,
}
function check(test: unknown): asserts test {
  if (!test)
    throw new BridgeError(
      "Skip returned a route this wallet cannot verify. Try a different pair.",
    )
}
function positive(s: unknown) {
  check(typeof s === "string" && /^[1-9]\d{0,37}$/.test(s))
  return BigInt(s)
}
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(
      ([k, v]) => Object.hasOwn(b, k) && equal(v, (b as Record<string, unknown>)[k]),
    )
  )
}
async function api(path: string, signal: AbortSignal, data?: object) {
  signal.throwIfAborted()
  const reply = await chrome.runtime.sendMessage({ kind: "skip", path, data })
  signal.throwIfAborted()
  if (reply?.error === "limited")
    throw new BridgeError("Skip is rate limited. Wait a minute and retry.")
  if (!reply?.result && path === "fungible/route")
    throw new BridgeError(
      "No supported route at this amount. Try another amount or token.",
    )
  check(reply?.result)
  return reply.result
}
function bridgeRpc(slug: Source, signal: AbortSignal) {
  return rpc(
    { id: sources[slug].id, rpc: balanceEndpoint(slug) },
    signal,
    async (path) => {
      signal.throwIfAborted()
      const reply = await chrome.runtime.sendMessage({ kind: "bridge-rpc", slug, path })
      signal.throwIfAborted()
      if (!reply?.result)
        throw new RpcReadError("Could not reach " + sources[slug].name + ".", true)
      return reply.result
    },
  )
}

// Skip splits the requested 50 bps in the unsigned swap template. Require
// both exact payees on the execution chain, including inside IBC hooks.
const affiliateBps = 50n
const pfcBps = 38n
const skipBps = affiliateBps - pfcBps
function affiliatePlan(osmosis: boolean) {
  return osmosis
    ? {
        chain: sources.osmosis.id,
        pfc: "osmo1cfwegal63c4ff0qga42e933t6sepn9sp25gkjd",
        skip: "osmo12hlrw5jhguewsu9mmxhf0rce74fntwcdhvsarq",
      }
    : {
        chain: sources.terra2.id,
        pfc: "terra1hr7svdp2rga9vf3ry95sx7g5wyspgwmg94qac8",
        skip: "terra12hlrw5jhguewsu9mmxhf0rce74fntwcdenedhj",
      }
}
export function bridgePlan(source: Source, coin: Coin, d: Destination) {
  const origin = originAssets[source][coin]
  const cctp = d.domain !== undefined
  const forward = source === "cosmoshub" && (cctp || d.id === "noble-1")
  const remote = forward || (d.id === sources.osmosis.id && coin !== "OSMO")
  const via =
    source === "terra2"
      ? channelDenom[d.channel]
      : source === "cosmoshub"
        ? sources.cosmoshub.denom
        : d.id === sources.terra2.id
          ? osmoLuna
          : d.id === sources.cosmoshub.id
            ? terraAssets.ATOM
            : osmoUsdc
  const swap = remote || origin !== via
  const osmoSwap = remote || source === "osmosis"
  return { cctp, forward, remote, via, swap, osmoSwap }
}

// Accept a single source transaction with one IBC leg or the fixed
// Hub → Osmosis → Noble path. Quotes cannot
// add extra calls, arbitrary forwarding, affiliates or another signer.
export function parseBridge(
  data: unknown,
  coin: Coin,
  d: Destination,
  amount: bigint,
  source: Source = "terra2",
) {
  const network = sources[source],
    origin = originAssets[source][coin]
  check(origin && targets[source].includes(d) && coinsFor(source, d).includes(coin))
  const r = data as Record<string, any>
  check(
    r?.source_asset_denom === origin &&
      r.source_asset_chain_id === network.id &&
      r.dest_asset_chain_id === d.id &&
      r.dest_asset_denom === d.denom &&
      r.amount_in === String(amount) &&
      r.txs_required === 1 &&
      !r.warning &&
      !r.unsafe &&
      Array.isArray(r.operations) &&
      r.operations.length <= 4,
  )
  const out = positive(r.amount_out)
  check(r.estimated_amount_out === r.amount_out)
  const { cctp, forward, remote, via, swap, osmoSwap } = bridgePlan(source, coin, d)
  const remoteIn = source === "cosmoshub" ? terraAssets.ATOM : osmoLuna
  const ids = [
    network.id,
    ...(forward ? [sources.osmosis.id] : []),
    ...(cctp ? ["noble-1"] : []),
    d.id,
  ]
  check(
    equal(r.chain_ids, ids) &&
      equal(
        r.required_chain_addresses,
        remote ? [network.id, sources.osmosis.id, d.id] : [network.id, d.id],
      ) &&
      r.does_swap === swap,
  )
  const kinds = [
    ...(swap && !remote ? ["swap"] : []),
    "transfer",
    ...(remote ? ["swap"] : []),
    ...(forward ? ["transfer"] : []),
    ...(cctp ? ["cctp_transfer"] : []),
  ]
  check(r.operations.length === kinds.length)
  let current = amount
  for (const [i, op] of r.operations.entries()) {
    check(
      op?.tx_index === 0 &&
        op.amount_in === String(current) &&
        op[kinds[i]] &&
        Object.keys(op).every((k) =>
          [kinds[i], "tx_index", "amount_in", "amount_out"].includes(k),
        ),
    )
    current = positive(op.amount_out)
  }
  check(current === out)
  const leg = r.operations[kinds.indexOf("transfer")]
  const t = leg.transfer
  check(
    t.port === "transfer" &&
      t.channel === d.channel &&
      t.bridge_id === "IBC" &&
      t.from_chain_id === network.id &&
      t.to_chain_id === ids[1] &&
      t.denom_in === (remote ? origin : via) &&
      t.denom_out === (remote ? remoteIn : cctp ? "uusdc" : d.denom) &&
      leg.amount_in === leg.amount_out &&
      !t.smart_relay,
  )
  const venue = osmoSwap ? osmoVenue : terraVenue
  const hops: Hop[] = []
  const gross = forward
    ? positive(r.operations[2].amount_in)
    : remote
      ? out
      : positive(leg.amount_in)
  if (forward) {
    const next = r.operations[2]
    const u = next.transfer
    check(
      u.port === "transfer" &&
        u.channel === "channel-750" &&
        u.bridge_id === "IBC" &&
        u.from_chain_id === sources.osmosis.id &&
        u.to_chain_id === "noble-1" &&
        u.denom_in === osmoUsdc &&
        u.denom_out === "uusdc" &&
        next.amount_in === next.amount_out &&
        !u.smart_relay,
    )
  }
  if (swap) {
    const operation = r.operations[kinds.indexOf("swap")].swap
    const op = operation.swap_in
    check(
      op?.swap_venue?.name === venue &&
        op.swap_venue.chain_id === (remote ? sources.osmosis.id : network.id) &&
        op.swap_amount_in === String(amount) &&
        op.estimated_amount_out === String(gross) &&
        Array.isArray(op.swap_operations) &&
        op.swap_operations.length >= 1 &&
        op.swap_operations.length <= 5,
    )
    let prev = remote ? remoteIn : origin
    for (const h of op.swap_operations) {
      check(
        h.denom_in === prev &&
          typeof h.denom_out === "string" &&
          /^[a-zA-Z][a-zA-Z0-9/:._-]{2,127}$/.test(h.denom_out) &&
          h.denom_out !== prev &&
          typeof h.pool === "string" &&
          (osmoSwap ? /^[1-9]\d{0,19}$/ : /^terra1[a-z0-9]{58}$/).test(h.pool),
      )
      hops.push({
        pool: h.pool,
        denom_in: prev.replace(/^cw20:/, ""),
        denom_out: h.denom_out.replace(/^cw20:/, ""),
      })
      prev = h.denom_out
    }
    check(prev === (forward ? osmoUsdc : remote ? d.denom : t.denom_in))
    // Skip quotes output net of its rounded-up affiliate estimate. Do
    // not deduct it again from the delivery amount or the swap minimum.
    const estimate = operation.estimated_affiliate_fee
    check(typeof estimate === "string" && estimate.endsWith(prev))
    const quoted = positive(estimate.slice(0, -prev.length))
    check(quoted === ((gross + quoted) * affiliateBps + 9999n) / 10000n)
  }
  let relayFee = 0n
  if (cctp) {
    const c = r.operations.at(-1).cctp_transfer
    const f = c.smart_relay_fee_quote
    check(
      c.from_chain_id === "noble-1" &&
        c.to_chain_id === d.id &&
        c.burn_token === "uusdc" &&
        c.denom_out === d.denom &&
        c.bridge_id === "CCTP" &&
        c.smart_relay &&
        f.fee_denom === "uusdc" &&
        f.fee_payment_address === feeRecipient &&
        Date.parse(f.expiration) > Date.now() + 60000,
    )
    relayFee = positive(f.fee_amount)
    check(
      f.relayer_address ===
        (d.prefix === "solana"
          ? "63QZVJvQUzZzCdSoJUZefw8HpVhrfd16XEkpf661G9kj"
          : "0x965540fd2232b7798A795BFF93833B2a5fEed2E5"),
    )
    check(
      r.estimated_fees?.length === 1 &&
        r.estimated_fees[0].amount === String(relayFee) &&
        gross >= out + relayFee,
    )
  } else check(r.estimated_fees?.length === 0 && out === gross)
  const minimum = swap ? (gross * 995n + 999n) / 1000n : gross
  check(minimum > gross - out)
  // Skip's entry point rounds each recipient down against min_asset.
  const affiliate = swap
    ? {
        ...affiliatePlan(osmoSwap),
        pfcAmount: (minimum * pfcBps) / 10000n,
        skipAmount: (minimum * skipBps) / 10000n,
      }
    : undefined
  const gas = swap && !remote ? 4000000n : 1000000n
  const fee = bankFee(source, gas)
  return {
    network,
    source,
    origin,
    gas,
    coin,
    d,
    amount,
    out,
    minimum,
    affiliate,
    gross,
    relayFee,
    remote,
    forward,
    hops,
    venue,
    swap,
    fee,
    ids,
    operations: r.operations as unknown[],
    addresses: r.required_chain_addresses as string[],
  }
}
export async function bridgeQuote(
  coin: Coin,
  d: Destination,
  input: string,
  signal: AbortSignal,
  source: Source = "terra2",
) {
  const network = sources[source]
  check(targets[source].includes(d) && coinsFor(source, d).includes(coin))
  const amount = units(input)
  const deadline = reviewRemaining()
  const { swap, osmoSwap } = bridgePlan(source, coin, d)
  const reply = await api("fungible/route", signal, {
    source_asset_chain_id: network.id,
    source_asset_denom: originAssets[source][coin],
    dest_asset_chain_id: d.id,
    dest_asset_denom: d.denom,
    amount_in: String(amount),
    allow_multi_tx: false,
    allow_unsafe: false,
    allow_swaps: swap,
    ...(swap && { cumulative_affiliate_fee_bps: String(affiliateBps) }),
    swap_venues: [
      osmoSwap || source !== "terra2"
        ? { name: osmoVenue, chain_id: sources.osmosis.id }
        : { name: terraVenue, chain_id: network.id },
    ],
    bridges: d.domain !== undefined ? ["IBC", "CCTP"] : ["IBC"],
    smart_relay: d.domain !== undefined,
    smart_swap_options: { evm_swaps: false, split_routes: false },
  })
  const parsed = parseBridge(reply, coin, d, amount, source)
  return {
    ...parsed,
    remaining: () => (signal.aborted ? 0 : deadline() - (reviewLifetime - 60000)),
  }
}
export type BridgeQuote = Awaited<ReturnType<typeof bridgeQuote>>

function orbiterMemo(q: BridgeQuote, address: string) {
  const sol = q.d.prefix === "solana"
  const caller = sol
    ? "Sug8XF8FZCFgleuwOfUNMaNtjwRRIxiyxU6fpZRblsA="
    : "AAAAAAAAAAAAAAAAllVA/SIyt3mKeVv/k4M7Kl/u0uU="
  return {
    orbiter: {
      pre_actions: [
        {
          id: "ACTION_FEE",
          attributes: {
            "@type": "/noble.orbiter.controller.action.v2.FeeAttributes",
            fees_info: [
              { recipient: feeRecipient, amount: { value: String(q.relayFee) } },
            ],
          },
        },
      ],
      forwarding: {
        protocol_id: "PROTOCOL_CCTP",
        attributes: {
          "@type": "/noble.orbiter.controller.forwarding.v1.CCTPAttributes",
          destination_domain: q.d.domain,
          mint_recipient: mintRecipient(q.d, address),
          destination_caller: caller,
        },
        passthrough_payload: "",
      },
    },
  }
}

// The only intermediate recovery account is the sender's own coin-118 key.
function recoveryAddress(q: BridgeQuote, sender: string) {
  if (!q.forward) return
  const a = bech32.decode(sender)
  check(a.prefix === "cosmos" && bech32.fromWords(a.words).length === 20)
  return bech32.encode("osmo", a.words)
}
export function verifiedMessage(
  q: BridgeQuote,
  sender: string,
  address: string,
  reply: Record<string, any>,
) {
  const tx = reply.txs?.[0]?.cosmos_tx
  check(
    reply.txs?.length === 1 &&
      tx?.chain_id === q.network.id &&
      tx.signer_address === sender &&
      tx.msgs?.length === 1,
  )
  const wire = tx.msgs[0],
    msg = JSON.parse(wire.msg)
  const entry = q.source === "osmosis" ? osmoEntry : terraEntry
  const transfer = !q.swap || q.remote
  const coin = { denom: q.origin, amount: String(q.amount) }
  const receiver = q.remote ? osmoEntry : q.d.domain === undefined ? address : orbiter
  const channel = q.d.channel
  // Rebuild every signed field. Only accept Skip's matching template.
  const timeout = BigInt(Math.floor(Date.now() / 1000) + 600) * 1000000000n
  const payees = affiliatePlan(q.remote || q.source === "osmosis")
  const swap = (post: object, stamp: number) => ({
    swap_and_action: {
      user_swap: {
        swap_exact_asset_in: { swap_venue_name: q.venue, operations: q.hops },
      },
      min_asset: {
        native: { denom: q.hops.at(-1)!.denom_out, amount: String(q.minimum) },
      },
      timeout_timestamp: stamp,
      post_swap_action: post,
      affiliates: [
        { address: payees.pfc, basis_points_fee: String(pfcBps) },
        { address: payees.skip, basis_points_fee: String(skipBps) },
      ],
    },
  })
  const memo = q.d.domain !== undefined ? orbiterMemo(q, address) : undefined
  const ibc = {
    source_channel: q.forward ? "channel-750" : channel,
    receiver: q.forward ? (memo ? orbiter : address) : receiver,
    memo: memo ? JSON.stringify(memo) : "",
    recover_address: recoveryAddress(q, sender) ?? sender,
  }
  const validTime = (stamp: number) =>
    Number.isInteger(stamp) &&
    stamp > Date.now() * 1e6 &&
    stamp < (Date.now() + 90000000) * 1e6
  if (transfer) {
    check(
      wire.msg_type_url === "/ibc.applications.transfer.v1.MsgTransfer" &&
        msg.sender === sender &&
        msg.receiver === receiver &&
        msg.source_port === "transfer" &&
        msg.source_channel === channel &&
        equal(msg.token, coin) &&
        validTime(msg.timeout_timestamp),
    )
    const hook = (stamp: number, expected = ibc) => ({
      wasm: {
        contract: osmoEntry,
        msg: swap(
          q.forward
            ? { ibc_transfer: { ibc_info: expected } }
            : { transfer: { to_address: address } },
          stamp,
        ),
      },
    })
    const actual = msg.memo ? JSON.parse(msg.memo) : undefined
    if (q.remote) {
      const action = actual?.wasm?.msg?.swap_and_action
      const stamp = action?.timeout_timestamp
      const nested = q.forward
        ? action?.post_swap_action?.ibc_transfer?.ibc_info?.memo
        : undefined
      if (q.forward)
        check(
          typeof nested === "string" &&
            equal(nested ? JSON.parse(nested) : undefined, memo),
        )
      check(
        validTime(stamp) &&
          equal(actual, hook(stamp, q.forward ? { ...ibc, memo: nested } : ibc)),
      )
    } else check(equal(actual, memo))
    return {
      transfer: {
        sourceChannel: channel,
        receiver,
        token: coin,
        timeoutTimestamp: timeout,
        memo: q.remote ? JSON.stringify(hook(Number(timeout))) : ibc.memo,
      },
    }
  }
  check(
    wire.msg_type_url === "/cosmwasm.wasm.v1.MsgExecuteContract" &&
      msg.contract === entry &&
      msg.sender === sender &&
      equal(msg.funds, [coin]),
  )
  const action = msg.msg.swap_and_action
  const info = action.post_swap_action.ibc_transfer.ibc_info
  check(
    validTime(action.timeout_timestamp) &&
      equal(info.memo ? JSON.parse(info.memo) : undefined, memo),
  )
  check(
    equal(
      msg.msg,
      swap(
        { ibc_transfer: { ibc_info: { ...ibc, memo: info.memo } } },
        action.timeout_timestamp,
      ),
    ),
  )
  return {
    contract: entry,
    funds: [coin],
    message: swap({ ibc_transfer: { ibc_info: ibc } }, Number(timeout)),
  }
}

async function checkVenue(
  q: BridgeQuote,
  client: ReturnType<typeof rpc>,
  signal: AbortSignal,
) {
  if (!q.swap) return
  if (q.remote || q.source === "osmosis") {
    const osmosis = q.remote ? bridgeRpc("osmosis", signal) : client
    if (q.remote) await osmosis.head()
    await osmosis.verifyCode(
      osmoEntry,
      "1241",
      "1e71af8e602516e061e241c6e69d58d6b465414af6c2dcc6a63c36bd9ba69f5f",
    )
    return
  }
  await verifyTerraRoute(client, q.hops, "bridge")
}

export async function verifyTerraRoute(
  client: ReturnType<typeof rpc>,
  hops: readonly Hop[],
  via: "bridge" | "skip" | "router",
) {
  const factory = "terra14x9fr055x5hvr48hzy2t4q7kvjvfttsvxusa4xsdcy702mnzsvuqprer8r"
  const asset = (denom: string) =>
    denom.startsWith("terra1")
      ? { token: { contract_addr: denom } }
      : { native_token: { denom } }
  await Promise.all([
    via !== "router" &&
      client.verifyCode(
        terraEntry,
        "3239",
        "ad769c800f304595d8d5009c88315210d056c6b03beb3e86ab64c216c3ae01e1",
      ),
    via === "bridge" &&
      client.verifyCode(
        factory,
        "3108",
        "363b4859ac08d9acbf2387b864cf74d3f7954ac34b52acae9d9d71c6fdde1dd1",
      ),
    ...hops.map(async (hop) => {
      const infos = [asset(hop.denom_in), asset(hop.denom_out)]
      // Skip still routes through this earlier XYK pool. Pin both its code
      // and its assets. Bridge quotes always require the current factory pair.
      const previous =
        via === "skip" &&
        hop.pool === "terra1a0druggg6c7u88ps37q03jxuexznjmq0xnhg8c8d7xnfaelq4t0qype5j3"
      if (previous)
        await client.verifyCode(
          hop.pool,
          "392",
          "a5155c856cebff4519a63a3acb4985971f3ed98289519cf588a92425464476e1",
        )
      const pair = JSON.parse(
        previous
          ? await client.smartText(hop.pool, { pair: {} })
          : await client.smartText(factory, { pair: { asset_infos: infos } }),
      )
      check(
        pair.contract_addr === hop.pool &&
          (equal(pair.asset_infos, infos) || equal(pair.asset_infos, infos.reverse())),
      )
    }),
  ])
}

export async function bridgeTemplate(
  q: BridgeQuote,
  sender: string,
  address: string,
  signal: AbortSignal,
) {
  const target = recipient(q.d, address)
  const reply = await api("fungible/msgs", signal, {
    source_asset_chain_id: q.network.id,
    source_asset_denom: q.origin,
    dest_asset_chain_id: q.d.id,
    dest_asset_denom: q.d.denom,
    amount_in: String(q.amount),
    amount_out: String(q.out),
    operations: q.operations,
    address_list: q.addresses.map((id) =>
      id === q.network.id
        ? sender
        : q.forward && id === sources.osmosis.id
          ? recoveryAddress(q, sender)
          : target,
    ),
    slippage_tolerance_percent: "0.5",
    timeout_seconds: "600",
    chain_ids_to_affiliates: q.affiliate
      ? {
          [q.affiliate.chain]: {
            affiliates: [
              { address: q.affiliate.pfc, basis_points_fee: String(affiliateBps) },
            ],
          },
        }
      : {},
  })
  return verifiedMessage(q, sender, target, reply)
}

export function bridgeSigner(source: Source, account: Account) {
  if (source === "terra2") return unavailable("terra2", account) ? undefined : account
  if (account.algo !== "secp256k1" || account.coinType !== 118) return
  return {
    ...account,
    address: bech32.encode(
      sources[source].prefix,
      bech32.decode(account.address).words,
    ),
  }
}
export async function reviewBridge(
  q: BridgeQuote,
  account: Account,
  address: string,
  signal: AbortSignal,
) {
  const signer = bridgeSigner(q.source, account)
  if (!signer) throw new BridgeError("Choose a compatible secp256k1 account.")
  const sender = signer.address
  const target = recipient(q.d, address)
  const fresh = () => {
    signal.throwIfAborted()
    if (q.remaining() <= 0) throw new BridgeError("Route expired. Get a fresh quote.")
  }
  fresh()
  // Directory nodes may briefly disagree on height or return unreadable
  // protobuf bytes. Never retry a mismatched pin, a route or a submission.
  async function read<T>(query: () => Promise<T>) {
    for (let attempt = 0; ; attempt++) {
      fresh()
      try {
        return await query()
      } catch (e) {
        fresh()
        if (
          attempt >= 2 ||
          e instanceof BridgeError ||
          (e instanceof RpcReadError && !e.retryable)
        )
          throw e
        await new Promise((resolve) => setTimeout(resolve, attempt ? 1600 : 600))
      }
    }
  }
  const client = bridgeRpc(q.source, signal)
  const height = await read(() => client.head())
  const bank = new Bank(client.transport)
  async function funds(denom: string, n: bigint, symbol: string) {
    const { balance } = await read(() =>
      bank.SpendableBalanceByDenom({ address: sender, denom }),
    )
    if (
      !balance ||
      balance.denom !== denom ||
      balance.amount === "0" ||
      positive(balance.amount) < n
    )
      throw new BridgeError(
        "Insufficient spendable " + symbol + " for this transfer and fee.",
      )
  }
  const [message, { info }] = await Promise.all([
    bridgeTemplate(q, sender, target, signal),
    read(() => new Auth(client.transport).AccountInfo({ address: sender })).catch(
      () => {
        throw new BridgeError(
          "Could not confirm this account on " +
            q.network.name +
            ". Check that it is funded and try again.",
        )
      },
    ),
    read(() => checkVenue(q, client, signal)),
    funds(
      q.network.denom,
      q.fee + (q.origin === q.network.denom ? q.amount : 0n),
      q.network.symbol,
    ),
    q.origin !== q.network.denom && funds(q.origin, q.amount, q.coin),
  ])
  check(info && info.address === sender && height < (1n << 64n) - 15n)
  fresh()
  const options = {
    info,
    gas: q.gas,
    fee: String(q.fee),
    timeoutHeight: height + 15n,
    remaining: q.remaining,
  }
  const signed = message.transfer
    ? bridgeTx(signer, options, message.transfer, q.network.id)
    : contractTx(signer, { ...options, chainId: q.network.id, ...message })
  return {
    sender,
    recovery: recoveryAddress(q, sender),
    target,
    number: info.accountNumber,
    sequence: info.sequence,
    gas: options.gas,
    timeout: options.timeoutHeight,
    contract: message.contract ?? message.transfer?.receiver,
    submit() {
      fresh()
      const { hash, tx } = signed.sign()
      const result = api("tx/submit", signal, { chain_id: q.network.id, tx }).then(
        (reply) => {
          check(reply.tx_hash === hash)
          return "Submitted to Skip. Delivery is pending."
        },
      )
      return { hash, result }
    },
  }
}
export type BridgeReview = Awaited<ReturnType<typeof reviewBridge>>

export async function bridgeStatus(
  hash: string,
  signal: AbortSignal,
  source: Source = "terra2",
) {
  check(/^[A-F0-9]{64}$/.test(hash))
  const reply = await api(
    "tx/status?chain_id=" + sources[source].id + "&tx_hash=" + hash,
    signal,
  )
  const states = reply.transfers?.map((row: { state: string }) => row.state)
  check(Array.isArray(states) && states.length)
  if (states.every((s) => s === "STATE_COMPLETED_SUCCESS"))
    return "Skip reports delivery complete. Check the destination balance."
  if (states.some((s) => /ERROR|ABANDON|FAILED/.test(s)))
    return "Skip reported a transfer problem. Check recovery status before retrying."
  return "Delivery pending. Check again shortly."
}
