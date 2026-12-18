import { deviceReview, type Signer } from "./keystone.ts"
import { customApproval, customAmino } from "./custom.ts"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { maxMessageBytes, messageDoc } from "./adr36.ts"
import { base64, type Account } from "./account.ts"
import { algorithms } from "./algorithms.ts"
import type { Network } from "./networks.ts"
import {
  buildSignDoc,
  validateEnvelope,
  votes,
  type DirectDraft,
} from "./transaction.ts"

type AminoRequest = { chainId: string; signer: string; amino: string }

function fields<K extends string>(value: unknown, ...keys: K[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    throw Error("Missing or unsupported Amino fields.")
  return value as Record<K, unknown>
}

function text(value: unknown) {
  if (typeof value !== "string") throw Error("Expected an Amino string.")
  return value
}

function single(value: unknown) {
  if (!Array.isArray(value) || value.length !== 1)
    throw Error("Expected a single Amino message or coin.")
  return value[0] as unknown
}

function coin(value: unknown) {
  const c = fields(value, "denom", "amount")
  return { denom: text(c.denom), amount: text(c.amount) }
}

// Cosmos legacy Amino JSON sorts keys at every level and escapes HTML characters.
// Only serialize the bounded, fully validated document below.
function signBytes(doc: object) {
  const json = JSON.stringify(doc, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  )
  return new TextEncoder().encode(
    json
      .replaceAll("&", "\\u0026")
      .replaceAll("<", "\\u003c")
      .replaceAll(">", "\\u003e"),
  )
}

function parseRequest(account: Signer, request: AminoRequest, network: Network) {
  if (account.algo !== "secp256k1") throw Error("Amino requires a secp256k1 account.")
  if (typeof request.amino !== "string" || request.amino.length > 16384)
    throw Error("Invalid Amino document size.")
  const doc = fields(
    JSON.parse(request.amino),
    "chain_id",
    "account_number",
    "sequence",
    "fee",
    "msgs",
    "memo",
  )
  if (request.chainId !== network.id || request.signer !== account.address)
    throw Error("Wrong chain or signer.")
  const fee = fields(doc.fee, "amount", "gas")
  const msg = fields(single(doc.msgs), "type", "value")
  return { doc, fee, msg }
}

function signature(
  account: Signer,
  bytes: Uint8Array,
  device?: ReturnType<typeof deviceReview>,
  response?: Uint8Array,
) {
  return {
    pub_key: {
      type: algorithms[account.algo].amino,
      value: base64(account.publicKey),
    },
    signature: base64(
      account.keystone ? device!.finish(response) : account.sign(bytes),
    ),
  }
}

export function reviewAmino(account: Signer, request: AminoRequest, network: Network) {
  const { doc, fee, msg } = parseRequest(account, request, network)
  if (doc.chain_id !== network.id) throw Error("Wrong transaction chain.")
  const payment = coin(single(fee.amount))
  let draft: DirectDraft = {
    action: "Send",
    target: "",
    vote: "",
    amount: "",
    fee: payment.amount,
    feeDenom: payment.denom,
    gas: text(fee.gas),
    sequence: text(doc.sequence),
    accountNumber: text(doc.account_number),
    memo: text(doc.memo),
  }
  switch (msg.type) {
    case "cosmos-sdk/MsgSend": {
      const send = fields(msg.value, "from_address", "to_address", "amount")
      if (send.from_address !== account.address) throw Error("Wrong sender.")
      draft.target = text(send.to_address)
      Object.assign(draft, coin(single(send.amount)))
      break
    }
    case "cosmos-sdk/MsgDelegate": {
      const stake = fields(
        msg.value,
        "delegator_address",
        "validator_address",
        "amount",
      )
      if (stake.delegator_address !== account.address) throw Error("Wrong delegator.")
      draft.action = "Delegate"
      draft.target = text(stake.validator_address)
      Object.assign(draft, coin(stake.amount))
      break
    }
    case "cosmos-sdk/MsgVote": {
      const vote = fields(msg.value, "voter", "proposal_id", "option")
      if (vote.voter !== account.address) throw Error("Wrong voter.")
      draft.action = "Vote"
      draft.target = text(vote.proposal_id)
      draft.vote = Object.entries(votes).find(([, n]) => n === vote.option)?.[0] ?? ""
      break
    }
    default:
      draft = {
        ...draft,
        action: "Custom message",
        custom: customAmino(text(msg.type), msg.value),
      }
  }
  // Share the Direct review's network, address, memo and integer validation.
  if (draft.action === "Custom message")
    validateEnvelope(account, draft, request.chainId, network)
  else buildSignDoc(account, draft, request.chainId, false, network)
  if (JSON.stringify(doc) !== request.amino) throw Error("Invalid Amino JSON encoding.")
  const bytes = signBytes(doc)
  const device = deviceReview(account, request.chainId, draft.action, bytes, "amino")
  const { confirmation, check } = customApproval(draft.action === "Custom message")
  return {
    device,
    draft: Object.freeze(draft),
    confirmation,
    approve: (acknowledged?: symbol, response?: Uint8Array) => {
      check(acknowledged)
      return signature(account, bytes, device, response)
    },
  }
}

function decodeBase64(data: string) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  if (base64(bytes) !== data) throw Error("Expected canonical Base64.")
  return bytes
}

