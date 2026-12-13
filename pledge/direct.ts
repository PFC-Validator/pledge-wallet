import { MsgVote as LegacyVote } from "cosmjs-types/cosmos/gov/v1beta1/tx"
import { MsgWithdrawValidatorCommission } from "cosmjs-types/cosmos/distribution/v1beta1/tx"
import { algorithms } from "./algorithms.ts"
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx"
import { MsgDelegate, MsgEditValidator } from "cosmjs-types/cosmos/staking/v1beta1/tx"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1/tx"
import { AuthInfo, TxBody, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { base64, type Account } from "./account.ts"
import { buildSignDoc, votes, type DirectDraft } from "./transaction.ts"

import { networkFor, type Network } from "./networks.ts"
export interface DirectRequest {
  signer: string
  chainId: string
  accountNumber: string
  bodyBytes: string
  authInfoBytes: string
}

function parse(encoded: string) {
  if (typeof encoded !== "string" || !encoded || encoded.length > 16384)
    throw Error("Invalid transaction size.")
  return Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
}

// Derive a review only for the same messages the wallet can build itself.
// Byte equality also binds all nested fields, the signer key, fee and sign mode.
export function reviewDirect(
  account: Account,
  request: DirectRequest,
  suggested?: Network,
) {
  const network = networkFor(request.chainId, suggested)
  if (request.signer !== account.address) throw Error("Wrong chain or signer.")
  if (typeof request.accountNumber !== "string") throw Error("Invalid account number.")
  const body = TxBody.decode(parse(request.bodyBytes))
  const auth = AuthInfo.decode(parse(request.authInfoBytes))
  const msg = body.messages[0]
  const claim = msg?.typeUrl === MsgWithdrawValidatorCommission.typeUrl
  if (
    !msg ||
    body.messages.length !== (claim ? 2 : 1) ||
    auth.signerInfos.length !== 1 ||
    !auth.fee
  )
    throw Error("Expected a single message or paired reward claim, signer and fee.")
  let draft: DirectDraft = {
    action: "Send",
    target: "",
    amount: "",
    vote: "",
    memo: body.memo,
    feeDenom: auth.fee.amount[0]?.denom,
    denom: network.denom,
    fee: auth.fee.amount[0]?.amount ?? "",
    gas: auth.fee.gasLimit.toString(),
    accountNumber: request.accountNumber,
    sequence: auth.signerInfos[0].sequence.toString(),
  }
  switch (msg.typeUrl) {
    case MsgSend.typeUrl: {
      const send = MsgSend.decode(msg.value)
      draft.target = send.toAddress
      draft.amount = send.amount[0]?.amount ?? ""
      break
    }
    case MsgEditValidator.typeUrl: {
      const edit = MsgEditValidator.decode(msg.value)
      Object.freeze(edit.description)
      draft = {
        ...draft,
        action: "Edit validator",
        target: edit.validatorAddress,
        edit: Object.freeze(edit),
      }
      break
    }
    case MsgDelegate.typeUrl: {
      const stake = MsgDelegate.decode(msg.value)
      draft.action = "Delegate"
      draft.target = stake.validatorAddress
      draft.amount = stake.amount?.amount ?? ""
      break
    }
    case MsgWithdrawValidatorCommission.typeUrl: {
      draft.action = "Claim commission and rewards"
      draft.target = MsgWithdrawValidatorCommission.decode(msg.value).validatorAddress
      break
    }
    case LegacyVote.typeUrl:
    case MsgVote.typeUrl: {
      const vote =
        msg.typeUrl === LegacyVote.typeUrl
          ? LegacyVote.decode(msg.value)
          : MsgVote.decode(msg.value)
      draft.action = "Vote"
      draft.target = vote.proposalId.toString()
      draft.vote =
        Object.keys(votes).find(
          (key) => votes[key as keyof typeof votes] === vote.option,
        ) ?? ""
      break
    }
    default:
      throw Error(
        /^\/[A-Za-z0-9_.]{1,140}$/.test(msg.typeUrl)
          ? "Unsupported message type " + msg.typeUrl + "."
          : "Unsupported transaction message.",
      )
  }
  const doc = buildSignDoc(
    account,
    draft,
    request.chainId,
    msg.typeUrl === LegacyVote.typeUrl,
    network,
  )
  if (
    base64(doc.bodyBytes) !== request.bodyBytes ||
    base64(doc.authInfoBytes) !== request.authInfoBytes
  )
    throw Error(
      "Unsupported transaction fields, signer or public key. Use direct mode with the connected key type.",
    )
  const bytes = SignDoc.encode(doc).finish()
  return {
    draft: Object.freeze(draft),
    approve: () => ({
      pub_key: {
        type: algorithms[account.algo].amino,
        value: base64(account.publicKey),
      },
      signature: base64(account.sign(bytes)),
    }),
  }
}
