import { useState } from "react"
import { ChevronLeft } from "lucide-react"
import type { Collection } from "./account.ts"
import { balanceAddress, defaults } from "./balances.ts"
import { contactsFor, saveContacts, type Contact } from "./savedAddresses.ts"

export function AccountSettings({
  book,
  back,
}: {
  book: Collection
  back: () => void
}) {
  const account = book.active
  const profiles = defaults.filter((c) => balanceAddress(account, c))
  const [contacts, setContacts] = useState(() => contactsFor(account))
  const [slug, select] = useState(profiles[0]?.slug)
  const [error, fail] = useState("")
  const chain = profiles.find((c) => c.slug === slug)
  const known = chain
    ? book.groups.flatMap((group) =>
        group.accounts.flatMap((other) => {
          const address = balanceAddress(other, chain)
          return address && address !== balanceAddress(account, chain)
            ? [{ address, name: group.name }]
            : []
        }),
      )
    : []
  const [address, setAddress] = useState("")
  const [name, setName] = useState("")
  const [watch, setWatch] = useState(true)
  const [receive, setReceive] = useState(false)
  const swap = slug === "terra2" || slug === "pledge-2"
  function save(rows: Contact[]) {
    try {
      const current = contactsFor(account)
      if (JSON.stringify(current) !== JSON.stringify(contacts)) {
        setContacts(current)
        fail("Saved addresses changed in another window. Check the list and try again.")
        return false
      }
      setContacts(saveContacts(account, rows))
      fail("")
      return true
    } catch (e) {
      fail(
        e instanceof DOMException
          ? "Cannot save addresses on this device."
          : (e as Error).message,
      )
    }
  }
  return (
    <>
      <div className="row">
        <h2>Account settings</h2>
        <button className="sub" onClick={back}>
          <ChevronLeft />
          Back
        </button>
      </div>
      <code>{account.address}</code>
      {error && <p role="alert">{error}</p>}
      {!chain && <p>No built-in network supports this account’s address path.</p>}
      {chain && (
        <>
          <h3>Saved addresses</h3>
          <small>
            Names and addresses are stored unencrypted on this device, outside wallet
            backups.
          </small>
          {contacts.map((c) => (
            <section className="group" key={c.slug + c.address}>
              <div className="row">
                <bdi>{c.name}</bdi>
                <button
                  className="sub"
                  onClick={() => save(contacts.filter((x) => x !== c))}
                  aria-label={"Remove " + c.name}
                >
                  Remove
                </button>
              </div>
              <small>
                {defaults.find((d) => d.slug === c.slug)?.network.name}
                {c.watch && " · Read only"}
                {c.receive && " · Swap destination"}
              </small>
              <code>{c.address}</code>
            </section>
          ))}
          <form
            className="contactForm"
            onSubmit={(e) => {
              e.preventDefault()
              if (
                save([
                  ...contacts,
                  {
                    name,
                    address: address.trim(),
                    slug,
                    watch,
                    receive: swap && receive,
                  },
                ])
              ) {
                setName("")
                setAddress("")
                setReceive(false)
                setWatch(true)
              }
            }}
          >
            <label>
              Network
              <select
                value={slug}
                onChange={(e) => {
                  select(e.target.value)
                  setAddress("")
                  setReceive(false)
                }}
              >
                {profiles.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.network.name} · {c.network.id}
                  </option>
                ))}
              </select>
            </label>
            {!!known.length && (
              <label>
                Use another wallet
                <select
                  value={known.find((row) => row.address === address)?.address ?? ""}
                  onChange={(e) => {
                    setAddress(e.target.value)
                    setName(
                      known.find((row) => row.address === e.target.value)?.name ?? "",
                    )
                  }}
                >
                  <option value="">Enter a public address</option>
                  {known.map((row, i) => (
                    <option key={i} value={row.address}>
                      {row.name} · …{row.address.slice(-8)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Address name
              <input
                required
                maxLength={36}
                value={name}
                placeholder="Cold storage"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Public address
              <textarea
                rows={2}
                required
                autoComplete="off"
                spellCheck={false}
                maxLength={90}
                placeholder={chain.network.prefix + "1…"}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
            <label className="swapConsent">
              <input
                type="checkbox"
                checked={watch}
                onChange={(e) => setWatch(e.target.checked)}
              />
              Watch balance in Bank
            </label>
            {watch && (
              <small>
                When Bank reads are enabled for {chain.network.name}, the RPC can link
                these addresses. Enable reads in Manage chains.
              </small>
            )}
            {swap && (
              <label className="swapConsent">
                <input
                  type="checkbox"
                  checked={receive}
                  onChange={(e) => setReceive(e.target.checked)}
                />
                Allow as a swap destination
              </label>
            )}
            {receive && (
              <small>
                Check the entire address on the receiving wallet before saving. Only use
                a wallet that supports the network and asset.
              </small>
            )}
            <button disabled={!watch && !receive}>Save address</button>
          </form>
        </>
      )}
    </>
  )
}
