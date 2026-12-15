import { AuthInfo, SignDoc, TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing"
import { BinaryWriter } from "cosmjs-types/binary"
import { sha256 } from "@noble/hashes/sha2.js"
import { base64, type Account } from "./account.ts"
import { algorithms } from "./algorithms.ts"
import { registry } from "./registry-pin.ts"
import { canBroadcast, request, type Proposal, type Session } from "./publicRegistry.ts"
import { reviewRemaining } from "./reviewTime.ts"

export const gas = 1500000n,
  fee = "37500"
// No dApp dispatch. The registry constructs exactly one message for the selected address.
export async function prepareListing(
  session: Session,
  account: Account,
  item: Proposal,
) {
  const sender = account.address
  if (!canBroadcast || item.sender !== sender || !sender.startsWith("terra1"))
    throw Error("Use a Pledge rehearsal account.")
  const { info } = await session.auth.AccountInfo({ address: sender })
  if (!info || info.address !== sender) throw Error("Missing Pledge-2 account.")
  const { sequence, accountNumber } = info
  const msg = MsgExecuteContract.fromPartial({
    sender,
    contract: registry.address,
    msg: new TextEncoder().encode(JSON.stringify(item.message)),
    funds: [],
  })
  const timeoutHeight = session.height + 25n
  const bodyBytes = TxBody.encode(
    TxBody.fromPartial({
      timeoutHeight,
      messages: [
        {
          typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
          value: MsgExecuteContract.encode(msg).finish(),
        },
      ],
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
      fee: { gasLimit: gas, amount: [{ denom: "uluna", amount: fee }] },
    }),
  ).finish()
  const bytes = SignDoc.encode({
    bodyBytes,
    authInfoBytes,
    accountNumber,
    chainId: registry.id,
  }).finish()
  const remaining = reviewRemaining()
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
export async function broadcast(
  { hash, tx }: { hash: string; tx: string },
  signal: AbortSignal,
) {
  const result = await request("/", tx)
  if (result.hash !== hash) throw Error("Unknown broadcast result.")
  if (result.code !== 0) return "Pledge-2 rejected this transaction."
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    signal.throwIfAborted()
    const receipt = await request("/tx?hash=0x" + hash).catch(() => null)
    if (receipt?.hash === hash && typeof receipt.tx_result?.code === "number")
      return receipt.tx_result.code === 0
        ? "Confirmed on Pledge-2 at block " + receipt.height + "."
        : "Transaction failed on Pledge-2."
  }
  throw Error("Pending confirmation.")
}
