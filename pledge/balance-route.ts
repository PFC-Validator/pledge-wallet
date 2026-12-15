import { registry } from "./registry-pin.ts"

export function balanceEndpoint(slug: string) {
  if (slug === "pledge-2") return registry.rpc
  if (typeof slug !== "string" || !/^[a-z][a-z0-9-]{0,47}$/.test(slug))
    throw Error("Use a Cosmos Directory chain name, such as osmosis.")
  return "https://rpc.cosmos.directory/" + slug
}
