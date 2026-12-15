import { AuthInfo, SignDoc, TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing"
import { BinaryWriter } from "cosmjs-types/binary"
import { sha256 } from "@noble/hashes/sha2.js"
import { base64, type Account } from "./account.ts"
import { algorithms } from "./algorithms.ts"

// Internal wallet actions only. Encode once so confirmation signs the reviewed bytes.
export function contractTx(
  account: Account,
  options: {
    chainId: string
    info: { sequence: bigint; accountNumber: bigint }
    timeoutHeight: bigint
    contract: string
    message: object
    funds: { denom: string; amount: string }[]
    gas: bigint
    fee: string
    remaining: () => number
  },
) {
  const {
    info,
    timeoutHeight,
    contract,
    message,
    funds,
    gas,
    fee,
    chainId,
    remaining,
  } = options
  const sender = account.address
  const { sequence, accountNumber } = info
  const msg = MsgExecuteContract.fromPartial({
    sender,
    contract,
    msg: new TextEncoder().encode(JSON.stringify(message)),
    funds,
  })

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
    )
      return receipt.tx_result.code === 0
        ? "Confirmed on " + network + " at block " + receipt.height + "."
        : "Transaction failed on " + network + "."
  }
  throw Error("Pending confirmation.")
}
