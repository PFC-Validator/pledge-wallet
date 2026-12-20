import { useState, useRef, useEffect } from "react"
import { BadgeCheck, ChevronLeft, ChevronRight } from "lucide-react"
import { boundedMap, type Collection, type nftReader } from "./nfts.ts"
import { Load, Info } from "./shared.tsx"

type Reader = ReturnType<typeof nftReader>
type Props = { reader: Reader; a: string; refresh: () => void }
function Art({ src, id }: { src?: string; id: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const node = canvas.current
    if (!node || !src) return
    let active = true
    const data = Uint8Array.from(atob(src.split(",")[1]), (x) => x.charCodeAt(0))
    createImageBitmap(new Blob([data], { type: "image/png" }))
      .then((bitmap) => {
        if (active) {
          const ctx = node.getContext("2d")
          if (ctx) {
            const scale = 160 / Math.max(bitmap.width, bitmap.height)
            const w = scale * bitmap.width,
              h = scale * bitmap.height
            ctx.drawImage(bitmap, (160 - w) / 2, (160 - h) / 2, w, h)
            node.hidden = false
          }
        }
        bitmap.close()
      })
      .catch(() => {})
    return () => {
      active = false
      node.hidden = true
    }
  }, [src])
  // A local identicon distinguishes missing artwork without resolving external URIs.
  const seed =
    Array.from(id).reduce(
      (s, c) => Math.imul(s ^ c.charCodeAt(0), 16777619),
      2166136261,
    ) >>> 0
  const shade = seed % 4
  return (
    <span className={"nftArt shade" + shade} aria-hidden="true">
      <svg viewBox="0 0 7 7" fill="currentColor" stroke="none">
        {Array.from({ length: 49 }, (_, i) => {
          const x = i % 7,
            y = Math.floor(i / 7)
          return (seed >>> (y * 4 + Math.min(x, 6 - x))) & 1 ? (
            <rect key={i} x={x} y={y} width="1" height="1" rx=".12" />
          ) : null
        })}
      </svg>
      {src && <canvas hidden width={160} height={160} ref={canvas} />}
    </span>
  )
}

function Gallery({
  reader,
  collection,
  owner,
  back,
  refresh,
}: Omit<Props, "a"> & { owner: string; collection: Collection; back: () => void }) {
  const [history, set] = useState<string[]>([])
  const cursor = history.at(-1)
  return (
    <div className="nftView">
      <button autoFocus onClick={back}>
        <ChevronLeft />
        Collections
      </button>
      <h3>{collection.name}</h3>
      <small>
        {collection.verified ? "Verified collection" : "Unverified · Station list"} ·{" "}
        {owner ? "Held by this address" : "All tokens"}
      </small>
      <code dir="ltr">{collection.id}</code>
      <small>Patterned tiles stand in for missing or external artwork.</small>
      <Load
        key={JSON.stringify(history)}
        retry={refresh}
        read={async (signal) => {
          const ids = await reader.tokens(collection.id, owner, cursor)
          return boundedMap(ids, signal, async (id) => ({
            id,
            data: await reader.info(collection.id, id).catch(() => undefined),
          }))
        }}
      >
        {(items) => (
          <>
            {!items.length && (
              <p>{cursor ? "End of collection." : "No tokens found."}</p>
            )}
            <div className="nftGrid">
              {items.map(({ id, data }) => (
                <details key={id}>
                  <summary>
                    <Art src={data?.image} id={collection.id + "/" + id} />
                    <b>{data?.name || "Token #" + id}</b>
                    <small>Details</small>
                  </summary>
                  <Info name="Token ID">{id}</Info>
                  {!data ? (
                    <p>Metadata unavailable.</p>
                  ) : (
                    <>
                      {data.attributes.map((attr, i) => (
                        <Info key={i} name={attr.trait_type}>
                          {attr.value}
                        </Info>
                      ))}
                    </>
                  )}
                </details>
              ))}
            </div>
            <Pager
              history={history}
              next={items.length === 6 ? items.at(-1)?.id : null}
              set={set}
            />
          </>
        )}
      </Load>
    </div>
  )
}
function Pager({
  history,
  next,
  set,
}: {
  history: string[]
  next?: string | null
  set: (v: string[]) => void
}) {
  if (!history.length && !next) return null
  return (
    <div className="nftPages">
      <button disabled={!history.length} onClick={() => set(history.slice(0, -1))}>
        Previous
      </button>
      <span>Page {history.length + 1}</span>
      <button
        disabled={!next || history.includes(next)}
        onClick={() => next && set([...history, next])}
      >
        Next
      </button>
    </div>
  )
}

