import { address, type Chain } from "./model.ts"
import type { rpc } from "./rpc.ts"
const registry = "terra1hwxg6s732eparz3ys7sa4t5f64ngpd2w8syrca6z7ckv3fs9uqnsvrpcqa"
type Gauge = {
  gauge: string
  period: number
  assets: { asset: { cw20?: string; native?: string }; distribution: string }[]
}
export async function rewards(
  c: Chain,
  a: string,
  { smart }: Pick<ReturnType<typeof rpc>, "smart">,
) {
  if (c.demo)
    return ["bluechip", "project", "single", "stable"].map((gauge) => ({
      gauge,
      period: 215,
      assets: [{ asset: { native: "uluna", cw20: "" }, distribution: "1" }],
      pending: [] as unknown[] | undefined,
    }))
  if (c.home !== "terra2") throw Error("TLA requires Phoenix.")
  const addrs = Object.fromEntries(
    await smart<[string, string][]>(registry, { all_addresses: {} }),
  )
  const gauges = await smart<Gauge[]>(addrs.ASSET_GAUGE, { distributions: {} })
  if (!Array.isArray(gauges) || gauges.length > 16)
    throw Error("Unexpected number of gauges.")
  return Promise.all(
    gauges.map(async (g) => {
      if (
        typeof g.gauge !== "string" ||
        !Number.isSafeInteger(g.period) ||
        !Array.isArray(g.assets) ||
        g.assets.some(
          (x) =>
            typeof x.distribution !== "string" ||
            !/^(0(\.\d+)?|1(\.0+)?)$/.test(x.distribution),
        )
      )
        throw Error("Unexpected gauge data.")
      const staking = addrs["ASSET_STAKING__" + g.gauge]
      const results =
        a && staking
          ? await smart<unknown[]>(staking, {
              all_pending_rewards_detail: { address: address(a) },
            }).catch(() => undefined)
          : undefined
      return {
        gauge: String(g.gauge),
        period: Number(g.period),
        assets: g.assets.map((x) => ({
          asset: {
            cw20: String(x.asset.cw20 || ""),
            native: String(x.asset.native || ""),
          },
          distribution: String(x.distribution),
        })),
        pending: Array.isArray(results) ? results : undefined,
      }
    }),
  )
}
