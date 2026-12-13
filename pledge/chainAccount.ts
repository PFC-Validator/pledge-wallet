import { bech32 } from "bech32"
import type { Account } from "./account.ts"
import { chainId, terraChain, type Network } from "./networks.ts"

// Only change the human-readable prefix of a compatible, explicitly selected account.
export function chainAccount(account: Account | undefined, network: Network) {
  if (!account) return
  if (network.id === chainId || network.id === terraChain) {
    if (
      account.hub ||
      account.custom ||
      (network.id === terraChain && account.algo !== "secp256k1")
    )
      return
    return account
  }
  if (account.algo !== "secp256k1" || account.coinType !== network.coin) return
  const address = bech32.encode(network.prefix, bech32.decode(account.address).words)
  return { ...account, address }
}
