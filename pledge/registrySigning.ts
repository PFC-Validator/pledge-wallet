import type { Account } from "./account.ts"
import { contractTx, submitTx } from "./contractTx.ts"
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
  if (
    session.host !== "pledge-2" ||
    item.chain !== "pledge-2" ||
    !canBroadcast ||
    item.sender !== sender ||
    !sender.startsWith("terra1")
  )
    throw Error("Use a Pledge rehearsal account.")
  const { info } = await session.auth.AccountInfo({ address: sender })
  if (!info || info.address !== sender) throw Error("Missing Pledge-2 account.")
  return contractTx(account, {
    chainId: registry.id,
    info,
    timeoutHeight: session.height + 25n,
    contract: registry.address,
    message: item.message,
    funds: [],
    gas,
    fee,
    remaining: reviewRemaining(),
  })
}
export async function broadcast(
  { hash, tx }: { hash: string; tx: string },
  signal: AbortSignal,
) {
  return submitTx({ hash, tx }, signal, request, "Pledge-2")
}
