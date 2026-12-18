import { bech32 } from "bech32"
import type { registry, terraRegistry } from "../registry-pin.ts"
export const vault = "terra1l0ny38guhwrzczesgvk2zwj7xcen63jzmpusjv9hemvua9vptcyqwqy7pl"
export const creda = "terra1y6hfmr3lxxj6srduhlfz96x7sga2984pr757a0nrfuqxa9rqxapqcjv4zz"
export const receipt =
  "terra1e5455umzz9e72vpltrvyf6rnnrzygzupqer5dkwufjfmrurrz3rq43nnh5"
export function address(s: string) {
  const d = bech32.decodeUnsafe(s)
  const bytes = d && bech32.fromWordsUnsafe(d.words)
  if (
    !d ||
    d.prefix !== "terra" ||
    !bytes ||
    ![20, 32].includes(bytes.length) ||
    s !== s.toLowerCase()
  )
    throw Error("Enter a valid terra1 address.")
  return s
}
export type Kind = "bank.v1" | "creda.v1" | "xluna.v1" | "tla.v1" | "gov.v1"
export type Chain = (typeof registry | typeof terraRegistry) & {
  name: string
  demo?: boolean
}
export function uint(s: string) {
  if (typeof s !== "string" || !/^(0|[1-9]\d{0,77})$/.test(s))
    throw Error("Missing or invalid chain amount.")
  return BigInt(s)
}
export function units(s: string, precision = 6) {
  if (typeof s !== "string" || !/^(0|[1-9]\d{0,68})(\.\d+)?$/.test(s))
    throw Error("Enter a decimal amount.")
  const [whole, part = ""] = s.split(".")
  if (part.length > precision)
    throw Error("Use up to " + precision + " decimal places.")
  return BigInt(whole + part.padEnd(precision, "0"))
}
export function decimal(n: bigint, group = true) {
  const i = n / 1000000n
  const fraction = String(n % 1000000n)
    .padStart(6, "0")
    .replace(/0+$/, "")
  return (
    (group ? i.toLocaleString("en-US") : String(i)) + (fraction ? "." + fraction : "")
  )
}
export type Pool = {
  backing: string
  supply: string
  receipt_denom: string
  bond_denom: string
  pause: { paused: boolean; reason: string }
}
export type Params = {
  min_initial_deposit: string
  min_locked_shares: string
  deposits_disabled: boolean
}
export function supports(pool: Pool, params: Params) {
  return (
    pool?.bond_denom === "uluna" &&
    pool.receipt_denom === "uxluna" &&
    typeof pool.pause?.paused === "boolean" &&
    typeof pool.pause.reason === "string" &&
    typeof params?.deposits_disabled === "boolean"
  )
}
export function quote(p: Pool, params: Params, amount: bigint) {
  if (!supports(p, params) || params.deposits_disabled || p.pause.paused)
    throw Error("Deposits are unavailable.")
  const supply = uint(p.supply),
    backing = uint(p.backing)
  if (!supply && amount < uint(params.min_initial_deposit))
    throw Error(
      "Initial deposit minimum is " +
        decimal(uint(params.min_initial_deposit)) +
        " LUNA.",
    )
  if (!!supply !== !!backing) throw Error("Inconsistent pool state.")
  const estimate = supply
    ? (amount * supply) / backing
    : amount - uint(params.min_locked_shares)
  if (estimate <= 0n) throw Error("Deposit is too small.")
  if (estimate >= 2n ** 256n) throw Error("Deposit is too large.")
  // Settlement and staking precision can change the final rate.
  return { estimate, minimum: (estimate * 995n + 999n) / 1000n }
}
export function deposit(
  signer: string,
  amount: bigint,
  min: bigint,
  height: bigint,
  operation: string,
) {
  if (
    amount <= 0n ||
    min <= 0n ||
    amount >= 2n ** 256n ||
    min >= 2n ** 256n ||
    height <= 0n ||
    height + 20n >= 2n ** 63n ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(operation)
  )
    throw Error("Invalid xLUNA review terms.")
  return {
    "@type": "/phoenix.liquidstaking.v1.MsgDeposit",
    signer: address(signer),
    recipient: signer,
    amount: { denom: "uluna", amount: String(amount) },
    min_shares: String(min),
    deadline_height: String(height + 20n),
    operation_id: operation,
  }
}
export type Position = {
  supplied: bigint
  borrowed: bigint
  receipts: bigint
  index: bigint
  cash: bigint
  blocked: string
}
const scale = 10n ** 18n
export function limit(p: Position) {
  return [p.supplied, p.cash, (p.receipts * p.index) / scale].reduce((a, b) =>
    a < b ? a : b,
  )
}
export function withdrawal(p: Position, n: bigint) {
  if (p.blocked || !p.index || n <= 0n || n > limit(p))
    throw Error(p.blocked || "Enter an amount within the available limit.")
  const msg = { withdraw: { asset: { amount: String(n), info: { native: "uluna" } } } }
  const wrap = (payload: unknown) => ({
    wasm: { execute: { contract_addr: creda, msg: payload, funds: [] } },
  })
  return {
    required: (n * scale + p.index - 1n) / p.index,
    raw: wrap(btoa(JSON.stringify(msg))),
    custom: wrap(msg),
  }
}
