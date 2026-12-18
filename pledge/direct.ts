import { deviceReview, type Signer } from "./keystone.ts"
import { customApproval, customDirect } from "./custom.ts"
import { MsgVote as LegacyVote } from "cosmjs-types/cosmos/gov/v1beta1/tx"
import { MsgWithdrawValidatorCommission } from "cosmjs-types/cosmos/distribution/v1beta1/tx"
import { algorithms } from "./algorithms.ts"
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx"
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { exchange, retryRead } from "./astroport.ts"
import { verifyTerraRoute } from "./skip.ts"
import { checkDeadline, readSiteSwap, router, terraEntry } from "./siteSwap.ts"
import { MsgDelegate, MsgEditValidator } from "cosmjs-types/cosmos/staking/v1beta1/tx"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1/tx"
import { AuthInfo, TxBody, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { base64 } from "./account.ts"
import { buildSignDoc, votes, type DirectDraft } from "./transaction.ts"

import { networkFor, terraChain, type Network } from "./networks.ts"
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

// Reconstruct recognized messages. Preserve the exact value of custom messages.
// Byte equality also binds all nested fields, the signer key, fee and sign mode.
export function reviewDirect(
  account: Signer,
  request: DirectRequest,
  suggested?: Network,
  origin?: string,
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
    case MsgExecuteContract.typeUrl: {
      const { contract } = MsgExecuteContract.decode(msg.value)
      if (
        network.id !== terraChain ||
        origin !== "https://app.astroport.fi" ||
        (contract !== router && contract !== terraEntry)
      ) {
        draft = {
          ...draft,
          action: "Custom message",
          custom: customDirect(msg.typeUrl, msg.value, account.address, network.prefix),
        }
        break
      }
      const swap = readSiteSwap(msg.value, origin)
      draft = {
        ...draft,
        action: "Astroport swap",
        swap,
        target: account.address,
        amount: swap.amount,
      }
      break
    }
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
      draft = {
        ...draft,
        action: "Custom message",
        custom: customDirect(msg.typeUrl, msg.value, account.address, network.prefix),
      }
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
  const device = deviceReview(account, request.chainId, draft.action, bytes, "direct")
  const swap = draft.action === "Astroport swap" ? draft.swap : undefined
  const { confirmation, check } = customApproval(draft.action === "Custom message")
  let verified: AbortSignal | undefined
  return {
    device,
    draft: Object.freeze(draft),
    confirmation,
    ...(swap && {
      async verify(signal: AbortSignal) {
        const height = await retryRead(signal, async () => {
          const { client, height } = await exchange("terra2", signal)
          await verifyTerraRoute(
            client,
            swap.hops,
            swap.kind === "skip" ? "skip" : "router",
          )
          return height
        })
        signal.throwIfAborted()
        if (swap.kind === "skip") checkDeadline(swap.timeout)
        verified = signal
        return height
      },
    }),
    approve: (acknowledged?: symbol, response?: Uint8Array) => {
      check(acknowledged)
      if (swap) {
        if (!verified || verified.aborted) throw Error("Unverified Astroport route.")
        if (swap.kind === "skip") checkDeadline(swap.timeout)
        verified = undefined
      }
      return {
        pub_key: {
          type: algorithms[account.algo].amino,
          value: base64(account.publicKey),
        },
        signature: base64(
          account.keystone ? device!.finish(response) : account.sign(bytes),
        ),
      }
    },
  }
}
