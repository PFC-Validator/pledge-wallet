import { Coin } from "cosmjs-types/cosmos/base/v1beta1/coin"
import { deposit } from "./portfolio/model.ts"
import { AuthInfo, SignDoc, TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing"
import { BinaryWriter } from "cosmjs-types/binary"
import { sha256 } from "@noble/hashes/sha2.js"
import { base64, type Account } from "./account.ts"
import { MsgTransfer } from "cosmjs-types/ibc/applications/transfer/v1/tx"
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1/tx"
import { targets, sources, type Source } from "./bridgeNetworks.ts"
import { bankNetwork, terraChain } from "./networks.ts"
import type { Chain } from "./publicRegistry.ts"
import { registry } from "./registry-pin.ts"
import { algorithms } from "./algorithms.ts"

interface TxOptions {
  info: { sequence: bigint; accountNumber: bigint }
  timeoutHeight: bigint
  gas: bigint
  fee: string
  remaining: () => number
}

export function contractTx(
  account: Account,
  options: TxOptions & {
    chainId: string
    contract: string
    message: object
    funds: { denom: string; amount: string }[]
  },
) {
  const msg = MsgExecuteContract.fromPartial({
    sender: account.address,
    contract: options.contract,
    msg: new TextEncoder().encode(JSON.stringify(options.message)),
    funds: options.funds,
  })
  return singleTx(account, options, options.chainId, {
    typeUrl: MsgExecuteContract.typeUrl,
    value: MsgExecuteContract.encode(msg).finish(),
  })
}

export function bridgeTx(
  account: Account,
  options: TxOptions,
  transfer: Pick<
    MsgTransfer,
    "sourceChannel" | "receiver" | "token" | "timeoutTimestamp" | "memo"
  >,
  chainId: string,
) {
  const source = (Object.keys(sources) as Source[]).find(
    (key) => sources[key].id === chainId,
  )
  if (
    !source ||
    account.algo !== "secp256k1" ||
    !account.address.startsWith(sources[source].prefix + "1") ||
    (source === "terra2" ? account.hub || account.custom : account.coinType !== 118) ||
    !targets[source].some((target) => target.channel === transfer.sourceChannel)
  )
    throw Error("Unsupported bridge.")
  const msg = MsgTransfer.fromPartial({
    ...transfer,
    sender: account.address,
    sourcePort: "transfer",
  })
  return singleTx(account, options, chainId, {
    typeUrl: MsgTransfer.typeUrl,
    value: MsgTransfer.encode(msg).finish(),
  })
}
// phoenix.liquidstaking.v1 allows third-party recipients. Wallet actions always
// return the receipt, queued redemption and claim to the signer.
export type StakeAction =
  | { kind: "Bond"; amount: bigint; minimum: bigint; operation: string; height: bigint }
  | { kind: "Redeem"; amount: bigint }
  | { kind: "Claim"; batch: bigint }

export function stakingTx(account: Account, options: TxOptions, action: StakeAction) {
  const sender = account.address
  if (account.keystone || account.hub || account.custom || !sender.startsWith("terra1"))
    throw Error("Unsupported staking account.")
  const writer = BinaryWriter.create().uint32(10).string(sender)
  let typeUrl: string
  if (action.kind === "Bond") {
    const msg = deposit(
      sender,
      action.amount,
      action.minimum,
      action.height,
      action.operation,
    )
    typeUrl = msg["@type"]
    writer
      .uint32(18)
      .string(sender)
      .uint32(26)
      .bytes(Coin.encode(msg.amount).finish())
      .uint32(34)
      .string(msg.min_shares)
      .uint32(40)
      .int64(BigInt(msg.deadline_height))
      .uint32(50)
      .string(msg.operation_id)
  } else if (
    action.kind === "Redeem" &&
    action.amount > 0n &&
    action.amount < 1n << 256n
  ) {
    typeUrl = "/phoenix.liquidstaking.v1.MsgRedeem"
    writer.uint32(18).string(sender).uint32(26).string(String(action.amount))
  } else if (action.kind === "Claim" && action.batch > 0n && action.batch < 1n << 64n) {
    typeUrl = "/phoenix.liquidstaking.v1.MsgClaim"
    writer.uint32(16).uint64(action.batch).uint32(26).string(sender)
  } else throw Error("Invalid staking request.")
  return singleTx(account, options, registry.id, { typeUrl, value: writer.finish() })
}

// Sends a CW20 to the converter. It delivers xLUNA to the sender of the tokens.
export function convertTx(
  account: Account,
  options: TxOptions,
  c: {
    token: string
    converter: string
    amount: bigint
    minimum: bigint
    quoted: bigint
    terms: number
    height: bigint
  },
) {
  if (
    account.keystone ||
    account.hub ||
    account.custom ||
    !account.address.startsWith("terra1")
  )
    throw Error("Unsupported conversion account.")
  const deadline = c.height + 20n
  if (
    [c.amount, c.minimum, c.quoted].some((n) => n <= 0n || n >= 1n << 128n) ||
    deadline > BigInt(Number.MAX_SAFE_INTEGER)
  )
    throw Error("Invalid conversion.")
  const terms = {
    route: "swap_only",
    min_xluna: String(c.minimum),
    min_luna: null,
    quoted_luna: String(c.quoted),
    deadline_height: Number(deadline),
    expected_terms_version: c.terms,
  }
  return contractTx(account, {
    ...options,
    chainId: registry.id,
    contract: c.token,
    message: {
      send: {
        contract: c.converter,
        amount: String(c.amount),
        msg: btoa(JSON.stringify({ convert: terms })),
      },
    },
    funds: [],
  })
}

export function transferTx(
  account: Account,
  options: TxOptions,
  chainId: string,
  recipient: string,
  asset: { kind: "bank" | "cw20"; id: string },
  amount: string,
  memo: string,
) {
  if (asset.kind === "cw20") {
    if (chainId !== terraChain) throw Error("CW20 requires Terra.")
    return singleTx(
      account,
      options,
      chainId,
      {
        typeUrl: MsgExecuteContract.typeUrl,
        value: MsgExecuteContract.encode({
          sender: account.address,
          contract: asset.id,
          funds: [],
          msg: new TextEncoder().encode(
            JSON.stringify({ transfer: { recipient, amount } }),
          ),
        }).finish(),
      },
      memo,
    )
  }
  return singleTx(
    account,
    options,
    chainId,
    {
      typeUrl: MsgSend.typeUrl,
      value: MsgSend.encode({
        fromAddress: account.address,
        toAddress: recipient,
        amount: [{ denom: asset.id, amount }],
      }).finish(),
    },
    memo,
  )
}

export function voteTx(
  account: Account,
  options: TxOptions,
  proposalId: bigint,
  option: MsgVote["option"],
  chain: Chain,
) {
  if (
    account.custom ||
    account.hub ||
    !account.address.startsWith("terra1") ||
    (chain !== "pledge-2" && (chain !== "terra2" || account.algo !== "secp256k1")) ||
    proposalId < 1n ||
    proposalId >= 1n << 64n ||
    ![1, 2, 3, 4].includes(option)
  )
    throw Error("Invalid vote.")
  const msg: MsgVote = { proposalId, voter: account.address, option, metadata: "" }
  return singleTx(account, options, chain === "terra2" ? terraChain : registry.id, {
    typeUrl: MsgVote.typeUrl,
    value: MsgVote.encode(msg).finish(),
  })
}

// Only typed internal actions can construct this single-use signing closure.
function singleTx(
  account: Account,
  { info, timeoutHeight, gas, fee, remaining }: TxOptions,
  chainId: string,
  message: { typeUrl: string; value: Uint8Array },
  memo = "",
) {
  const network = bankNetwork(chainId)
  if (!network) throw Error("Unsupported transaction network.")
  const { sequence, accountNumber } = info
  const bodyBytes = TxBody.encode(
    TxBody.fromPartial({
      timeoutHeight,
      messages: [message],
      memo,
    }),
  ).finish()
  const publicKey = {
    typeUrl: algorithms[account.algo].typeUrl,
    value: BinaryWriter.create().uint32(10).bytes(account.publicKey).finish(),
  }
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [
        {
          publicKey,
          sequence,
          modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
        },
      ],
      fee: {
        gasLimit: gas,
        amount: [
          {
            denom: network.denom,
            amount: fee,
          },
        ],
      },
    }),
  ).finish()
  const bytes = SignDoc.encode({
    bodyBytes,
    authInfoBytes,
    accountNumber,
    chainId,
  }).finish()

  let used = false
  return {
    sequence,
    accountNumber,
    timeoutHeight,
    remaining,
    sign() {
      if (used || remaining() <= 0) throw Error("Start a new review.")
      used = true
      const raw = TxRaw.encode({
        bodyBytes,
        authInfoBytes,
        signatures: [account.sign(bytes)],
      }).finish()
      const hash = Array.from(sha256(raw), (b) => b.toString(16).padStart(2, "0"))
        .join("")
        .toUpperCase()
      return { hash, tx: base64(raw) }
    },
  }
}

export async function submitTx(
  { hash, tx }: { hash: string; tx: string },
  signal: AbortSignal,
  request: (path: string, tx?: string) => Promise<any>,
  network: string,
  onConfirmed?: (height: string) => void,
) {
  signal.throwIfAborted()
  const result = await request("/", tx)
  if (result.hash !== hash) throw Error("Unknown broadcast result.")
  if (!Number.isSafeInteger(result.code)) throw Error("Unknown broadcast result.")
  if (result.code !== 0) return network + " rejected this transaction."
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    signal.throwIfAborted()
    const receipt = await request("/tx?hash=0x" + hash).catch(() => null)
    if (
      receipt?.hash === hash &&
      Number.isSafeInteger(receipt.tx_result?.code) &&
      typeof receipt.height === "string" &&
      /^[1-9]\d{0,19}$/.test(receipt.height)
    ) {
      if (receipt.tx_result.code === 0) onConfirmed?.(receipt.height)
      return receipt.tx_result.code === 0
        ? "Confirmed on " + network + " at block " + receipt.height + "."
        : "Transaction failed on " + network + "."
    }
  }
  throw Error("Pending confirmation.")
}
