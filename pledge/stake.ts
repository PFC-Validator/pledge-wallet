import { BinaryReader, BinaryWriter } from "cosmjs-types/binary"
import {
  PageRequest,
  PageResponse,
} from "cosmjs-types/cosmos/base/query/v1beta1/pagination"
import { QueryClientImpl as Auth } from "cosmjs-types/cosmos/auth/v1beta1/query"
import type { Account } from "./account.ts"
import { stakingTx, submitTx, type StakeAction } from "./contractTx.ts"
import { decimal, quote, supports, uint, units } from "./portfolio/model.ts"
import { fields, liquidState } from "./portfolio/rpc.ts"
import { reviewRemaining } from "./reviewTime.ts"
import { bankSnapshot, spendableAt, SendError } from "./send.ts"

const service = "phoenix.liquidstaking.v1.Query"
type Snapshot = Awaited<ReturnType<typeof bankSnapshot>>
export type StakeKind = StakeAction["kind"]
export function stakeCost(kind: StakeKind) {
  const gas = kind === "Bond" ? 4000000n : 1000000n
  return { gas, fee: gas / 40n }
}

async function position(s: Snapshot) {
  const { request } = s.client.transport
  const [p, m, luna, xluna] = await Promise.all([
    request(service, "Pool"),
    request(service, "Params"),
    spendableAt(s, "uluna"),
    spendableAt(s, "uxluna"),
  ])
  const { pool, params } = liquidState(p, m)
  if (!supports(pool, params) || !!uint(pool.supply) !== !!uint(pool.backing))
    throw new SendError("Cannot verify the xLUNA pool.")
  uint(params.min_initial_deposit)
  uint(params.min_locked_shares)
  return { pool, params, luna, xluna }
}
export async function stakePosition(account: Account, signal: AbortSignal) {
  return position(await bankSnapshot(account, "pledge-2", signal))
}
export type Position = Awaited<ReturnType<typeof position>>

export function stakeQuote(p: Position, kind: "Bond" | "Redeem", value: string) {
  const { fee } = stakeCost(kind)
  if (p.luna < fee)
    throw new SendError("Keep " + decimal(fee) + " LUNA available for the fee.")
  try {
    const amount = units(value)
    if (!amount) throw Error("Enter a positive amount.")
    if (kind === "Bond") {
      if (amount + fee > p.luna) throw Error("Insufficient LUNA after the network fee.")
      return { amount, ...quote(p.pool, p.params, amount) }
    }
    if (amount > p.xluna) throw Error("Insufficient spendable xLUNA.")
    const supply = uint(p.pool.supply)
    if (amount > supply) throw Error("Cannot verify the xLUNA supply.")
    const estimate = (amount * uint(p.pool.backing)) / supply
    if (!estimate) throw Error("This redemption is too small.")
    return { amount, estimate, minimum: 0n }
  } catch (e) {
    throw new SendError((e as Error).message)
  }
}

