import { bankFee } from "./networks.ts"
import { QueryClientImpl as Auth } from "cosmjs-types/cosmos/auth/v1beta1/query"
import { QueryClientImpl as Bank } from "cosmjs-types/cosmos/bank/v1beta1/query"
import type { Account } from "./account.ts"
import { balanceAddress, defaults, formatAmount, spendable } from "./balances.ts"
import { balanceEndpoint } from "./balance-route.ts"
import { bankMetadata } from "./bankMetadata.ts"
import { submitTx, transferTx } from "./contractTx.ts"
import { rpc } from "./registry-rpc.ts"
import { registry, terraRegistry } from "./registry-pin.ts"
import { reviewRemaining } from "./reviewTime.ts"
import { destination } from "./transaction.ts"
import { memo as checkMemo, size } from "../src/txs/memo.ts"

export class SendError extends Error {}
export type SendAsset = {
  kind: "bank" | "cw20"
  id: string
  symbol: string
  decimals: number
  balance: string
}
export function sendSource(account: Account, slug: string) {
  const profile = defaults.find((p) => p.slug === slug)
  if (!profile || account.custom || account.keystone) return
  const address = balanceAddress(account, profile)
  if (!address) return
  return {
    profile,
    signer: address === account.address ? account : { ...account, address },
  }
}
function source(account: Account, slug: string) {
  const s = sendSource(account, slug)
  if (!s) throw new SendError("Select a compatible signing account for this network.")
  return s
}
export function transferCost(slug: string, cw20: boolean) {
  const gas = cw20 ? 600000n : 500000n
  return { gas, fee: bankFee(slug, gas) }
}

function relay(slug: string, signal: AbortSignal) {
  return async (path: string, tx?: string) => {
    signal.throwIfAborted()
    const reply = await chrome.runtime.sendMessage({ kind: "send", slug, path, tx })
    signal.throwIfAborted()
    if (!reply?.result) throw Error("Network unavailable.")
    return reply.result
  }
}
export async function bankSnapshot(
  account: Account,
  slug: string,
  signal: AbortSignal,
) {
  const { profile, signer } = source(account, slug)
  const network = profile.network
  const request = relay(slug, signal)
  const client = rpc(
    {
      id: network.id,
      rpc: slug === "terra2" ? terraRegistry.rpc : balanceEndpoint(slug),
    },
    signal,
    request,
  )
  const height = await client.head()
  if (height >= (1n << 64n) - 25n) throw Error("Invalid block.")
  if (slug === "pledge-2") {
    const anchor = await request("/block?height=" + registry.anchor)
    if (height < BigInt(registry.anchor) || anchor?.block_id?.hash !== registry.hash)
      throw new SendError("Could not verify the Pledge-2 network.")
  }
  return { signer, network, client, height, request }
}

// Local display preferences never set the signing precision. Unknown coins use
// their exact bank denomination and whole base units.
export async function bankAssets(account: Account, slug: string, signal: AbortSignal) {
  const { profile, signer } = source(account, slug)
  const { coins } = await spendable(
    profile,
    signer.address,
    signal,
    relay(slug, signal),
  )
  const native = profile.network.denom
  const assets: SendAsset[] = []
  for (const [id, balance] of coins) {
    if (balance === "0") continue
    const known = bankMetadata(profile, id, [])
    const asset: SendAsset = {
      kind: "bank",
      id,
      balance,
      symbol: known?.symbol ?? "base units",
      decimals: known?.decimals ?? 0,
    }
    if (id === native) assets.unshift(asset)
    else assets.push(asset)
  }
  return assets
}

function address(value: string, prefix: string) {
  try {
    return destination(value, prefix)
  } catch {
    throw new SendError("Enter a valid " + prefix + "1 address for this network.")
  }
}

const uint128 = (1n << 128n) - 1n
function validUnits(n: unknown, max: bigint): n is string {
  return typeof n === "string" && /^(0|[1-9]\d{0,77})$/.test(n) && BigInt(n) <= max
}
export async function spendableAt(
  s: Awaited<ReturnType<typeof bankSnapshot>>,
  denom: string,
) {
  const bank = new Bank(s.client.transport)

  const { balance } = await bank.SpendableBalanceByDenom({
    address: s.signer.address,
    denom,
  })
  if (
    !balance ||
    balance.denom !== denom ||
    !validUnits(balance.amount, (1n << 256n) - 1n)
  )
    throw new SendError("Could not verify the spendable balance.")
  return BigInt(balance.amount)
}

