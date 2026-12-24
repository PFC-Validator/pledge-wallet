// This lane shares a consensus chain ID with other rehearsals. The RPC URL selects the network.
export const registry = {
  home: "pledge-2",
  lane: "pledge-2",
  rpc: "https://rpc.pledge-v2.pfc.zone",
  id: "pledgeway-rehearsal-1",
  address: "terra17884sxgxfcyz22f2k9hnvwqs4w0ckrdjpmkpdpxhcv7ukzpcpgmq0twqq2",
  code: "4111",
  checksum: "a98d117f1214139d0149647d3f8aff37c3ae3a2d74c2f1d0dd0dcfb474e4fcb3",
} as const

export const terraRegistry = {
  home: "terra2",
  lane: "phoenix-1",
  id: "phoenix-1",
  rpc: "https://terra-rpc.publicnode.com",
  address: "terra1zymz4ys6wnmhwa2939hfjd73qfsr8ccv9z50wrmpj8n2q02z397sjylq8f",
  code: "4122",
  checksum: registry.checksum,
} as const

export function registryFor(slug: string) {
  return slug === "terra2" ? terraRegistry : registry
}
