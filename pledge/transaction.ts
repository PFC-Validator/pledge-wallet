import { deviceReview, type Signer } from "./keystone.ts"
import type { CustomMessage } from "./custom.ts"
import { algorithms } from "./algorithms.ts"
import { siteSwapMessage, type SiteSwap } from "./siteSwap.ts"
import { bech32 } from "bech32"
import { BinaryWriter } from "cosmjs-types/binary"
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx"
import { validatorRows } from "./validatorEdit.ts"
import { MsgDelegate, MsgEditValidator } from "cosmjs-types/cosmos/staking/v1beta1/tx"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1/tx"
import { VoteOption } from "cosmjs-types/cosmos/gov/v1/gov"
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing"
import { AuthInfo, SignDoc, TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { memo, size } from "../src/txs/memo.ts"
import { base64, type Account } from "./account.ts"
import { MsgVote as LegacyVote } from "cosmjs-types/cosmos/gov/v1beta1/tx"
import {
  MsgWithdrawValidatorCommission,
  MsgWithdrawDelegatorReward,
} from "cosmjs-types/cosmos/distribution/v1beta1/tx"

import { chainId, networkFor, terraChain, type Network } from "./networks.ts"
export { chainId, terraChain } from "./networks.ts"

export const votes = {
  Yes: VoteOption.VOTE_OPTION_YES,
  No: VoteOption.VOTE_OPTION_NO,
  Abstain: VoteOption.VOTE_OPTION_ABSTAIN,
  "No with veto": VoteOption.VOTE_OPTION_NO_WITH_VETO,
}
export interface Draft {
  action: "Send" | "Delegate" | "Vote" | "Claim commission and rewards"
  target: string
  amount: string
  denom?: string
  feeDenom?: string
  vote: string
  memo: string
  accountNumber: string
  sequence: string
  fee: string
  gas: string
}

export type DirectDraft =
  | Draft
  | (Omit<Draft, "action"> & { action: "Custom message"; custom: CustomMessage })
  | (Omit<Draft, "action"> & { action: "Edit validator"; edit: MsgEditValidator })
  | (Omit<Draft, "action"> & { action: "Astroport swap"; swap: SiteSwap })

function integer(field: string, value: string, min = 0n, max = 2n ** 64n - 1n) {
  if (
    !/^(0|[1-9][0-9]{0,77})$/.test(value) ||
    BigInt(value) < min ||
    BigInt(value) > max
  )
    throw new Error(
      field + " must be a whole number between " + min + " and " + max + ".",
    )
  return BigInt(value)
}

export function destination(text: string, prefix: string) {
  const decoded = bech32.decodeUnsafe(text)
  const bytes = decoded && bech32.fromWordsUnsafe(decoded.words)
  if (
    !decoded ||
    decoded.prefix !== prefix ||
    text !== text.toLowerCase() ||
    !bytes ||
    ![20, 32].includes(bytes.length)
  )
    throw new Error("Enter a valid " + prefix + "1 address.")
  return text
}

function message(
  sender: string,
  d: DirectDraft,
  legacyVote: boolean,
  profile: Network,
) {
  if (d.action === "Custom message") {
    if (d.custom.data === undefined) throw Error("Expected Direct message bytes.")
    return {
      typeUrl: d.custom.type,
      value: Uint8Array.from(atob(d.custom.data), (c) => c.charCodeAt(0)),
    }
  }
  if (d.action === "Astroport swap") {
    if (profile.id !== terraChain) throw Error("Astroport requires Terra mainnet.")
    return siteSwapMessage(sender, d.swap)
  }
  if (d.action === "Edit validator") {
    if (!d.edit || d.edit.validatorAddress !== d.target)
      throw Error("Invalid validator edit.")
    requireOperator(sender, d.target, profile)
    validatorRows(d.edit)
    return {
      typeUrl: MsgEditValidator.typeUrl,
      value: MsgEditValidator.encode(d.edit).finish(),
    }
  }
  if (d.action === "Vote") {
    const proposalId = integer("Proposal ID", d.target, 1n)
    if (!Object.hasOwn(votes, d.vote)) throw new Error("Choose a vote.")
    const option = votes[d.vote as keyof typeof votes]
    if (legacyVote)
      return {
        typeUrl: LegacyVote.typeUrl,
        value: LegacyVote.encode({ voter: sender, proposalId, option }).finish(),
      }
    return {
      typeUrl: MsgVote.typeUrl,
      value: MsgVote.encode({
        voter: sender,
        proposalId,
        option,
        metadata: "",
      }).finish(),
    }
  }
  const amount = {
    denom: profile.denom,
    amount: integer("Amount", d.amount, 1n, 2n ** 256n - 1n).toString(),
  }
  if (d.action === "Send") {
    const toAddress = destination(d.target, profile.prefix)
    return {
      typeUrl: MsgSend.typeUrl,
      value: MsgSend.encode({
        fromAddress: sender,
        toAddress,
        amount: [amount],
      }).finish(),
    }
  }
  if (d.action === "Delegate") {
    const validatorAddress = destination(d.target, profile.validatorPrefix)
    return {
      typeUrl: MsgDelegate.typeUrl,
      value: MsgDelegate.encode({
        delegatorAddress: sender,
        validatorAddress,
        amount,
      }).finish(),
    }
  }
  throw new Error("Unsupported transaction.")
}

function requireOperator(sender: string, target: string, profile: Network) {
  const validatorAddress = bech32.encode(
    profile.validatorPrefix,
    bech32.decode(sender).words,
  )
  if (target !== validatorAddress)
    throw Error("Validator does not match the connected account.")
}

// Only the operator may claim commission, together with their own delegation rewards.
function claims(sender: string, validatorAddress: string, profile: Network) {
  requireOperator(sender, validatorAddress, profile)
  return [
    {
      typeUrl: MsgWithdrawValidatorCommission.typeUrl,
      value: MsgWithdrawValidatorCommission.encode({ validatorAddress }).finish(),
    },
    {
      typeUrl: MsgWithdrawDelegatorReward.typeUrl,
      value: MsgWithdrawDelegatorReward.encode({
        validatorAddress,
        delegatorAddress: sender,
      }).finish(),
    },
  ]
}

export function validateEnvelope(
  account: Pick<Account, "address" | "publicKey" | "algo">,
  input: DirectDraft,
  network = chainId,
  suggested?: Network,
) {
  const draft = Object.freeze({ ...input })
  const profile = networkFor(network, suggested)
  if (!account.address.startsWith(profile.prefix + "1"))
    throw Error(
      profile.prefix === "terra"
        ? "Choose a Terra address to sign on this network."
        : "Wrong signer prefix.",
    )
  destination(account.address, profile.prefix)
  if (network !== chainId && account.algo !== "secp256k1")
    throw Error("Unsupported network for this key type.")
  const feeDenom = draft.feeDenom ?? profile.fees[0]
  if (
    !profile.fees.includes(feeDenom) ||
    (draft.denom !== undefined && draft.denom !== profile.denom)
  )
    throw Error("Unsupported denomination.")
  for (const validate of [size(256), memo()]) {
    const error = validate(draft.memo)
    if (typeof error === "string") throw new Error(error)
  }
  if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(draft.memo))
    throw new Error("Remove hidden or control characters from the memo.")
  // Both Pledge public key messages carry the raw key in field 1.
  const publicKey = {
    typeUrl: algorithms[account.algo].typeUrl,
    value: BinaryWriter.create().uint32(10).bytes(account.publicKey).finish(),
  }
  const signer = {
    publicKey,
    sequence: integer("Sequence", draft.sequence),
    modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
  }
  const fee = {
    amount: [
      {
        denom: feeDenom,
        amount: integer("Fee", draft.fee, 1n, 2n ** 256n - 1n).toString(),
      },
    ],
    gasLimit: integer("Gas limit", draft.gas, 1n),
  }
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({ signerInfos: [signer], fee }),
  ).finish()
  const accountNumber = integer("Account number", draft.accountNumber)
  return { authInfoBytes, chainId: network, accountNumber }
}

