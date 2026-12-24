import { QueryClientImpl as Auth } from "cosmjs-types/cosmos/auth/v1beta1/query"
import type { Account } from "./account.ts"
import { convertTx, submitTx } from "./contractTx.ts"
import { converter, lsts } from "./converter-pin.ts"
import { decimal, uint, units } from "./portfolio/model.ts"
import { reviewRemaining } from "./reviewTime.ts"
import { bankSnapshot, spendableAt, SendError } from "./send.ts"

export type Lst = keyof typeof lsts
export const lstNames = Object.keys(lsts) as Lst[]

// Rehearsed conversions used up to 7.5 million gas on Pledge-2 and 11.1 million with
// 32 validators. The fee is charged on this limit.
export const convertGas = 12000000n
export const convertFee = convertGas / 40n

type Snapshot = Awaited<ReturnType<typeof bankSnapshot>>
const invalid = "Could not verify the converter’s quote."

async function held(s: Snapshot, lst: Lst) {
  const [info, balance] = await Promise.all([
    s.client.smartText(lsts[lst], { token_info: {} }),
    s.client.smartText(lsts[lst], { balance: { address: s.signer.address } }),
  ])
  const { symbol, decimals } = JSON.parse(info)
  if (symbol !== lst || decimals !== 6)
    throw new SendError("Could not verify the " + lst + " token.")
  return uint(JSON.parse(balance).balance)
}

export async function convertPosition(account: Account, signal: AbortSignal) {
  const s = await bankSnapshot(account, "pledge-2", signal)
  const [luna, ampLUNA, bLUNA] = await Promise.all([
    spendableAt(s, "uluna"),
    held(s, "ampLUNA"),
    held(s, "bLUNA"),
    s.client.verifyCode(converter.address, converter.code, converter.checksum),
  ])
  return { luna, ampLUNA, bLUNA }
}
export type Holdings = Awaited<ReturnType<typeof convertPosition>>

export function convertAmount(p: Holdings, lst: Lst, value: string) {
  let amount
  try {
    amount = units(value)
  } catch (e) {
    throw new SendError((e as Error).message)
  }
  if (!amount) throw new SendError("Enter a positive amount.")
  if (amount > p[lst]) throw new SendError("Insufficient " + lst + ".")
  if (p.luna < convertFee)
    throw new SendError("Keep " + decimal(convertFee) + " LUNA available for the fee.")
  return amount
}

// Contract text is never displayed. Map the reasons a holder can act on.
const reasons: Record<string, string> = {
  "the sale returns less than the redemption floor":
    "The market price is more than 5% below redemption value, so the converter will not sell. Try again when the price recovers.",
  "the amount is too small to carry a fee": "This amount is too small to convert.",
  "the principal is below the market minimum": "This amount is too small to convert.",
  "the Pledge pool is closed to deposits": "xLUNA deposits are paused.",
  "the deposit exceeds Pledge's remaining epoch allowance":
    "This exceeds the xLUNA that can still be issued in this epoch. Try a smaller amount.",
  "intake is paused": "Conversions are paused.",
  "this route is disabled": "Conversions are paused.",
}

export function parseQuote(text: string, amount: bigint) {
  const q = JSON.parse(text)
  if (q?.sale?.available !== true) {
    const reason = q?.sale?.reason
    throw new SendError(
      typeof reason === "string" && Object.hasOwn(reasons, reason)
        ? reasons[reason]
        : "This conversion is unavailable right now.",
    )
  }
  let r
  try {
    r = {
      inputFee: uint(q.h),
      routed: uint(q.r),
      value: uint(q.issuer_value),
      quoted: uint(q.quoted_luna),
      lunaFee: uint(q.m),
      principal: uint(q.p),
      floor: uint(q.min_sale_output),
      estimate: uint(q.previewed_x),
      minimum: uint(q.suggested_min_xluna),
    }
  } catch {
    throw new SendError(invalid)
  }
  // The contract charges 0.5% of the input and 0.5% of the proceeds. The signed
  // minimum allows only for rewards that accrue between the quote and the sale.
  const { inputFee, routed, value, quoted, lunaFee, principal, floor } = r
  if (
    !Number.isSafeInteger(q.terms_version) ||
    q.terms_version < 1 ||
    inputFee !== (amount * 50n) / 10000n ||
    inputFee + routed !== amount ||
    lunaFee !== (quoted * 50n) / 10000n ||
    lunaFee + principal !== quoted ||
    !value ||
    quoted * 100n < value * 95n ||
    floor > quoted ||
    floor * 100n < quoted * 95n ||
    !r.minimum ||
    r.minimum > r.estimate ||
    r.minimum * 1000n < r.estimate * 999n
  )
    throw new SendError(invalid)
  return { ...r, terms: q.terms_version as number }
}

export async function prepareConvert(
  account: Account,
  lst: Lst,
  value: string,
  signal: AbortSignal,
) {
  if (!Object.hasOwn(lsts, lst)) throw new SendError("Unsupported token.")
  const remaining = reviewRemaining(60000)
  const s = await bankSnapshot(account, "pledge-2", signal)
  const [luna, balance] = await Promise.all([
    spendableAt(s, "uluna"),
    held(s, lst),
    s.client.verifyCode(converter.address, converter.code, converter.checksum),
  ])
  const amount = convertAmount(
    { luna, ampLUNA: 0n, bLUNA: 0n, [lst]: balance },
    lst,
    value,
  )
  const quote = parseQuote(
    await s.client.smartText(converter.address, {
      quote: {
        asset: "cw20:" + lsts[lst],
        amount: String(amount),
        route: "swap_only",
      },
    }),
    amount,
  )
  const { info } = await new Auth(s.client.transport).AccountInfo({
    address: s.signer.address,
  })
  if (!info || info.address !== s.signer.address)
    throw new SendError("Could not verify your account.")
  signal.throwIfAborted()
  if (remaining() <= 0) throw new SendError("Review expired. Check again.")
  const tx = convertTx(
    s.signer,
    {
      info,
      gas: convertGas,
      fee: String(convertFee),
      timeoutHeight: s.height + 19n,
      remaining,
    },
    {
      token: lsts[lst],
      converter: converter.address,
      amount,
      minimum: quote.minimum,
      quoted: quote.quoted,
      terms: quote.terms,
      height: s.height,
    },
  )
  return {
    lst,
    amount,
    quote,
    fee: convertFee,
    gas: convertGas,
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