export type Redemption = {
  batch: bigint
  shares: bigint
  status: "Queued" | "Unbonding" | "Allocating" | "Claimable"
  payout?: bigint
}
const limit = 6
async function redemptions(s: Snapshot, key: Uint8Array) {
  const { request } = s.client.transport
  const page = PageRequest.encode(
    PageRequest.fromPartial({ key, limit: BigInt(limit) }),
  ).finish()
  const query = BinaryWriter.create()
    .uint32(10)
    .string(s.signer.address)
    .uint32(18)
    .bytes(page)
    .finish()
  const reader = new BinaryReader(await request(service, "Redemptions", query))
  const records = new Map<bigint, ReturnType<typeof fields>>()
  let next: Uint8Array | undefined
  while (reader.pos < reader.len) {
    const tag = reader.uint32()
    if (tag === 10) {
      const record = fields(reader.bytes())
      const id = record.number(1)
      if (
        !id ||
        record.text(2) !== s.signer.address ||
        records.has(id) ||
        records.size >= limit
      )
        throw Error("Invalid redemption record.")
      records.set(id, record)
    } else if (tag === 18) {
      next = PageResponse.decode(reader.bytes()).nextKey
      if (next.length > 128) throw Error("Invalid pagination.")
    } else reader.skipType(tag & 7)
  }
  const unpaid = Array.from(records).filter(([, r]) => !r.flag(6))
  const allocation = unpaid.length
    ? fields(await request(service, "Allocation"))
    : undefined
  const pending = allocation?.flag(1) ? fields(allocation.data(2)).number(1) : undefined
  const rows = await Promise.all(
    unpaid.map(async ([batch, r]): Promise<Redemption> => {
      const shares = uint(r.text(3))
      const response = fields(
        await request(
          service,
          "Batch",
          BinaryWriter.create().uint32(8).uint64(batch).finish(),
        ),
      )
      const b = fields(response.data(1))
      if (!shares || b.number(1) !== batch) throw Error("Invalid batch.")
      const status = b.number(2)
      if (status === 1n) return { batch, shares, status: "Queued" }
      if (status === 2n) return { batch, shares, status: "Unbonding" }
      if (status !== 3n) throw Error("Unknown batch state.")
      if (pending === batch) return { batch, shares, status: "Allocating" }
      const principal = uint(b.text(4)),
        proceeds = uint(b.text(5))
      const start = uint(r.text(4)),
        end = uint(r.text(5))
      if (!principal || end < start || end > principal)
        throw Error("Invalid allocation.")
      // Match the keeper's two independent floor divisions for this recipient.
      const payout = (proceeds * end) / principal - (proceeds * start) / principal
      return { batch, shares, status: "Claimable", payout }
    }),
  )
  return { rows, key, next: next?.length ? next : undefined }
}

export async function stakeRedemptions(
  account: Account,
  signal: AbortSignal,
  key: Uint8Array = new Uint8Array(),
) {
  return redemptions(await bankSnapshot(account, "pledge-2", signal), key)
}

export type Intent =
  | { kind: "Bond" | "Redeem"; value: string }
  | { kind: "Claim"; batch: bigint; key: Uint8Array }

export async function prepareStake(
  account: Account,
  intent: Intent,
  signal: AbortSignal,
) {
  const remaining = reviewRemaining(60000)
  const s = await bankSnapshot(account, "pledge-2", signal)
  const { gas, fee } = stakeCost(intent.kind)
  let action: StakeAction, estimate: bigint, initial: Position["params"] | undefined
  if (intent.kind === "Claim") {
    const [page, balance] = await Promise.all([
      redemptions(s, intent.key),
      spendableAt(s, "uluna"),
    ])
    const row = page.rows.find((r) => r.batch === intent.batch)
    if (!row?.payout)
      throw new SendError("No payout is available for this batch. Refresh redemptions.")
    if (balance < fee)
      throw new SendError("Keep " + decimal(fee) + " LUNA available for the fee.")
    action = { kind: "Claim", batch: row.batch }
    estimate = row.payout
  } else {
    const p = await position(s)
    const q = stakeQuote(p, intent.kind, intent.value)
    estimate = q.estimate
    if (intent.kind === "Bond") {
      if (p.pool.supply === "0") initial = p.params
      action = {
        kind: "Bond",
        amount: q.amount,
        minimum: q.minimum,
        height: s.height,
        operation: crypto.randomUUID(),
      }
    } else action = { kind: "Redeem", amount: q.amount }
  }
  const { info } = await new Auth(s.client.transport).AccountInfo({
    address: s.signer.address,
  })
  if (!info || info.address !== s.signer.address)
    throw new SendError("Could not verify your account.")
  signal.throwIfAborted()
  if (remaining() <= 0) throw new SendError("Review expired. Check again.")
  const tx = stakingTx(
    s.signer,
    { info, gas, fee: String(fee), timeoutHeight: s.height + 19n, remaining },
    action,
  )
  return {
    action,
    estimate,
    initial,
    fee,
    gas,
    remaining,
    timeout: tx.timeoutHeight,
    sequence: tx.sequence,
    number: tx.accountNumber,
    submit() {
      signal.throwIfAborted()
      const signed = tx.sign()
      return {
        hash: signed.hash,
        confirmation: submitTx(signed, signal, s.request, s.network.name),
      }
    },
  }
}