async function readToken(
  s: Awaited<ReturnType<typeof bankSnapshot>>,
  id: string,
): Promise<SendAsset> {
  const [info, response] = await Promise.all([
    s.client.smartText(id, { token_info: {} }),
    s.client.smartText(id, { balance: { address: s.signer.address } }),
  ])
  const { symbol, decimals, total_supply } = JSON.parse(info)
  const { balance } = JSON.parse(response)
  if (
    typeof symbol !== "string" ||
    !/^[A-Za-z0-9._+-]{1,20}$/.test(symbol) ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 18 ||
    !validUnits(balance, uint128) ||
    !validUnits(total_supply, uint128) ||
    BigInt(balance) > BigInt(total_supply)
  )
    throw new SendError("Invalid CW20 token details. Check the contract address.")
  return { kind: "cw20", id, symbol, decimals, balance }
}
export async function cw20Asset(
  account: Account,
  contract: string,
  signal: AbortSignal,
) {
  const id = address(contract, "terra")
  return readToken(await bankSnapshot(account, "terra2", signal), id)
}
export function sendUnits(value: string, asset: SendAsset) {
  if (!/^(0|[1-9]\d{0,77})(\.\d{1,30})?$/.test(value))
    throw new SendError("Enter a positive amount without commas or exponents.")
  const [whole, part = ""] = value.split(".")
  if (part.length > asset.decimals)
    throw new SendError(
      asset.decimals
        ? "Use at most " + asset.decimals + " decimal places."
        : "Enter whole base units.",
    )
  const amount = BigInt(whole + part.padEnd(asset.decimals, "0"))
  if (amount === 0n || amount > (asset.kind === "cw20" ? uint128 : (1n << 256n) - 1n))
    throw new SendError("Enter a positive amount within the token limit.")
  return amount
}

export function maxAmount(asset: SendAsset, slug: string) {
  const native = defaults.find((c) => c.slug === slug)!.network.denom
  const spendable =
    BigInt(asset.balance) -
    (asset.kind === "bank" && asset.id === native ? transferCost(slug, false).fee : 0n)
  return formatAmount(String(spendable > 0n ? spendable : 0n), asset.decimals)
}

export async function prepareSend(
  account: Account,
  slug: string,
  asset: SendAsset,
  value: string,
  to: string,
  memo: string,
  signal: AbortSignal,
) {
  const { profile, signer } = source(account, slug)
  const network = profile.network
  const recipient = address(to, network.prefix)
  if (recipient === signer.address)
    throw new SendError("Choose a recipient other than this account.")
  if (
    typeof size(256)(memo) === "string" ||
    typeof checkMemo()(memo) === "string" ||
    /[\p{Cc}\p{Cf}\p{Cs}]/u.test(memo)
  )
    throw new SendError(
      "Use up to 256 bytes of memo text without controls or angle brackets.",
    )
  const cw20 = asset.kind === "cw20"
  if (cw20) {
    if (slug !== "terra2") throw new SendError("CW20 transfers require Terra.")
    address(asset.id, "terra")
    if (recipient === asset.id)
      throw new SendError("Choose a recipient other than the token contract.")
  } else {
    const known = bankMetadata(profile, asset.id, [])
    if (
      asset.kind !== "bank" ||
      !/^[A-Za-z][A-Za-z0-9/:._-]{2,127}$/.test(asset.id) ||
      asset.decimals !== (known?.decimals ?? 0) ||
      asset.symbol !== (known?.symbol ?? "base units")
    )
      throw new SendError("Check the token denomination and precision.")
  }
  const amount = sendUnits(value, asset)
  const { gas, fee } = transferCost(slug, cw20)
  const remaining = reviewRemaining(60000)
  const s = await bankSnapshot(account, slug, signal)
  const native = !cw20 && asset.id === network.denom
  const [available, token] = await Promise.all([
    spendableAt(s, network.denom),
    cw20 ? readToken(s, asset.id) : native ? undefined : spendableAt(s, asset.id),
  ])
  if (available < fee)
    throw new SendError(
      "You need " +
        formatAmount(String(fee), 6) +
        " " +
        network.stakeCurrency.coinDenom +
        " for the network fee.",
    )
  if (
    token &&
    typeof token === "object" &&
    (token.decimals !== asset.decimals || token.symbol !== asset.symbol)
  )
    throw new SendError("Token details changed. Reload the contract.")
  const balance =
    token === undefined
      ? available - fee
      : typeof token === "bigint"
        ? token
        : BigInt(token.balance)
  if (amount > balance)
    throw new SendError(
      native
        ? "Insufficient spendable balance after the network fee."
        : "Insufficient spendable token balance.",
    )
  const { info } = await new Auth(s.client.transport).AccountInfo({
    address: signer.address,
  })
  if (!info || info.address !== signer.address)
    throw new SendError("Could not verify the sending account.")
  signal.throwIfAborted()
  if (remaining() <= 0) throw new SendError("Review expired. Check the transfer again.")
  const tx = transferTx(
    signer,
    { info, gas, fee: String(fee), timeoutHeight: s.height + 25n, remaining },
    network.id,
    recipient,
    asset,
    String(amount),
    memo,
  )
  return {
    signer,
    recipient,
    asset: { ...asset },
    amount: String(amount),
    fee: String(fee),
    gas,
    memo,
    remaining,
    sequence: tx.sequence,
    number: tx.accountNumber,
    timeout: tx.timeoutHeight,
    submit() {
      signal.throwIfAborted()
      const signed = tx.sign()
      return {
        hash: signed.hash,
        confirmation: submitTx(signed, signal, s.request, network.name),
      }
    },
  }
}
