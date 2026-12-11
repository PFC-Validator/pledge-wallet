import { algorithms } from "./algorithms.ts"
import { bech32 } from "bech32"
import { BinaryWriter } from "cosmjs-types/binary"
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx"
import { MsgDelegate } from "cosmjs-types/cosmos/staking/v1beta1/tx"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1/tx"
import { VoteOption } from "cosmjs-types/cosmos/gov/v1/gov"
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing"
import { AuthInfo, SignDoc, TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { memo, size } from "../src/txs/memo.ts"
import { base64, type Account } from "./account.ts"

export const chainId = "pledgeway-rehearsal-1"

export const votes = {
  Yes: VoteOption.VOTE_OPTION_YES,
  No: VoteOption.VOTE_OPTION_NO,
  Abstain: VoteOption.VOTE_OPTION_ABSTAIN,
  "No with veto": VoteOption.VOTE_OPTION_NO_WITH_VETO,
}
export interface Draft {
  action: "Send" | "Delegate" | "Vote"
  target: string
  amount: string
  vote: string
  memo: string
  accountNumber: string
  sequence: string
  fee: string
  gas: string
}

function integer(field: string, value: string, min = 0n, max = 2n ** 64n - 1n) {
  if (!/^(0|[1-9][0-9]{0,77})$/.test(value) || BigInt(value) < min || BigInt(value) > max)
    throw new Error(
      field + " must be a whole number between " + min + " and " + max + ".",
    )
  return BigInt(value)
}

function destination(text: string, prefix: string) {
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

function message(sender: string, d: Draft) {
  if (d.action === "Vote") {
    const proposalId = integer("Proposal ID", d.target, 1n)
    if (!Object.hasOwn(votes, d.vote)) throw new Error("Choose a vote.")
    const option = votes[d.vote as keyof typeof votes]
    return {
      typeUrl: MsgVote.typeUrl,
      value: MsgVote.encode({ voter: sender, proposalId, option, metadata: "" }).finish(),
    }
  }
  const amount = {
    denom: "uluna",
    amount: integer("Amount", d.amount, 1n, 2n ** 256n - 1n).toString(),
  }
  if (d.action === "Send") {
    const toAddress = destination(d.target, "terra")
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
    const validatorAddress = destination(d.target, "terravaloper")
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

// Build the bytes once. Only a reviewed, typed message can reach the signing button.
export function buildSignDoc(
  account: Pick<Account, "address" | "publicKey" | "algo">,
  input: Draft,
) {
  const draft = Object.freeze({ ...input })
  const msg = message(account.address, draft)
  for (const validate of [size(256), memo()]) {
    const error = validate(draft.memo)
    if (typeof error === "string") throw new Error(error)
  }
  if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(draft.memo))
    throw new Error("Remove hidden or control characters from the memo.")
  const bodyBytes = TxBody.encode(
    TxBody.fromPartial({ messages: [msg], memo: draft.memo }),
  ).finish()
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
        denom: "uluna",
        amount: integer("Fee", draft.fee, 1n, 2n ** 256n - 1n).toString(),
      },
    ],
    gasLimit: integer("Gas limit", draft.gas, 1n),
  }
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({ signerInfos: [signer], fee }),
  ).finish()
  const accountNumber = integer("Account number", draft.accountNumber)
  return { bodyBytes, authInfoBytes, chainId, accountNumber }
}

export function prepare(account: Account, input: Draft) {
  const draft = Object.freeze({ ...input })
  const doc = buildSignDoc(account, draft)
  const { bodyBytes, authInfoBytes } = doc
  const bytes = SignDoc.encode(doc).finish()
  return {
    draft,
    sign() {
      const signature = account.sign(bytes)
      const raw = TxRaw.encode({
        bodyBytes,
        authInfoBytes,
        signatures: [signature],
      }).finish()
      return { tx_bytes: base64(raw), mode: "BROADCAST_MODE_SYNC" }
    },
  }
}
