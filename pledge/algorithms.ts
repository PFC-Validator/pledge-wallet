// Public metadata only. The demo site uses this module to build signer info.
export const algorithms = {
  ml_dsa_65: {
    label: "ML-DSA-65",
    typeUrl: "/cosmos.crypto.mldsa65.PubKey",
    amino: "cometbft/PubKeyMlDsa65",
  },
  secp256k1: {
    label: "secp256k1",
    typeUrl: "/cosmos.crypto.secp256k1.PubKey",
    amino: "tendermint/PubKeySecp256k1",
  },
} as const
export type Algorithm = keyof typeof algorithms
export type CoinType = 330 | 118
export function derivationPath(coin: CoinType, index: number) {
  if (
    (coin !== 330 && coin !== 118) ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > 1000000
  )
    throw Error("Choose a valid path and an index from 0 to 1000000.")
  return "m/44'/" + coin + "'/0'/0/" + index
}
