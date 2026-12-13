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
export type CoinType = number
export function validCoinType(coin: number) {
  return Number.isInteger(coin) && coin >= 0 && coin < 2 ** 31 && coin !== 60
}

export function derivationPath(coin: CoinType, index: number) {
  if (!validCoinType(coin) || !Number.isInteger(index) || index < 0 || index > 1000000)
    throw Error("Choose a valid path and an index from 0 to 1000000.")
  return "m/44'/" + coin + "'/0'/0/" + index
}

export function parsePath(path: string) {
  const match = /^m\/44'\/(\d{1,10})'\/0'\/0\/(\d{1,7})$/.exec(path)
  if (!match) throw Error("Invalid account path.")
  const coin = Number(match[1])
  const index = Number(match[2])
  if (derivationPath(coin, index) !== path) throw Error("Invalid account path.")
  return { coin, index }
}
