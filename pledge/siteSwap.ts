import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { denoms } from "./bankAssets.ts"

export const terraEntry =
  "terra13jfx06k2zpajtxymdgq2r6mrezzx3ngrhzfe24gdh9mqs8x67lmspee8lp"
export const router = "terra1txm8xcy8mete9e5zh5ktqr4jm4cq4ja8djttg3zkqll64x4ksq7qknaesf"
const directPool = "terra1heml6j6ewfmjj845vmhm27a4xt9hfgs67uv8qfsjkyza0auelyksmm6cxv"
export type Hop = { pool: string; denom_in: string; denom_out: string }
const luna = denoms.LUNA,
  usdc = denoms["USDC.inj"]
type Swap = {
  from: string
  to: string
  amount: string
  minimum: string
  hops: readonly Readonly<Hop>[]
} & ({ kind: "skip"; timeout: number } | { kind: "astro_swap" | "pool_swap" })
export type SiteSwap = Readonly<Swap>

function requireSwap(ok: unknown): asserts ok {
  if (!ok)
    throw Error(
      "Unsupported Astroport route. Use the wallet’s Swap panel for a direct quote.",
    )
}

function positive(n: unknown): string {
  requireSwap(
    typeof n === "string" && /^[1-9]\d{0,38}$/.test(n) && BigInt(n) < 1n << 128n,
  )
  return n
}

export function checkDeadline(timeout: number) {
  // Astroport serializes nanoseconds as a JSON number. Compare the decimal
  // digits actually signed, including the final digits after JS serialization.
  requireSwap(typeof timeout === "number" && /^\d{19}$/.test(String(timeout)))
  const left = BigInt(String(timeout)) - BigInt(Date.now()) * 1000000n
  if (left <= 0n || left > 90000000000000n)
    throw Error("Invalid or expired Astroport timeout. Request a fresh swap.")
}

// The browser supplies the origin. Never infer it from the transaction.
export function readSiteSwap(bytes: Uint8Array, origin?: string): SiteSwap {
  if (origin !== "https://app.astroport.fi")
    throw Error("Contract signing is restricted to supported Astroport swaps.")
  const { contract, funds, msg } = MsgExecuteContract.decode(bytes)
  const from = funds[0]?.denom
  requireSwap(funds.length === 1 && (from === luna || from === usdc))
  const to = from === luna ? usdc : luna
  const amount = positive(funds[0].amount)
  const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(msg))
  if (contract === router) {
    const swap = data?.execute_swap_operations
    const first = swap?.operations?.[0]
    const kind = first?.pool_swap ? "pool_swap" : "astro_swap"
    const hops = Object.freeze([
      Object.freeze({ pool: directPool, denom_in: from, denom_out: to }),
    ])
    return Object.freeze({
      kind,
      from,
      to,
      amount,
      minimum: positive(swap?.minimum_receive),
      hops,
    })
  }
  requireSwap(contract === terraEntry)
  const action = data?.swap_and_action
  const ops = action?.user_swap?.swap_exact_asset_in?.operations
  const minimum = positive(action?.min_asset?.native?.amount)
  const timeout = action.timeout_timestamp
  checkDeadline(timeout)
  requireSwap(Array.isArray(ops) && ops.length >= 1 && ops.length <= 5)
  const seen = new Set<string>([from])
  let prev: string = from
  const hops = ops.map((op) => {
    const next = op?.denom_out,
      pool = op?.pool
    requireSwap(
      typeof pool === "string" &&
        /^terra1[a-z0-9]{58}$/.test(pool) &&
        typeof next === "string" &&
        /^(?:[a-zA-Z][a-zA-Z0-9/:._-]{2,127})$/.test(next) &&
        !seen.has(next) &&
        op.denom_in === prev,
    )
    seen.add(next)
    prev = next
    return Object.freeze({ pool, denom_in: op.denom_in, denom_out: next })
  })
  requireSwap(prev === to)
  return Object.freeze({
    kind: "skip",
    from,
    to,
    amount,
    minimum,
    timeout,
    hops: Object.freeze(hops),
  })
}

// Rebuild the exact supported JSON. reviewDirect compares the whole protobuf
// body byte for byte, rejecting duplicate or unknown fields and other payees.
export function siteSwapMessage(sender: string, s: SiteSwap) {
  const payload =
    s.kind === "skip"
      ? {
          swap_and_action: {
            user_swap: {
              swap_exact_asset_in: {
                swap_venue_name: "terra-astroport",
                operations: s.hops,
              },
            },
            min_asset: { native: { denom: s.to, amount: s.minimum } },
            timeout_timestamp: s.timeout,
            post_swap_action: { transfer: { to_address: sender } },
            affiliates: [],
          },
        }
      : {
          execute_swap_operations: {
            operations: [
              {
                [s.kind]: {
                  ...(s.kind === "pool_swap" && { pool_addr: directPool }),
                  offer_asset_info: { native_token: { denom: s.from } },
                  ask_asset_info: { native_token: { denom: s.to } },
                },
              },
            ],
            minimum_receive: s.minimum,
          },
        }
  return {
    typeUrl: MsgExecuteContract.typeUrl,
    value: MsgExecuteContract.encode({
      sender,
      contract: s.kind === "skip" ? terraEntry : router,
      funds: [{ denom: s.from, amount: s.amount }],
      msg: new TextEncoder().encode(JSON.stringify(payload)),
    }).finish(),
  }
}