function parseMessage(account: Account, request: AminoRequest, network: Network) {
  const { doc, fee, msg } = parseRequest(account, request, network)
  const value = fields(msg.value, "signer", "data")
  if (
    doc.chain_id !== "" ||
    doc.account_number !== "0" ||
    doc.sequence !== "0" ||
    doc.memo !== "" ||
    fee.gas !== "0" ||
    !Array.isArray(fee.amount) ||
    fee.amount.length !== 0 ||
    msg.type !== "sign/MsgSignData" ||
    value.signer !== account.address ||
    typeof value.data !== "string" ||
    JSON.stringify(doc) !== request.amino
  )
    throw Error("Invalid ADR-36 message.")
  const payload = decodeBase64(value.data)
  if (!payload.length || payload.length > maxMessageBytes)
    throw Error("Invalid ADR-36 message size.")
  // Sign only the fixed ADR-36 envelope, never the raw payload.
  const bytes = signBytes(messageDoc(account.address, value.data))
  return { payload, data: value.data, bytes }
}

function displayMessage(payload: Uint8Array) {
  let decoded: string
  try {
    decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(payload)
  } catch {
    return {
      text: undefined,
      warning: "This is binary data. Check the Base64 bytes against a trusted source.",
    }
  }
  // Preserve ordinary line breaks and tabs as JSON escapes. Mark other controls
  // and invisible formatting explicitly, including non-ASCII space separators.
  const hidden = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}\p{Zl}\p{Zp}\p{Zs}]/u
  const unusual = [...decoded].some((c) => !" \t\r\n".includes(c) && hidden.test(c))
  const text = JSON.stringify(decoded).replace(/./gsu, (c) =>
    c !== " " && hidden.test(c) ? "\\u{" + c.codePointAt(0)!.toString(16) + "}" : c,
  )
  const warning = unusual
    ? "This message contains hidden or special characters. Check the escaped characters before signing."
    : !decoded.trim()
      ? "This message contains only whitespace."
      : undefined
  return { text, warning }
}

export function reviewMessage(
  account: Account,
  request: AminoRequest,
  network: Network,
) {
  const { payload, data, bytes } = parseMessage(account, request, network)
  const { text, warning } = displayMessage(payload)
  const confirmation = warning ? Symbol("ADR-36 message confirmation") : undefined
  return {
    text,
    warning,
    confirmation,
    data,
    length: payload.length,
    approve: (acknowledged?: symbol) => {
      if (confirmation && acknowledged !== confirmation)
        throw Error("Confirm the exact message before signing.")
      return signature(account, bytes)
    },
  }
}

export function verifyMessage(
  account: Account,
  request: AminoRequest,
  network: Network,
  proof: unknown,
) {
  try {
    const { bytes } = parseMessage(account, request, network)
    const sig = fields(proof, "pub_key", "signature")
    const key = fields(sig.pub_key, "type", "value")
    if (
      key.type !== algorithms.secp256k1.amino ||
      key.value !== base64(account.publicKey) ||
      typeof sig.signature !== "string" ||
      sig.signature.length !== 88
    )
      return false
    return secp256k1.verify(decodeBase64(sig.signature), bytes, account.publicKey, {
      format: "compact",
      prehash: true,
      lowS: true,
    })
  } catch {
    return false
  }
}