export function Nfts({ a, reader, refresh }: Props) {
  const [mine, own] = useState(false)
  const [station, source] = useState(false)
  const [history, set] = useState<string[]>([])
  const [selected, open] = useState<Collection>()
  const [search, filter] = useState("")
  const owner = mine ? a : ""
  function reset() {
    set([])
    filter("")
  }
  if (selected)
    return (
      <Gallery
        reader={reader}
        collection={selected}
        owner={owner}
        back={() => open(undefined)}
        refresh={refresh}
      />
    )
  return (
    <div className="nftView">
      <div className="nftModes">
        <button
          aria-pressed={!mine}
          onClick={() => {
            own(false)
            reset()
          }}
        >
          Explore
        </button>
        <button
          aria-pressed={mine}
          disabled={!a}
          onClick={() => {
            own(true)
            reset()
          }}
        >
          My NFTs
        </button>
      </div>
      <p>
        {mine
          ? "Direct holdings of the watched address. Staked and escrowed NFTs may be missing."
          : a
            ? "Browse collections on this network."
            : "Choose an address to check holdings."}
      </p>
      <label>
        Collection source
        <select
          value={station ? "station" : "registry"}
          onChange={(e) => {
            source(e.target.value === "station")
            reset()
          }}
        >
          <option value="registry">Verified on chain</option>
          <option value="station">Station list · Unverified</option>
        </select>
      </label>
      {station && (
        <small className="nftWarning">
          Unverified suggestions from Station. Names and artwork may be misleading.
        </small>
      )}
      <Load
        key={JSON.stringify([station, owner, history])}
        retry={refresh}
        read={async (signal) => {
          const page = station
            ? await reader.candidates(signal)
            : await reader.collections(history.at(-1))
          const rows = await boundedMap(page.rows, signal, async (item) => {
            try {
              const count = owner
                ? (await reader.tokens(item.id, owner)).length
                : await reader.supply(item.id)
              return { item, count }
            } catch {
              return { item, count: undefined }
            }
          })
          return { ...page, rows }
        }}
      >
        {({ rows, skipped, next }) => {
          const visible = rows.filter(
            ({ item, count }) =>
              (!owner || count !== 0) &&
              (item.name + " " + item.id)
                .toLowerCase()
                .includes(search.toLowerCase().trim()),
          )
          return (
            <>
              {!!skipped && (
                <small role="status">
                  {skipped} unavailable or unsupported. Results may be incomplete.
                </small>
              )}
              {rows.length > 1 && (
                <input
                  type="search"
                  aria-label="Search this page"
                  placeholder="Search this page"
                  value={search}
                  onChange={(e) => filter(e.target.value)}
                />
              )}
              {!visible.length && (
                <p>
                  {search
                    ? "No matches on this page."
                    : !rows.length
                      ? station
                        ? "No additional Station collections available."
                        : "No verified CW721 collections on this page."
                      : "No direct holdings in these collections."}
                </p>
              )}
              {!station && !rows.length && !next && (
                <button
                  onClick={() => {
                    source(true)
                    reset()
                  }}
                >
                  Browse unverified Station list
                </button>
              )}
              {visible.map(({ item, count }) => (
                <button key={item.id} className="nftRow" onClick={() => open(item)}>
                  <Art src={item.cover} id={item.id} />
                  <span>
                    <b>
                      {item.name}{" "}
                      {item.verified && <BadgeCheck aria-label="Verified" />}
                    </b>
                    <small>
                      {count === undefined
                        ? "Count unavailable"
                        : count.toLocaleString("en-US") +
                          (owner
                            ? count === 6
                              ? "+ held"
                              : " held"
                            : " in collection")}
                    </small>
                    <small dir="ltr">
                      {item.id.slice(0, 10)}…{item.id.slice(-6)}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
              <Pager
                history={history}
                next={next}
                set={(h) => {
                  set(h)
                  filter("")
                }}
              />
            </>
          )
        }}
      </Load>
    </div>
  )
}
