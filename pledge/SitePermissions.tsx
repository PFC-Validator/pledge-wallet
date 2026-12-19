import { ChevronLeft, Globe, ShieldCheck } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import type { Mode, Permission } from "./accountPreferences.ts"
import { builtins, chainId, rehearsalId } from "./networks.ts"
import type { SiteGrant } from "./revocation.ts"

type Row = SiteGrant & { remembered: boolean }
export function SitePermissions({
  address,
  sites,
  mode,
  setMode,
  until,
  revoke,
  revokeAll,
  back,
}: {
  address: string
  sites: Row[]
  mode: Mode
  setMode?: (mode: Mode) => void
  until?: number
  revoke: (site: Permission | string) => boolean
  revokeAll: () => boolean
  back: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [notice, report] = useState("")
  useLayoutEffect(() => {
    heading.current?.focus()
    window.scrollTo(0, 0)
  }, [])
  const groups = new Map<string, Row[]>()
  for (const site of sites) {
    const rows = groups.get(site.origin) ?? []
    rows.push(site)
    groups.set(site.origin, rows)
  }
  function remove(item?: Row | string) {
    const removed = item ? revoke(item) : revokeAll()
    report(
      !removed
        ? "Live access ended. Retry revoking the saved permissions."
        : item
          ? "Access revoked for " +
            (typeof item === "string" ? item : item.origin + " on " + item.chainId) +
            "."
          : "All site access revoked for this account.",
    )
    heading.current?.focus()
  }
  return (
    <section className="tx permissions" aria-label="Site permissions">
      <div className="row">
        <h2 ref={heading} tabIndex={-1}>
          Site permissions
        </h2>
        <button className="sub" onClick={back}>
          <ChevronLeft /> Back
        </button>
      </div>
      <div className="permissionOwner">
        <strong>Selected account</strong>
        <code>{address}</code>
      </div>
      <p>
        {chainId === rehearsalId
          ? "Connected sites can read your public address and key."
          : "A connected site can read this account’s public address and key for any chain. Revoke all connections for that site to stop reads."}{" "}
        Every signature requires your approval.
      </p>
      {setMode && (
        <label>
          Site connections
          <select
            value={mode}
            onChange={(event) => {
              if (
                sites.length &&
                !confirm(
                  "Change connection policy? This disconnects all sites and removes their saved permissions for this account.",
                )
              )
                return
              try {
                setMode(event.target.value as Mode)
                report("Connection policy updated.")
              } catch {
                report(
                  "Could not change the policy. Existing permissions are unchanged.",
                )
              }
            }}
          >
            <option value="hot">Hot · remember sites</option>
            <option value="session">Ask each session</option>
            <option value="cold">Cold · 30 minutes</option>
          </select>
        </label>
      )}
      <small>
        {mode === "hot"
          ? "Saved sites can reconnect after unlock until you revoke access. Temporary access ends when you leave the page or lock the wallet."
          : mode === "cold"
            ? until
              ? "All sites disconnect at " +
                new Date(until).toLocaleTimeString() +
                " or when you lock."
              : "Temporary access only. All sites disconnect within 30 minutes."
            : "Temporary access only. Each new page needs your approval."}
      </small>
      {notice && <small role="status">{notice}</small>}
      {!sites.length ? (
        <div className="noSites">
          <ShieldCheck aria-hidden="true" />
          <strong>No sites have access</strong>
          <small>Sites you approve for this account will appear here.</small>
        </div>
      ) : (
        <>
          {[...groups].map(([origin, rows]) => (
            <section className="siteAccess" key={origin}>
              <h3>
                <Globe aria-hidden="true" />
                <bdi>{origin}</bdi>
              </h3>
              {rows.map((site) => (
                <div key={site.chainId} className="siteGrant">
                  <div>
                    <strong>
                      {site.readOnly
                        ? "Read-only access"
                        : (builtins.get(site.chainId)?.name ?? "Suggested network")}
                    </strong>
                    <code>{site.chainId}</code>
                    <small>
                      {site.remembered ? "Saved" : "Temporary"}
                      {" · "}
                      {site.pages
                        ? site.pages === 1
                          ? "1 connected page"
                          : site.pages + " connected pages"
                        : "Not connected"}
                    </small>
                  </div>
                  <button
                    className="sub"
                    aria-label={"Revoke " + origin + " on " + site.chainId}
                    onClick={() => remove(site)}
                  >
                    Revoke
                  </button>
                </div>
              ))}
              {rows.length > 1 && (
                <button
                  className="sub"
                  aria-label={"Revoke all networks for " + origin}
                  onClick={() => remove(origin)}
                >
                  Revoke this site
                </button>
              )}
            </section>
          ))}
          {groups.size > 1 && (
            <button className="secondary" onClick={() => remove()}>
              Revoke all sites
            </button>
          )}
        </>
      )}
    </section>
  )
}
