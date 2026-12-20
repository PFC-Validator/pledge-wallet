import { siblingAccount, type Collection } from "./account.ts"
import { bech32 } from "bech32"
import type { Signer } from "./keystone.ts"
import { chainId, terraChain, type Network } from "./networks.ts"

export function withPrefix(account: Signer, prefix: string) {
  const decoded = bech32.decode(account.address)
  return decoded.prefix === prefix
    ? account
    : { ...account, address: bech32.encode(prefix, decoded.words) }
}

// Only change the human-readable prefix of a compatible, explicitly selected account.
export function chainAccount(account: Signer | undefined, network: Network) {
  if (!account) return
  if (account.keystone)
    return !network.custom && network.id === account.keystone.chainId
      ? account
      : undefined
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
  return withPrefix(account, network.prefix)
}

// Prefer the current wallet and index. Other wallets can only contribute
// existing accounts, never a new derivation selected by the requesting site.
export function connectionChoices(book: Collection, network: Network) {
  const sibling = siblingAccount(book, network.coin)
  const choices: {
    name: string
    path?: string
    address?: string
    select: () => Collection
  }[] = []
  if (sibling && !sibling.found) choices.push(sibling)
  for (const group of book.groups) {
    for (const account of group.accounts) {
      const signer = chainAccount(account, network)
      if (!signer) continue
      const choice = {
        name: group.name,
        path: account.path,
        address: signer.address,
        select: () => ({ ...book, active: account }),
      }
      if (account === sibling?.found) choices.unshift(choice)
      else choices.push(choice)
    }
  }
  return choices
}
