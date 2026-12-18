import { walletName, type Account } from "./account.ts"
import { balanceAddress, defaults } from "./balances.ts"
import { destination } from "./transaction.ts"

export type Contact = {
  name: string
  address: string
  slug: string
  watch: boolean
  receive: boolean
}
export const contactsKey = (account: Account) =>
  "pledge-wallet.contacts.v1." + account.address
export function checkedContacts(account: Account, rows: Contact[]) {
  if (!Array.isArray(rows) || rows.length > 16)
    throw Error("Keep up to 16 saved addresses per account.")
  const seen = new Set<string>()
  return rows.map(({ name, address, slug, watch, receive }) => {
    const chain = defaults.find((c) => c.slug === slug)
    const owner = chain && balanceAddress(account, chain)
    if (!chain || !owner || (receive && slug !== "terra2" && slug !== "pledge-2"))
      throw Error("Choose a compatible network.")
    if (
      typeof watch !== "boolean" ||
      typeof receive !== "boolean" ||
      (!watch && !receive)
    )
      throw Error("Choose how to use this address.")
    destination(address, chain.network.prefix)
    if (address.length !== chain.network.prefix.length + 39)
      throw Error("Choose a wallet address.")
    if (address === owner || seen.has(slug + address))
      throw Error("This address is already included on that network.")
    seen.add(slug + address)
    return { name: walletName(name), address, slug, watch, receive }
  })
}
export function contactsFor(account: Account) {
  try {
    return checkedContacts(
      account,
      JSON.parse(localStorage.getItem(contactsKey(account)) ?? "[]"),
    )
  } catch {
    return []
  }
}
export function saveContacts(account: Account, rows: Contact[]) {
  const contacts = checkedContacts(account, rows)
  localStorage.setItem(contactsKey(account), JSON.stringify(contacts))
  return contacts
}
