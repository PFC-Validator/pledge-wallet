import { QueryClientImpl as Auth } from "cosmjs-types/cosmos/auth/v1beta1/query"
import { QueryClientImpl as Bank } from "cosmjs-types/cosmos/bank/v1beta1/query"
import type { Account } from "./account.ts"
import { balanceEndpoint } from "./balance-route.ts"
import { contractTx, submitTx } from "./contractTx.ts"
import { canBroadcast, chains, type Chain } from "./publicRegistry.ts"
import { registry } from "./registry-pin.ts"
import { rpc, RpcReadError } from "./registry-rpc.ts"
import { reviewRemaining, reviewLifetime } from "./reviewTime.ts"

// Router 2.0 and its factory at the same addresses on phoenix-1 and Pledge-2.
// No remote metadata, dApp or imported token can supply a route or a recipient.
export const router = "terra1txm8xcy8mete9e5zh5ktqr4jm4cq4ja8djttg3zkqll64x4ksq7qknaesf"
const factory = "terra14x9fr055x5hvr48hzy2t4q7kvjvfttsvxusa4xsdcy702mnzsvuqprer8r"
const routerHash = "085456994918f9ca688e00955974869578c97b9e4f7b0f4d0287e30062d74e75"
const factoryHash = "363b4859ac08d9acbf2387b864cf74d3f7954ac34b52acae9d9d71c6fdde1dd1"
// All have six decimal places. ASTRO is the IBC asset from Neutron.
export const denoms = {
  LUNA: "uluna",
  "USDC.n": "ibc/2C962DAB9F57FE0921435426AE75196009FAA1981BF86991203C8411F8980FDB",
  ASTRO: "ibc/8D8A7F7253615E5F76CB6252A1E1BD921D5EDB7BBAAF8913FB1C77FF125D9995",
  stLUNA: "ibc/08095CEDEA29977C9DD0CE9A48329FDA622C183359D5F90CF04CC4FF80CBE431",
} as const
export type Asset = keyof typeof denoms
const max = (1n << 128n) - 1n
export class SwapError extends Error {}
export function units(value: string) {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,32})(\.\d{1,6})?$/.test(value))
    throw new SwapError("Enter an amount with up to six decimal places.")
  const [whole, part = ""] = value.split(".")
  const n = BigInt(whole + part.padEnd(6, "0"))
  if (n <= 0n || n > max)
    throw new SwapError("Enter a positive amount within the token limit.")
  return n
}
function positive(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[1-9]\d{0,38}$/.test(value) ||
    BigInt(value) > max
  )
    throw new SwapError("Invalid or zero output. Try a different amount.")
  return BigInt(value)
}
export function route(from: Asset, to: Asset) {
  if (!Object.hasOwn(denoms, from) || !Object.hasOwn(denoms, to) || from === to)
    throw new SwapError("Select two different supported tokens.")
  const path: Asset[] =
    from === "LUNA" || to === "LUNA" ? [from, to] : [from, "LUNA", to]
  const native = (token: Asset) => ({ native_token: { denom: denoms[token] } })
  return {
    path,
    operations: path.slice(1).map((token, i) => ({
      astro_swap: {
        offer_asset_info: native(path[i]),
        ask_asset_info: native(token),
      },
    })),
  }
}
export function minimum(output: bigint, bps: number) {
  if (![10, 50, 100].includes(bps) || output < 1n || output > max)
    throw new SwapError("Invalid quote.")
  // Round up so a one-unit output can never turn into a zero minimum.
  return (output * BigInt(10000 - bps) + 9999n) / 10000n
}
export function unavailable(chain: Chain, account: Account) {
  if (chain === "pledge-2" && !canBroadcast)
    return "Quotes only. Use the rehearsal extension and test funds to swap on Pledge-2."
  if (
    account.hub ||
    account.custom ||
    !account.address.startsWith("terra1") ||
    (chain === "terra2" && account.algo !== "secp256k1")
  )
    return chain === "terra2"
      ? "Select a secp256k1 Terra account to swap."
      : "Select a Pledge account to swap."
}
export async function quoteSwap(
  chain: Chain,
  from: Asset,
  to: Asset,
  input: string,
  bps: number,
  signal: AbortSignal,
) {
  if (!Object.hasOwn(chains, chain)) throw new SwapError("Unsupported network.")
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      return await readQuote(chain, from, to, input, bps, signal)
    } catch (e) {
      signal.throwIfAborted()
      if (
        attempt >= 2 ||
        e instanceof SwapError ||
        (e instanceof RpcReadError && !e.retryable)
      )
        throw e
      await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 400 : 1100))
    }
  }
}
async function readQuote(
  chain: Chain,
  from: Asset,
  to: Asset,
  input: string,
  bps: number,
  signal: AbortSignal,
) {
  const offer = units(input)
  const { operations, path } = route(from, to)
  const network = chains[chain]
  async function request(path: string, tx?: string) {
    signal.throwIfAborted()
    const reply = await chrome.runtime.sendMessage({
      kind: "swap",
      slug: chain,
      path,
      tx,
    })
    if (!reply?.result) throw Error("RPC request failed.")
    return reply.result
  }
  const client = rpc({ id: network.id, rpc: balanceEndpoint(chain) }, signal, request)
  const until = reviewRemaining()
  const remaining = () =>
    Math.min(until() - (reviewLifetime - 60000), signal.aborted ? 0 : 60000)
  const height =
    chain === "pledge-2"
      ? await client.pin(router, "4035", routerHash, registry.anchor, registry.hash)
      : await client.head()
  if (height >= (1n << 64n) - 15n) throw Error("Bad height.")
  if (chain === "terra2") await client.verifyCode(router, "4035", routerHash)
  const [config] = await Promise.all([
    client.smartText(router, { config: {} }),
    client.verifyCode(factory, "3108", factoryHash),
  ])
  if (JSON.parse(config).astroport_factory !== factory)
    throw new SwapError("Unexpected Astroport factory. Cannot quote this route.")
  const output = positive(
    JSON.parse(
      await client.smartText(router, {
        simulate_swap_operations: { offer_amount: String(offer), operations },
      }),
    ).amount,
  )
  const min = minimum(output, bps)
  const gas = operations.length === 1 ? 1500000n : 2500000n
  const fee = gas / 40n
  const timeoutHeight = height + 15n
  function fresh() {
    if (remaining() <= 0) throw new SwapError("This quote expired. Get a fresh quote.")
  }
  fresh()
  async function review(account: Account) {
    fresh()
    const error = unavailable(chain, account)
    if (error) throw new SwapError(error)
    const address = account.address
    const bank = new Bank(client.transport)
    async function check(token: Asset, needed: bigint) {
      const denom = denoms[token]
      const { balance } = await bank.SpendableBalanceByDenom({ address, denom })
      if (balance && balance.denom !== denom) throw Error("Unexpected token.")
      if (!balance || balance.amount === "0" || positive(balance.amount) < needed)
        throw new SwapError(
          "Insufficient spendable " +
            token +
            (token === "LUNA" ? " including the network fee." : "."),
        )
    }
    await Promise.all(
      from === "LUNA"
        ? [check(from, offer + fee)]
        : [check(from, offer), check("LUNA", fee)],
    )
    const { info } = await new Auth(client.transport).AccountInfo({ address })
    if (!info || info.address !== address) throw Error("Invalid account.")
    fresh()
    const prepared = contractTx(account, {
      chainId: network.id,
      info,
      timeoutHeight,
      contract: router,
      gas,
      fee: String(fee),
      remaining,
      message: {
        execute_swap_operations: {
          operations,
          minimum_receive: String(min),
          to: address,
        },
      },
      funds: [{ denom: denoms[from], amount: String(offer) }],
    })
    return {
      address,
      sequence: prepared.sequence,
      accountNumber: prepared.accountNumber,
      submit() {
        fresh()
        const signed = prepared.sign()
        return {
          hash: signed.hash,
          confirmation: submitTx(signed, signal, request, network.name),
        }
      },
    }
  }
  return {
    chain,
    from,
    to,
    path,
    offer,
    output,
    min,
    bps,
    gas,
    fee,
    height,
    timeoutHeight,
    remaining,
    review,
  }
}
export type Quote = Awaited<ReturnType<typeof quoteSwap>>
