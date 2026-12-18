import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { base64 } from "./account.ts"
import { destination } from "./transaction.ts"

export type CustomMessage = Readonly<{
  type: string
  data?: string
  json?: string
  contract?: string
  funds?: string
}>

// Keep the original JSON spelling, including duplicate keys and large integers.
// Escape all non-ASCII characters (including bidi controls) as JSON code units.
function visible(json: string) {
  return json.replace(
    /[^ -~]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  )
}

export function customAmino(type: string, value: unknown): CustomMessage {
  if (!/^[A-Za-z0-9_./:+-]{1,256}$/.test(type) || type === "sign/MsgSignData")
    throw Error("Invalid Amino message type.")
  const json = JSON.stringify(value, (_, part) => {
    if (typeof part === "number" && !Number.isSafeInteger(part))
      throw Error("Use strings for large or decimal Amino numbers.")
    return part
  })
  return Object.freeze({ type, json: visible(json) })
}

export function customDirect(
  type: string,
  value: Uint8Array,
  address: string,
  prefix: string,
): CustomMessage {
  if (
    !/^(?:[A-Za-z0-9_.:-]+\/)*\/?[A-Za-z_][A-Za-z0-9_.]*$/.test(type) ||
    type.length > 256
  )
    throw Error("Invalid transaction message type.")
  const data = base64(value)
  if (type !== MsgExecuteContract.typeUrl) return Object.freeze({ type, data })
  const call = MsgExecuteContract.decode(value)
  if (
    call.sender !== address ||
    base64(MsgExecuteContract.encode(call).finish()) !== data
  )
    throw Error("Wrong contract sender or unsupported contract fields.")
  const contract = destination(call.contract, prefix)
  const funds =
    call.funds
      .map(({ amount, denom }) => {
        if (
          !/^[1-9][0-9]{0,38}$/.test(amount) ||
          BigInt(amount) >= 1n << 128n ||
          !/^[a-zA-Z][a-zA-Z0-9/:._-]{2,127}$/.test(denom)
        )
          throw Error("Invalid contract funds.")
        return amount + " " + denom
      })
      .join(", ") || "None"
  const json = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    call.msg,
  )
  JSON.parse(json)
  return Object.freeze({ type, data, contract, funds, json: visible(json) })
}

export function customApproval(custom: boolean) {
  const confirmation = custom ? Symbol("Custom transaction") : undefined
  return {
    confirmation,
    check(acknowledged?: symbol) {
      if (confirmation && acknowledged !== confirmation)
        throw Error("Confirm the custom message before signing.")
    },
  }
}