export function buildSignDoc(
  account: Pick<Account, "address" | "publicKey" | "algo">,
  draft: DirectDraft,
  network = chainId,
  legacyVote = false,
  suggested?: Network,
) {
  const envelope = validateEnvelope(account, draft, network, suggested)
  const profile = networkFor(network, suggested)
  const messages =
    draft.action === "Claim commission and rewards"
      ? claims(account.address, draft.target, profile)
      : [message(account.address, draft, legacyVote, profile)]
  const bodyBytes = TxBody.encode(
    TxBody.fromPartial({ messages, memo: draft.memo }),
  ).finish()
  return { bodyBytes, ...envelope }
}

export function prepare(account: Signer, input: Draft) {
  const draft = Object.freeze({ ...input })
  const network = account.keystone?.chainId ?? chainId
  const doc = buildSignDoc(account, draft, network)
  const { bodyBytes, authInfoBytes } = doc
  const bytes = SignDoc.encode(doc).finish()
  const device = deviceReview(account, network, draft.action, bytes, "direct")
  return {
    draft,
    device,
    sign(response?: Uint8Array) {
      const signature = account.keystone
        ? device!.finish(response)
        : account.sign(bytes)
      const raw = TxRaw.encode({
        bodyBytes,
        authInfoBytes,
        signatures: [signature],
      }).finish()
      return { tx_bytes: base64(raw), mode: "BROADCAST_MODE_SYNC" }
    },
  }
}
